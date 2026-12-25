import { HttpErrorResponse } from '@angular/common/http';
import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    HostListener,
    Injector,
    NgZone,
    OnDestroy,
    OnInit,
    TemplateRef,
    ViewChild,
    ViewContainerRef,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import type {
    ConfigBuilderProps,
    ConfigFiles,
    EditorState,
    MountedConfigBuilder,
    SavedDraft,
} from 'holdfast-config-builder/standalone';
import {
    Observable,
    Subscription,
    catchError,
    finalize,
    forkJoin,
    map,
    of,
    switchMap,
    throwError,
    timer,
} from 'rxjs';
import {
    ConfigChange,
    ConfigDetail,
    ConfigFileText,
    ConfigList,
    ConfigSummary,
    DraftFile,
    GameConfigErrorDetails,
    OpenChange,
    PutResult,
} from '../../../../core/models/game-config.model';
import {
    GameConfigService,
    LONGEST_HISTORY_PAGE,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { keepFocus } from '../../../../shared/utils/keep-focus';
import { versionFrom, whenOf } from '../../game-server/config-dates.util';
import { inWords, repairOf, withOneEnd } from '../../game-server/config-words.util';
import { HasUnsavedChanges } from '../../settings/unsaved-changes.guard';
import { ConfigBuilderLoaderService, ConfigBuilderPackage } from '../config-builder-loader.service';
import { ConfigComparisonService, ConfigDifference } from '../config-comparison.service';
import {
    LiveVersions,
    beforeAndAfter,
    holds,
    isBeforeConfig,
    versionsOf,
    withTodaysPasswords,
} from '../live-versions';
import { mapPicture } from '../map-pictures';
import { PutDialogComponent } from '../put-dialog/put-dialog.component';
import { saveToDisk } from '../save-to-disk';

/** The host of the server writes its own values into these at every start. */
const REPLACED_AT_START = [
    'maximum_players',
    'server_port',
    'steam_communications_port',
    'steam_query_port',
];

/** The dashboard settles a put that nobody can tell the result of, and this page asks for it. */
const LOOK_AGAIN_MS = 30_000;

/** The buttons below them have to stay in sight on a phone. */
const MOST_DIFFERENCES = 5;

const WAIT_FOR_REPAIR = 'Don’t restart the server before it is repaired.';

/** What the review calls its list when it compares with the server. */
const FROM_SERVER = 'Different from the server';

const NO_FILES: ConfigFiles = { entry: '', files: [] };

/** The draft that the next save follows. */
type OpenDraft = NonNullable<ConfigSummary['draft']>;

/** What the page knows about its text of a file. The editor can hold another one by now. */
interface KnownText {
    /** As it was opened, saved or put on the server last. Null when it was none of these. */
    text: string | null;
    /** The change that it comes from. */
    from: number | null;
    /** The draft holds the file. A put leaves every other shared file alone. */
    isInDraft: boolean;
    /** What a put from here has brought to the server, and as which change. */
    onServer?: { text: string | null; change: number | null };
}

/** The draft of somebody else that a save or a put ran into. */
interface NewerDraft {
    /** Without a number there is no open draft anymore. */
    change?: number;
    sentence: string;
    comparing: boolean;
    /** What is different in it from the version this page started from. Null while nobody knows. */
    differences: readonly ConfigDifference[] | null;
    /** How many differences there are besides these. */
    more: number;
}

/** A version from the history that came into the editor. */
interface OpenedVersion {
    line: string;
    files: ConfigFiles;
    /** What the editor held before. */
    before: ConfigFiles;
    /** Undo can take it back, and Redo brings it in again. */
    isThere: boolean;
}

/**
 * The visual editor for one config of the game server. The editor itself is a
 * package that is loaded with this page and draws itself outside of Angular. This
 * component gives it the texts, stores what it hands back, and puts it on the server.
 */
@Component({
    selector: 'app-config-editor-page',
    templateUrl: './editor-page.component.html',
    styleUrls: ['./editor-page.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class EditorPageComponent implements OnInit, OnDestroy, HasUnsavedChanges {
    crumbs: string[] = [];
    /** `closed`: the config was found, but it is not one the editor can open. */
    phase: 'loading' | 'failed' | 'editor-failed' | 'closed' | 'open' = 'loading';
    /** Why the page could not be loaded, or why the editor stays closed. */
    problem = '';

    config: ConfigSummary | null = null;
    startsNext = false;
    canWrite = false;
    /** The files that can be downloaded while the editor stays closed. */
    downloads: string[] = [];
    downloading = false;
    downloadProblem = '';

    /** The server's text changed after the draft was started. */
    outdated = false;
    /** Why the version in the address could not be opened. */
    earlierProblem = '';
    /** The version from the history that nobody has saved yet. */
    opened: OpenedVersion | null = null;
    signedOut = false;

    draft: OpenDraft | null = null;
    /** What the editor said last about itself. */
    state: EditorState | null = null;
    saving = false;
    newer: NewerDraft | null = null;

    /** Says that somebody else has another draft open by now. */
    otherDraft = '';
    /** Shared files that nobody has changed here, but somebody else has on the server. */
    behind: string[] = [];

    /** What the put dialog is asked to send. */
    putting: { change: number; label: string } | null = null;
    /** The server's versions that the review compares with. Only those may be replaced. */
    shown: LiveVersions = {};
    /** Finding out whether the draft on the screen is still the newest one. */
    asking = false;
    askProblem = '';

    readonly withOneEnd = withOneEnd;

    @ViewChild('heading', { static: true }) private heading!: ElementRef<HTMLElement>;
    @ViewChild('host', { static: true }) private host!: ElementRef<HTMLElement>;
    @ViewChild('serverSection', { static: true }) private serverSection!: TemplateRef<unknown>;
    @ViewChild('serverSection', { static: true, read: ViewContainerRef })
    private serverSections!: ViewContainerRef;
    @ViewChild('newerDialog') private newerDialog!: ElementRef<HTMLDialogElement>;
    @ViewChild(PutDialogComponent) private putDialog?: PutDialogComponent;

    /** The config that is open. The address can name another one before that is loaded. */
    private id = '';
    private editor?: MountedConfigBuilder;
    /**
     * The files in the editor, as of its last change. Asking it for them at any other time
     * would also take over half of a number that somebody is still typing.
     */
    private texts: ConfigFiles = NO_FILES;
    private detail: ConfigDetail | null = null;
    /** By file name. One that the editor doesn't have anymore stays, as Undo can bring it back. */
    private known = new Map<string, KnownText>();
    /** A put or a switch that was not settled when the page last asked. */
    private busy: OpenChange | null = null;
    private lastPut: PutResult | null = null;
    /** What arrived of the last version that was sent, if that was not all of it. */
    private inPart: Pick<ConfigChange, 'arrived' | 'through'> | null = null;
    /** Everything the page asks for on its own, so that leaving a config ends all of it. */
    private requests = new Subscription();
    /** The one look at the server that is planned or under way. */
    private look?: Subscription;
    /** The newer draft that the next save may take the place of. Null: none is open anymore. */
    private replaces?: number | null;

    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly configs = inject(GameConfigService);
    private readonly loader = inject(ConfigBuilderLoaderService);
    private readonly comparison = inject(ConfigComparisonService);
    private readonly zone = inject(NgZone);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);
    private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

    ngOnInit(): void {
        // The router keeps this page when only the address changes.
        this.route.paramMap
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((params) => this.open(params.get('id')!));
        this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
            // Edits are never at risk here: the other version comes in as one more step.
            if (this.editor && this.route.snapshot.paramMap.get('id') === this.id) {
                this.openEarlier();
            }
        });
    }

    ngOnDestroy(): void {
        this.leave();
    }

    hasUnsavedChanges(): boolean {
        return !!this.editor?.isDirty() || !!this.putDialog?.leavingPrompt;
    }

    leavingPrompt(): string | null {
        return this.editor?.isDirty() ? null : (this.putDialog?.leavingPrompt ?? null);
    }

    /** The route guard does not see a closed tab or a reload. */
    @HostListener('window:beforeunload', ['$event'])
    onBeforeUnload(event: BeforeUnloadEvent): void {
        if (this.hasUnsavedChanges()) event.preventDefault();
    }

    // ── Opening ──────────────────────────────────────────────────────────────

    tryAgain(): void {
        this.open(this.id);
    }

    /** After a deploy the editor's files have new names, and only a new page knows them. */
    reload(): void {
        location.reload();
    }

    private open(id: string): void {
        const { element, heading, injector } = this;
        keepFocus(element.nativeElement, () => heading.nativeElement, injector);
        this.leave();
        this.id = id;
        this.phase = 'loading';
        this.problem = '';
        this.requests.add(
            forkJoin({
                list: this.configs.list(),
                opened: this.load().pipe(
                    switchMap((detail) =>
                        this.baselineOf(detail).pipe(map((baseline) => ({ detail, baseline }))),
                    ),
                ),
                builder: this.loader.load().catch((err: unknown) => {
                    console.error('Failed to load the config editor', err);
                    return null;
                }),
            }).subscribe({
                next: ({ list, opened: { detail, baseline }, builder }) => {
                    this.show(list, detail);
                    this.shown = versionsOf(detail);
                    this.draft = detail.config.draft;
                    this.known = knownFrom(detail);
                    this.outdated = detail.outdated;
                    if (!baseline) {
                        this.phase = 'closed';
                        this.problem = obstacleOf(detail);
                        this.downloads = downloadsOf(detail);
                    } else if (!builder) {
                        this.phase = 'editor-failed';
                    } else {
                        this.phase = 'open';
                        this.mount(builder, detail, baseline);
                        this.openEarlier();
                        this.findWhatArrived();
                        if (this.isUnsettled) this.refreshLater();
                    }
                },
                error: (err: unknown) => {
                    this.phase = 'failed';
                    this.problem = gameConfigErrorOf(err).message;
                },
            }),
        );
    }

    /** What the API shows by itself, or the config after a change, as a put would write it now. */
    private load(change?: number): Observable<ConfigDetail> {
        return this.configs.get(this.id, change).pipe(map(withTodaysPasswords));
    }

    private leave(): void {
        this.requests.unsubscribe();
        this.requests = new Subscription();
        this.withEditor((editor) => editor.unmount());
        this.editor = undefined;
        this.texts = NO_FILES;
        this.crumbs = ['Game Server', 'Config Editor'];
        this.config = null;
        this.detail = null;
        this.draft = null;
        this.state = null;
        this.newer = null;
        this.known.clear();
        this.otherDraft = '';
        this.behind = [];
        this.putting = null;
        this.asking = false;
        this.askProblem = '';
        this.busy = null;
        this.lastPut = null;
        this.inPart = null;
        this.outdated = false;
        this.signedOut = false;
        this.earlierProblem = '';
        this.opened = null;
        this.replaces = undefined;
    }

    private show(list: ConfigList, detail: ConfigDetail): void {
        this.detail = detail;
        this.config = detail.config;
        this.crumbs = ['Game Server', detail.config.title];
        this.startsNext = list.start.configId === detail.config.id;
        this.canWrite = list.canWrite;
        this.busy = list.busy;
    }

    /**
     * What the review compares with: the server, or for a new config the draft it
     * began as. Null when the editor stays closed.
     */
    private baselineOf(detail: ConfigDetail): Observable<ConfigFiles | null> {
        const { config, change, files, live } = detail;
        if (obstacleOf(detail)) return of(null);
        if (live.length) return of(filesOf(live));
        return this.firstDraftOf(config.id).pipe(
            switchMap((first) =>
                first === null || first === change
                    ? of(files)
                    : this.load(first).pipe(map((draft) => draft.files)),
            ),
            map(filesOf),
        );
    }

    private firstDraftOf(
        id: string,
        before?: number,
        known: number | null = null,
    ): Observable<number | null> {
        return this.configs.history(id, before, LONGEST_HISTORY_PAGE).pipe(
            switchMap(({ changes, more }) => {
                const first = changes.filter(({ kind }) => kind === 'draft').at(-1)?.id ?? known;
                return more ? this.firstDraftOf(id, changes.at(-1)?.id, first) : of(first);
            }),
        );
    }

    private mount(
        builder: ConfigBuilderPackage,
        detail: ConfigDetail,
        baseline: ConfigFiles,
    ): void {
        const { id, title } = detail.config;
        const props: ConfigBuilderProps = {
            files: filesOf(detail.files),
            // Only the version that was opened. A save must not make the editor read its files again.
            documentKey: `${id}:${detail.change ?? 'live'}`,
            baseline,
            changesTitle: detail.live.length ? FROM_SERVER : 'Changed since the first draft',
            name: title,
            showName: false,
            finish: 'save',
            fileActions: false,
            saveTarget: {
                title: 'Save the draft',
                text: 'The draft is kept in the dashboard. The running server stays as it is until someone puts the draft on it.',
            },
            reviewActions: (element: HTMLElement) => this.drawServerSection(element),
            sharedWith: titlesOf(detail.readBy),
            replacedAtStart: REPLACED_AT_START,
            mapImage: mapPicture,
            onSave: (files) => this.zone.run(() => this.store(id, files)),
            onReveal: (mark) => this.zone.run(() => this.reveal(id, mark)),
            onChange: (state) =>
                this.zone.run(() => {
                    this.state = state;
                    this.keepTexts();
                    this.followOpened();
                }),
        };
        this.editor = this.zone.runOutsideAngular(() =>
            builder.mountConfigBuilder(this.host.nativeElement, props),
        );
        // The first `onChange` came before the page had the editor.
        this.keepTexts();
    }

    private keepTexts(): void {
        this.withEditor((editor) => (this.texts = editor.getFiles()));
    }

    /** Puts the version that the address asks for into the open editor, as one step. */
    private openEarlier(): void {
        const change = Number(this.route.snapshot.queryParamMap.get('change'));
        if (!change) return;
        this.earlierProblem = '';
        this.requests.add(
            this.load(change).subscribe({
                next: (earlier) => {
                    // Reloading the page later must not bring it back over newer edits.
                    void this.router.navigate([], {
                        relativeTo: this.route,
                        queryParams: {},
                        replaceUrl: true,
                    });
                    this.earlierProblem = isBeforeConfig(earlier)
                        ? 'This config was not on the server at that time.'
                        : textObstacleOf(earlier);
                    if (this.earlierProblem) return;
                    this.withEditor((editor) => {
                        const before = editor.getFiles();
                        editor.update({
                            sharedWith: titlesOf({ ...this.detail?.readBy, ...earlier.readBy }),
                        });
                        editor.replaceFiles(filesOf(earlier.files), {
                            undoName: `go back to ${versionFrom(earlier.at!)}`,
                        });
                        const files = editor.getFiles();
                        const isThere = !isSameText(files, before);
                        this.opened = { line: openedLineOf(earlier), files, before, isThere };
                    });
                    for (const { name, change: from } of earlier.files) {
                        // Any other file stays the one that the page got, now with another text.
                        if ((this.known.get(name)?.text ?? null) === null) {
                            this.known.set(name, { text: null, from, isInDraft: false });
                        }
                    }
                },
                error: (err: unknown) => {
                    this.earlierProblem = gameConfigErrorOf(err).message;
                },
            }),
        );
    }

    private followOpened(): void {
        const { opened, texts } = this;
        if (!opened) return;
        if (isSameText(texts, opened.before)) opened.isThere = false;
        else if (isSameText(texts, opened.files)) opened.isThere = true;
    }

    /** The editor is not Angular's, so what it does must not make Angular check the page. */
    private withEditor<T>(use: (editor: MountedConfigBuilder) => T): T | undefined {
        const { editor } = this;
        return editor && this.zone.runOutsideAngular(() => use(editor));
    }

    /** The editor leaves a place for this in its review. */
    private drawServerSection(element: HTMLElement): () => void {
        const view = this.zone.run(() =>
            this.serverSections.createEmbeddedView(this.serverSection),
        );
        element.append(...view.rootNodes);
        return () => this.zone.run(() => view.destroy());
    }

    // ── Saving ───────────────────────────────────────────────────────────────

    /** "Saved 14:02 by Nolt." */
    get savedLine(): string {
        if (this.isOnServer) return this.behind.length ? '' : 'The server has this version.';
        // Without edits there is nothing to save, whatever became of the version on the server.
        if (!this.draft) return this.state?.changedFiles.length ? 'Not saved yet.' : '';
        const { savedAt, savedBy } = this.draft;
        const when = whenOf(savedAt).replace(/^(at|on) /, '');
        const saved = withOneEnd(`Saved ${when}${savedBy ? ` by ${savedBy}` : ''}.`);
        return this.state?.isDirty ? `${saved} You have changes that are not saved.` : saved;
    }

    /** Without a draft, the editor holds what it got from the server or has put there. */
    get isOnServer(): boolean {
        const { draft, state, isCutOff, isUnsettled } = this;
        return !draft && !state?.changedFiles.length && !isCutOff && !isUnsettled;
    }

    save(): void {
        if (this.state?.isDirty) this.saveAnyway();
    }

    private saveAnyway(): void {
        if (!this.saving) void this.withEditor((editor) => editor.save());
    }

    /** Chosen in the dialog about the newer draft, which stays in the history. */
    saveOverNewer(): void {
        this.replaces = this.newer?.change ?? null;
        this.newerDialog.nativeElement.close();
        // Also without new edits, because the question can come up on the way to the server.
        this.saveAnyway();
    }

    /** What the editor calls to save. When this fails, it shows the message and keeps every edit. */
    private store(id: string, texts: ConfigFiles): Promise<SavedDraft> {
        const { draft, startedFrom, replaces: replace } = this;
        const files = this.filesToSave(texts);
        this.replaces = undefined;
        this.signedOut = false;
        this.saving = true;
        return answerOf(
            this.configs
                .saveDraft(id, {
                    basedOn: draft?.change ?? null,
                    ...(!draft && startedFrom && { startedFrom }),
                    ...(replace !== undefined && { replace }),
                    files,
                })
                .pipe(
                    map((saved) => {
                        if (id === this.id) {
                            this.draft = saved;
                            for (const { name, content: text } of files) {
                                const from = saved.change;
                                const known = this.known.get(name);
                                this.known.set(name, { ...known, text, from, isInDraft: true });
                            }
                            this.otherDraft = '';
                            this.opened = null;
                            this.refresh();
                        }
                        return { savedAt: new Date(saved.savedAt) };
                    }),
                    catchError((err: unknown) => {
                        const isOpen = id === this.id && !!this.editor;
                        const reason = this.whyNotSaved(err, isOpen);
                        return throwError(() => reason);
                    }),
                    finalize(() => (this.saving = false)),
                ),
        );
    }

    private filesToSave(texts: ConfigFiles): DraftFile[] {
        const leftAlone = this.leftAlone(texts);
        return texts.files
            .filter(({ name }) => !leftAlone.has(name))
            .map(({ name, text }) => ({
                name,
                content: text,
                from: this.known.get(name)?.from ?? null,
            }));
    }

    /**
     * The shared files that the draft doesn't hold and nobody has changed here, with their
     * texts. They stay out of the next draft too: a copy in it would take back what others
     * change in them meanwhile.
     */
    private leftAlone({ entry, files }: ConfigFiles): Map<string, string> {
        const isLeftAlone = ({ name, text }: ConfigFiles['files'][number]) => {
            const known = this.known.get(name);
            return name !== entry && known?.text === text && !known.isInDraft;
        };
        return new Map(files.filter(isLeftAlone).map(({ name, text }) => [name, text]));
    }

    /** The version that this page loaded, saved or put on the server last. */
    private get startedFrom(): number | null {
        const changes = [...this.known.values()].map(({ from }) => from ?? 0);
        return this.draft?.change ?? (Math.max(0, ...changes) || null);
    }

    /** `isOpen`: the config that was not saved is still on the screen. */
    private whyNotSaved(err: unknown, isOpen: boolean): Error {
        const { code, message, details } = gameConfigErrorOf(err);
        if (code === 'newer_draft') {
            if (isOpen) this.showNewer(details);
            // The dialog says it all. An `AbortError` keeps the editor from saying it again.
            return new DOMException(newerLineOf(details), 'AbortError');
        }
        if (err instanceof HttpErrorResponse && err.status === 401) {
            this.signedOut = true;
            return new Error(
                'You are signed out, so the draft was not saved. Your edits are still here.',
                { cause: err },
            );
        }
        return new Error(message, { cause: err });
    }

    private showNewer(draft: GameConfigErrorDetails): void {
        const { change } = draft;
        const sentence = newerLineOf(draft);
        this.newer = { change, sentence, comparing: false, differences: null, more: 0 };
        if (change && this.startedFrom) this.compareNewer(this.newer, this.startedFrom, change);
        // The dialog gives the focus to a button, so its content has to be there first.
        this.changeDetector.detectChanges();
        this.newerDialog.nativeElement.showModal();
    }

    /** Both texts come from the API: the one in this page can hold a password that was typed here. */
    private compareNewer(newer: NewerDraft, from: number, to: number): void {
        newer.comparing = true;
        const load = (change: number) => this.configs.get(this.id, change);
        this.requests.add(
            forkJoin([from, to].map(load))
                .pipe(
                    switchMap(([source, draft]) => {
                        const server = source.shows === 'draft' ? null : source;
                        return beforeAndAfter(draft, source, server, load);
                    }),
                    switchMap(([before, after]) =>
                        this.comparison.compare(filesOf(before), filesOf(after)),
                    ),
                    finalize(() => (newer.comparing = false)),
                )
                .subscribe({
                    next: (all) => {
                        newer.differences = all.slice(0, MOST_DIFFERENCES);
                        newer.more = all.length - newer.differences.length;
                    },
                    // Whoever has to choose can do so without it, and the other draft can be opened.
                    error: (err: unknown) =>
                        console.error(
                            'Failed to compare with the newer draft',
                            (err as Error).message,
                        ),
                }),
        );
    }

    private reveal(id: string, mark: string): Promise<string> {
        return answerOf(
            this.configs.reveal(id, mark).pipe(
                map(({ value }) => value),
                catchError((err: unknown) =>
                    throwError(() => new Error(gameConfigErrorOf(err).message, { cause: err })),
                ),
            ),
        );
    }

    // ── On the server ────────────────────────────────────────────────────────

    /** What is wrong with this config on the server, or an empty string. */
    get serverWarning(): string {
        const { config, inPart } = this;
        if (!config) return '';
        if (this.isCutOff) {
            return `The server has only a part of this config. ${WAIT_FOR_REPAIR}${repairOf(config)}`;
        }
        if (this.isUnsettled) {
            return 'Nobody can tell yet whether the last version arrived on the server. The dashboard keeps checking. Don’t restart the server before that is clear.';
        }
        if (config.health === 'broken') {
            const wayOut = this.canWrite ? ' You can repair it here.' : '';
            return `The text on the server is incomplete. ${WAIT_FOR_REPAIR}${wayOut}`;
        }
        if (!inPart?.arrived.length) return '';
        const wayOut = inPart.through
            ? `Put ${inPart.through.title} there again`
            : this.draft
              ? 'Put this version there again'
              : 'Go back to a complete version in the history';
        return `Only some of the files arrived on the server: ${inWords(inPart.arrived)}. ${wayOut} before the server restarts.`;
    }

    /** What this page shows an old text of, although the server has a newer one. */
    get behindLine(): string {
        const [versions, them] =
            this.behind.length > 1 ? ['newer versions', 'them'] : ['a newer version', 'it'];
        return `The server has ${versions} of ${inWords(this.behind)} than this page shows. Reload the page to see ${them}.`;
    }

    private get isCutOff(): boolean {
        return this.config?.health === 'cut_off' || this.lastPut?.outcome === 'cut_off';
    }

    /** Somebody sent a file of this config to the server, and nobody knows yet how that ended. */
    private get isUnsettled(): boolean {
        const { busy, config, lastPut } = this;
        if (lastPut?.outcome === 'unknown') return true;
        if (busy?.kind !== 'put') return false;
        // Through another config that shares a file, only the health tells.
        return busy.configId === this.id || (!!config?.onServer && config.health === 'unknown');
    }

    /** Sending the draft again repairs a file that was cut off, so that works without the editor. */
    get canRepair(): boolean {
        return this.canWrite && !!this.draft && this.config?.health === 'cut_off';
    }

    get draftLine(): string {
        if (!this.draft) return '';
        const { savedAt, savedBy } = this.draft;
        return `The draft that ${savedBy ?? 'a former member'} saved ${whenOf(savedAt)} is still here.`;
    }

    /** Why the button "Put on the server" is off, or an empty string. */
    get putObstacle(): string {
        if (!this.state) return '';
        const { changedFiles, mustFix, newMustFix } = this.state;
        const isThere = !this.draft || !!this.detail?.live.length;
        // Sending the same text again helps while the server does not have all of it.
        const isAllThere = !this.isCutOff && !this.inPart?.arrived.length;
        if (this.isUnsettled) return 'First it has to be clear whether the last version arrived.';
        if (this.isOnServer) {
            return this.behind.length
                ? 'There is nothing to put on the server.'
                : 'The server already has this version.';
        }
        if (isThere && !changedFiles.length && isAllThere) {
            return 'The server already has this version. “Delete draft” in the list of configs closes this draft.';
        }
        // A problem that the server has already must not stop a change that has nothing to do with it.
        const problems = isThere ? newMustFix : mustFix;
        if (!problems) return '';
        return `Fix ${problems === 1 ? 'the problem' : `the ${problems} problems`} first. Your edits are safe.`;
    }

    /** Only a stored draft can be sent, so unsaved edits are saved first. */
    putOnServer(): void {
        const { editor, draft } = this;
        if (this.saving || this.asking || this.putObstacle) return;
        if (draft && !editor?.isDirty()) return this.askUnlessNewer(draft);
        void this.withEditor((open) => open.save())?.then((saved) => {
            // Another config can be open by now, or none.
            if (saved && editor === this.editor && this.draft) this.askAboutPutting(this.draft);
        });
    }

    /** A save notices a newer draft of somebody else. Without one, only this question does. */
    private askUnlessNewer(draft: OpenDraft): void {
        this.asking = true;
        this.askProblem = '';
        this.requests.add(
            this.load().subscribe({
                next: ({ config }) => {
                    this.asking = false;
                    if (config.draft?.change === draft.change) this.askAboutPutting(draft);
                    else if (this.editor) this.showNewer(config.draft ?? {});
                    else {
                        this.open(this.id);
                        this.askProblem = newerLineOf(config.draft ?? {});
                    }
                },
                error: (err: unknown) => {
                    this.asking = false;
                    this.askProblem = gameConfigErrorOf(err).message;
                },
            }),
        );
    }

    private askAboutPutting({ change, savedAt }: OpenDraft): void {
        // The page looks again afterwards. In the middle of a put, it would only see half of it.
        this.look?.unsubscribe();
        this.putting = { change, label: versionFrom(savedAt) };
        // The dialog is only in the page while there is something to put on the server.
        this.changeDetector.detectChanges();
        this.putDialog?.open();
    }

    putEnded(result: PutResult): void {
        const arrived = result.files
            .filter(({ state }) => state === 'on_server')
            .map(({ name }) => name);
        this.lastPut = result;
        this.inPart = hasArrived(result) ? null : { arrived, through: null };
        for (const name of arrived) this.noteArrival(name, result.change);
        if (!hasArrived(result) || !this.editor) return;
        this.takeAsArrived(this.detail!.live);
        this.refresh();
    }

    putClosed(): void {
        this.putting = null;
        if (!this.editor) this.open(this.id);
        // The API can still be at work on a put whose answer got lost.
        else if (this.isUnsettled) this.refreshLater();
        else this.refresh();
    }

    /** The server has the text of this file that the page saved last. */
    private noteArrival(name: string, change: number | null): void {
        const known = this.known.get(name);
        if (!known) return;
        known.from = change;
        known.onServer = { text: known.text, change };
    }

    /**
     * The API closes a draft that arrived, so the next save starts a new one. `before`: what
     * the server had when the draft was sent, if the page knows it.
     */
    private takeAsArrived(before: ConfigFileText[] = []): void {
        const sent = this.draft?.change;
        this.draft = null;
        this.outdated = false;
        const changes = new Map(before.map(({ name, change }) => [name, change]));
        this.withEditor((editor) => {
            const { entry, files } = this.texts;
            const baseline = files.map(({ name, text }) => {
                const known = this.known.get(name);
                if (known?.isInDraft) {
                    const change = changes.get(name);
                    // No put from here has brought it, so the server had it already.
                    if (change && known.from === sent) this.noteArrival(name, change);
                    known.isInDraft = false;
                }
                return { name, text: known?.text ?? text };
            });
            editor.update({ baseline: { entry, files: baseline }, changesTitle: FROM_SERVER });
        });
    }

    /** Reads again what the server has. An older look would only bring old news. */
    private refresh(): void {
        this.lookOnce(
            forkJoin([this.configs.list(), this.load()]).subscribe({
                next: ([list, detail]) => this.follow(list, detail),
                // The page stays as it was. The put dialog compares the versions again.
                error: (err: unknown) => {
                    // The error itself can hold an answer that was cut off, with the text of the config.
                    console.error('Failed to look at the config again', (err as Error).message);
                    if (this.isUnsettled) this.refreshLater();
                },
            }),
        );
    }

    private refreshLater(): void {
        this.lookOnce(timer(LOOK_AGAIN_MS).subscribe(() => this.refresh()));
    }

    private lookOnce(look: Subscription): void {
        this.look?.unsubscribe();
        this.look = look;
        this.requests.add(look);
    }

    /** A version can also have been sent from the history, by somebody else or before a reload. */
    private findWhatArrived(): void {
        this.requests.add(
            this.configs.history(this.id, undefined, LONGEST_HISTORY_PAGE).subscribe({
                next: ({ changes }) => {
                    const last = changes.find(({ kind }) => kind === 'put' || kind === 'found');
                    this.inPart = last?.outcome && last.outcome !== 'done' ? last : null;
                },
                // The page is as useful without it, and the history itself says why.
                error: (err: unknown) =>
                    console.error('Failed to load the history of the config', err),
            }),
        );
    }

    private follow(list: ConfigList, detail: ConfigDetail): void {
        const { live, config } = detail;
        this.show(list, detail);
        this.findWhatArrived();
        const { lastPut } = this;
        if (lastPut?.outcome === 'cut_off') this.lastPut = null;
        if (lastPut?.outcome === 'unknown' && !list.busy) {
            this.lastPut = null;
            if (!config.draft) {
                // What the server has by now can be a change that somebody else made since.
                for (const { name } of lastPut.files) this.noteArrival(name, lastPut.change);
                this.takeAsArrived();
            }
        }
        if (this.isUnsettled) this.refreshLater();
        const isOwnDraft = config.draft?.change === this.draft?.change;
        // The API can have the draft that is being saved here before this page knows its number.
        if (!this.saving) {
            this.otherDraft = config.draft && !isOwnDraft ? newerLineOf(config.draft) : '';
        }
        if (isOwnDraft) {
            this.outdated = detail.outdated;
            for (const file of detail.files) {
                const known = this.known.get(file.name);
                if (known?.from !== detail.change) continue;
                known.isInDraft = holds(detail, file);
                // The API leaves out of a draft what the server had already. A change that came
                // after the draft can have another text.
                const isFromBefore = !!file.change && file.change < detail.change!;
                if (!known.isInDraft && isFromBefore) this.noteArrival(file.name, file.change);
            }
        }
        // What nobody can read here can't be reviewed, so it must not be replaced either.
        if (live.some(({ missing, readable }) => !missing && !readable)) return;
        this.withEditor((editor) => this.compareAgain(editor, detail));
    }

    /** The review compares with what the server has now, as far as a put would replace that. */
    private compareAgain(editor: MountedConfigBuilder, detail: ConfigDetail): void {
        const leftAlone = this.leftAlone(this.texts);
        const shown = versionsOf(detail);
        for (const name of leftAlone.keys()) shown[name] = this.shown[name] ?? shown[name];
        this.shown = shown;
        const now = detail.live.map((file) => {
            const { onServer } = this.known.get(file.name) ?? {};
            // A password that was typed here is hidden in the server's text, and would look
            // like a change that is still to be sent.
            const own = onServer?.change === file.change ? onServer.text : null;
            return { ...file, content: own ?? file.content };
        });
        const isBehind = ({ name, content }: ConfigFileText) =>
            content !== null && leftAlone.has(name) && leftAlone.get(name) !== content;
        this.behind = now.filter(isBehind).map(({ name }) => name);
        const baseline = now.map((file) => ({
            ...file,
            content: leftAlone.get(file.name) ?? file.content,
        }));
        editor.update({
            ...(baseline.length && { baseline: filesOf(baseline), changesTitle: FROM_SERVER }),
            sharedWith: titlesOf(detail.readBy),
        });
    }

    // ── When the editor stays closed ─────────────────────────────────────────

    download(file: string): void {
        const change = this.detail?.change;
        if (!change || this.downloading) return;
        this.downloading = true;
        this.downloadProblem = '';
        this.requests.add(
            this.configs.download(this.id, change, file).subscribe({
                next: (answer) => {
                    this.downloading = false;
                    saveToDisk(answer);
                },
                error: (err: unknown) => {
                    this.downloading = false;
                    this.downloadProblem = gameConfigErrorOf(err).message;
                },
            }),
        );
    }
}

/** What the other configs that read each shared file are called. */
function titlesOf(readBy: ConfigDetail['readBy']): Record<string, string[]> {
    return Object.fromEntries(
        Object.entries(readBy).map(([file, configs]) => [file, configs.map(({ title }) => title)]),
    );
}

/** A file that is missing stays out, and the editor says so where it is imported. */
function filesOf(files: ConfigFileText[]): ConfigFiles {
    return {
        entry: files[0].name,
        files: files.flatMap(({ name, content }) =>
            content === null ? [] : [{ name, text: content }],
        ),
    };
}

function knownFrom(detail: ConfigDetail): Map<string, KnownText> {
    return new Map(
        detail.files.map((file) => [
            file.name,
            { text: file.content, from: file.change, isInDraft: holds(detail, file) },
        ]),
    );
}

function isSameText({ files }: ConfigFiles, other: ConfigFiles): boolean {
    return (
        files.length === other.files.length &&
        files.every(({ name, text }, at) => {
            const file = other.files[at];
            return name === file.name && text === file.text;
        })
    );
}

/** Why these files can't be edited, or an empty string. */
function textObstacleOf({ config, files }: ConfigDetail): string {
    if (!files.length || files[0].missing) return `${config.file} is not on the server.`;
    const unreadable = files.find(({ readable, missing }) => !readable && !missing);
    return unreadable
        ? `${unreadable.name} has characters that the editor can’t read, so this can’t be edited here.`
        : '';
}

function obstacleOf(detail: ConfigDetail): string {
    return detail.config.health === 'cut_off'
        ? `The server has only a part of this config, so it can’t be edited here. ${WAIT_FOR_REPAIR}${repairOf(detail.config)}`
        : // The review compares with the live text, so that has to be readable too.
          textObstacleOf({ ...detail, files: [...detail.files, ...detail.live] });
}

function downloadsOf({ change, files }: ConfigDetail): string[] {
    return change === null ? [] : files.filter(({ missing }) => !missing).map(({ name }) => name);
}

function openedLineOf({ shows, at, by }: ConfigDetail): string {
    let version = versionFrom(at!);
    if (shows === 'draft') {
        version = `the draft that ${by ?? 'a former member'} saved ${whenOf(at!)}`;
    } else if (by) {
        version = `the version that ${by} put on the server ${whenOf(at!)}`;
    }
    return `You opened ${version}. Nothing is saved until you save the draft.`;
}

function newerLineOf({ savedAt, savedBy }: GameConfigErrorDetails): string {
    return savedAt
        ? `${savedBy ?? 'Somebody'} saved a newer draft ${whenOf(savedAt)}.`
        : 'The draft you started from is not open anymore.';
}

function hasArrived({ outcome }: PutResult): boolean {
    return outcome === 'done' || outcome === 'nothing_to_do';
}

/** The editor takes promises. `firstValueFrom` would become part of the first load of the app. */
function answerOf<T>(request: Observable<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.subscribe({ next: resolve, error: reject });
    });
}
