import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    Injector,
    OnInit,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { ConfigFiles } from 'holdfast-config-builder/core';
import { Observable, Subscription, forkJoin, map, of, switchMap, tap } from 'rxjs';
import {
    ConfigChange,
    ConfigDetail,
    ConfigFileText,
    ConfigHistory,
    ConfigSummary,
} from '../../../../core/models/game-config.model';
import {
    GameConfigService,
    LONGEST_HISTORY_PAGE,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { ToastService } from '../../../../core/services/toast.service';
import { keepFocus } from '../../../../shared/utils/keep-focus';
import { dateAndTime, versionFrom } from '../../game-server/config-dates.util';
import { repairOf } from '../../game-server/config-words.util';
import { HasUnsavedChanges } from '../../settings/unsaved-changes.guard';
import { ConfigComparisonService, ConfigDifference } from '../config-comparison.service';
import {
    LiveVersions,
    beforeAndAfter,
    isBeforeConfig,
    versionsOf,
    withTodaysPasswords,
} from '../live-versions';
import { PutDialogComponent } from '../put-dialog/put-dialog.component';
import { saveToDisk } from '../save-to-disk';
import { ChangeSurroundings, doerOf, sentenceOf } from './change-words';

const PAGE_SIZE = 30;

/** The entry that is open, filled in as the answers arrive. */
interface OpenEntry {
    change: ConfigChange;
    /** The config as it was after this change. */
    detail: ConfigDetail | null;
    /** To the version before it. Null while it is loading, and when there is none. */
    differences: readonly ConfigDifference[] | null;
    /** For the current draft: to the server now. Null as well when the config is not there. */
    fromServer: readonly ConfigDifference[] | null;
    /** Files that are no text, in this version or in one that it is compared with. */
    unreadable: string[];
    comparing: boolean;
    problem: string;
}

/**
 * What happened to one config of the game server, newest first, and the way back
 * to a version from before.
 */
@Component({
    selector: 'app-config-history-page',
    templateUrl: './history-page.component.html',
    styleUrls: ['./history-page.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class HistoryPageComponent implements OnInit, HasUnsavedChanges {
    readonly crumbs = ['Game Server', 'Config History'];

    id = '';
    config: ConfigSummary | null = null;
    canWrite = false;
    changes: ConfigChange[] = [];
    more = false;
    loading = false;
    problem = '';
    olderProblem = '';

    opened: OpenEntry | null = null;
    /** The version the put dialog is asked to go back to. */
    goingBackTo: ConfigChange | null = null;
    /** What the server had when that version was compared with it. */
    shown: LiveVersions = {};
    marking = false;
    downloading = false;
    downloadProblem = '';

    readonly when = dateAndTime;
    readonly who = doerOf;
    readonly versionFrom = versionFrom;
    readonly repairOf = repairOf;
    readonly isBeforeConfig = isBeforeConfig;

    @ViewChild('heading', { static: true }) private heading!: ElementRef<HTMLElement>;
    @ViewChild(PutDialogComponent) private putDialog?: PutDialogComponent;
    @ViewChild('downloadDialog') private downloadDialog!: ElementRef<HTMLDialogElement>;

    /** The one request for the list, so that a late answer never lands in a newer list. */
    private listing?: Subscription;
    private comparing?: Subscription;
    private titles = new Map<string, string>();

    private readonly surroundings: ChangeSurroundings = {
        titleOf: (file) => this.titles.get(file) ?? file,
        timeOf: (id) => this.changes.find((change) => change.id === id)?.at ?? null,
    };

    private readonly route = inject(ActivatedRoute);
    private readonly configs = inject(GameConfigService);
    private readonly comparison = inject(ConfigComparisonService);
    private readonly toast = inject(ToastService);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);
    private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

    ngOnInit(): void {
        // The router keeps this page when only the id in the address changes.
        this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
            this.id = params.get('id')!;
            this.config = null;
            this.changes = [];
            this.more = false;
            this.goingBackTo = null;
            this.close();
            this.load();
        });
    }

    hasUnsavedChanges(): boolean {
        return !!this.leavingPrompt();
    }

    leavingPrompt(): string | null {
        return this.putDialog?.leavingPrompt ?? null;
    }

    /** What reached the server, and the draft that is still open. */
    get entries(): ConfigChange[] {
        return this.changes.filter((change) => !isEarlierDraft(change));
    }

    get earlierDrafts(): ConfigChange[] {
        return this.changes.filter(isEarlierDraft);
    }

    /** Loads the newest entries, and after an action as many as were on screen. */
    load(): void {
        const limit = Math.min(LONGEST_HISTORY_PAGE, Math.max(PAGE_SIZE, this.changes.length + 1));
        this.keepFocus();
        this.request(
            forkJoin([this.configs.list(), this.page(this.id, undefined, limit)]),
            (problem) => (this.problem = problem),
            ([list, { changes, more }]) => {
                this.config = list.configs.find(({ id }) => id === this.id) ?? null;
                this.canWrite = list.canWrite;
                this.titles = new Map(list.configs.map(({ file, title }) => [file, title]));
                this.changes = changes;
                this.more = more;
                this.refreshOpened();
            },
        );
    }

    loadOlder(): void {
        if (this.loading) return;
        this.request(
            this.page(this.id, this.changes.at(-1)?.id),
            (problem) => (this.olderProblem = problem),
            ({ changes, more }) => {
                this.keepFocus(changes.find((change) => !isEarlierDraft(change)));
                this.changes = [...this.changes, ...changes];
                this.more = more;
            },
        );
    }

    sentence(change: ConfigChange): string {
        return sentenceOf(change, this.surroundings);
    }

    /** Which config the server starts with says nothing about the files. */
    canOpen(change: ConfigChange): boolean {
        return change.kind !== 'start';
    }

    /** Every file of this change was on the server, so it is a version to go back to. */
    wasOnServer({ kind, outcome }: ConfigChange, detail: ConfigDetail): boolean {
        return (
            !isBeforeConfig(detail) && (kind === 'found' || (kind === 'put' && outcome === 'done'))
        );
    }

    toggle(change: ConfigChange): void {
        const wasOpen = this.opened?.change.id === change.id;
        this.close();
        if (wasOpen) return;
        this.opened = {
            change,
            detail: null,
            differences: null,
            fromServer: null,
            unreadable: [],
            comparing: false,
            problem: '',
        };
        this.compare(this.opened);
    }

    compare(entry: OpenEntry): void {
        this.comparing?.unsubscribe();
        this.keepFocus(entry.change);
        // Nobody knows yet what this one did to the server.
        if (entry.change.outcome === null) return;
        entry.comparing = true;
        entry.problem = '';
        this.comparing = this.configs
            .get(this.id, entry.change.id)
            .pipe(
                tap((detail) => {
                    // Its button for going back can be gone after going back.
                    this.keepFocus(entry.change);
                    entry.detail = detail;
                    entry.unreadable = [];
                }),
                switchMap((detail) =>
                    isBeforeConfig(detail)
                        ? of([null, null])
                        : forkJoin([
                              this.changesOf(entry, detail),
                              entry.change.isOpenDraft
                                  ? this.differencesIn(
                                        entry,
                                        detail.live,
                                        withTodaysPasswords(detail).files,
                                    )
                                  : of(null),
                          ]),
                ),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe({
                next: ([differences, fromServer]) => {
                    entry.comparing = false;
                    entry.differences = differences;
                    entry.fromServer = fromServer;
                },
                error: (err: unknown) => {
                    entry.comparing = false;
                    entry.problem = gameConfigErrorOf(err).message;
                },
            });
    }

    /** The server has exactly these texts now, so going back would change nothing. */
    isOnServerNow(detail: ConfigDetail): boolean {
        const { config, live } = detail;
        // `live` is then the last complete text, and going back to it is the repair.
        if (config.health === 'cut_off') return false;
        return withTodaysPasswords(detail).files.every((file) => {
            const now = live.find(({ name }) => name === file.name);
            if (file.missing) return !now || now.missing;
            return file.content !== null && file.content === now?.content;
        });
    }

    downloadable({ files }: ConfigDetail): string[] {
        return files.filter(({ missing }) => !missing).map(({ name }) => name);
    }

    goBack(change: ConfigChange, detail: ConfigDetail): void {
        this.goingBackTo = change;
        this.shown = versionsOf(detail);
        // The dialog is only in the page while there is a version to go back to.
        this.changeDetector.detectChanges();
        this.putDialog?.open();
    }

    /** Also when the dialog got no answer: the server may have changed all the same. */
    wentBack(): void {
        this.goingBackTo = null;
        this.load();
    }

    markAsWorking(change: ConfigChange, works: boolean): void {
        if (this.marking) return;
        this.marking = true;
        this.configs
            .update(this.id, { works: works ? change.id : null })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (config) => {
                    this.marking = false;
                    if (config.id !== this.id) return;
                    this.config = config;
                    for (const entry of this.changes) {
                        entry.isWorking = entry.id === config.works?.change;
                    }
                },
                error: (err: unknown) => {
                    this.marking = false;
                    this.toast.error(gameConfigErrorOf(err).message);
                },
            });
    }

    askToDownload(): void {
        this.downloadProblem = '';
        this.downloadDialog.nativeElement.showModal();
    }

    download(change: ConfigChange, file: string): void {
        if (this.downloading) return;
        this.downloading = true;
        this.downloadProblem = '';
        this.configs
            .download(this.id, change.id, file)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (answer) => {
                    this.downloading = false;
                    saveToDisk(answer);
                },
                error: (err: unknown) => {
                    this.downloading = false;
                    this.downloadProblem = gameConfigErrorOf(err).message;
                },
            });
    }

    private request<T>(
        answer: Observable<T>,
        fail: (problem: string) => void,
        show: (answer: T) => void,
    ): void {
        this.listing?.unsubscribe();
        this.loading = true;
        this.problem = '';
        this.olderProblem = '';
        this.listing = answer.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (value) => {
                this.loading = false;
                show(value);
            },
            error: (err: unknown) => {
                this.loading = false;
                fail(gameConfigErrorOf(err).message);
            },
        });
    }

    /** The button that was just pressed can be gone with the answer. */
    private keepFocus(nextTo?: ConfigChange): void {
        const page = this.element.nativeElement;
        keepFocus(
            page,
            () =>
                page.querySelector<HTMLElement>(`#ch-change-${nextTo?.id}`) ??
                this.heading.nativeElement,
            this.injector,
        );
    }

    /**
     * One page of the history, and more if there is nothing in it but earlier
     * drafts. Those are folded away, so the list would look empty or stuck.
     */
    private page(id: string, before?: number, limit = PAGE_SIZE): Observable<ConfigHistory> {
        return this.configs.history(id, before, limit).pipe(
            switchMap(({ changes, more }) => {
                if (!more || !changes.every(isEarlierDraft)) return of({ changes, more });
                return this.page(id, changes.at(-1)?.id).pipe(
                    map((older) => ({ ...older, changes: [...changes, ...older.changes] })),
                );
            }),
        );
    }

    private close(): void {
        this.comparing?.unsubscribe();
        this.opened = null;
    }

    /** After an action the open entry stays open, but what it says may be old. */
    private refreshOpened(): void {
        const change = this.changes.find(({ id }) => id === this.opened?.change.id);
        if (!this.opened || !change) return this.close();
        this.opened.change = change;
        this.compare(this.opened);
    }

    /** Compares a draft with what it was made from, and all else with the server before it. */
    private changesOf(
        entry: OpenEntry,
        detail: ConfigDetail,
    ): Observable<readonly ConfigDifference[] | null> {
        const { change } = entry;
        if (change.kind !== 'draft') {
            return this.serverBefore(change).pipe(
                switchMap((before) =>
                    before ? this.differencesIn(entry, before.files, detail.files) : of(null),
                ),
            );
        }
        // The first draft of a new config was made from nothing.
        if (change.source === null) return of(null);
        const load = (at: number) => this.configs.get(this.id, at);
        return load(change.source).pipe(
            switchMap((source) => {
                if (source.shows !== 'draft') return beforeAndAfter(detail, source, source, load);
                return this.serverBefore(change).pipe(
                    switchMap((server) => beforeAndAfter(detail, source, server, load)),
                );
            }),
            switchMap(([before, after]) => this.differencesIn(entry, before, after)),
        );
    }

    /** The newest version of the server before a change. It can be on a page that is not on screen. */
    private serverBefore(
        change: ConfigChange,
        known = this.changes,
        more = this.more,
    ): Observable<ConfigDetail | null> {
        const before = known.find(({ id, arrived }) => id < change.id && arrived.length);
        if (before) return this.configs.get(this.id, before.id);
        if (!more) return of(null);
        return this.configs
            .history(this.id, known.at(-1)?.id)
            .pipe(switchMap((page) => this.serverBefore(change, page.changes, page.more)));
    }

    private differencesIn(
        entry: OpenEntry,
        before: ConfigFileText[],
        after: ConfigFileText[],
    ): Observable<readonly ConfigDifference[] | null> {
        // A shared file without a main file is not a version of this config.
        if (before.length === 0 || before[0].missing) return of(null);
        const unreadable = [...before, ...after]
            .filter(({ missing, readable }) => !missing && !readable)
            .map(({ name }) => name);
        entry.unreadable = [...new Set([...entry.unreadable, ...unreadable])];
        return this.comparison.compare(
            asConfigFiles(before, unreadable),
            asConfigFiles(after, unreadable),
        );
    }
}

function isEarlierDraft({ kind, isOpenDraft }: ConfigChange): boolean {
    return kind === 'draft' && !isOpenDraft;
}

function asConfigFiles(files: ConfigFileText[], leftOut: string[]): ConfigFiles {
    return {
        entry: files[0].name,
        files: files.flatMap(({ name, content }) =>
            content === null || leftOut.includes(name) ? [] : [{ name, text: content }],
        ),
    };
}
