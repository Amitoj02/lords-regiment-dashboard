import {
    ChangeDetectionStrategy,
    Component,
    EnvironmentProviders,
    NgZone,
    Provider,
    provideZoneChangeDetection,
    signal,
} from '@angular/core';
import { ComponentFixtureAutoDetect, TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import {
    HttpErrorResponse,
    provideHttpClient,
    withInterceptors,
    withXhr,
} from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type {
    ConfigBuilderProps,
    ConfigFiles,
    EditorState,
    MountedConfigBuilder,
} from 'holdfast-config-builder/standalone';
import { jwtInterceptor } from '../../../../core/interceptors/jwt.interceptor';
import {
    ConfigChange,
    ConfigDetail,
    ConfigFileText,
    ConfigList,
    ConfigSummary,
    DraftToSave,
    PutPlan,
    PutResult,
} from '../../../../core/models/game-config.model';
import { AuthService } from '../../../../core/services/auth.service';
import { asksBeforeReload, sendClose } from '../../../../shared/testing/browser-events';
import { UNSAVED_CHANGES_PROMPT } from '../../settings/unsaved-changes.guard';
import { ConfigBuilderLoaderService } from '../config-builder-loader.service';
import { ConfigEditorModule } from '../config-editor.module';
import { EditorPageComponent } from './editor-page.component';

const API = '/api/game-server/configs';
const PAGE = '/app/game-server/configs';
const YEAR = new Date().getFullYear();
const TODAY = new Date().toLocaleDateString('sv-SE');
/** Never the day of the test, so that the page has to name it. */
const ANOTHER_DAY = `${YEAR}-01-01T21:05:00`;

@Component({
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
class ElsewhereComponent {}

/** Does what the page can see of the real editor, and nothing on its own. */
class StandInEditor implements MountedConfigBuilder {
    static current: StandInEditor;
    static mounted = 0;

    files: ConfigFiles;
    /** What stands in a box that writes it when it is left, or when the page asks for the files. */
    typing = '';
    readonly mountedInAngular = NgZone.isInAngularZone();
    unmounted = false;
    /** The message that the editor shows after a save that failed. */
    saveError = '';
    readonly steps: string[] = [];
    readonly updates: Partial<ConfigBuilderProps>[] = [];
    private kept: ConfigFiles;
    private readonly before: ConfigFiles[] = [];
    private readonly undone: ConfigFiles[] = [];
    private readonly review = document.createElement('div');
    private closeReview?: void | (() => void);
    private isTelling = false;

    constructor(
        private readonly element: Element,
        public props: ConfigBuilderProps,
    ) {
        this.files = this.kept = props.files!;
        StandInEditor.current = this;
        StandInEditor.mounted++;
        this.tell();
    }

    /** What an officer does: puts another text into the main file, or into a shared one. */
    type(text: string, state: Partial<EditorState> = {}, name = this.files.entry): void {
        const files = this.files.files.map((file) =>
            file.name === name ? { ...file, text } : file,
        );
        this.before.push(this.files);
        this.files = { ...this.files, files };
        this.tell(state);
    }

    tell(state: Partial<EditorState> = {}): void {
        if (this.unmounted) return;
        const changedFiles = this.files.files
            .filter(({ name, text }) => {
                const there = this.props.baseline?.files.find((file) => file.name === name);
                return there?.text !== text;
            })
            .map(({ name }) => name);
        const now = {
            name: this.props.name ?? '',
            isDirty: this.isDirty(),
            changes: changedFiles.length,
            mustFix: 0,
            newMustFix: 0,
            worthALook: 0,
            changedFiles,
            ...state,
        };
        this.isTelling = true;
        this.props.onChange?.(now);
        this.isTelling = false;
    }

    isDirty(): boolean {
        return this.files !== this.kept || !!this.typing;
    }

    getFiles(): ConfigFiles {
        const { typing } = this;
        if (typing && !this.isTelling) {
            this.typing = '';
            this.type(typing);
        }
        return this.files;
    }

    getBaseline(): ConfigFiles {
        return this.props.baseline ?? this.files;
    }

    replaceFiles(files: ConfigFiles, { undoName }: { undoName: string }): void {
        this.before.push(this.files);
        this.steps.push(undoName);
        this.files = files;
        this.tell();
    }

    undo(): void {
        this.undone.push(this.files);
        this.files = this.before.pop()!;
        this.tell();
    }

    redo(): void {
        this.before.push(this.files);
        this.files = this.undone.pop()!;
        this.tell();
    }

    async save(): Promise<boolean> {
        const files = this.getFiles();
        try {
            await this.props.onSave!(files);
            this.kept = files;
            this.saveError = '';
            return true;
        } catch (error) {
            const { name, message } = error as Error;
            this.saveError = name === 'AbortError' ? '' : message;
            return false;
        } finally {
            this.tell();
        }
    }

    openReview(): void {
        this.element.append(this.review);
        const draw = this.props.reviewActions as (element: HTMLElement) => void | (() => void);
        this.closeReview = draw(this.review);
    }

    update(props: Partial<ConfigBuilderProps>): void {
        this.updates.push(props);
        this.props = { ...this.props, ...props };
        this.tell();
    }

    unmount(): void {
        this.unmounted = true;
        this.closeReview?.();
        this.review.remove();
    }
}

function summary(overrides: Partial<ConfigSummary> = {}): ConfigSummary {
    return {
        id: 'main',
        title: 'Main',
        file: 'config-main.txt',
        archived: false,
        onServer: true,
        health: 'ok',
        missingFiles: [],
        changedAt: ANOTHER_DAY,
        changedBy: 'Nolt',
        changedOutside: false,
        firstSeen: false,
        draft: null,
        works: null,
        ...overrides,
    };
}

function list(overrides: Partial<ConfigList> = {}): ConfigList {
    return {
        configs: [summary()],
        start: { file: 'config-main.txt', configId: 'main', editable: true },
        canWrite: true,
        seenAt: null,
        serverProblem: null,
        busy: null,
        ...overrides,
    };
}

function file(content: string | null, overrides: Partial<ConfigFileText> = {}): ConfigFileText {
    return {
        name: 'config-main.txt',
        version: 'v1',
        change: 40,
        content,
        missing: false,
        readable: true,
        ...overrides,
    };
}

const SHARED = file('shared text', { name: 'global-settings.txt' });

/** The live config, which holds the text "live". */
function live(overrides: Partial<ConfigDetail> = {}): ConfigDetail {
    return {
        config: summary(),
        shows: 'live',
        change: 40,
        at: ANOTHER_DAY,
        by: 'Nolt',
        files: [file('live'), SHARED],
        live: [file('live'), SHARED],
        readBy: { 'global-settings.txt': [{ id: 'training', title: 'Training' }] },
        outdated: false,
        ...overrides,
    };
}

/** Somebody has switched to another config. */
const ANOTHER_START: ConfigList['start'] = {
    file: 'config-training.txt',
    configId: 'training',
    editable: true,
};

const DRAFT = { change: 50, savedAt: `${TODAY}T14:02:00`, savedBy: 'Nolt' };

/** The same config with an open draft, which holds the text "draft" and leaves the shared file alone. */
function draft(overrides: Partial<ConfigDetail> = {}): ConfigDetail {
    const detail = live({
        config: summary({ draft: DRAFT }),
        shows: 'draft',
        change: 50,
        at: DRAFT.savedAt,
        files: [file('draft'), SHARED],
        ...overrides,
    });
    const [main, ...shared] = detail.files;
    return { ...detail, files: [{ ...main, change: detail.change }, ...shared] };
}

function texts(main: string, shared = 'shared text'): ConfigFiles {
    return {
        entry: 'config-main.txt',
        files: [
            { name: 'config-main.txt', text: main },
            { name: 'global-settings.txt', text: shared },
        ],
    };
}

function plan(overrides: Partial<PutPlan> = {}): PutPlan {
    return {
        files: [
            {
                name: 'config-main.txt',
                linesChanged: 1,
                isNew: false,
                readBy: [],
                changedElsewhereSince: false,
            },
        ],
        secrets: [],
        secretsToChoose: [],
        warnings: [],
        isStartConfig: true,
        problems: [],
        expects: { 'config-main.txt': 'v1' },
        ...overrides,
    };
}

describe('EditorPageComponent', () => {
    let harness: RouterTestingHarness;
    let http: HttpTestingController;
    let auth: { handleUnauthorized: jasmine.Spy };
    let ask: jasmine.Spy;
    let load: () => Promise<unknown>;
    let describeChanges: jasmine.Spy;
    /** What the history has when the page asks what arrived last. */
    let history: ConfigChange[];
    /** What the API said last about the config. */
    let last: ConfigDetail;

    const editor = () => StandInEditor.current;

    beforeEach(() => {
        StandInEditor.mounted = 0;
        history = [];
        ask = spyOn(window, 'confirm').and.returnValue(true);
        describeChanges = jasmine.createSpy('describeChanges').and.returnValue([]);
        load = () =>
            Promise.resolve({
                mountConfigBuilder: (element: Element, props: ConfigBuilderProps) =>
                    new StandInEditor(element, props),
            });
    });

    /** Opens the page and waits until it has asked for everything it needs. */
    async function visit(
        address = 'main',
        providers: (Provider | EnvironmentProviders)[] = [],
    ): Promise<void> {
        auth = { handleUnauthorized: jasmine.createSpy() };
        TestBed.configureTestingModule({
            declarations: [ElsewhereComponent],
            providers: [
                provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])),
                provideHttpClientTesting(),
                provideRouter([
                    { path: 'app/game-server/configs', loadChildren: () => ConfigEditorModule },
                    { path: '**', component: ElsewhereComponent },
                ]),
                {
                    provide: AuthService,
                    useValue: {
                        ...auth,
                        currentUser: signal(null),
                        getToken: () => 'token',
                        isAdmin: () => false,
                        hasCapability: () => true,
                        myProfilePath: () => '/roster',
                    },
                },
                {
                    provide: ConfigBuilderLoaderService,
                    useValue: {
                        load: () => load(),
                        loadCore: () => Promise.resolve({ describeChanges }),
                    },
                },
                ...providers,
            ],
        });
        http = TestBed.inject(HttpTestingController);
        harness = await RouterTestingHarness.create(`${PAGE}/${address}`);
    }

    /** Opens the page on what the API answers. */
    async function openOn(
        detail: ConfigDetail,
        configs: Partial<ConfigList> = {},
        address?: string,
    ): Promise<void> {
        await visit(address);
        last = detail;
        await answer(`${API}/${detail.config.id}`, detail);
        await answer(API, list(configs));
    }

    /** The page asks for this after a save, after a put that arrived and when that dialog is closed. */
    async function lookAgain(
        detail: ConfigDetail,
        configs: Partial<ConfigList> = {},
    ): Promise<void> {
        last = detail;
        await answer(API, list(configs));
        await answer(`${API}/main`, detail);
    }

    /** Opens a config that was never on the server, on the draft that it began as. */
    async function openNew(overrides: Partial<ConfigDetail> = {}): Promise<void> {
        await openOn(draft({ live: [], ...overrides }));
        await answer(`${API}/main/history?limit=100`, {
            changes: [{ id: 50, kind: 'draft' }],
            more: false,
        });
    }

    async function settle(): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve));
        answerHistory();
        harness.detectChanges();
        TestBed.tick();
    }

    /** The page asks for it by itself, after it has opened the editor and with every look. */
    function answerHistory(): void {
        if (!StandInEditor.mounted) return;
        for (const request of http.match(({ url }) => url.endsWith('/history'))) {
            request.flush({ changes: history, more: false });
        }
    }

    function sent(overrides: Partial<ConfigChange> = {}): ConfigChange {
        return {
            id: 60,
            kind: 'put',
            at: ANOTHER_DAY,
            by: 'Nolt',
            files: ['config-main.txt', 'global-settings.txt'],
            arrived: ['global-settings.txt'],
            outcome: 'not_written',
            isLive: false,
            isWorking: false,
            isOpenDraft: false,
            source: 50,
            sourceKind: 'draft',
            through: null,
            start: null,
            ...overrides,
        };
    }

    async function answer(url: string, body: object): Promise<TestRequest> {
        const request = http.expectOne(url);
        request.flush(body);
        await settle();
        return request;
    }

    async function refuse(url: string, status: number, body: object): Promise<void> {
        http.expectOne(url).flush(body, { status, statusText: 'Refused' });
        await settle();
    }

    function page(): HTMLElement {
        return harness.routeNativeElement!;
    }

    function text(element: Element | null = page()): string {
        return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    function component(): EditorPageComponent {
        return harness.routeDebugElement!.componentInstance as EditorPageComponent;
    }

    function control(label: string): HTMLButtonElement | HTMLAnchorElement | undefined {
        return [...page().querySelectorAll<HTMLButtonElement>('button, a')].find(
            (element) => text(element) === label,
        );
    }

    function isOff(label: string): boolean {
        const button = control(label);
        if (!(button instanceof HTMLButtonElement)) throw new Error(`There is no "${label}"`);
        return button.disabled || button.ariaDisabled === 'true';
    }

    async function press(label: string): Promise<void> {
        const target = control(label);
        if (!target || isOff(label)) throw new Error(`"${label}" cannot be pressed`);
        target.click();
        await settle();
    }

    async function type(main: string, state?: Partial<EditorState>): Promise<void> {
        editor().type(main, state);
        await settle();
    }

    async function review(): Promise<string> {
        editor().openReview();
        await settle();
        return text(page().querySelector('.ce-server'));
    }

    /** Stores what was sent, without the look at the server after it. */
    async function store(change: number): Promise<DraftToSave> {
        const draft = { change, savedAt: `${TODAY}T15:30:00`, savedBy: 'Nolt' };
        const { request } = await answer(`${API}/main/draft`, draft);
        const { files }: DraftToSave = request.body;
        last = {
            ...last,
            config: { ...last.config, draft },
            shows: 'draft',
            change,
            files: last.files.map((shown) => {
                const file = files.find(({ name }) => name === shown.name);
                const there = last.live.find(({ name }) => name === shown.name);
                return file ? { ...shown, content: file.content, change } : (there ?? shown);
            }),
        };
        return request.body;
    }

    async function saved(
        change: number,
        look: Partial<ConfigDetail> = {},
        configs?: Partial<ConfigList>,
    ): Promise<DraftToSave> {
        const body = await store(change);
        await lookAgain({ ...last, ...look }, configs);
        return body;
    }

    /** On the way to the server there is no look before the dialog has ended. */
    async function savedToPut(change: number): Promise<void> {
        await store(change);
        const look = [...http.match(API), ...http.match(`${API}/main`)];
        expect(look.every(({ cancelled }) => cancelled)).toBeTrue();
    }

    /** Presses the button and says which files that sends. */
    async function save(change: number): Promise<DraftToSave['files']> {
        await press('Save draft');
        return (await saved(change)).files;
    }

    const main = (content: string, from: number | null) => ({
        name: 'config-main.txt',
        content,
        from,
    });
    const shared = (content: string, from: number | null) => ({
        ...main(content, from),
        name: 'global-settings.txt',
    });

    /** Stops a save because of this draft. The page then goes on to look for the differences. */
    async function stopSave(details: object = NEWER): Promise<void> {
        await refuse(`${API}/main/draft`, 409, {
            message: 'There is a newer draft.',
            code: 'newer_draft',
            details,
        });
    }

    async function refuseAsNewer(details?: object): Promise<void> {
        await stopSave(details);
        await answerVersions();
    }

    /** What the page asks for to compare a newer draft with the version it started from. */
    function versionsAskedFor(): TestRequest[] {
        return http.match(({ url, params }) => url === `${API}/main` && params.has('change'));
    }

    async function answerVersions(): Promise<number[]> {
        const asked = versionsAskedFor().map((request) => {
            const change = Number(request.request.params.get('change'));
            request.flush(draft({ change, files: [file(`text ${change}`), SHARED] }));
            return change;
        });
        await settle();
        return asked;
    }

    const NEWER = { change: 57, savedAt: `${TODAY}T18:40:00`, savedBy: 'Reed' };

    function newerDialog(): HTMLDialogElement {
        return [...page().querySelectorAll('dialog')].find((dialog) =>
            dialog.getAttribute('aria-labelledby')?.startsWith('ce-newer'),
        )!;
    }

    function putDialog(): HTMLDialogElement | null {
        return page().querySelector('app-config-put-dialog dialog');
    }

    const PREVIEW = `${API}/main/put/preview`;
    const PUT = `${API}/main/put`;

    function result(
        outcome: PutResult['outcome'],
        files: PutResult['files'] = outcome === 'done'
            ? [{ name: 'config-main.txt', state: 'on_server' }]
            : [],
    ): PutResult {
        return { outcome, change: 60, files };
    }

    /** Presses the button in the dialog and waits for the end. */
    async function put(outcome: PutResult['outcome'], files?: PutResult['files']): Promise<void> {
        await putAndEnd(result(outcome, files));
    }

    async function putAndEnd(ending: PutResult): Promise<void> {
        putDialog()!.querySelector<HTMLButtonElement>('.btn-primary')!.click();
        await answer(PUT, ending);
        // The dialog asks this to know whether a restart brings something.
        for (const status of http.match('/api/game-server')) status.flush({ config: null });
        await settle();
    }

    async function closeDialog(): Promise<void> {
        const dialog = putDialog()!;
        [...dialog.querySelectorAll('button')]
            .find((button) => /Close|Cancel/.test(text(button)))!
            .click();
        sendClose(dialog);
        await settle();
    }

    afterEach(() => http.verify());

    // ── What the editor gets ─────────────────────────────────────────────────

    describe('opening a config', () => {
        it('edits the draft and compares it with the server', async () => {
            await openOn(draft());
            expect(editor().props.files).toEqual(texts('draft'));
            expect(editor().props.baseline).toEqual(texts('live'));
        });

        it('edits the text of the server when there is no draft', async () => {
            await openOn(live());
            expect(editor().props.files).toEqual(texts('live'));
            expect(editor().props.baseline).toEqual(texts('live'));
        });

        it('compares a new config with the draft it began as', async () => {
            await visit();
            await answer(`${API}/main`, draft({ live: [] }));
            await answer(API, list());
            const entry = (id: number, kind: ConfigChange['kind']) => ({ id, kind });
            await answer(`${API}/main/history?limit=100`, {
                changes: [entry(50, 'draft'), entry(44, 'draft')],
                more: true,
            });
            await answer(`${API}/main/history?before=44&limit=100`, {
                changes: [entry(41, 'draft'), entry(40, 'found')],
                more: false,
            });
            await answer(`${API}/main?change=41`, draft({ files: [file('first'), SHARED] }));
            expect(editor().props.files).toEqual(texts('draft'));
            expect(editor().props.baseline).toEqual(texts('first'));
        });

        it('compares a first draft with itself', async () => {
            await visit();
            await answer(`${API}/main`, draft({ live: [] }));
            await answer(API, list());
            await answer(`${API}/main/history?limit=100`, {
                changes: [{ id: 50, kind: 'draft' }],
                more: false,
            });
            expect(editor().props.baseline).toEqual(texts('draft'));
        });

        it('says in the review what the version on the screen is compared with', async () => {
            for (const detail of [live(), draft()]) {
                await openOn(detail);
                expect(editor().props.changesTitle).toBe('Different from the server');
                TestBed.resetTestingModule();
            }
        });

        it('says that it compares a new config with its first draft', async () => {
            await openNew();
            expect(editor().props.changesTitle).toBe('Changed since the first draft');
        });

        it('lets the page do the saving, naming and opening', async () => {
            await openOn(draft());
            const { finish, showName, fileActions, documentKey, saveTarget } = editor().props;
            expect({ finish, showName, fileActions }).toEqual({
                finish: 'save',
                showName: false,
                fileActions: false,
            });
            expect(documentKey).toBe('main:50');
            expect(saveTarget).toEqual({
                title: 'Save the draft',
                text: 'The draft is kept in the dashboard. The running server stays as it is until someone puts the draft on it.',
            });
        });

        it('names the other configs that read a shared file', async () => {
            await openOn(live());
            expect(editor().props.sharedWith).toEqual({ 'global-settings.txt': ['Training'] });
        });

        it('marks what the host replaces, also in a config that nobody has switched to yet', async () => {
            for (const configId of ['main', 'training']) {
                await openOn(live(), {
                    start: { file: `config-${configId}.txt`, configId, editable: true },
                });
                expect(editor().props.replacedAtStart).toEqual([
                    'maximum_players',
                    'server_port',
                    'steam_communications_port',
                    'steam_query_port',
                ]);
                TestBed.resetTestingModule();
            }
        });

        it('leaves out a shared file that is missing, so the editor can say so', async () => {
            await openOn(
                live({ files: [file('live'), file(null, { name: 'gone.txt', missing: true })] }),
            );
            expect(editor().props.files?.files.map(({ name }) => name)).toEqual([
                'config-main.txt',
            ]);
        });

        it('has pictures for the maps', async () => {
            await openOn(live());
            expect(editor().props.mapImage?.('FortWinston', 'small')).toBe(
                '/assets/images/maps/sm/FortWinston.jpg',
            );
        });
    });

    describe('the header', () => {
        it('says who saved the draft and when', async () => {
            await openOn(draft());
            expect(text()).toContain('Saved 14:02 by Nolt. The running server is not affected.');
        });

        it('names the day when that was not today', async () => {
            await openOn(
                draft({
                    config: summary({ draft: { ...DRAFT, savedAt: `${YEAR - 1}-06-05T09:00:00` } }),
                }),
            );
            expect(text()).toContain(`Saved 5 June ${YEAR - 1}, 09:00 by Nolt.`);
        });

        it('ends that sentence once, also when a name brings a period of its own', async () => {
            const savedBy = 'Nolt Jr.';
            await openOn(draft({ config: summary({ draft: { ...DRAFT, savedBy } }) }));
            await type('edited');
            expect(text()).toContain('Saved 14:02 by Nolt Jr. You have changes');
        });

        it('says so when there is no draft', async () => {
            await openOn(live());
            expect(text()).toContain('The server has this version. Save draft');
            await type('edited');
            expect(text()).toContain('Not saved yet. The running server is not affected.');
        });

        it('does not call edits saved that came after the draft', async () => {
            await openOn(draft());
            expect(text()).not.toContain('You have changes that are not saved.');
            await type('edited');
            expect(text()).toContain('Saved 14:02 by Nolt. You have changes that are not saved.');
        });

        it('marks the config that the server starts with', async () => {
            await openOn(live());
            expect(text(page().querySelector('h1'))).toBe('Main Starts next');
        });

        it('writes that mark in the letters of every other mark', async () => {
            await openOn(live());
            const mark = page().querySelector('h1 .badge')!;
            expect(getComputedStyle(mark).fontFamily).toBe(
                getComputedStyle(document.body).fontFamily,
            );
        });

        it('does not mark any other', async () => {
            await openOn(live(), { start: { file: null, configId: null, editable: false } });
            expect(text(page().querySelector('h1'))).toBe('Main');
        });

        it('leads back to the Game Server page and to the history', async () => {
            await openOn(live());
            expect(control('‹ Game Server')?.getAttribute('href')).toBe('/app/game-server');
            expect(control('History')?.getAttribute('href')).toBe(`${PAGE}/main/history`);
        });
    });

    it('leaves the editor all of the room below the header and its messages', async () => {
        await openOn(draft({ outdated: true }));
        // In the app, the window decides.
        (harness.fixture.nativeElement as HTMLElement).style.height = '700px';
        const box = (selector: string) =>
            [...page().querySelectorAll(selector)].at(-1)!.getBoundingClientRect();
        const { top, bottom, width } = box('.ce-editor');
        expect(top).toBe(box('.ce-head, .ce-line').bottom);
        expect(bottom).toBe(box('.appscroll').bottom);
        expect(width).toBe(box('.appmain').width);
    });

    // ── Saving ───────────────────────────────────────────────────────────────

    describe('saving', () => {
        it('has nothing to save before the first edit', async () => {
            await openOn(live());
            expect(isOff('Save draft')).toBeTrue();
        });

        it('sends exactly what the editor holds, and which draft it follows', async () => {
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            expect(await saved(51)).toEqual({ basedOn: 50, files: [main('edited', 50)] });
            expect(text()).toContain('Saved 15:30 by Nolt.');
            expect(isOff('Save draft')).toBeTrue();
        });

        describe('a file that other configs read too', () => {
            const held = { ...SHARED, content: 'shared, by Reed', change: 50 };

            it('is left out until it is changed here, or a put would take back what others change in it', async () => {
                for (const detail of [live(), draft()]) {
                    await openOn(detail);
                    await type('edited');
                    expect(await save(51)).toEqual([main('edited', detail.change)]);
                    await type('and again');
                    expect(await save(52)).toEqual([main('and again', 51)]);
                    TestBed.resetTestingModule();
                }
            });

            it('is sent from its first change here on, with the text of the server that it was made from', async () => {
                await openOn(draft({ files: [file('draft'), { ...SHARED, change: 45 }] }));
                editor().type('shared, edited', {}, 'global-settings.txt');
                await settle();
                expect(await save(51)).toEqual([main('draft', 50), shared('shared, edited', 45)]);
                await type('edited');
                expect(await save(52)).toEqual([main('edited', 51), shared('shared, edited', 51)]);
            });

            it('stays in the draft that holds it, also when only another file is changed', async () => {
                await openOn(draft({ files: [file('draft'), held] }));
                await type('edited');
                expect(await save(51)).toEqual([main('edited', 50), shared('shared, by Reed', 50)]);
            });

            it('is no part of the draft anymore once it says the same as the server again', async () => {
                await openOn(draft({ files: [file('draft'), held] }));
                editor().type('shared text', {}, 'global-settings.txt');
                await settle();
                await press('Save draft');
                const files = [file('draft', { change: 51 }), SHARED];
                expect((await saved(51, { files })).files).toEqual([
                    main('draft', 50),
                    shared('shared text', 50),
                ]);
                await type('edited');
                expect(await save(52)).toEqual([main('edited', 51)]);
            });

            it('is sent again when Undo brings it back into the config', async () => {
                await openOn(draft({ files: [file('draft'), held] }), {}, 'main?change=12');
                await answer(`${API}/main?change=12`, live({ files: [file('old')] }));
                expect(await save(51)).toEqual([main('old', 50)]);
                editor().undo();
                await settle();
                expect(await save(52)).toEqual([main('draft', 51), shared('shared, by Reed', 50)]);
            });
        });

        it('leaves alone what somebody types while the page looks at the server again', async () => {
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            await store(51);
            editor().typing = 'half';
            await lookAgain(last);
            expect(editor().files).toEqual(texts('edited'));
            expect(component().hasUnsavedChanges()).toBeTrue();
        });

        it('starts a first draft without one to follow, and says what it was made from', async () => {
            await openOn(live());
            await type('edited');
            await press('Save draft');
            expect(await saved(51)).toEqual(
                jasmine.objectContaining({ basedOn: null, startedFrom: 40 }),
            );
            await type('more');
            await press('Save draft');
            const next = await saved(52);
            expect(next).toEqual(jasmine.objectContaining({ basedOn: 51 }));
            expect(next).not.toEqual(jasmine.objectContaining({ startedFrom: jasmine.anything() }));
        });

        it('follows its own draft with the next save, and never reloads the editor', async () => {
            await openOn(draft());
            await type('one');
            await press('Save draft');
            await saved(51);
            await type('two');
            await press('Save draft');
            expect(await saved(52)).toEqual(jasmine.objectContaining({ basedOn: 51 }));
            expect(StandInEditor.mounted).toBe(1);
            // The look at the server after each save only changes what the review compares with.
            expect(editor().updates.flatMap((props) => Object.keys(props))).not.toContain('files');
            expect(editor().props.documentKey).toBe('main:50');
        });

        it('tells the editor when it was saved', async () => {
            await openOn(draft());
            const answered = editor().props.onSave!(texts('edited'));
            await saved(51);
            expect(await answered).toEqual({ savedAt: new Date(`${TODAY}T15:30:00`) });
        });

        it('takes one save at a time', async () => {
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            control('Save draft')!.click();
            expect(http.match(`${API}/main/draft`).length).toBe(1);
        });

        it('keeps the focus on the button, so that a dialog can give it back', async () => {
            await openOn(draft());
            await type('edited');
            control('Save draft')!.focus();
            await press('Save draft');
            await refuseAsNewer();
            await press('Keep editing');
            expect(document.activeElement).toBe(control('Save draft')!);
            await press('Save draft');
            await saved(51);
            expect(isOff('Save draft')).toBeTrue();
            expect(document.activeElement).toBe(control('Save draft')!);
        });

        describe('looks at the server afterwards', () => {
            const OUTDATED = 'The server’s version changed after this draft was started.';
            const newer = (change: number) =>
                draft({ config: summary({ draft: { ...DRAFT, change } }), change });

            it('and says what others have done there, until that is settled', async () => {
                await openOn(draft());
                await review();
                expect(text()).toContain('Main Starts next');
                await type('edited');
                await press('Save draft');
                await saved(51, { outdated: true }, { start: ANOTHER_START });
                expect(text()).toContain(OUTDATED);
                expect(text()).not.toContain('Starts next');
                expect(text()).toContain('Used when someone switches to Main.');
                await type('edited again');
                await press('Save draft');
                await saved(52, { outdated: false });
                expect(text()).not.toContain(OUTDATED);
                expect(text()).toContain('Main Starts next');
            });

            it('and names a draft that somebody saved right after it', async () => {
                await openOn(draft());
                await type('edited');
                await press('Save draft');
                await store(51);
                const config = summary({ draft: NEWER });
                await lookAgain(draft({ config, change: 57, outdated: true }));
                expect(text()).toContain('Reed saved a newer draft at 18:40.');
                // That is said of the other draft, which this page doesn’t show.
                expect(text()).not.toContain(OUTDATED);
            });

            it('and forgets an older look, which knows another draft', async () => {
                await openOn(draft());
                await type('one');
                await press('Save draft');
                await store(51);
                const [older] = [http.expectOne(`${API}/main`), http.expectOne(API)];
                await type('two');
                await press('Save draft');
                await saved(52);
                expect(older.cancelled).toBeTrue();
                expect(text()).not.toContain('newer draft');
            });

            it('and does not take a draft that is still being saved here for one of somebody else', async () => {
                await openOn(draft());
                await type('one');
                await press('Save draft');
                await store(51);
                await type('two');
                await press('Save draft');
                await lookAgain(newer(52));
                expect(text()).not.toContain('newer draft');
                await saved(52);
                expect(text()).not.toContain('newer draft');
            });
        });

        it('keeps the edits and says why when it fails', async () => {
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            await refuse(`${API}/main/draft`, 400, {
                message: 'A hidden password can’t be moved into another line.',
            });
            expect(editor().saveError).toBe('A hidden password can’t be moved into another line.');
            expect(editor().getFiles()).toEqual(texts('edited'));
            expect(component().hasUnsavedChanges()).toBeTrue();
            expect(isOff('Save draft')).toBeFalse();
        });

        it('keeps the edits when the connection is gone, and saves them later', async () => {
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            http.expectOne(`${API}/main/draft`).error(new ProgressEvent('error'));
            await settle();
            expect(editor().saveError).toContain('Check your connection');
            await press('Save draft');
            expect(await saved(51)).toEqual(jasmine.objectContaining({ basedOn: 50 }));
        });

        it('keeps the edits when the sign-in has expired, and says how to go on', async () => {
            ask.and.returnValue(false);
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            await refuse(`${API}/main/draft`, 401, { message: 'Unauthorized' });
            expect(ask).toHaveBeenCalledOnceWith(UNSAVED_CHANGES_PROMPT);
            expect(TestBed.inject(Router).url).toBe(`${PAGE}/main`);
            expect(editor().getFiles()).toEqual(texts('edited'));
            expect(editor().saveError).toContain('You are signed out');
            expect(text()).toContain('You are signed out. Your edits are still here.');
            const signIn = control('Sign in in a new tab');
            expect(signIn?.getAttribute('href')).toBe('/login');
            expect(signIn?.getAttribute('target')).toBe('_blank');

            await press('Save draft');
            await saved(51);
            expect(text()).not.toContain('You are signed out');
        });
    });

    describe('a newer draft by somebody else', () => {
        beforeEach(async () => {
            await openOn(draft());
            await type('mine');
            await press('Save draft');
            await refuseAsNewer();
        });

        it('is named, and the edits stay', () => {
            expect(newerDialog().open).toBeTrue();
            expect(text(newerDialog())).toContain(
                'Reed saved a newer draft at 18:40. Your edits are still here. If you save yours over it, the other draft stays in the history.',
            );
            expect(editor().getFiles()).toEqual(texts('mine'));
        });

        it('is no error for the editor, or it would say all of that a second time', async () => {
            expect(editor().saveError).toBe('');
            await press('Keep editing');
            const reason = editor().props.onSave!(texts('mine')).catch((err: unknown) => err);
            await refuseAsNewer();
            expect(await reason).toBeInstanceOf(DOMException);
            expect(await reason).toEqual(jasmine.objectContaining({ name: 'AbortError' }));
            expect(newerDialog().open).toBeTrue();
        });

        it('can be looked at in a new tab, away from the edits', () => {
            const link = control('Look at it');
            expect(link?.getAttribute('href')).toBe(`${PAGE}/main`);
            expect(link?.getAttribute('target')).toBe('_blank');
        });

        describe('and what is different in it', () => {
            const differences = (count: number) =>
                Array.from({ length: count }, (_, at) => ({
                    title: `Round ${at + 1}, Fort Winston`,
                    text: 'Round time from 20 to 25',
                }));
            const lines = () => [...newerDialog().querySelectorAll('li')].map((li) => text(li));

            /** Saves again and is stopped again, now with these differences. */
            async function stopAgain(count: number): Promise<void> {
                describeChanges.and.returnValue(differences(count));
                await press('Keep editing');
                await press('Save draft');
                await refuseAsNewer();
            }

            it('stands in the dialog', async () => {
                await stopAgain(2);
                expect(describeChanges).toHaveBeenCalledWith(texts('text 50'), texts('text 57'));
                expect(text(newerDialog())).toContain(
                    'What changed in the newer draft since the version you started from:',
                );
                expect(lines()).toEqual([
                    'Round 1, Fort Winston Round time from 20 to 25',
                    'Round 2, Fort Winston Round time from 20 to 25',
                ]);
                expect(text(newerDialog())).not.toContain('more');
            });

            it('takes five lines at most, and says how many there are besides', async () => {
                await stopAgain(5);
                expect(lines().length).toBe(5);
                expect(text(newerDialog())).not.toContain('more');
                await stopAgain(6);
                expect(lines().length).toBe(5);
                expect(text(newerDialog())).toContain('And 1 more change.');
                await stopAgain(12);
                expect(lines().length).toBe(5);
                expect(text(newerDialog())).toContain('And 7 more changes.');
            });

            it('can be nothing, and the dialog says that too', async () => {
                await stopAgain(0);
                expect(text(newerDialog())).toContain(
                    'The newer draft says the same as the version you started from.',
                );
                expect(lines()).toEqual([]);
            });

            it('is left out when it can’t be found out, and the choice stays', async () => {
                const log = spyOn(console, 'error');
                await press('Keep editing');
                await press('Save draft');
                await stopSave();
                expect(text(newerDialog())).toContain('Looking for what changed…');
                const [first] = versionsAskedFor();
                first.flush(
                    { files: [file('server_password KEPT-VALUE-0123456789abcdef')] },
                    { status: 502, statusText: 'Bad Gateway' },
                );
                await settle();
                expect(text(newerDialog())).toBe(
                    'Reed saved a newer draft at 18:40. Your edits are still here. If you save yours over it, the other draft stays in the history. Keep editing Look at it Save mine over it',
                );
                expect(log).toHaveBeenCalledOnceWith(
                    'Failed to compare with the newer draft',
                    `Http failure response for ${API}/main?change=50: 502 Bad Gateway`,
                );
            });

            it('is found out from what the page saved last', async () => {
                await press('Save mine over it');
                await saved(58);
                await type('server_password not-a-real-password-1');
                await press('Save draft');
                await stopSave();
                expect(await answerVersions()).toEqual([58, 57]);
                expect(describeChanges.calls.mostRecent().args).toEqual([
                    texts('text 58'),
                    texts('text 57'),
                ]);
            });

            it('never lands in the question about another draft', async () => {
                await press('Keep editing');
                await press('Save draft');
                await stopSave();
                const late = versionsAskedFor();
                await press('Save mine over it');
                describeChanges.and.returnValue(differences(1));
                await refuseAsNewer({ ...NEWER, change: 59 });
                expect(lines().length).toBe(1);
                describeChanges.and.returnValue(differences(4));
                for (const request of late) request.flush(draft());
                await settle();
                expect(lines().length).toBe(1);
            });
        });

        it('can be saved over, by its number', async () => {
            await press('Save mine over it');
            expect(newerDialog().open).toBeFalse();
            expect(await saved(58)).toEqual({
                basedOn: 50,
                replace: 57,
                files: [main('mine', 50)],
            });
            expect(component().hasUnsavedChanges()).toBeFalse();
        });

        it('is only replaced by the save that was chosen for it', async () => {
            await press('Save mine over it');
            await refuse(`${API}/main/draft`, 400, { message: 'A file is too large.' });
            await press('Save draft');
            expect(await saved(58)).not.toEqual(
                jasmine.objectContaining({ replace: jasmine.anything() }),
            );
        });

        it('can be left alone, and the next save asks again', async () => {
            await press('Keep editing');
            expect(newerDialog().open).toBeFalse();
            expect(editor().getFiles()).toEqual(texts('mine'));
            await press('Save draft');
            const request = http.expectOne(`${API}/main/draft`);
            expect(request.request.body.replace).toBeUndefined();
            request.flush(
                { message: 'x', code: 'newer_draft', details: NEWER },
                { status: 409, statusText: 'Conflict' },
            );
            await answerVersions();
            expect(newerDialog().open).toBeTrue();
        });

        it('asks again when a third one came in between', async () => {
            await press('Save mine over it');
            await refuseAsNewer({ ...NEWER, change: 59, savedAt: `${TODAY}T18:45:00` });
            expect(text(newerDialog())).toContain('Reed saved a newer draft at 18:45.');
            await press('Save mine over it');
            expect(await saved(60)).toEqual(jasmine.objectContaining({ replace: 59 }));
        });
    });

    it('compares a newer draft with the text of the server when the page started from that', async () => {
        await openOn(live());
        await type('mine');
        await press('Save draft');
        await stopSave();
        expect(await answerVersions()).toEqual([40, 57]);
        await press('Save mine over it');
        expect(await saved(58)).toEqual({
            basedOn: null,
            startedFrom: 40,
            replace: 57,
            files: [main('mine', 40)],
        });
    });

    it('compares a file that only the newer draft holds with the text that this was made from', async () => {
        await openOn(draft());
        await type('mine');
        await press('Save draft');
        await stopSave();
        const byPetra = { ...SHARED, content: 'shared, by Petra', change: 55 };
        const byReed = { ...SHARED, content: 'shared, by Reed', change: 57, base: 40 };
        const [before, after] = versionsAskedFor();
        before.flush(draft({ files: [file('draft'), byPetra] }));
        after.flush(draft({ change: 57, files: [file('by Reed', { base: 40 }), byReed] }));
        await answer(`${API}/main?change=40`, live({ shows: 'earlier' }));
        expect(describeChanges).toHaveBeenCalledOnceWith(
            texts('draft'),
            texts('by Reed', 'shared, by Reed'),
        );
    });

    it('leaves out of a newer draft what another config changed in a file that it leaves alone', async () => {
        await openOn(live());
        await type('mine');
        await press('Save draft');
        await stopSave();
        const [before, after] = versionsAskedFor();
        before.flush(live({ shows: 'earlier' }));
        const byPetra = { ...SHARED, content: 'shared, by Petra', change: 55 };
        after.flush(draft({ change: 57, files: [file('by Reed'), byPetra] }));
        await settle();
        expect(describeChanges).toHaveBeenCalledOnceWith(texts('live'), texts('by Reed'));
    });

    it('can still save when the draft it follows was put on the server or deleted, and names that one', async () => {
        await openOn(draft());
        await type('mine');
        await press('Save draft');
        await refuseAsNewer({});
        expect(text(newerDialog())).toContain(
            'The draft you started from is not open anymore. Somebody put it on the server or deleted it. Your edits are still here.',
        );
        await press('Save mine as a new draft');
        // Without its number, nobody would hear that this one takes back what came after it.
        expect(await saved(58)).toEqual({ basedOn: 50, replace: null, files: [main('mine', 50)] });
        await type('more');
        await press('Save draft');
        expect(await saved(59)).toEqual({ basedOn: 58, files: [main('more', 58)] });
    });

    // ── Leaving ──────────────────────────────────────────────────────────────

    describe('leaving', () => {
        it('takes the editor out of the page', async () => {
            await openOn(live());
            await review();
            await harness.navigateByUrl('/app/game-server');
            expect(editor().unmounted).toBeTrue();
            expect(ask).not.toHaveBeenCalled();
        });

        it('mounts nothing when the page was left before the editor arrived', async () => {
            let arrive!: (builder: unknown) => void;
            load = () => new Promise((resolve) => (arrive = resolve));
            await openOn(live());
            await harness.navigateByUrl('/app/game-server');
            arrive({ mountConfigBuilder: fail });
            await new Promise((resolve) => setTimeout(resolve));
            expect(StandInEditor.mounted).toBe(0);
        });

        it('asks while there are unsaved edits', async () => {
            await openOn(draft());
            await type('edited');
            ask.and.returnValue(false);
            await harness.navigateByUrl('/app/game-server').catch(() => undefined);
            expect(ask).toHaveBeenCalledOnceWith(UNSAVED_CHANGES_PROMPT);
            expect(TestBed.inject(Router).url).toBe(`${PAGE}/main`);
            expect(editor().unmounted).toBeFalse();
        });

        it('asks before a reload or a closed tab, but only then', async () => {
            await openOn(draft());
            expect(asksBeforeReload()).toBeFalse();
            await type('edited');
            expect(asksBeforeReload()).toBeTrue();
            await press('Save draft');
            await saved(51);
            expect(asksBeforeReload()).toBeFalse();
        });

        it('asks the editor itself, because what is being typed may not be a change yet', async () => {
            await openOn(draft());
            editor().typing = 'half';
            expect(component().hasUnsavedChanges()).toBeTrue();
        });
    });

    describe('when only the id in the address changes', () => {
        const training = live({
            config: summary({ id: 'training', title: 'Training', file: 'config-training.txt' }),
            files: [file('training text', { name: 'config-training.txt' })],
            live: [file('training text', { name: 'config-training.txt' })],
        });

        it('opens the other config, and saves it under its own id', async () => {
            await openOn(draft());
            const first = editor();
            await harness.navigateByUrl(`${PAGE}/training`);
            expect(first.unmounted).toBeTrue();
            await answer(`${API}/training`, training);
            await answer(API, list());
            expect(editor()).not.toBe(first);
            await type('edited');
            await press('Save draft');
            const { request } = await answer(`${API}/training/draft`, {
                change: 70,
                savedAt: DRAFT.savedAt,
                savedBy: 'Nolt',
            });
            expect(request.body).toEqual({
                basedOn: null,
                startedFrom: 40,
                files: [{ name: 'config-training.txt', content: 'edited', from: 40 }],
            });
            // The look at the server after it is about this config too.
            http.expectOne(API);
            http.expectOne(`${API}/training`);
        });

        it('asks first while there are unsaved edits', async () => {
            await openOn(draft());
            await type('edited');
            ask.and.returnValue(false);
            await harness.navigateByUrl(`${PAGE}/training`).catch(() => undefined);
            expect(ask).toHaveBeenCalledOnceWith(UNSAVED_CHANGES_PROMPT);
            expect(editor().unmounted).toBeFalse();
            expect(editor().getFiles()).toEqual(texts('edited'));
        });

        it('stores a save that was on its way under the config it came from', async () => {
            await openOn(draft());
            await type('edited');
            await press('Save draft');
            const request = http.expectOne(`${API}/main/draft`);
            await harness.navigateByUrl(`${PAGE}/training`);
            await answer(`${API}/training`, training);
            await answer(API, list());
            request.flush({ change: 51, savedAt: DRAFT.savedAt, savedBy: 'Nolt' });
            await settle();
            expect(text()).toContain('The server has this version.');
        });

        it('does not put the other config on the server after a save that was on its way', async () => {
            await openOn(draft());
            await type('edited');
            await review();
            await press('Put on the server');
            const request = http.expectOne(`${API}/main/draft`);
            await harness.navigateByUrl(`${PAGE}/training`);
            await answer(`${API}/training`, {
                ...training,
                config: { ...training.config, draft: DRAFT },
            });
            await answer(API, list());
            request.flush({ change: 51, savedAt: DRAFT.savedAt, savedBy: 'Nolt' });
            await settle();
            http.expectNone(`${API}/training`);
            expect(putDialog()).toBeNull();
        });
    });

    // ── A version from the history ───────────────────────────────────────────

    describe('opened with a version from the history', () => {
        const earlier = live({
            shows: 'earlier',
            change: 12,
            at: `${YEAR - 1}-12-22T21:05:00`,
            files: [file('old'), SHARED],
            readBy: { 'old-rules.txt': [{ id: 'event', title: 'Event night' }] },
        });

        it('brings it in as one step that can be undone', async () => {
            await openOn(draft(), {}, 'main?change=12');
            expect(editor().props.files).toEqual(texts('draft'));
            await answer(`${API}/main?change=12`, earlier);
            expect(editor().steps).toEqual([
                `go back to the version from 22 December ${YEAR - 1}, 21:05`,
            ]);
            expect(editor().getFiles()).toEqual(texts('old'));
            expect(component().hasUnsavedChanges()).toBeTrue();
            editor().undo();
            expect(editor().getFiles()).toEqual(texts('draft'));
        });

        describe('says whose it is', () => {
            const line = () => text(page().querySelector('.ce-line[role=status]'));
            const LINE = `You opened the version that Nolt put on the server on 22 December ${YEAR - 1}, 21:05. Nothing is saved until you save the draft.`;

            async function openEarlier(overrides: Partial<ConfigDetail> = {}): Promise<void> {
                await openOn(draft(), {}, 'main?change=12');
                await answer(`${API}/main?change=12`, { ...earlier, ...overrides });
            }

            it('and that it is not saved yet', async () => {
                await openEarlier();
                expect(line()).toBe(LINE);
            });

            it('also for a draft, and for versions that nobody here has made', async () => {
                const at = `${TODAY}T21:58:00`;
                const versions: [Partial<ConfigDetail>, string][] = [
                    [{ shows: 'draft', by: 'Petra', at }, 'the draft that Petra saved at 21:58.'],
                    [{ shows: 'draft', by: null, at }, 'the draft that a former member saved at'],
                    [{ by: null }, `the version from 22 December ${YEAR - 1}, 21:05. Nothing`],
                ];
                for (const [overrides, words] of versions) {
                    await openEarlier(overrides);
                    expect(line()).toContain(`You opened ${words}`);
                    TestBed.resetTestingModule();
                }
            });

            it('until it is saved', async () => {
                await openEarlier();
                await type('old, with an edit');
                expect(line()).toBe(LINE);
                await press('Save draft');
                await refuse(`${API}/main/draft`, 400, { message: 'A file is too large.' });
                expect(line()).toBe(LINE);
                await press('Save draft');
                await saved(51);
                expect(line()).toBe('');
                editor().undo();
                await settle();
                expect(line()).toBe('');
            });

            it('until it is taken back, however far, and again when it comes back', async () => {
                await openOn(draft());
                await type('mine');
                await harness.navigateByUrl(`${PAGE}/main?change=12`);
                await answer(`${API}/main?change=12`, earlier);
                await type('old, with an edit');
                const lines = [line()];
                for (const step of ['undo', 'undo', 'undo', 'redo', 'redo', 'redo'] as const) {
                    editor()[step]();
                    await settle();
                    lines.push(line());
                }
                expect(lines).toEqual([LINE, LINE, '', '', '', LINE, LINE]);
            });

            it('but not when the editor had the same text already', async () => {
                await openEarlier({ files: [file('draft'), SHARED] });
                expect(line()).toBe('');
            });

            it('but not in another config that is opened next', async () => {
                await openEarlier();
                await harness.navigateByUrl(`${PAGE}/training`);
                await answer(`${API}/training`, live({ config: summary({ id: 'training' }) }));
                await answer(API, list());
                expect(line()).toBe('');
            });
        });

        it('saves it as the next draft, not as a copy of the old one', async () => {
            await openOn(draft(), {}, 'main?change=12');
            await answer(`${API}/main?change=12`, earlier);
            await press('Save draft');
            expect(await saved(51)).toEqual({ basedOn: 50, files: [main('old', 50)] });
        });

        it('sends its shared files where the page had another text or none, and still says which', async () => {
            await openOn(draft(), {}, 'main?change=12');
            await answer(`${API}/main?change=12`, {
                ...earlier,
                files: [
                    file('old', { change: 12 }),
                    { ...SHARED, content: 'old shared text', change: 9 },
                    file('old rules', { name: 'old-rules.txt', change: 8 }),
                ],
            });
            expect(await save(51)).toEqual([
                main('old', 50),
                shared('old shared text', 40),
                { name: 'old-rules.txt', content: 'old rules', from: 8 },
            ]);
        });

        it('takes it out of the address, or a reload would bring it back over newer edits', async () => {
            await openOn(draft(), {}, 'main?change=12');
            await answer(`${API}/main?change=12`, earlier);
            expect(TestBed.inject(Router).url).toBe(`${PAGE}/main`);
            expect(editor().steps.length).toBe(1);
            expect(StandInEditor.mounted).toBe(1);
        });

        it('knows who else reads the files of that version', async () => {
            await openOn(draft(), {}, 'main?change=12');
            await answer(`${API}/main?change=12`, earlier);
            expect(editor().props.sharedWith).toEqual({
                'global-settings.txt': ['Training'],
                'old-rules.txt': ['Event night'],
            });
        });

        it('loses no edits when the address changes while the editor is open', async () => {
            await openOn(draft());
            await type('edited');
            await harness.navigateByUrl(`${PAGE}/main?change=12`);
            await answer(`${API}/main?change=12`, earlier);
            expect(ask).not.toHaveBeenCalled();
            editor().undo();
            expect(editor().getFiles()).toEqual(texts('edited'));
        });

        it('opens the current files when that version cannot be loaded', async () => {
            await openOn(draft(), {}, 'main?change=99');
            await refuse(`${API}/main?change=99`, 404, { message: 'There is no such version.' });
            expect(text()).toContain('The version from the history could not be opened');
            expect(text()).toContain('There is no such version.');
            expect(editor().getFiles()).toEqual(texts('draft'));
        });

        it('says when the config was not there yet at that time', async () => {
            await openOn(draft(), {}, 'main?change=12');
            await answer(`${API}/main?change=12`, {
                ...earlier,
                files: [file(null, { missing: true }), SHARED],
            });
            expect(text()).toContain('This config was not on the server at that time.');
            expect(editor().getFiles()).toEqual(texts('draft'));
        });

        it('does not open one with a file that is not readable as text', async () => {
            await openOn(draft(), {}, 'main?change=12');
            await answer(`${API}/main?change=12`, {
                ...earlier,
                files: [file(null, { readable: false })],
            });
            expect(text()).toContain('config-main.txt has characters that the editor can’t read');
            expect(editor().getFiles()).toEqual(texts('draft'));
        });
    });

    // ── Passwords ────────────────────────────────────────────────────────────

    describe('showing a password', () => {
        const MARK = 'KEPT-VALUE-0123456789abcdef';
        const PASSWORD = 'not-a-real-password-1';

        it('gets it from the API and keeps it nowhere', async () => {
            await openOn(live());
            const shown = editor().props.onReveal!(MARK);
            const request = await answer(`${API}/main/reveal`, { value: PASSWORD });
            expect(request.request.body).toEqual({ mark: MARK });
            expect(await shown).toBe(PASSWORD);
            await settle();
            const places = {
                'the page': page().innerHTML,
                'the address': [location.href, TestBed.inject(Location).path(true)].join(' '),
                localStorage: JSON.stringify(localStorage),
                sessionStorage: JSON.stringify(sessionStorage),
            };
            const kept = Object.entries(places).filter(([, text]) => text.includes(PASSWORD));
            expect(kept.map(([place]) => place)).toEqual([]);
        });

        describe('that somebody has replaced since', () => {
            const password = (mark: string) => `server_password KEPT-VALUE-${mark}`;
            const [old, today] = ['0123456789abcdef', 'fedcba9876543210'].map(password);
            const there = [file(today), SHARED];

            it('has the one of today in a draft from before, so nothing about it looks changed', async () => {
                await openOn(draft({ files: [file(old, { today }), SHARED], live: there }));
                expect(editor().getFiles()).toEqual(texts(today));
                expect(component().state?.changedFiles).toEqual([]);
            });

            it('also in a version from the history', async () => {
                await openOn(live({ files: there, live: there }), {}, 'main?change=12');
                const files = [file(old, { today }), SHARED];
                await answer(
                    `${API}/main?change=12`,
                    live({ shows: 'earlier', change: 12, files }),
                );
                expect(editor().getFiles()).toEqual(texts(today));
            });
        });

        it('says why it did not work', async () => {
            await openOn(live());
            const shown = editor().props.onReveal!(MARK);
            const failed = expectAsync(shown).toBeRejectedWithError('Nobody knows this value.');
            await refuse(`${API}/main/reveal`, 404, { message: 'Nobody knows this value.' });
            await failed;
        });
    });

    // ── On the server ────────────────────────────────────────────────────────

    describe('the part of the review about the server', () => {
        it('says when the server reads the config it starts with', async () => {
            await openOn(draft());
            expect(await review()).toContain(
                'On the server The server starts with this config. It reads a new version at its next start.',
            );
        });

        it('says when any other config is used', async () => {
            await openOn(draft(), { start: { file: null, configId: null, editable: false } });
            expect(await review()).toContain('Used when someone switches to Main.');
        });

        it('ends that sentence once, also when the title brings a period of its own', async () => {
            await openOn(draft({ config: summary({ title: 'Friday 26.12.', draft: DRAFT }) }), {
                start: { file: null, configId: null, editable: false },
            });
            expect(await review()).toContain('Used when someone switches to Friday 26.12. Put on');
        });

        it('has no button while this dashboard may only read the server', async () => {
            await openOn(draft(), { canWrite: false });
            expect(await review()).toBe(
                'On the serverThis dashboard only reads the server for now.',
            );
            expect(control('Put on the server')).toBeUndefined();
        });

        it('is off while the draft adds a problem, and says so', async () => {
            await openOn(draft());
            await review();
            await type('edited', { mustFix: 3, newMustFix: 1 });
            expect(isOff('Put on the server')).toBeTrue();
            expect(text()).toContain('Fix the problem first. Your edits are safe.');
            await type('edited', { mustFix: 4, newMustFix: 2 });
            expect(text()).toContain('Fix the 2 problems first. Your edits are safe.');
        });

        it('stays on for a problem that the server has already', async () => {
            await openOn(draft());
            await review();
            await type('edited', { mustFix: 2, newMustFix: 0 });
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('counts every problem of a config that is not on the server yet', async () => {
            await visit();
            await answer(`${API}/main`, draft({ live: [] }));
            await answer(API, list());
            await answer(`${API}/main/history?limit=100`, {
                changes: [{ id: 50, kind: 'draft' }],
                more: false,
            });
            await review();
            editor().tell({ mustFix: 1, newMustFix: 0 });
            await settle();
            expect(isOff('Put on the server')).toBeTrue();
        });

        it('is off when there is nothing to send, and says so', async () => {
            await openOn(live());
            expect(await review()).toMatch(/The server already has this version\.$/);
            expect(isOff('Put on the server')).toBeTrue();
        });

        it('says how to close a draft that says the same as the server', async () => {
            await openOn(draft({ files: [file('live'), SHARED] }));
            expect(await review()).toContain(
                'The server already has this version. “Delete draft” in the list of configs closes this draft.',
            );
            expect(isOff('Put on the server')).toBeTrue();
        });
    });

    describe('putting it on the server', () => {
        /** The version of the server after a put that arrived. */
        const arrived = (content = 'draft', change = 60) => {
            const files = [file(content, { version: 'v2', change }), SHARED];
            return live({ change, files, live: files });
        };

        /** Up to the question in the dialog. */
        async function askToPut(preview = plan()): Promise<void> {
            await review();
            await press('Put on the server');
            await answer(`${API}/main`, last);
            await answer(PREVIEW, preview);
        }

        it('saves the edits first, then shows what would happen, then sends that draft', async () => {
            await openOn(draft());
            await type('edited');
            expect(await review()).toContain('Your edits are saved as a draft first.');
            await press('Put on the server');
            expect(putDialog()).toBeNull();
            http.expectNone(PREVIEW);
            await savedToPut(51);
            expect(putDialog()?.open).toBeTrue();
            http.expectNone(PUT);
            expect((await answer(PREVIEW, plan())).request.body.change).toBe(51);
            putDialog()!.querySelector<HTMLButtonElement>('.btn-primary')!.click();
            const { request } = http.expectOne(PUT);
            expect(request.body).toEqual({ change: 51, expects: { 'config-main.txt': 'v1' } });
        });

        it('does not save again what is saved already', async () => {
            await openOn(draft());
            await review();
            await press('Put on the server');
            await answer(`${API}/main`, draft());
            http.expectNone(`${API}/main/draft`);
            expect((await answer(PREVIEW, plan())).request.body.change).toBe(50);
        });

        it('asks once, however often the button is pressed', async () => {
            await openOn(draft());
            await review();
            await press('Put on the server');
            control('Put on the server')!.click();
            await answer(`${API}/main`, draft());
            expect(http.match(PREVIEW).length).toBe(1);
        });

        it('does nothing while a save is on its way', async () => {
            await openOn(draft());
            await review();
            await type('edited');
            await press('Save draft');
            control('Put on the server')!.click();
            await saved(51);
            expect(putDialog()).toBeNull();
        });

        it('goes no further when saving failed', async () => {
            await openOn(draft());
            await type('edited');
            await review();
            await press('Put on the server');
            await refuseAsNewer();
            expect(putDialog()).toBeNull();
            expect(newerDialog().open).toBeTrue();
        });

        it('does not send a draft that somebody has replaced since, without a word', async () => {
            await openOn(draft());
            await review();
            await press('Put on the server');
            await answer(`${API}/main`, draft({ config: summary({ draft: NEWER }), change: 57 }));
            expect(await answerVersions()).toEqual([50, 57]);
            http.expectNone(PREVIEW);
            expect(putDialog()).toBeNull();
            expect(text(newerDialog())).toContain(
                'Reed saved a newer draft at 18:40. This page still shows the one you opened. If you save yours over it, the other draft stays in the history.',
            );
            await press('Save mine over it');
            expect(await saved(58)).toEqual(jasmine.objectContaining({ basedOn: 50, replace: 57 }));

            const mine = { ...NEWER, change: 58, savedBy: 'Nolt' };
            await press('Put on the server');
            await answer(`${API}/main`, draft({ config: summary({ draft: mine }), change: 58 }));
            expect((await answer(PREVIEW, plan())).request.body.change).toBe(58);
        });

        it('says why the question did not come', async () => {
            await openOn(draft());
            await review();
            await press('Put on the server');
            await refuse(`${API}/main`, 404, { message: 'There is no such config.' });
            expect(putDialog()).toBeNull();
            expect(text(page().querySelector('.ce-server [role=alert]'))).toBe(
                'There is no such config.',
            );
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('asks in fitting words before the page is left while it runs', async () => {
            await openOn(draft());
            await askToPut();
            expect(component().hasUnsavedChanges()).toBeFalse();
            putDialog()!.querySelector<HTMLButtonElement>('.btn-primary')!.click();
            ask.and.returnValue(false);
            await harness.navigateByUrl('/app/game-server').catch(() => undefined);
            expect(ask).toHaveBeenCalledOnceWith(
                'The new version is still on its way to the server. Leave anyway?',
            );
            expect(TestBed.inject(Router).url).toBe(`${PAGE}/main`);
            await answer(PUT, result('not_written'));
            expect(component().hasUnsavedChanges()).toBeFalse();
        });

        const endings: [PutResult, number][] = [
            [result('done'), 60],
            // Nothing was sent, so the text is that of the version from before.
            [{ ...result('nothing_to_do'), change: null }, 40],
        ];
        for (const [ending, startedFrom] of endings) {
            it(`starts a new draft with the next save after ${ending.outcome}`, async () => {
                await openOn(draft());
                await askToPut();
                await putAndEnd(ending);
                await lookAgain(arrived('draft', startedFrom));
                await closeDialog();
                await lookAgain(arrived('draft', startedFrom));
                expect(putDialog()).toBeNull();
                expect(text()).toContain('The server has this version. Save draft');
                expect(editor().props.baseline).toEqual(texts('draft'));
                expect(isOff('Put on the server')).toBeTrue();
                expect(StandInEditor.mounted).toBe(1);

                await type('next');
                expect(text()).toContain('Not saved yet');
                await press('Save draft');
                expect(await saved(61)).toEqual({
                    basedOn: null,
                    startedFrom,
                    files: [main('next', startedFrom)],
                });
            });
        }

        describe('of a draft that also holds a file that other configs read too', () => {
            const held = { ...SHARED, content: 'shared, by Nolt', change: 50 };
            const files = [file('draft'), held];

            async function putBoth(
                outcome: PutResult['outcome'],
                states: PutResult['files'],
            ): Promise<void> {
                await openOn(draft({ files }));
                await askToPut();
                await put(outcome, states);
            }

            it('makes the next draft from what it brought to the server', async () => {
                await putBoth('done', [
                    { name: 'global-settings.txt', state: 'on_server' },
                    { name: 'config-main.txt', state: 'on_server' },
                ]);
                const there = [
                    file('draft', { version: 'v2', change: 60 }),
                    { ...held, version: 'v2', change: 60 },
                ];
                await lookAgain(live({ change: 60, files: there, live: there }));
                await closeDialog();
                await lookAgain(live({ change: 60, files: there, live: there }));
                await type('next');
                expect(await save(61)).toEqual([main('next', 60)]);
                editor().type('shared, next', {}, 'global-settings.txt');
                await settle();
                expect(await save(62)).toEqual([main('next', 61), shared('shared, next', 60)]);
            });

            it('leaves a file that arrived out of the next draft before it has looked again, too', async () => {
                await putBoth('done', [
                    { name: 'global-settings.txt', state: 'on_server' },
                    { name: 'config-main.txt', state: 'on_server' },
                ]);
                await closeDialog();
                http.match(() => true);
                await type('next');
                expect(await save(61)).toEqual([main('next', 60)]);
            });

            it('knows a file that the server had already by the change that brought it there', async () => {
                await openOn(draft({ files, live: [file('live'), { ...held, change: 45 }] }));
                await askToPut();
                await put('done', [{ name: 'config-main.txt', state: 'on_server' }]);
                editor().type('shared, next', {}, 'global-settings.txt');
                await closeDialog();
                http.match(() => true);
                expect(await save(61)).toEqual([main('draft', 60), shared('shared, next', 45)]);
            });

            it('knows what arrived with the first try, also when the rest came with a second one', async () => {
                await putBoth('not_written', [
                    { name: 'global-settings.txt', state: 'on_server' },
                    { name: 'config-main.txt', state: 'not_written' },
                ]);
                await press('Try again');
                await answer(PREVIEW, plan());
                const files: PutResult['files'] = [{ name: 'config-main.txt', state: 'on_server' }];
                await putAndEnd({ outcome: 'done', change: 61, files });
                editor().type('shared, next', {}, 'global-settings.txt');
                await closeDialog();
                http.match(() => true);
                expect(await save(62)).toEqual([main('draft', 61), shared('shared, next', 60)]);
            });

            it('says nothing about it once the draft leaves it alone again', async () => {
                await openOn(draft({ files }));
                editor().type('shared text', {}, 'global-settings.txt');
                await settle();
                await press('Save draft');
                const byReed = { ...SHARED, content: 'by Reed', version: 'v5', change: 55 };
                const there = [file('live'), byReed];
                await saved(51, { files: [file('draft', { change: 51 }), byReed], live: there });
                await askToPut();
                await put('done');
                editor().type('shared, next', {}, 'global-settings.txt');
                await closeDialog();
                http.match(() => true);
                expect(await save(61)).toEqual([main('draft', 60), shared('shared, next', 51)]);
            });

            it('goes on from what arrived when that was only a part, and sends all of it again', async () => {
                await putBoth('not_written', [
                    { name: 'global-settings.txt', state: 'on_server' },
                    { name: 'config-main.txt', state: 'not_written' },
                ]);
                await closeDialog();
                const there = { ...held, version: 'v2', change: 60 };
                await lookAgain(draft({ files, live: [file('live'), there] }));
                await type('next');
                await press('Save draft');
                expect(await saved(61)).toEqual({
                    basedOn: 50,
                    files: [main('next', 50), shared('shared, by Nolt', 60)],
                });
            });
        });

        it('keeps the focus on its button when there is nothing more to send', async () => {
            await openOn(draft());
            await review();
            control('Put on the server')!.focus();
            await press('Put on the server');
            await answer(`${API}/main`, draft());
            await answer(PREVIEW, plan());
            await put('done');
            await lookAgain(arrived());
            await closeDialog();
            await lookAgain(arrived());
            expect(isOff('Put on the server')).toBeTrue();
            expect(document.activeElement).toBe(control('Put on the server')!);
        });

        it('does not call a shared file old because a password was typed into it here', async () => {
            const typed = 'server_password not-a-real-password-1';
            const hidden = 'server_password KEPT-VALUE-0123456789abcdef';
            await openOn(draft());
            editor().type(typed, {}, 'global-settings.txt');
            await review();
            await press('Put on the server');
            await savedToPut(51);
            await answer(PREVIEW, plan());
            const files = [
                file('draft', { change: 60 }),
                { ...SHARED, content: hidden, change: 60 },
            ];
            const there = live({ change: 60, files, live: files });
            await put(
                'done',
                files.map(({ name }) => ({ name, state: 'on_server' as const })),
            );
            await lookAgain(there);
            await closeDialog();
            await lookAgain(there);
            expect(page().querySelector('.ce-line')).toBeNull();
            expect(text()).toContain('The server already has this version.');
        });

        it('does not take a password that was typed here for a change once it is on the server', async () => {
            const typed = 'server_password not-a-real-password-1';
            const hidden = 'server_password KEPT-VALUE-0123456789abcdef';
            await openOn(draft());
            await type(typed);
            await review();
            await press('Put on the server');
            await savedToPut(51);
            await answer(PREVIEW, plan());
            await put('done');
            await lookAgain(arrived(hidden));
            await closeDialog();
            await lookAgain(arrived(hidden));
            expect(component().state?.changedFiles).toEqual([]);
            expect(text()).toContain('The server already has this version.');
            control('Put on the server')!.click();
            http.expectNone(`${API}/main/draft`);

            // The next draft starts from that text too, up to a change by somebody else.
            await type('next');
            await press('Save draft');
            await saved(61);
            expect(editor().props.baseline).toEqual(texts(typed));
            await type('and another');
            await press('Save draft');
            await saved(62, { live: [file('by Reed', { version: 'v3', change: 70 }), SHARED] });
            expect(editor().props.baseline).toEqual(texts('by Reed'));
        });

        describe('after somebody else changed a file that both configs read', () => {
            const byReed = { ...SHARED, content: 'shared, by Reed', version: 'v5', change: 55 };
            const there = [file('live'), byReed];
            const expects = { 'config-main.txt': 'v1', 'global-settings.txt': 'v5' };
            const canPut = () => !!putDialog()!.querySelector('.btn-primary');

            beforeEach(async () => {
                await openOn(draft());
                await type('edited');
                await press('Save draft');
                const files = [file('edited', { change: 51 }), byReed];
                await saved(51, { files, live: there });
            });

            it('lists no difference in it and does not mind it, because a put leaves it alone', async () => {
                expect(component().state?.changedFiles).toEqual(['config-main.txt']);
                await askToPut(plan({ expects }));
                expect(canPut()).toBeTrue();
            });

            describe('says that this page shows an old text of it', () => {
                const notice = () => text(page().querySelector('.ce-line'));
                const line =
                    'The server has a newer version of global-settings.txt than this page shows. Reload the page to see it.';

                it('and not that the server has all of this, once the rest is there', async () => {
                    expect(notice()).toBe(line);
                    await askToPut(plan({ expects }));
                    await put('done');
                    const files = [file('edited', { version: 'v2', change: 60 }), byReed];
                    await lookAgain(live({ change: 60, files, live: files }));
                    await closeDialog();
                    await lookAgain(live({ change: 60, files, live: files }));
                    expect(notice()).toBe(line);
                    expect(text()).not.toContain('The server has this version.');
                    expect(text()).not.toContain('The server already has this version.');
                    expect(text()).toContain('There is nothing to put on the server.');
                });

                it('until somebody changes it here too, as the warning says more then', async () => {
                    editor().type('shared, by Nolt', {}, 'global-settings.txt');
                    await settle();
                    await press('Save draft');
                    await saved(52, { live: there, outdated: true });
                    expect(notice()).toContain('Putting this draft on the server can take');
                    expect(page().querySelectorAll('.ce-line').length).toBe(1);
                });

                it('but not of one that is gone', async () => {
                    const gone = file(null, { name: SHARED.name, missing: true });
                    await type('next');
                    await press('Save draft');
                    await saved(52, { live: [file('live'), gone] });
                    expect(page().querySelector('.ce-line')).toBeNull();
                });
            });

            it('does not take a password that was typed here for news, once somebody has put it there', async () => {
                editor().type('webhook typed-here', {}, 'global-settings.txt');
                await settle();
                await press('Save draft');
                await saved(52);
                // Someone else puts that draft on the server, and it isn't open anymore.
                const there = [
                    file('edited', { change: 56 }),
                    { ...SHARED, content: 'webhook KEPT-VALUE-0123456789abcdef', change: 56 },
                ];
                await type('next');
                await press('Save draft');
                const files = [file('next', { change: 57 }), there[1]];
                await saved(57, { files, live: there });
                expect(page().querySelector('.ce-line')).toBeNull();
                expect(component().state?.changedFiles).toEqual(['config-main.txt']);

                await type('and another');
                await press('Save draft');
                const byKim = { ...SHARED, content: 'shared, by Kim', change: 58 };
                const mine = file('and another', { change: 59 });
                await saved(59, { files: [mine, byKim], live: [there[0], byKim] });
                expect(text(page().querySelector('.ce-line'))).toContain(
                    'The server has a newer version of global-settings.txt',
                );
            });

            it('replaces it only after the review has shown what is there now', async () => {
                editor().type('shared, by Nolt', {}, 'global-settings.txt');
                await review();
                await press('Put on the server');
                await savedToPut(52);
                const files = Object.keys(expects).map((name) => ({ ...plan().files[0], name }));
                await answer(PREVIEW, plan({ files, expects }));
                expect(canPut()).toBeFalse();
                await closeDialog();
                await lookAgain({ ...last, outdated: true });
                expect(editor().props.baseline?.files[1].text).toBe('shared, by Reed');
                expect(text()).toContain(
                    'Putting this draft on the server can take that change back.',
                );
                await askToPut(plan({ files, expects }));
                expect(canPut()).toBeTrue();
            });
        });

        for (const outcome of ['not_written', 'cut_off', 'replaced', 'unknown'] as const) {
            it(`keeps the draft after ${outcome}`, async () => {
                spyOn(console, 'error');
                await openOn(draft());
                await askToPut();
                await put(outcome);
                await closeDialog();
                http.match(API);
                http.match(`${API}/main`).forEach((look) => look.error(new ProgressEvent('error')));
                await settle();
                expect(text()).toContain('Saved 14:02 by Nolt.');
                await type('next');
                await press('Save draft');
                expect(await saved(61)).toEqual(jasmine.objectContaining({ basedOn: 50 }));
            });
        }

        it('keeps saying that the server has only a part, and offers to send it again', async () => {
            await openOn(draft());
            await askToPut();
            await put('cut_off');
            const warning =
                'The server has only a part of this config. Don’t restart the server before it is repaired. To repair it, go back to a complete version in the history or put the draft on the server.';
            await closeDialog();
            expect(text(page().querySelector('.ce-line[role=alert]'))).toBe(warning);
            await lookAgain(draft({ config: summary({ health: 'cut_off', draft: DRAFT }) }));
            expect(text(page().querySelector('.ce-line[role=alert]'))).toBe(warning);
            expect(text()).not.toContain('The running server is not affected.');
            expect(isOff('Put on the server')).toBeFalse();

            await askToPut();
            await put('done');
            await lookAgain(arrived());
            await closeDialog();
            await lookAgain(arrived());
            expect(page().querySelector('.ce-line')).toBeNull();
        });

        it('offers a cut off config again even when the draft says what was there before', async () => {
            await openOn(draft({ files: [file('live'), SHARED] }));
            await review();
            expect(isOff('Put on the server')).toBeTrue();
            component().putEnded(result('cut_off'));
            await settle();
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('says that only some of the files arrived, and does not call them news', async () => {
            await openOn(draft());
            await askToPut();
            history = [sent()];
            await put('not_written', [
                { name: 'global-settings.txt', state: 'on_server' },
                { name: 'config-main.txt', state: 'not_written' },
            ]);
            await closeDialog();
            const moved = { ...SHARED, version: 'v2' };
            await lookAgain(draft({ files: [file('draft'), moved], live: [file('live'), moved] }));
            expect(text()).toContain(
                'Only some of the files arrived on the server: global-settings.txt. Put this version there again before the server restarts.',
            );
            expect(text()).not.toContain('The running server is not affected.');
            expect(text()).not.toContain('The server’s version changed');
            await askToPut(
                plan({ expects: { 'config-main.txt': 'v1', 'global-settings.txt': 'v2' } }),
            );
            history = [sent({ id: 61, files: ['config-main.txt'], outcome: 'done' }), sent()];
            await put('done');
            await lookAgain(arrived());
            expect(text()).not.toContain('Only some of the files arrived');
        });

        describe('when only some of the files of an earlier put arrived', () => {
            const warning = () => text(page().querySelector('.ce-line[role=alert]'));

            it('still says so after a reload, and that the draft completes it', async () => {
                history = [{ ...sent(), id: 61, kind: 'draft', arrived: [] }, sent()];
                await openOn(draft());
                expect(warning()).toBe(
                    'Only some of the files arrived on the server: global-settings.txt. Put this version there again before the server restarts.',
                );
            });

            it('sends people to the history when there is no draft to complete it with', async () => {
                history = [sent({ sourceKind: 'earlier', source: 12 })];
                await openOn(live());
                expect(warning()).toBe(
                    'Only some of the files arrived on the server: global-settings.txt. Go back to a complete version in the history before the server restarts.',
                );
                // The editor shows what the server has, so there is nothing to send from here.
                expect(text()).toContain('The server has this version.');
                await review();
                expect(isOff('Put on the server')).toBeTrue();
                expect(text()).toContain('The server already has this version.');
            });

            it('names the other config that sent them', async () => {
                history = [
                    sent({
                        files: ['global-settings.txt', 'rules.txt'],
                        through: { id: 'training', title: 'Training' },
                    }),
                ];
                await openOn(draft());
                expect(warning()).toBe(
                    'Only some of the files arrived on the server: global-settings.txt. Put Training there again before the server restarts.',
                );
            });

            it('says so when that was not clear at first', async () => {
                await openOn(draft());
                await askToPut();
                await put('unknown');
                jasmine.clock().install();
                putDialog()!.close();
                sendClose(putDialog()!);
                history = [sent()];
                jasmine.clock().tick(30_000);
                jasmine.clock().uninstall();
                await lookAgain(draft());
                expect(warning()).toContain('Only some of the files arrived on the server');
            });

            it('says nothing once all of a newer version is there', async () => {
                for (const newer of [
                    sent({ id: 61, files: ['config-main.txt'], outcome: 'done' }),
                    sent({ id: 61, kind: 'found', outcome: 'done' }),
                ]) {
                    history = [newer, sent()];
                    await openOn(draft());
                    expect(page().querySelector('.ce-line')).toBeNull();
                    TestBed.resetTestingModule();
                }
            });

            it('says nothing when none arrived, or nobody knows yet', async () => {
                for (const last of [{ arrived: [] }, { outcome: null }]) {
                    history = [sent(last)];
                    await openOn(draft());
                    expect(page().querySelector('.ce-line')).toBeNull();
                    TestBed.resetTestingModule();
                }
            });

            it('opens without it when the history does not load, and logs why', async () => {
                const log = spyOn(console, 'error');
                await visit();
                http.expectOne(`${API}/main`).flush(draft());
                http.expectOne(API).flush(list());
                await new Promise((resolve) => setTimeout(resolve));
                http.expectOne(`${API}/main/history?limit=100`).error(new ProgressEvent('error'));
                await settle();
                expect(editor().getFiles()).toEqual(texts('draft'));
                expect(page().querySelector('[role=alert]')).toBeNull();
                expect(log).toHaveBeenCalledOnceWith(
                    'Failed to load the history of the config',
                    jasmine.any(HttpErrorResponse),
                );
            });
        });

        it('says all of that without a password or its mark', async () => {
            const typed = 'not-a-real-password-1';
            const mark = 'KEPT-VALUE-0123456789abcdef';
            history = [sent()];
            await openOn(
                draft({ files: [file(`server_password ${mark}`), SHARED], outdated: true }),
            );
            await type(`server_password ${typed}`);
            await review();
            await press('Put on the server');
            await savedToPut(51);
            const preview = plan({
                secrets: [{ name: 'server_password', effect: 'changed' }],
                warnings: ['This also switches the join password of Training off.'],
            });
            await answer(PREVIEW, { ...preview, secretsToChoose: ['server_admin_password'] });
            putDialog()!.querySelector<HTMLInputElement>('input[type=radio]')!.click();
            await answer(PREVIEW, preview);
            putDialog()!.querySelector<HTMLButtonElement>('.btn-primary')!.click();
            await refuse(PUT, 503, { message: 'It is full. Nothing was changed on the server.' });
            for (const sentence of [
                'Only some of the files arrived',
                'the join password of Training',
                'Admin password',
                'Nothing was changed on the server.',
            ]) {
                expect(text()).toContain(sentence);
            }
            expect(text()).not.toContain(mark);
            expect(text()).not.toContain(typed);
            await closeDialog();
            await lookAgain(draft());
        });

        it('notices a change by somebody else after some of its own files arrived', async () => {
            await openOn(draft());
            await askToPut();
            await put('not_written', [{ name: 'global-settings.txt', state: 'on_server' }]);
            await closeDialog();
            const moved = { ...SHARED, version: 'v2' };
            await lookAgain(draft({ live: [file('live'), moved] }));
            await askToPut();
            await closeDialog();
            const live = [file('changed by hand', { version: 'v7' }), moved];
            await lookAgain(draft({ live, outdated: true }));
            expect(text()).toContain('The server’s version changed after this draft was started.');
            expect(editor().props.baseline).toEqual(texts('changed by hand'));
        });

        it('notices that somebody else changed one of the files while it ran', async () => {
            await openOn(draft());
            await askToPut();
            await put('replaced', [
                { name: 'global-settings.txt', state: 'on_server' },
                { name: 'config-main.txt', state: 'replaced' },
            ]);
            await closeDialog();
            const live = [file('changed by hand', { version: 'v7' }), SHARED];
            await lookAgain(draft({ live, outdated: true }));
            expect(text()).toContain('The server’s version changed after this draft was started.');
            expect(editor().props.baseline).toEqual(texts('changed by hand'));
        });

        it('says that it compares a new config with the server once it is there', async () => {
            await openNew();
            await askToPut();
            await put('done');
            await lookAgain(arrived());
            expect(editor().props.changesTitle).toBe('Different from the server');
            await closeDialog();
            await lookAgain(arrived());
            expect(editor().props.changesTitle).toBe('Different from the server');
        });

        it('says so too when somebody else put it there meanwhile', async () => {
            const notThere = file('draft', { version: null });
            await openNew({ files: [notThere, SHARED] });
            await askToPut(plan({ expects: { 'config-main.txt': 'v7' } }));
            await closeDialog();
            expect(editor().props.changesTitle).toBe('Changed since the first draft');
            await lookAgain(draft({ live: [file('by Reed', { version: 'v7' }), SHARED] }));
            expect(editor().props.baseline).toEqual(texts('by Reed'));
            expect(editor().props.changesTitle).toBe('Different from the server');
        });

        it('compares with the server again when it changes after the put', async () => {
            await openOn(draft());
            await askToPut();
            await put('done');
            await lookAgain(arrived());
            await closeDialog();
            // The host writes its own values into the file at every start.
            await lookAgain(live({ live: [file('by the host', { version: 'v3' }), SHARED] }));
            expect(editor().props.baseline).toEqual(texts('by the host'));
            expect(text()).not.toContain('The server has this version.');
            expect(text()).not.toContain('The server’s version changed after this draft');
        });

        describe('when nobody can tell whether it arrived', () => {
            const WARNING =
                'Nobody can tell yet whether the last version arrived on the server. The dashboard keeps checking. Don’t restart the server before that is clear.';
            const busy: ConfigList['busy'] = {
                id: 60,
                kind: 'put',
                configId: 'main',
                title: 'Main',
                by: 'Nolt',
                since: DRAFT.savedAt,
            };

            beforeEach(async () => {
                await openOn(draft());
                await askToPut();
                await put('unknown', [{ name: 'config-main.txt', state: 'unknown' }]);
                closeAndWait();
            });

            afterEach(() => jasmine.clock().uninstall());

            /** The page looks again half a minute after the dialog is closed. */
            function closeAndWait(): void {
                jasmine.clock().install();
                putDialog()!.close();
                sendClose(putDialog()!);
                harness.detectChanges();
            }

            /** What the API says half a minute later. */
            function later(detail: ConfigDetail, configs: Partial<ConfigList> = {}): void {
                http.expectNone(API);
                jasmine.clock().tick(30_000);
                http.expectOne(API).flush(list(configs));
                http.expectOne(`${API}/main`).flush(detail);
                answerHistory();
                harness.detectChanges();
            }

            it('says so until it is clear, and does not send another one', () => {
                expect(text()).toContain(WARNING);
                expect(text()).not.toContain('The running server is not affected.');
                expect(isOff('Put on the server')).toBeTrue();
                expect(text()).toContain(
                    'First it has to be clear whether the last version arrived.',
                );
                later(draft(), { busy });
                expect(text()).toContain(WARNING);
                // A look that fails is no news either.
                spyOn(console, 'error');
                jasmine.clock().tick(30_000);
                http.expectOne(API).error(new ProgressEvent('error'));
                http.match(`${API}/main`);
                harness.detectChanges();
                expect(text()).toContain(WARNING);

                later(arrived());
                expect(text()).not.toContain(WARNING);
                expect(text()).toContain('The server has this version.');
                jasmine.clock().tick(60_000);
                http.expectNone(API);
            });

            it('makes the next draft from it when it did arrive', async () => {
                later(arrived());
                jasmine.clock().uninstall();
                await type('next');
                await press('Save draft');
                expect(await saved(61)).toEqual({
                    basedOn: null,
                    startedFrom: 60,
                    files: [main('next', 60)],
                });
            });

            it('does not take for its own what somebody else has put there since', async () => {
                later(arrived('by Reed', 70));
                jasmine.clock().uninstall();
                expect(editor().props.baseline).toEqual(texts('by Reed'));
                await type('next');
                await press('Save draft');
                expect(await saved(71)).toEqual({
                    basedOn: null,
                    startedFrom: 60,
                    files: [main('next', 60)],
                });
            });

            it('names the draft when the answer got lost, because it knows no other number', async () => {
                later(arrived());
                jasmine.clock().uninstall();
                await type('next');
                await press('Save draft');
                await saved(61);
                await askToPut();
                await putAndEnd({ outcome: 'unknown', change: null, files: [] });
                closeAndWait();
                later(arrived('by Reed', 70));
                jasmine.clock().uninstall();
                expect(editor().props.baseline).toEqual(texts('by Reed'));
                await type('and another');
                await press('Save draft');
                expect(await saved(71)).toEqual({
                    basedOn: null,
                    startedFrom: 61,
                    files: [main('and another', 61)],
                });
            });

            it('goes on with the draft when it did not arrive', () => {
                later(draft());
                expect(text()).not.toContain(WARNING);
                expect(text()).toContain(
                    'Saved 14:02 by Nolt. The running server is not affected.',
                );
                expect(isOff('Put on the server')).toBeFalse();
            });

            it('stops looking when the page is left', async () => {
                const gone = harness.navigateByUrl('/app/game-server');
                jasmine.clock().tick(1);
                await gone;
                jasmine.clock().tick(60_000);
                expect(http.match(API).length).toBe(0);
            });
        });

        it('says when a version of somebody else is still on its way', async () => {
            await openOn(live(), {
                busy: {
                    id: 60,
                    kind: 'put',
                    configId: 'main',
                    title: 'Main',
                    by: 'Reed',
                    since: DRAFT.savedAt,
                },
            });
            expect(text()).toContain('Nobody can tell yet whether the last version arrived');
            expect(text()).not.toContain('The server has this version.');
            expect(text()).not.toContain('Not saved yet.');
            await type('edited');
            expect(text()).toContain('Not saved yet.');
        });

        it('says it also when another config sent a file that both read', async () => {
            const busy: ConfigList['busy'] = {
                id: 60,
                kind: 'put',
                configId: 'training',
                title: 'Training',
                by: 'Reed',
                since: DRAFT.savedAt,
            };
            await openOn(draft({ config: summary({ draft: DRAFT, health: 'unknown' }) }), { busy });
            expect(text()).toContain('Nobody can tell yet whether the last version arrived');
            await review();
            expect(isOff('Put on the server')).toBeTrue();

            TestBed.resetTestingModule();
            // None of its own files are part of this one.
            await openOn(draft(), { busy });
            expect(text()).not.toContain('Nobody can tell yet');
        });

        it('names a draft that somebody saved meanwhile, and does not take it for its own', async () => {
            await openOn(draft());
            await askToPut();
            await put('done');
            await lookAgain(draft({ config: summary({ draft: NEWER }), change: 57 }));
            await closeDialog();
            await lookAgain(draft({ config: summary({ draft: NEWER }), change: 57 }));
            expect(text()).toContain(
                'Reed saved a newer draft at 18:40. This page doesn’t show it. Look at it',
            );
            await type('next');
            await press('Save draft');
            expect(await saved(61)).toEqual(jasmine.objectContaining({ basedOn: null }));
            expect(text()).not.toContain('This page doesn’t show it.');
        });

        it('never replaces a version of the server that the review did not show', async () => {
            await openOn(draft());
            await askToPut(plan({ expects: { 'config-main.txt': 'v7' } }));
            expect(text(putDialog())).toContain(
                'The server’s version changed since you opened this page, so nothing was sent. Close this and go through the review again.',
            );
            expect(putDialog()!.querySelector('.btn-primary')).toBeNull();
            await closeDialog();
            const live = [file('changed by hand', { version: 'v7' }), SHARED];
            await lookAgain(draft({ live, outdated: true }));
            expect(editor().props.baseline).toEqual(texts('changed by hand'));
            expect(editor().getFiles()).toEqual(texts('draft'));
            expect(text()).toContain('The server’s version changed after this draft was started.');

            // Now it was shown, so it can be replaced.
            await askToPut(plan({ expects: { 'config-main.txt': 'v7' } }));
            putDialog()!.querySelector<HTMLButtonElement>('.btn-primary')!.click();
            expect(http.expectOne(PUT).request.body.expects).toEqual({ 'config-main.txt': 'v7' });
        });

        it('goes on refusing when the new version can’t be shown', async () => {
            await openOn(draft());
            await askToPut(plan({ expects: { 'config-main.txt': 'v7' } }));
            await closeDialog();
            await lookAgain(
                draft({ live: [file(null, { version: 'v7', readable: false }), SHARED] }),
            );
            expect(editor().props.baseline).toEqual(texts('live'));
            await askToPut(plan({ expects: { 'config-main.txt': 'v7' } }));
            expect(putDialog()!.querySelector('.btn-primary')).toBeNull();
        });

        it('stays as it is when the look after it does not load, and logs why', async () => {
            const log = spyOn(console, 'error');
            await openOn(draft());
            await askToPut();
            await closeDialog();
            // Whatever comes along with the failure can hold a text of the config.
            http.expectOne(`${API}/main`).flush(
                { files: [file('server_password KEPT-VALUE-0123456789abcdef')] },
                { status: 502, statusText: 'Bad Gateway' },
            );
            http.match(API);
            await settle();
            expect(text()).toContain('Saved 14:02 by Nolt.');
            expect(editor().unmounted).toBeFalse();
            expect(log).toHaveBeenCalledOnceWith(
                'Failed to look at the config again',
                `Http failure response for ${API}/main: 502 Bad Gateway`,
            );
        });

        it('ends the look after it when another config is opened', async () => {
            await openOn(draft());
            await askToPut();
            await closeDialog();
            const look = http.expectOne(`${API}/main`);
            http.expectOne(API);
            await harness.navigateByUrl(`${PAGE}/training`);
            expect(look.cancelled).toBeTrue();
            http.match(() => true);
        });
    });

    /** In the app, only what runs in Angular's zone gets onto the screen. */
    describe('outside of Angular', () => {
        beforeEach(async () => {
            await visit('main', [
                provideZoneChangeDetection(),
                { provide: ComponentFixtureAutoDetect, useValue: true },
            ]);
            inside(() => http.expectOne(`${API}/main`).flush(draft()));
            inside(() => http.expectOne(API).flush(list()));
            await new Promise((resolve) => setTimeout(resolve));
            inside(answerHistory);
        });

        /** The browser answers a request in the zone that sent it. */
        function inside(act: () => void): void {
            TestBed.inject(NgZone).run(act);
        }

        function outside<T>(act: () => T): T {
            return TestBed.inject(NgZone).runOutsideAngular(act);
        }

        it('is where the editor lives, or every move of the mouse would check the page', () => {
            expect(editor().mountedInAngular).toBeFalse();
        });

        it('is where edits come from, and the page notices them', () => {
            outside(() => editor().type('edited'));
            expect(text()).toContain('You have changes that are not saved.');
        });

        it('is where the editor saves from, and the page shows it', async () => {
            outside(() => editor().type('edited'));
            expect(isOff('Save draft')).toBeFalse();
            outside(() => void editor().props.onSave!(texts('edited')));
            expect(isOff('Save draft')).toBeTrue();
            inside(() =>
                http
                    .expectOne(`${API}/main/draft`)
                    .flush({ ...DRAFT, change: 51, savedBy: 'Reed' }),
            );
            await new Promise((resolve) => setTimeout(resolve));
            expect(text()).toContain('Saved 14:02 by Reed.');
            const config = summary({ draft: { ...DRAFT, change: 51 } });
            inside(() => http.expectOne(API).flush(list({ start: ANOTHER_START })));
            inside(() =>
                http.expectOne(`${API}/main`).flush(draft({ config, change: 51, outdated: true })),
            );
            inside(answerHistory);
            expect(text()).toContain('The server’s version changed after this draft was started.');
            expect(text()).not.toContain('Starts next');
        });
    });

    it('says above the editor that the server moved on, and what putting the draft there does to that', async () => {
        await openOn(draft({ outdated: true }));
        expect(text()).toContain(
            'The server’s version changed after this draft was started. The review compares with the new one. Putting this draft on the server can take that change back.',
        );
    });

    describe('a config whose text on the server is incomplete', () => {
        const broken = (detail: ConfigDetail) => ({
            ...detail,
            config: { ...detail.config, health: 'broken' as const },
        });
        const warning = () => text(page().querySelector('.ce-line[role=alert]'));

        it('opens as usual, because this is where somebody can repair it', async () => {
            await openOn(broken(live()));
            expect(editor().getFiles()).toEqual(texts('live'));
            expect(warning()).toBe(
                'The text on the server is incomplete. Don’t restart the server before it is repaired. You can repair it here.',
            );
        });

        it('is not called repairable here while this dashboard may only read the server', async () => {
            await openOn(broken(live()), { canWrite: false });
            expect(warning()).toBe(
                'The text on the server is incomplete. Don’t restart the server before it is repaired.',
            );
        });

        it('can be repaired by putting a draft there', async () => {
            await openOn(broken(draft()));
            expect(warning()).toContain('You can repair it here.');
            expect(text()).not.toContain('The running server is not affected.');
            await review();
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('is not repaired by the same text', async () => {
            await openOn(broken(draft({ files: [file('live'), SHARED] })));
            await review();
            expect(isOff('Put on the server')).toBeTrue();
        });
    });

    // ── When the editor stays closed ─────────────────────────────────────────

    describe('a config that cannot be edited here', () => {
        it('says which file is not readable as text, and offers the history and the files', async () => {
            await openOn(
                live({ files: [file('live'), { ...SHARED, content: null, readable: false }] }),
            );
            expect(text()).toContain(
                'global-settings.txt has characters that the editor can’t read, so this can’t be edited here.',
            );
            expect(control('Open the history')?.getAttribute('href')).toBe(`${PAGE}/main/history`);
            expect(control('Download config-main.txt')).toBeDefined();
            expect(text()).toContain('They hold the server’s passwords');
            expect(StandInEditor.mounted).toBe(0);
            expect(control('Save draft')).toBeUndefined();
        });

        it('does not open a draft that it can’t compare with the server', async () => {
            await openOn(draft({ live: [file(null, { readable: false }), SHARED] }));
            expect(text()).toContain('config-main.txt has characters that the editor can’t read');
            expect(StandInEditor.mounted).toBe(0);
        });

        it('does not open a file that was cut off', async () => {
            await openOn(live({ config: summary({ health: 'cut_off' }) }));
            expect(text()).toContain(
                'The server has only a part of this config, so it can’t be edited here. Don’t restart the server before it is repaired. To repair it, go back to a complete version in the history.',
            );
            expect(control('Open the history')).toBeDefined();
            expect(control('Put the draft on the server')).toBeUndefined();
            expect(StandInEditor.mounted).toBe(0);
        });

        describe('because a new one was cut off on its first way to the server', () => {
            const cutOff = (changes: Partial<ConfigSummary> = {}) =>
                draft({
                    config: summary({
                        health: 'cut_off',
                        changedAt: null,
                        changedBy: null,
                        draft: DRAFT,
                        ...changes,
                    }),
                    live: [],
                });

            it('is repaired by putting its draft there again', async () => {
                await openOn(cutOff());
                expect(text()).toContain('To repair it, put the draft on the server.');
                expect(text()).toContain('The draft that Nolt saved at 14:02 is still here.');
                control('Put the draft on the server')!.focus();
                await press('Put the draft on the server');
                await answer(`${API}/main`, cutOff());
                expect((await answer(PREVIEW, plan())).request.body.change).toBe(50);
                await put('done');
                await closeDialog();
                // The page starts over, now with the editor.
                await answer(`${API}/main`, live());
                await answer(API, list());
                expect(StandInEditor.mounted).toBe(1);
                expect(document.activeElement).toBe(page().querySelector('h1'));
            });

            it('says so when somebody saved a newer draft, and offers that one', async () => {
                await openOn(cutOff());
                await press('Put the draft on the server');
                await answer(`${API}/main`, cutOff({ draft: NEWER }));
                expect(putDialog()).toBeNull();
                await answer(`${API}/main`, cutOff({ draft: NEWER }));
                await answer(API, list());
                expect(text(page().querySelector('[role=alert]'))).toBe(
                    'Reed saved a newer draft at 18:40.',
                );
                expect(text()).toContain('The draft that Reed saved at 18:40 is still here.');
            });

            it('says why the button did nothing', async () => {
                await openOn(cutOff());
                await press('Put the draft on the server');
                await refuse(`${API}/main`, 404, { message: 'There is no such config.' });
                expect(putDialog()).toBeNull();
                expect(text(page().querySelector('[role=alert]'))).toBe('There is no such config.');
                expect(isOff('Put the draft on the server')).toBeFalse();
            });

            it('has no such button while this dashboard may only read the server', async () => {
                await openOn(cutOff(), { canWrite: false });
                expect(control('Put the draft on the server')).toBeUndefined();
            });
        });

        it('does not open a config that is gone', async () => {
            await openOn(live({ files: [file(null, { missing: true })], live: [] }));
            expect(text()).toContain('config-main.txt is not on the server.');
            expect(StandInEditor.mounted).toBe(0);
        });

        it('downloads the exact bytes of the version it names', async () => {
            const click = spyOn(HTMLAnchorElement.prototype, 'click');
            const create = spyOn(URL, 'createObjectURL').and.returnValue('blob:invented');
            await openOn(live({ files: [{ ...SHARED, content: null, readable: false }] }));
            await press('Download global-settings.txt');
            const { request } = await answer(`${API}/main/download`, {
                name: 'global-settings.txt',
                base64: btoa('\xff\r\n'),
            });
            expect(request.body).toEqual({ change: 40, file: 'global-settings.txt' });
            const bytes = await (create.calls.mostRecent().args[0] as Blob).bytes();
            expect([...bytes]).toEqual([0xff, 13, 10]);
            expect((click.calls.mostRecent().object as HTMLAnchorElement).download).toBe(
                'global-settings.txt',
            );
        });

        it('says why a download did not work', async () => {
            await openOn(live({ config: summary({ health: 'cut_off' }) }));
            await press('Download config-main.txt');
            await refuse(`${API}/main/download`, 404, { message: 'There is no such file.' });
            expect(text()).toContain('There is no such file.');
        });
    });

    describe('when something does not load', () => {
        it('says that the editor could not be loaded, logs why, and starts the page again', async () => {
            const log = spyOn(console, 'error');
            const gone = new Error('gone after a deploy');
            load = () => Promise.reject(gone);
            await openOn(live());
            expect(text()).toContain('The editor could not be loaded.');
            expect(log).toHaveBeenCalledOnceWith('Failed to load the config editor', gone);
            const reload = spyOn(component(), 'reload');
            await press('Try again');
            expect(reload).toHaveBeenCalled();
        });

        it('says why the config could not be loaded, and asks again', async () => {
            await visit();
            const message =
                'The stored text of config-main.txt can’t be read. Check the server again to store what it has now.';
            await refuse(`${API}/main`, 503, { message });
            http.match(API);
            expect(text()).toContain(message);
            control('Try again')!.focus();
            await press('Try again');
            expect(document.activeElement).toBe(page().querySelector('h1'));
            await answer(`${API}/main`, live());
            await answer(API, list());
            expect(editor().getFiles()).toEqual(texts('live'));
        });
    });
});
