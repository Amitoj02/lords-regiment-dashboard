import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    EventEmitter,
    HostListener,
    Injector,
    Input,
    OnChanges,
    Output,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConfigList, ConfigSummary } from '../../../../core/models/game-config.model';
import {
    GameConfigService,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { ToastService } from '../../../../core/services/toast.service';
import { keepFocus } from '../../../../shared/utils/keep-focus';
import { dayOf } from '../config-dates.util';
import { withOneEnd } from '../config-words.util';

/** What the server should do right after a switch, and the config that it reads then. */
export interface PowerAfterSwitch {
    signal: 'start' | 'restart';
    title: string;
}

/** Asks before it changes which config the server reads at its next start. */
@Component({
    selector: 'app-config-switch-dialog',
    templateUrl: './config-switch-dialog.component.html',
    styleUrls: ['./config-switch-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class ConfigSwitchDialogComponent implements OnChanges {
    /** What the page shows. */
    @Input({ required: true }) list!: ConfigList;
    /** What would make the server read it at once. Null when that is not on offer. */
    @Input({ required: true }) power!: 'start' | 'restart' | null;

    /** The API's answer to a switch, whether or not it is known to have worked. */
    @Output() readonly switched = new EventEmitter<ConfigList>();
    /** The switch worked, and the officer wants the server to use it now. */
    @Output() readonly powerNow = new EventEmitter<PowerAfterSwitch>();
    /** The page may no longer show what the server has. */
    @Output() readonly outOfDate = new EventEmitter<void>();
    /** The API said no, so the list on the page may be older than what it knows. */
    @Output() readonly refused = new EventEmitter<void>();
    @Output() readonly closed = new EventEmitter<void>();

    @ViewChild('dialog', { static: true }) private dialog!: ElementRef<HTMLDialogElement>;

    config: ConfigSummary | null = null;
    phase: 'asking' | 'switching' | 'unknown' = 'asking';
    problem = '';

    /** What the server should do right after the switch. */
    private wanted: 'start' | 'restart' | null = null;
    /** What the page showed when nobody could tell how the switch ended. */
    private listThen: ConfigList | null = null;

    private readonly configs = inject(GameConfigService);
    private readonly toast = inject(ToastService);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);

    /** A new list can take away the button that has the focus. */
    ngOnChanges(): void {
        this.keepFocus();
    }

    open(config: ConfigSummary): void {
        this.config = config;
        this.phase = 'asking';
        this.problem = '';
        // The dialog gives the focus to its first button, so that has to be there already.
        this.changeDetector.detectChanges();
        this.dialog.nativeElement.showModal();
    }

    close(): void {
        this.dialog.nativeElement.close();
    }

    /**
     * While the answer is on its way, Escape must not hide how it ends. In Chrome a
     * second Escape gets past this event, and `closedby` stops that one too.
     */
    onCancel(event: Event): void {
        if (this.phase === 'switching') event.preventDefault();
    }

    /** What to ask before the page is left, or null while nothing is on its way. */
    get leavingPrompt(): string | null {
        if (this.phase !== 'switching') return null;
        const next = this.wanted && ` If you leave now, the server is not ${this.wanted}ed.`;
        return `The switch is still on its way to the server.${next ?? ''} Leave anyway?`;
    }

    /** The route guard does not see a closed tab or a reload. */
    @HostListener('window:beforeunload', ['$event'])
    onBeforeUnload(event: BeforeUnloadEvent): void {
        if (this.phase === 'switching') event.preventDefault();
    }

    get draftDay(): string {
        return this.config?.draft ? dayOf(this.config.draft.savedAt) : '';
    }

    /** Somebody else can get there first while this question is open. */
    get startsAlready(): boolean {
        return this.config?.id === this.list.start.configId;
    }

    /** What is known about a switch after its answer got lost, or said that nobody knows. */
    get lostLine(): string {
        const { busy, serverProblem, start, configs } = this.list;
        if (this.list === this.listThen || busy || serverProblem) {
            return 'Nobody can tell yet whether the switch arrived. The dashboard keeps checking.';
        }
        if (this.startsAlready) {
            const missing = this.wanted && ` It was not ${this.wanted}ed.`;
            return `The switch arrived. The server reads ${this.config?.title} at its next start.${missing ?? ''}`;
        }
        const title = configs.find(({ id }) => id === start.configId)?.title ?? start.file;
        const starts = withOneEnd(`The server starts with ${title}.`);
        return `The switch has not arrived so far. ${starts} Close this and try again in a minute.`;
    }

    switchTo(config: ConfigSummary, power: 'start' | 'restart' | null): void {
        if (this.phase === 'switching') return;
        this.phase = 'switching';
        this.problem = '';
        this.wanted = power;
        this.configs
            .setStart({ configId: config.id, insteadOf: this.list.start.file })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (list) => {
                    const worked = !list.busy && list.start.configId === config.id;
                    if (worked) {
                        this.phase = 'asking';
                        this.close();
                    } else this.waitForNews();
                    this.switched.emit(list);
                    if (!worked) return;
                    if (power) this.powerNow.emit({ signal: power, title: config.title });
                    else {
                        this.toast.success(`The server reads ${config.title} at its next start.`);
                    }
                },
                error: (err: unknown) => {
                    const { code, message } = gameConfigErrorOf(err);
                    this.phase = 'asking';
                    this.problem = message;
                    if (code === 'no_answer') this.waitForNews();
                    if (code === 'no_answer' || code === 'start_changed') this.outOfDate.emit();
                    else this.refused.emit();
                },
            });
    }

    private waitForNews(): void {
        this.keepFocus();
        this.phase = 'unknown';
        this.listThen = this.list;
    }

    private keepFocus(): void {
        const dialog = this.dialog.nativeElement;
        keepFocus(dialog, () => dialog.querySelector('button'), this.injector);
    }
}
