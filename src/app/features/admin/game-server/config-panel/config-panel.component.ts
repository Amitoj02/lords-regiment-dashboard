import { HttpErrorResponse } from '@angular/common/http';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    EventEmitter,
    Injector,
    Input,
    OnChanges,
    OnInit,
    Output,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, timer } from 'rxjs';
import { ConfigList, ConfigSummary } from '../../../../core/models/game-config.model';
import { GameServerStatus } from '../../../../core/models/game-server.model';
import { AuthService } from '../../../../core/services/auth.service';
import {
    GameConfigService,
    LONGEST_HISTORY_PAGE,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { ToastService } from '../../../../core/services/toast.service';
import { keepFocus } from '../../../../shared/utils/keep-focus';
import {
    ConfigSwitchDialogComponent,
    PowerAfterSwitch,
} from '../config-switch-dialog/config-switch-dialog.component';
import { whenOf } from '../config-dates.util';
import {
    badgesOf,
    draftLineOf,
    fileBeforeSwitch,
    lastChangeOf,
    obstacleOf,
    openChangeLineOf,
} from '../config-words.util';

/** What the dashboard knows about the server's files goes stale after this. */
const FRESH_FOR_MS = 60_000;
/** Until the dashboard tries again by itself what has not worked. */
const TRY_AGAIN_MS = 30_000;
/** For a list that comes by itself, which must not move the page under somebody's eyes. */
const WITHOUT_SCROLLING: FocusOptions = { preventScroll: true };

/**
 * The configs of the game server. The list comes from the dashboard's database, so
 * it stays while the hosting panel is silent; `look` compares it with the server.
 */
@Component({
    selector: 'app-config-panel',
    templateUrl: './config-panel.component.html',
    styleUrls: ['./config-panel.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class ConfigPanelComponent implements OnInit, OnChanges {
    /** What the server is doing. Null while nobody knows. */
    @Input({ required: true }) status!: GameServerStatus | null;
    /** After a look or a switch the status can say something else, so it is worth asking for. */
    @Output() readonly news = new EventEmitter<void>();
    /** A switch worked, and the server should read the new config now. */
    @Output() readonly powerNow = new EventEmitter<PowerAfterSwitch>();

    list: ConfigList | null = null;
    /** Why there is no list at all. */
    loadProblem = '';
    looking = false;
    /** Why the last comparison with the server never ran. */
    lookProblem = '';
    /** The dashboard itself did not answer, so nothing can be saved there either. */
    unreachable = false;
    showArchived = false;
    /** The config the server started with before the last switch. */
    before: string | null = null;
    /** The config that is on its way into or out of the archive. */
    archiving: string | null = null;

    readonly badgesOf = badgesOf;
    readonly lastChangeOf = lastChangeOf;
    readonly draftLineOf = draftLineOf;
    readonly obstacleOf = obstacleOf;
    readonly openChangeLineOf = openChangeLineOf;

    @ViewChild('heading', { static: true }) private heading!: ElementRef<HTMLElement>;
    @ViewChild('archivedToggle') private archivedToggle?: ElementRef<HTMLButtonElement>;
    @ViewChild(ConfigSwitchDialogComponent) private switchDialog?: ConfigSwitchDialogComponent;

    private nextLook?: Subscription;
    /** The server may have something else than the list says, until a look has worked. */
    private outOfDate = false;
    /** The start config that `before` was read for. */
    private beforeWhich: string | null = null;
    /** Reads the list again because the status names another revision. */
    private reading?: Subscription;
    /** That revision, and the one of the list that came. */
    private readFor = '';
    /** Not before this time, after a reading that failed. */
    private readAgainAt = 0;

    private readonly auth = inject(AuthService);
    private readonly configs = inject(GameConfigService);
    private readonly toast = inject(ToastService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);
    private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

    ngOnInit(): void {
        this.load();
    }

    /**
     * The page asks for the status all the time and for the list only now and then, but the
     * status knows whether somebody has changed anything that the list shows.
     */
    ngOnChanges(): void {
        const newest = this.status?.config?.revision;
        const shown = this.list?.revision;
        if (!newest || !shown || newest === shown) {
            this.readFor = '';
            return;
        }
        // The status can be some seconds older than the list. Then the same list would come again.
        if (this.readFor === `${newest} ${shown}`) return;
        const isReading = this.reading && !this.reading.closed;
        if (isReading || this.isAsking || Date.now() < this.readAgainAt) return;
        this.reading = this.configs
            .list()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (list) => {
                    if (this.isAsking) return;
                    this.readFor = `${newest} ${list.revision}`;
                    this.show(list, WITHOUT_SCROLLING);
                },
                // Nobody asked for this, so nobody has to hear that it failed.
                error: () => (this.readAgainAt = Date.now() + TRY_AGAIN_MS),
            });
    }

    load(): void {
        this.keepFocus();
        this.loadProblem = '';
        this.configs
            .list()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (list) => {
                    this.show(list);
                    if (!list.seenAt || Date.now() - Date.parse(list.seenAt) > FRESH_FOR_MS) {
                        this.look();
                    }
                },
                error: (err: unknown) => {
                    this.loadProblem = gameConfigErrorOf(err).message;
                },
            });
    }

    /** Compares with the server. The hosting panel can take its time. */
    look(): void {
        if (this.looking) return;
        this.looking = true;
        this.configs
            .check()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (list) => {
                    this.looking = false;
                    this.lookProblem = '';
                    this.unreachable = false;
                    // Without the server's answer this is the list from before.
                    if (!list.serverProblem) this.outOfDate = false;
                    this.show(list, WITHOUT_SCROLLING);
                    this.news.emit();
                },
                error: (err: unknown) => {
                    const { code, message } = gameConfigErrorOf(err);
                    this.looking = false;
                    this.lookProblem = message;
                    this.unreachable = code === 'no_answer';
                    this.lookAgainWhileUnsettled();
                },
            });
    }

    onSwitched(list: ConfigList): void {
        this.show(list);
        this.news.emit();
        this.look();
    }

    /** For when the list may be wrong: looks now, and every half minute until a look has worked. */
    keepLooking(): void {
        this.outOfDate = true;
        this.look();
    }

    /** The focus goes back to the button that asked, but that one can be gone by now. */
    onDialogClosed(): void {
        const { activeElement } = document;
        if (activeElement === document.body || activeElement?.closest('dialog')) {
            this.heading.nativeElement.focus();
        }
    }

    setArchived(config: ConfigSummary, archived: boolean): void {
        if (this.archiving) return;
        this.archiving = config.id;
        this.configs
            .update(config.id, { archived })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: () => {
                    this.archiving = null;
                    this.toast.success(
                        archived
                            ? `${config.title} is in the archive. Nothing on the server changed.`
                            : `${config.title} is back in the list.`,
                    );
                    // The row that was moved may have held the focus.
                    this.refresh(() => this.archivedToggle ?? this.heading);
                },
                error: (err: unknown) => {
                    this.archiving = null;
                    this.toast.error(gameConfigErrorOf(err).message);
                    // Somebody else has switched, or the list would not have offered it.
                    if (err instanceof HttpErrorResponse && err.status === 409) this.refresh();
                },
            });
    }

    /** Reads the list again after something in the dashboard changed. */
    refresh(focusOn = () => this.heading): void {
        this.configs
            .list()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (list) => this.show(list, {}, focusOn),
                error: (err: unknown) => this.toast.error(gameConfigErrorOf(err).message),
            });
    }

    get rows(): ConfigSummary[] {
        const configs = this.list?.configs ?? [];
        return [
            ...configs.filter((config) => !this.isPutAway(config)),
            ...(this.showArchived ? configs.filter((config) => this.isPutAway(config)) : []),
        ];
    }

    get hasArchived(): boolean {
        return !!this.list?.configs.some((config) => this.isPutAway(config));
    }

    get comparedLine(): string {
        if (this.looking) return 'Comparing with the server…';
        const seenAt = this.list?.seenAt;
        return seenAt
            ? `Compared with the server ${whenOf(seenAt)}`
            : 'Not compared with the server yet';
    }

    /** Why the last look failed, whether the server or the dashboard was silent. */
    get serverProblem(): string | null {
        return this.lookProblem || (this.list?.serverProblem ?? null);
    }

    /** What to ask before the page is left, or null while nothing is on its way. */
    get leavingPrompt(): string | null {
        return this.switchDialog?.leavingPrompt ?? null;
    }

    /** Why no config has a Switch button, or an empty string when they have. */
    get switchLock(): string {
        if (!this.list) return '';
        if (!this.list.canWrite) {
            return 'This dashboard only reads the server for now. It can’t switch configs or put drafts on the server.';
        }
        const { file, editable } = this.list.start;
        // Before the first look nobody has asked the hosting panel yet.
        if (editable || !this.list.seenAt) return '';
        return file
            ? 'The hosting panel doesn’t let the dashboard change which config the server starts with.'
            : 'The hosting panel doesn’t show which config the server starts with, so it can’t be switched here.';
    }

    get canSwitch(): boolean {
        return !!this.list?.canWrite && this.list.start.editable;
    }

    startsNext(config: ConfigSummary): boolean {
        return config.id === this.list?.start.configId;
    }

    /** Set while the last switch has not been taken back. */
    get wayBack(): ConfigSummary | null {
        const { list } = this;
        if (!list || !this.canSwitch || !this.before) return null;
        const config = list.configs.find(({ file }) => file === this.before);
        const usable = config && !config.archived && !this.startsNext(config);
        return usable && !obstacleOf(config, list) ? config : null;
    }

    /** What would make the server read another config at once, if this person may do it. */
    get power(): 'start' | 'restart' | null {
        if (!this.auth.hasCapability('control_game_server')) return null;
        const signal = this.status?.state === 'offline' ? 'start' : 'restart';
        return this.status?.availableSignals.includes(signal) ? signal : null;
    }

    /** Only "Show archived" brings it up. The config of the next start is in the list in any case. */
    private isPutAway(config: ConfigSummary): boolean {
        return config.archived && !this.startsNext(config);
    }

    /** An open question is about what the list showed, so the list stays until that is answered. */
    private get isAsking(): boolean {
        return !!this.element.nativeElement.querySelector('dialog[open]');
    }

    private show(list: ConfigList, options?: FocusOptions, focusOn = () => this.heading): void {
        this.keepFocus(options, focusOn);
        this.list = list;
        this.loadProblem = '';
        this.lookAgainWhileUnsettled();
        this.findWayBack();
    }

    private lookAgainWhileUnsettled(): void {
        this.nextLook?.unsubscribe();
        if (!this.list?.busy && !this.outOfDate) return;
        this.nextLook = timer(TRY_AGAIN_MS)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                // As with the server's status, nobody is looking at a hidden tab.
                if (document.hidden) this.lookAgainWhileUnsettled();
                else this.look();
            });
    }

    /**
     * The history knows the last switch on every device, and also one made on the
     * hosting panel. A switch from before its first page gets no way back.
     */
    private findWayBack(): void {
        const start = this.list?.start.configId ?? null;
        if (!start || !this.canSwitch || start === this.beforeWhich) return;
        this.beforeWhich = start;
        this.before = null;
        this.configs
            .history(start, undefined, LONGEST_HISTORY_PAGE)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: ({ changes }) => {
                    if (start === this.beforeWhich) this.before = fileBeforeSwitch(changes);
                },
                // It is a shortcut. The same switch stands in the list.
                error: () => undefined,
            });
    }

    /** Any button that is pressed here can be gone with the next list. */
    private keepFocus(options?: FocusOptions, focusOn = () => this.heading): void {
        const { element, injector } = this;
        keepFocus(element.nativeElement, () => focusOn().nativeElement, injector, options);
    }
}
