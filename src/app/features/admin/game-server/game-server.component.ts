import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    HostListener,
    OnInit,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, Subscription, switchMap, timer } from 'rxjs';
import {
    GameServerCondition,
    GameServerPowerSignal,
    GameServerState,
    GameServerStatus,
} from '../../../core/models/game-server.model';
import { AuthService } from '../../../core/services/auth.service';
import { GameServerService } from '../../../core/services/game-server.service';
import { ToastService } from '../../../core/services/toast.service';
import { HasUnsavedChanges } from '../settings/unsaved-changes.guard';
import { ConfigPanelComponent } from './config-panel/config-panel.component';
import { PowerAfterSwitch } from './config-switch-dialog/config-switch-dialog.component';
import { StartFault, faultsOf, startLineOf, withOneEnd } from './config-words.util';
import { Figure, figuresOf } from './game-server-figures.util';

/** Between status requests while nothing is going on. */
const IDLE_POLL_MS = 3_000;
/** While the server is changing state, and for a while after every action. */
const ACTIVE_POLL_MS = 1_000;
const ACTIVE_FOR_MS = 15_000;
/** After a request that failed. */
const RETRY_MS = 5_000;

const STATE_LABEL: Record<GameServerState, string> = {
    offline: 'Offline',
    starting: 'Starting',
    running: 'Running',
    stopping: 'Stopping',
};

/** What has hold of the server when the game does not, and what that means for the reader. */
const CONDITION_COPY: Record<
    Exclude<GameServerCondition, 'ready'>,
    { label: string; explanation: string }
> = {
    installing: {
        label: 'Installing',
        explanation:
            'The installer is running. The controls come back when it has finished, usually within a few minutes.',
    },
    install_failed: {
        label: 'Installation failed',
        explanation:
            'The last installation did not finish, so the server cannot be started. Its hosting panel has the details.',
    },
    reinstall_failed: {
        label: 'Reinstall failed',
        explanation:
            'The last reinstall did not finish, so some of the game files may be missing. You can try to start the server or reinstall it again.',
    },
    suspended: {
        label: 'Suspended',
        explanation: 'The hosting provider has suspended this server.',
    },
    maintenance: {
        label: 'Under maintenance',
        explanation: 'The machine this server runs on is under maintenance.',
    },
    transferring: {
        label: 'Being moved',
        explanation: 'The hosting provider is moving this server to another machine.',
    },
    restoring_backup: {
        label: 'Restoring a backup',
        explanation: 'The server is being restored from a backup.',
    },
};

/**
 * The regiment's Holdfast server: what it is doing, and the controls the caller
 * holds a capability for (T-0318). The controls follow the hosting panel's own
 * page: which are offered in which state, and that Kill asks first. Start and Restart
 * only ask while something is wrong with the files that the game would read.
 */
@Component({
    selector: 'app-game-server',
    templateUrl: './game-server.component.html',
    styleUrls: ['./game-server.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class GameServerComponent implements OnInit, HasUnsavedChanges {
    readonly crumbs = ['Game Server'];

    status: GameServerStatus | null = null;
    figures: Figure[] = figuresOf({});
    /** What is wrong with the files of the next start. */
    faults: StartFault[] = [];
    /** The last status request failed, so what is on screen may no longer be true. */
    outOfDate = false;
    /** An action is on its way. One at a time: the next one depends on what this one does. */
    acting = false;
    /** The power button that the question about an incomplete config is for. */
    asked: 'start' | 'restart' = 'restart';

    @ViewChild('killDialog') private killDialog?: ElementRef<HTMLDialogElement>;
    @ViewChild('reinstallDialog') private reinstallDialog?: ElementRef<HTMLDialogElement>;
    @ViewChild('incompleteDialog') private incompleteDialog?: ElementRef<HTMLDialogElement>;
    @ViewChild(ConfigPanelComponent) private configPanel?: ConfigPanelComponent;

    private polling?: Subscription;
    private activeUntil = 0;
    /** The server was out of sight, and nobody has compared the configs with it since. */
    private wasLost = false;

    private readonly auth = inject(AuthService);
    private readonly gameServer = inject(GameServerService);
    private readonly toast = inject(ToastService);
    private readonly destroyRef = inject(DestroyRef);

    ngOnInit(): void {
        this.poll();
    }

    /** A switch that is on its way ends on this page, and a restart after it starts here. */
    hasUnsavedChanges(): boolean {
        return !!this.leavingPrompt();
    }

    leavingPrompt(): string | null {
        return this.configPanel?.leavingPrompt ?? null;
    }

    can(capability: string): boolean {
        return this.auth.hasCapability(capability);
    }

    /** Whether a power button can be pressed right now. */
    accepts(signal: GameServerPowerSignal): boolean {
        return !this.acting && !!this.status?.availableSignals.includes(signal);
    }

    /** A server that was asked to stop and has not can only be killed. */
    get killable(): boolean {
        return !!this.status?.availableSignals.includes('kill');
    }

    /** Set when something other than the game has hold of the server. */
    get interruption(): { label: string; explanation: string } | null {
        const condition = this.status?.condition;
        return !condition || condition === 'ready' ? null : CONDITION_COPY[condition];
    }

    get stateLabel(): string {
        if (!this.status) return 'Checking on the server…';
        // The state wins: after a failed reinstall the server can still run.
        const { state } = this.status;
        return state ? STATE_LABEL[state] : (this.interruption?.label ?? 'Unknown');
    }

    get changing(): boolean {
        const state = this.status?.state;
        return (
            state === 'starting' || state === 'stopping' || this.status?.condition === 'installing'
        );
    }

    get startLine(): string {
        return this.status ? startLineOf(this.status) : '';
    }

    /** Starts or restarts, but not without a warning when the game would read half a config. */
    ask(signal: 'start' | 'restart'): void {
        if (!this.faults.length) {
            this.send(signal);
            return;
        }
        this.asked = signal;
        this.incompleteDialog?.nativeElement.showModal();
    }

    send(signal: GameServerPowerSignal): void {
        this.act(this.gameServer.sendPowerSignal(signal));
    }

    /** Down at the list the server's state is out of sight, so a message says what happens. */
    sendAfterSwitch({ signal, title }: PowerAfterSwitch): void {
        this.act(
            this.gameServer.sendPowerSignal(signal),
            withOneEnd(`The server ${signal}s now with ${title}.`),
        );
    }

    reinstall(): void {
        this.act(this.gameServer.reinstall(), 'The reinstall has started.');
    }

    /** Nobody is looking at a hidden tab, so it asks for nothing and catches up on return. */
    @HostListener('document:visibilitychange')
    catchUp(): void {
        if (!this.acting) this.poll();
    }

    private act(request: Observable<GameServerStatus>, success?: string): void {
        if (this.acting) return;
        this.acting = true;
        this.activeUntil = Date.now() + ACTIVE_FOR_MS;
        // An answer already on its way describes the server BEFORE this action, and
        // arriving late it would undo the result on screen.
        this.polling?.unsubscribe();
        request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (status) => {
                this.acting = false;
                this.show(status);
                if (success) this.toast.success(success);
                this.poll(this.pollDelay);
            },
            error: (err: HttpErrorResponse) => {
                this.acting = false;
                this.toast.error(refusalOf(err));
                this.poll();
            },
        });
    }

    /** One request at a time: the next is only scheduled once this one is answered. */
    private poll(delay = 0): void {
        this.polling?.unsubscribe();
        if (document.hidden) return;
        this.polling = timer(delay)
            .pipe(
                switchMap(() => this.gameServer.getStatus()),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe({
                next: (status) => {
                    this.show(status);
                    this.poll(this.pollDelay);
                },
                error: () => {
                    this.outOfDate = true;
                    this.wasLost = true;
                    this.poll(RETRY_MS);
                },
            });
    }

    private get pollDelay(): number {
        return this.changing || Date.now() < this.activeUntil ? ACTIVE_POLL_MS : IDLE_POLL_MS;
    }

    private show(status: GameServerStatus): void {
        this.status = status;
        this.figures = figuresOf(status);
        this.faults = faultsOf(status);
        this.outOfDate = false;
        // A question about something that is no longer possible closes by itself.
        if (!this.killable) this.killDialog?.nativeElement.close();
        if (!status.canReinstall) this.reinstallDialog?.nativeElement.close();
        if (!this.faults.length || !status.availableSignals.includes(this.asked)) {
            this.incompleteDialog?.nativeElement.close();
        }
        if (status.availability !== 'available') this.wasLost = true;
        else if (this.wasLost) this.compareConfigs();
    }

    /**
     * Without it the list goes on saying that the server does not answer. A comparison
     * that is running may have started in the silence, so this waits for its end.
     */
    private compareConfigs(): void {
        if (!this.configPanel || this.configPanel.looking) return;
        this.wasLost = false;
        this.configPanel.keepLooking();
    }
}

/**
 * The API words its refusals for the reader. Anything without such a message never
 * reached it or never came back, and then the action may have gone through.
 */
function refusalOf(err: HttpErrorResponse): string {
    const message: unknown = err.error?.message;
    return typeof message === 'string'
        ? message
        : 'The dashboard did not answer. Check the server’s status before trying again.';
}
