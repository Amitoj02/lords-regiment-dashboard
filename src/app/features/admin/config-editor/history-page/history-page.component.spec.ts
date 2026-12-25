import {
    ChangeDetectionStrategy,
    Component,
    EventEmitter,
    Input,
    NO_ERRORS_SCHEMA,
    Output,
    Type,
    signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { provideHttpClient, withXhr } from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterModule, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, Subject, of } from 'rxjs';
import {
    ConfigChange,
    ConfigDetail,
    ConfigFileText,
    ConfigList,
    ConfigSummary,
    PutPlan,
} from '../../../../core/models/game-config.model';
import { ToastService } from '../../../../core/services/toast.service';
import { ConfigComparisonService, ConfigDifference } from '../config-comparison.service';
import { PutDialogComponent } from '../put-dialog/put-dialog.component';
import { HistoryPageComponent } from './history-page.component';

const API = '/api/game-server/configs';
const YEAR = new Date().getFullYear();

@Component({
    selector: 'app-config-put-dialog',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
    providers: [{ provide: PutDialogComponent, useExisting: PutDialogStubComponent }],
})
class PutDialogStubComponent {
    static current: PutDialogStubComponent;
    @Input() config!: ConfigSummary;
    @Input() change!: number;
    @Input() purpose!: string;
    @Input() changeLabel!: string;
    @Input() shown!: Record<string, string | null>;
    @Output() readonly closed = new EventEmitter<void>();
    readonly opened = signal(false);
    leavingPrompt: string | null = null;

    constructor() {
        PutDialogStubComponent.current = this;
    }

    open(): void {
        this.opened.set(true);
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
        changedAt: `${YEAR}-12-22T21:05:00`,
        changedBy: 'Nolt',
        changedOutside: false,
        firstSeen: false,
        draft: null,
        works: null,
        ...overrides,
    };
}

const training = summary({ id: 'training', title: 'Training', file: 'config-training.txt' });

function list(overrides: Partial<ConfigList> = {}): ConfigList {
    return {
        configs: [summary(), training],
        start: { file: 'config-main.txt', configId: 'main', editable: true },
        canWrite: true,
        seenAt: null,
        serverProblem: null,
        busy: null,
        ...overrides,
    };
}

function change(id: number, overrides: Partial<ConfigChange> = {}): ConfigChange {
    const { kind = 'put', outcome = 'done', files = ['config-main.txt'] } = overrides;
    return {
        id,
        kind,
        at: `${YEAR}-12-22T21:05:00`,
        by: 'Nolt',
        files,
        arrived: kind !== 'draft' && outcome === 'done' ? files : [],
        outcome,
        isLive: false,
        isWorking: false,
        isOpenDraft: false,
        source: null,
        sourceKind: 'draft',
        through: null,
        start: null,
        ...overrides,
    };
}

const draft = (id: number, overrides: Partial<ConfigChange> = {}) =>
    change(id, { kind: 'draft', sourceKind: null, ...overrides });

function file(content: string | null, overrides: Partial<ConfigFileText> = {}): ConfigFileText {
    return {
        name: 'config-main.txt',
        version: 'v1',
        change: 1,
        content,
        missing: false,
        readable: true,
        ...overrides,
    };
}

function detail(content: string, overrides: Partial<ConfigDetail> = {}): ConfigDetail {
    return {
        config: summary(),
        shows: 'earlier',
        change: null,
        at: null,
        by: null,
        files: [file(content)],
        live: [file('live')],
        readBy: {},
        outdated: false,
        ...overrides,
    };
}

describe('HistoryPageComponent', () => {
    let harness: RouterTestingHarness;
    let http: HttpTestingController;
    let toast: jasmine.SpyObj<ToastService>;
    let compared: jasmine.Spy<ConfigComparisonService['compare']>;
    let differences: Observable<readonly ConfigDifference[]>;

    async function visit(putDialog: Type<unknown> = PutDialogStubComponent): Promise<void> {
        toast = jasmine.createSpyObj<ToastService>('ToastService', ['error']);
        differences = of([{ title: 'Round 2, Fort Christina', text: 'Friendly fire is on' }]);
        compared = jasmine.createSpy().and.callFake(() => differences);
        TestBed.configureTestingModule({
            imports: [CommonModule, RouterModule],
            declarations: [HistoryPageComponent, putDialog],
            providers: [
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                provideRouter([
                    {
                        path: 'app/game-server/configs/:id/history',
                        component: HistoryPageComponent,
                    },
                ]),
                { provide: ToastService, useValue: toast },
                { provide: ConfigComparisonService, useValue: { compare: compared } },
            ],
            schemas: [NO_ERRORS_SCHEMA],
        });
        http = TestBed.inject(HttpTestingController);
        harness = await RouterTestingHarness.create('/app/game-server/configs/main/history');
    }

    /** The outstanding request with this address, its query included. */
    function request(url: string): TestRequest {
        return http.expectOne(({ urlWithParams }) => urlWithParams === `${API}${url}`, url);
    }

    function answer(url: string, body: object): void {
        request(url).flush(body);
        harness.detectChanges();
    }

    async function open(
        changes: ConfigChange[],
        { more = false, ...overrides }: Partial<ConfigList> & { more?: boolean } = {},
        putDialog?: Type<unknown>,
    ): Promise<void> {
        await visit(putDialog);
        answer('', list(overrides));
        answer('/main/history?limit=30', { changes, more });
    }

    const page = () => harness.routeNativeElement as HTMLElement;
    const textOf = (element: Element | null) =>
        (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const text = () => textOf(page());

    function buttons(): HTMLButtonElement[] {
        return [...page().querySelectorAll<HTMLButtonElement>('button')];
    }

    function press(label: string): void {
        const button = buttons().find((b) => textOf(b) === label);
        if (!button || button.disabled || button.ariaDisabled) {
            throw new Error(`"${label}" cannot be pressed`);
        }
        button.focus();
        button.click();
        harness.detectChanges();
    }

    /** Where the keyboard goes on after the button that was pressed is gone. */
    function focused(): Element | null {
        TestBed.tick();
        return document.activeElement;
    }

    const labels = () => [...page().querySelectorAll('.ch-details .btn')].map(textOf);

    /** The entries of the list, without the drafts that are folded away. */
    const rows = () => [...page().querySelectorAll('ol.panel .ch-entry')];

    const badges = (row: Element) => [...row.querySelectorAll('.badge')].map(textOf);

    function openRow(at: number): void {
        (rows()[at] as HTMLButtonElement).click();
        harness.detectChanges();
    }

    afterEach(() => http.verify());

    it('shows when, who, what and which files, newest first', async () => {
        await open([
            change(4),
            change(3, { kind: 'found', by: null, sourceKind: null, files: ['a.txt', 'b.txt'] }),
        ]);
        expect(textOf(page().querySelector('h1'))).toBe('Main');
        const parts = ['.ch-when', '.ch-who', '.ch-what', '.ch-files'];
        expect(rows().map((row) => parts.map((part) => textOf(row.querySelector(part))))).toEqual([
            [
                '22 December, 21:05',
                'Nolt',
                'Put a new version on the server. config-main.txt',
                'config-main.txt',
            ],
            [
                '22 December, 21:05',
                'Outside the dashboard',
                'This version was found on the server. a.txt, b.txt',
                'a.txt, b.txt',
            ],
        ]);
    });

    it('marks what is on the server, what works, the current draft and what went wrong', async () => {
        await open([
            change(5, { outcome: null }),
            draft(4, { isOpenDraft: true }),
            change(3, { isLive: true, isWorking: true }),
            change(2, { outcome: 'cut_off' }),
            change(1),
        ]);
        expect(rows().map(badges)).toEqual([
            ['Not settled'],
            ['Current draft'],
            ['On the server now', 'Known to work'],
            ['Cut off'],
            [],
        ]);
    });

    it('calls the configs of a start change by their titles and has nothing to open there', async () => {
        await open([
            change(2, {
                kind: 'start',
                files: [],
                sourceKind: null,
                start: { from: 'config-main.txt', to: 'config-training.txt' },
            }),
        ]);
        expect(text()).toContain('Switched the server from Main to Training.');
        expect(rows()[0].tagName).toBe('DIV');
    });

    it('says through which other config a shared file was changed', async () => {
        await open([change(2, { through: { id: 'training', title: 'Training' } })]);
        expect(text()).toContain(
            'Put a new version of Training on the server. It shares a file with this config.',
        );
    });

    it('names the files that arrived when others of the same put did not', async () => {
        const files = ['config-main.txt', 'global-settings.txt'];
        await open([
            change(4, {
                files,
                outcome: 'not_written',
                arrived: ['global-settings.txt'],
                isLive: true,
            }),
            // For this config all of it arrived, whatever became of the rest.
            change(3, {
                files: ['global-settings.txt'],
                arrived: ['global-settings.txt'],
                through: { id: 'training', title: 'Training' },
                isLive: true,
            }),
        ]);
        expect(rows().map((row) => textOf(row.querySelector('.ch-what')))).toEqual([
            'Tried to put a new version on the server, but only global-settings.txt arrived. config-main.txt, global-settings.txt',
            'Put a new version of Training on the server. It shares a file with this config. global-settings.txt',
        ]);
        expect(rows().map(badges)).toEqual([['Partly on the server'], ['On the server now']]);
    });

    it('names the version that somebody went back to', async () => {
        await open([
            change(4, { sourceKind: 'earlier', source: 1 }),
            change(1, { at: `${YEAR}-12-20T19:30:00` }),
        ]);
        expect(textOf(rows()[0])).toContain('Went back to the version from 20 December, 19:30.');
    });

    describe('paging', () => {
        it('adds the older entries below', async () => {
            await open([change(40), change(31)], { more: true });
            press('Show older');
            buttons()
                .find((b) => textOf(b) === 'Loading…')!
                .click();
            const older = [draft(30), change(29), change(28)];
            answer('/main/history?before=31&limit=30', { changes: older, more: false });
            expect(rows().length).toBe(4);
            expect(text()).not.toContain('Show older');
            expect(focused()).toBe(rows()[2].closest('li'));
        });

        it('goes on when a page holds only earlier drafts, which would look like nothing', async () => {
            await open([draft(40), draft(39)], { more: true });
            answer('/main/history?before=39&limit=30', { changes: [change(12)], more: true });
            expect(rows().length).toBe(1);
            press('Show older');
            http.expectOne((r) => r.params.get('before') === '12');
        });

        it('keeps what is there when the older entries do not come', async () => {
            await open([change(31)], { more: true });
            press('Show older');
            request('/main/history?before=31&limit=30').flush(null, {
                status: 502,
                statusText: 'Bad Gateway',
            });
            harness.detectChanges();
            // Right below the button, because the top of a long list is far away.
            const problem = page().querySelector('.ch-older + [role=alert]');
            expect(textOf(problem)).toContain('The dashboard did not answer.');
            expect(page().querySelectorAll('[role=alert]').length).toBe(1);
            expect(focused()).toBe(page().querySelector('.ch-older'));
            expect(rows().length).toBe(1);
            press('Show older');
            expect(page().querySelector('[role=alert]')).toBeNull();
            http.expectOne((r) => r.params.get('before') === '31');
        });
    });

    it('folds earlier drafts away, but not the open one', async () => {
        await open([draft(4, { isOpenDraft: true }), draft(3), change(2), draft(1)]);
        expect(rows().length).toBe(2);
        const fold = page().querySelector('details')!;
        expect(fold.open).toBeFalse();
        expect(textOf(fold.querySelector('summary'))).toBe('Earlier drafts');
        expect(fold.querySelectorAll('.ch-entry').length).toBe(2);
    });

    describe('an open entry', () => {
        it('shows what it changed since the version before it', async () => {
            await open([change(5), draft(4), change(3, { kind: 'found' })]);
            openRow(0);
            expect(rows()[0].getAttribute('aria-expanded')).toBe('true');
            answer('/main?change=5', detail('new'));
            answer('/main?change=3', detail('old'));
            const [before, after] = compared.calls.mostRecent().args;
            expect(before.files[0].text).toBe('old');
            expect(after.files[0].text).toBe('new');
            expect(textOf(page().querySelector('.ch-differences'))).toBe(
                'Round 2, Fort Christina Friendly fire is on',
            );
        });

        it('looks for the version before it on the next page', async () => {
            await open([change(5)], { more: true });
            openRow(0);
            answer('/main?change=5', detail('new'));
            answer('/main/history?before=5&limit=30', {
                changes: [draft(4), change(3)],
                more: true,
            });
            answer('/main?change=3', detail('old'));
            expect(compared).toHaveBeenCalledTimes(1);
            expect(rows().length).toBe(1);
        });

        it('says when there is no version before it', async () => {
            await open([change(5)]);
            openRow(0);
            answer('/main?change=5', detail('new'));
            expect(text()).toContain('This is the first version that the dashboard knows.');
            expect(compared).not.toHaveBeenCalled();
        });

        it('does not take a shared file alone for a version of the config', async () => {
            await open([change(5), change(3, { kind: 'found', files: ['rules.txt'] })]);
            openRow(0);
            answer('/main?change=5', detail('new'));
            answer(
                '/main?change=3',
                detail('', {
                    files: [file(null, { missing: true }), file('x', { name: 'r.txt' })],
                }),
            );
            expect(text()).toContain('This is the first version that the dashboard knows.');
        });

        it('says when the config was not there yet, and offers no version of it', async () => {
            await open([change(5, { files: ['rules.txt'] }), change(3)]);
            openRow(0);
            answer(
                '/main?change=5',
                detail('', {
                    files: [file(null, { missing: true }), file('x', { name: 'rules.txt' })],
                }),
            );
            expect(textOf(page().querySelector('.ch-details'))).toBe(
                'This config was not on the server at that time.',
            );
        });

        describe('of a draft', () => {
            const main = (content: string, change: number) => file(content, { change });
            const shared = (content: string, change: number) =>
                file(content, { name: 'global-settings.txt', change });
            /** It holds the files that have its number. The others are as the server has them now. */
            const state = (change: number, ...files: ConfigFileText[]) =>
                detail('', { shows: 'draft', change, files });

            /** The texts of every comparison so far, the main file first. */
            const comparisons = () =>
                compared.calls
                    .allArgs()
                    .map((pair) => pair.map(({ files }) => files.map((f) => f.text).join(', ')));

            const headings = () => [...page().querySelectorAll('.ch-heading')].map(textOf);

            /** Opens an earlier draft, which is folded away. */
            function openEarlierDraft(at: number): void {
                page().querySelectorAll<HTMLButtonElement>('details button')[at].click();
                harness.detectChanges();
            }

            it('shows what this save changed since the draft that it was made from', async () => {
                const current = draft(6, { source: 5, isOpenDraft: true });
                await open([current, draft(5, { source: 4 }), draft(4), change(3)]);
                openEarlierDraft(0);
                answer('/main?change=5', state(5, main('by Petra', 5)));
                answer('/main?change=4', state(4, main('by Marek', 4)));
                answer('/main?change=3', detail('live'));
                expect(comparisons()).toEqual([['by Marek', 'by Petra']]);
                expect(headings()).toEqual(['What changed']);
                expect(textOf(page().querySelector('.ch-differences'))).toBe(
                    'Round 2, Fort Christina Friendly fire is on',
                );
                expect(labels()).toEqual(['Open in the editor']);
            });

            it('compares the current one with the server too, under a heading of its own', async () => {
                await open([draft(5, { source: 4, isOpenDraft: true }), draft(4), change(3)]);
                compared.and.callFake(({ files: [before] }, { files: [after] }) =>
                    of([{ title: '', text: `from ${before.text} to ${after.text}` }]),
                );
                openRow(0);
                answer('/main?change=5', state(5, main('mine', 5)));
                answer('/main?change=4', state(4, main('the draft before it', 4)));
                answer('/main?change=3', detail('live'));
                const parts = page().querySelectorAll('.ch-heading, .ch-differences');
                expect([...parts].map(textOf)).toEqual([
                    'What changed',
                    'from the draft before it to mine',
                    'Compared with the server now',
                    'from live to mine',
                ]);
                expect(labels()).toEqual(['Open in the editor']);
            });

            it('says when the current one is what the server has', async () => {
                await open([draft(5, { source: 3, isOpenDraft: true }), change(3)]);
                differences = of([]);
                openRow(0);
                answer('/main?change=5', state(5, main('live', 5)));
                answer('/main?change=3', detail('live'));
                expect(headings()).toEqual([]);
                expect(text()).toContain('Nothing changed in this config.');
                expect(text()).toContain('This draft says the same as the server.');
            });

            it('starts from the version of the server that it was made from', async () => {
                await open([draft(5, { source: 4 }), change(4), draft(3)]);
                openEarlierDraft(0);
                answer('/main?change=5', state(5, main('mine', 5)));
                answer('/main?change=4', detail('on the server then'));
                expect(comparisons()).toEqual([['on the server then', 'mine']]);
            });

            it('passes over what came in between, such as a draft that was deleted', async () => {
                await open([
                    draft(7, { source: 3 }),
                    change(6, { kind: 'found' }),
                    draft(5, { source: 3 }),
                    draft(3),
                ]);
                openEarlierDraft(0);
                answer('/main?change=7', state(7, main('second', 7)));
                answer('/main?change=3', state(3, main('first', 3)));
                answer('/main?change=6', detail('found in between'));
                expect(comparisons()).toEqual([['first', 'second']]);
            });

            describe('and a file that other configs read too', () => {
                it('does not count what another config changed in it later', async () => {
                    await open([draft(5, { source: 3 }), change(3)]);
                    openEarlierDraft(0);
                    answer('/main?change=5', state(5, main('mine', 5), shared('now', 9)));
                    const files = [main('old', 3), shared('then', 2)];
                    answer('/main?change=3', detail('', { files }));
                    expect(comparisons()).toEqual([['old, then', 'mine, then']]);
                });

                it('counts its own change of it, also when that is on the server by now', async () => {
                    await open([
                        change(6, { source: 5 }),
                        draft(5, { source: 4 }),
                        draft(4, { source: 3 }),
                        change(3),
                    ]);
                    openEarlierDraft(0);
                    answer('/main?change=5', state(5, main('b', 5), shared('mine too', 5)));
                    answer('/main?change=4', state(4, main('a', 4), shared('mine too', 6)));
                    const files = [main('old', 3), shared('then', 2)];
                    answer('/main?change=3', detail('', { files }));
                    expect(comparisons()).toEqual([['a, then', 'b, mine too']]);
                });

                it('counts it when a change of it is taken back', async () => {
                    await open([draft(5, { source: 4 }), draft(4, { source: 3 }), change(3)]);
                    openEarlierDraft(0);
                    answer('/main?change=5', state(5, main('b', 5), shared('now', 9)));
                    answer('/main?change=4', state(4, main('a', 4), shared('edited', 4)));
                    const files = [main('old', 3), shared('then', 2)];
                    answer('/main?change=3', detail('', { files }));
                    expect(comparisons()).toEqual([['a, edited', 'b, then']]);
                });
            });

            describe('and changed a file that the one before it left alone', () => {
                const files = [main('old', 3), shared('then', 2)];

                it('does not count what somebody else changed in it in between', async () => {
                    const byPetra = change(6, { files: ['global-settings.txt'] });
                    await open([
                        draft(7, { source: 5 }),
                        byPetra,
                        draft(5, { source: 3 }),
                        change(3),
                    ]);
                    openEarlierDraft(0);
                    const mine = { ...shared('mine', 7), base: 2 };
                    answer('/main?change=7', state(7, { ...main('b', 7), base: 3 }, mine));
                    answer('/main?change=5', state(5, main('a', 5), shared('by Petra', 6)));
                    const now = [main('old', 3), shared('by Petra', 6)];
                    answer('/main?change=6', detail('', { files: now }));
                    answer('/main?change=2', detail('', { files }));
                    expect(comparisons()).toEqual([['a, then', 'b, mine']]);
                });

                it('asks for nothing more when it was made from a text that is here already', async () => {
                    await open([draft(7, { source: 5 }), draft(5, { source: 3 }), change(3)]);
                    openEarlierDraft(0);
                    const mine = { ...shared('mine', 7), base: 2 };
                    answer('/main?change=7', state(7, main('b', 7), mine));
                    answer('/main?change=5', state(5, main('a', 5), shared('by Petra', 6)));
                    answer('/main?change=3', detail('', { files }));
                    expect(comparisons()).toEqual([['a, then', 'b, mine']]);
                });
            });

            it('does not count a password that somebody has replaced on the server since', async () => {
                const password = (name: string) => `password ${name}`;
                const kept = (from: string, at: number) => ({
                    ...main(password(from), at),
                    today: password('of today'),
                });
                await open([draft(5, { source: 4, isOpenDraft: true }), draft(4), change(3)]);
                openRow(0);
                const live = [file(password('of today'))];
                answer('/main?change=5', { ...state(5, kept('of Monday', 5)), live });
                answer('/main?change=4', state(4, kept('of Sunday', 4)));
                answer('/main?change=3', detail('', { files: [kept('of Sunday', 3)] }));
                const same = ['password of today', 'password of today'];
                expect(comparisons()).toEqual([same, same]);
            });

            it('names one that was typed into the draft, also when the server has it by now', async () => {
                const secrets = (password: string, webhook: string) =>
                    `password ${password}\nwebhook ${webhook}`;
                await open([draft(4, { source: 3 }), change(3)]);
                openEarlierDraft(0);
                const today = secrets('typed', 'of today');
                const mine = { ...main(secrets('typed', 'old'), 4), today };
                answer('/main?change=4', { ...state(4, mine), typed: ['typed'] });
                const files = [{ ...main(secrets('first', 'old'), 3), today }];
                answer('/main?change=3', detail('', { files }));
                expect(comparisons()).toEqual([[secrets('first', 'of today'), today]]);
            });

            it('names one of the draft before it only when it is gone', async () => {
                const older = [draft(7, { source: 6 }), draft(5, { source: 4 })];
                await open([draft(9, { source: 8 }), ...older, change(3)]);
                const typed = { ...main('password typed', 1), today: null };
                for (const [row, id, own, today] of [
                    [0, 9, 'password first', 'password of today'],
                    // The server has it by now, so a put would keep it.
                    [1, 7, 'password first', 'password typed'],
                    // Somebody went on with it, and it was replaced on the server since.
                    [2, 5, 'password typed', 'password of today'],
                ] as const) {
                    openEarlierDraft(row);
                    answer(`/main?change=${id}`, state(id, { ...main(own, id), today }));
                    const source = state(id - 1, { ...typed, change: id - 1 });
                    answer(`/main?change=${id - 1}`, { ...source, typed: ['typed'] });
                    answer('/main?change=3', detail(''));
                }
                expect(comparisons()).toEqual([
                    ['password typed', 'password of today'],
                    ['password typed', 'password typed'],
                    ['password typed', 'password typed'],
                ]);
            });

            it('looks on the next page for what the server had then', async () => {
                const current = draft(5, { source: 4, isOpenDraft: true });
                await open([current, draft(4)], { more: true });
                openRow(0);
                answer('/main?change=5', state(5, main('mine', 5), shared('mine too', 5)));
                answer('/main?change=4', state(4, main('first', 4), shared('now', 9)));
                const older = { changes: [draft(3), change(2)], more: true };
                answer('/main/history?before=4&limit=30', older);
                const files = [main('old', 2), shared('then', 2)];
                answer('/main?change=2', detail('', { files }));
                expect(comparisons()).toContain(['first, then', 'mine, mine too']);
            });

            it('names every file that is no text, whichever comparison it is in', async () => {
                const noText = (name: string) => file(null, { name, readable: false });
                await open([draft(5, { source: 4, isOpenDraft: true }), draft(4)]);
                openRow(0);
                answer('/main?change=5', {
                    ...state(5, main('mine', 5)),
                    live: [file('live'), noText('b.txt')],
                });
                answer('/main?change=4', state(4, main('old', 4), noText('a.txt')));
                for (const name of ['a.txt', 'b.txt']) {
                    expect(text()).toContain(
                        `${name} is not saved as plain text, so its changes can’t be shown.`,
                    );
                }
            });
        });

        it('says which file is no text instead of calling it new or unchanged', async () => {
            await open([change(5), change(3)]);
            openRow(0);
            answer(
                '/main?change=5',
                detail('new', { files: [file('new'), file('y', { name: 'rules.txt' })] }),
            );
            answer(
                '/main?change=3',
                detail('', {
                    files: [file('old'), file(null, { name: 'rules.txt', readable: false })],
                }),
            );
            const [before, after] = compared.calls.mostRecent().args;
            expect([...before.files, ...after.files].map(({ name }) => name)).toEqual([
                'config-main.txt',
                'config-main.txt',
            ]);
            expect(text()).toContain(
                'rules.txt is not saved as plain text, so its changes can’t be shown.',
            );
        });

        it('stops the work for one entry when another one is opened', async () => {
            const slow = new Subject<ConfigDifference[]>();
            await open([change(5), change(4), change(3)]);
            openRow(0);
            const first = request('/main?change=5');
            openRow(1);
            expect(first.cancelled).toBeTrue();
            answer('/main?change=4', detail('b'));
            differences = slow;
            answer('/main?change=3', detail('a'));
            expect(slow.observed).toBeTrue();
            openRow(1);
            expect(slow.observed).toBeFalse();
            expect(page().querySelector('.ch-details')).toBeNull();
        });

        it('can be tried again when it did not load', async () => {
            await open([change(5)]);
            openRow(0);
            const message =
                'The stored text of config-main.txt can’t be read. Check the server again to store what it has now.';
            request('/main?change=5').flush(
                { message },
                { status: 503, statusText: 'Service Unavailable' },
            );
            harness.detectChanges();
            expect(text()).toContain(message);
            press('Try again');
            expect(focused()).toBe(rows()[0].closest('li'));
            answer('/main?change=5', detail('new'));
            expect(labels()).toContain('Go back to this version');
        });

        it('keeps its buttons when only the version before it does not load', async () => {
            await open([change(5), change(3)]);
            openRow(0);
            answer('/main?change=5', detail('new'));
            request('/main?change=3').flush(
                { message: 'This version does not exist.' },
                { status: 404, statusText: 'Not Found' },
            );
            harness.detectChanges();
            expect(text()).toContain('This version does not exist.');
            expect(labels()).toContain('Go back to this version');
        });
    });

    it('shows the passwords of the time between two versions of the server', async () => {
        await open([change(5), change(3)]);
        openRow(0);
        answer('/main?change=5', detail('new', { files: [file('new', { today: 'now' })] }));
        answer('/main?change=3', detail('old', { files: [file('old', { today: 'now' })] }));
        const texts = compared.calls.mostRecent().args.map(({ files: [main] }) => main.text);
        expect(texts).toEqual(['old', 'new']);
    });

    it('offers no way back to a version that only has a password from before', async () => {
        await open([change(5), change(3)]);
        openRow(1);
        answer('/main?change=3', detail('', { files: [file('old', { today: 'live' })] }));
        expect(labels()).not.toContain('Go back to this version');
    });

    describe('an entry that did not end well', () => {
        it('claims nothing about one that is not settled, and offers nothing', async () => {
            await open([change(5, { outcome: null }), change(3)]);
            openRow(0);
            expect(text()).toContain(
                'The dashboard keeps checking. Nothing else can be put on the server until it knows.',
            );
            expect(labels()).toEqual([]);
        });

        for (const [outcome, explanation] of [
            ['not_written', 'The server kept the old text of every file that didn’t arrive.'],
            ['cut_off', 'A file on the server was incomplete after this.'],
            ['replaced', 'The dashboard found a different text on the server when it checked'],
        ] as const) {
            it(`explains ${outcome}, and does not offer it as a version`, async () => {
                await open([change(5, { outcome }), change(3)]);
                openRow(0);
                differences = of([]);
                answer('/main?change=5', detail('old'));
                answer('/main?change=3', detail('old'));
                expect(text()).toContain(explanation);
                expect(text()).not.toContain('Nothing changed');
                expect(labels()).toEqual([]);
            });
        }

        it('warns about a restart while the file is still cut off, and offers the text from before', async () => {
            const cutOff = summary({ health: 'cut_off' });
            await open([change(5, { outcome: 'cut_off' }), change(3, { isLive: true })], {
                configs: [cutOff],
            });
            openRow(0);
            // What the dashboard last saw complete is not what the server has now.
            const state = detail('old', { config: cutOff, live: [file('old')] });
            answer('/main?change=5', state);
            answer('/main?change=3', state);
            expect(text()).toContain(
                'Don’t restart the server before it is repaired. To repair it, go back to a complete version in the history.',
            );
            openRow(1);
            answer('/main?change=3', state);
            expect(labels()).toContain('Go back to this version');
        });
    });

    describe('going back', () => {
        async function openOld(overrides: Partial<ConfigList> = {}): Promise<void> {
            await open([change(5, { isLive: true }), change(3)], overrides);
            openRow(1);
            answer('/main?change=3', detail('old'));
        }

        it('hands the version to the put dialog, which asks about shared files and writes', async () => {
            await openOld();
            press('Go back to this version');
            const dialog = PutDialogStubComponent.current;
            expect(dialog.opened()).toBeTrue();
            expect(dialog.config.id).toBe('main');
            expect(dialog.change).toBe(3);
            expect(dialog.purpose).toBe('go-back');
            expect(dialog.changeLabel).toBe('the version from 22 December, 21:05');
        });

        it('says which versions of the server it was compared with', async () => {
            await open([change(5, { isLive: true }), change(3)]);
            openRow(1);
            const shared = { name: 'global-settings.txt', version: 'v8' };
            const gone = { name: 'old-rules.txt', version: null };
            answer(
                '/main?change=3',
                detail('old', {
                    files: [file('old'), file('then', gone)],
                    live: [file('live'), file('now', shared)],
                }),
            );
            press('Go back to this version');
            expect(PutDialogStubComponent.current.shown).toEqual({
                'config-main.txt': 'v1',
                'global-settings.txt': 'v8',
                'old-rules.txt': null,
            });
        });

        it('asks in fitting words before the page is left while it runs', async () => {
            await openOld();
            const component = harness.routeDebugElement!.componentInstance as HistoryPageComponent;
            expect(component.hasUnsavedChanges()).toBeFalse();
            press('Go back to this version');
            expect(component.hasUnsavedChanges()).toBeFalse();
            PutDialogStubComponent.current.leavingPrompt = 'It still runs. Leave anyway?';
            expect(component.hasUnsavedChanges()).toBeTrue();
            expect(component.leavingPrompt()).toBe('It still runs. Leave anyway?');
        });

        it('leaves a shared file alone that another config changed since, unless it is ticked', async () => {
            await open([change(5, { isLive: true }), change(3)], {}, PutDialogComponent);
            openRow(1);
            answer('/main?change=3', detail('old'));
            press('Go back to this version');

            const planned = (name: string, changedElsewhereSince: boolean) => ({
                name,
                linesChanged: 2,
                isNew: false,
                readBy: changedElsewhereSince ? [{ id: 'training', title: 'Training' }] : [],
                changedElsewhereSince,
            });
            const main = planned('config-main.txt', false);
            const plan: PutPlan = {
                files: [main, planned('global-settings.txt', true)],
                secrets: [],
                secretsToChoose: [],
                warnings: [],
                isStartConfig: true,
                problems: [],
                expects: { 'config-main.txt': 'v1' },
            };
            answer('/main/put/preview', plan);
            answer('/main/put/preview', { ...plan, files: [main] });
            expect(page().querySelector<HTMLInputElement>('[type=checkbox]')!.checked).toBeFalse();

            press('Put on the server');
            const put = request('/main/put');
            expect(put.request.body.change).toBe(3);
            expect(put.request.body.files).toEqual(['config-main.txt']);
        });

        it('reads the list again afterwards and keeps the entry open', async () => {
            await openOld();
            press('Go back to this version');
            PutDialogStubComponent.current.closed.emit();
            harness.detectChanges();
            answer('', list());
            answer('/main/history?limit=30', {
                changes: [
                    change(6, { sourceKind: 'earlier', source: 3, isLive: true }),
                    change(5),
                    change(3),
                ],
                more: false,
            });
            answer('/main?change=3', detail('old', { live: [file('old')] }));
            expect(rows().length).toBe(3);
            expect(rows()[2].getAttribute('aria-expanded')).toBe('true');
            expect(labels()).not.toContain('Go back to this version');
            expect(focused()).toBe(rows()[2].closest('li'));
            expect(page().querySelector('app-config-put-dialog')).toBeNull();
        });

        it('is not offered for the texts that the server has already', async () => {
            await open([change(5, { isLive: true })]);
            openRow(0);
            answer('/main?change=5', detail('live'));
            expect(labels()).toEqual(['Open in the editor', 'This one works', 'Download']);
        });

        it('is offered when only a shared file is different now', async () => {
            await open([change(5)]);
            openRow(0);
            const shared = (content: string) => file(content, { name: 'global-settings.txt' });
            answer(
                '/main?change=5',
                detail('same', {
                    files: [file('same'), shared('then')],
                    live: [file('same'), shared('changed by another config')],
                }),
            );
            expect(labels()).toContain('Go back to this version');
        });

        it('is offered for a config that is gone from the server', async () => {
            await open([change(5)], { configs: [summary({ onServer: false })] });
            openRow(0);
            answer('/main?change=5', detail('old', { live: [] }));
            expect(text()).toContain('This config isn’t on the server anymore.');
            expect(labels()).toContain('Go back to this version');
        });

        it('is not possible while the dashboard only reads the server', async () => {
            await openOld({ canWrite: false });
            expect(text()).toContain('This dashboard only reads the server for now.');
            expect(labels()).toEqual(['Open in the editor', 'This one works', 'Download']);
        });
    });

    it('opens a version in the editor by its number', async () => {
        await open([change(5), draft(4, { isOpenDraft: true })]);
        openRow(0);
        answer('/main?change=5', detail('new'));
        const link = () => page().querySelector('.ch-details a')!.getAttribute('href');
        expect(link()).toBe('/app/game-server/configs/main?change=5');
        openRow(1);
        answer('/main?change=4', detail('mine'));
        expect(link()).toBe('/app/game-server/configs/main');
    });

    describe('marking a version as working', () => {
        it('moves the mark, and takes it away again', async () => {
            await open([change(5), change(3, { isWorking: true })]);
            openRow(0);
            answer('/main?change=5', detail('new'));
            answer('/main?change=3', detail('old'));

            press('This one works');
            let update = request('/main');
            expect(update.request.body).toEqual({ works: 5 });
            update.flush(summary({ works: { change: 5, at: '', isLive: true } }));
            harness.detectChanges();
            expect(rows().map(badges)).toEqual([['Known to work'], []]);
            expect(textOf(focused())).toBe('Doesn’t count as working anymore');

            press('Doesn’t count as working anymore');
            update = request('/main');
            expect(update.request.body).toEqual({ works: null });
            update.flush(summary());
            harness.detectChanges();
            expect(rows().map(badges)).toEqual([[], []]);
        });

        it('leaves the mark where it was when that fails', async () => {
            await open([change(5)]);
            openRow(0);
            answer('/main?change=5', detail('new'));
            press('This one works');
            request('/main').flush(
                { message: 'That version was never complete on the server.' },
                { status: 400, statusText: 'Bad Request' },
            );
            harness.detectChanges();
            expect(toast.error).toHaveBeenCalledOnceWith(
                'That version was never complete on the server.',
            );
            expect(badges(rows()[0])).toEqual([]);
            press('This one works');
            request('/main');
        });
    });

    describe('a download', () => {
        const dialog = () => page().querySelector('dialog')!;

        async function ask(): Promise<void> {
            await open([change(5)]);
            openRow(0);
            answer(
                '/main?change=5',
                detail('new', {
                    files: [
                        file('new'),
                        file('x', { name: 'training/melee-rules.txt' }),
                        file(null, { name: 'gone.txt', missing: true }),
                    ],
                }),
            );
            press('Download');
        }

        it('warns about the passwords before it asks the API for anything', async () => {
            await ask();
            expect(dialog().open).toBeTrue();
            expect(textOf(dialog())).toContain(
                'The file holds the server’s passwords and webhooks as they were then.',
            );
            expect([...dialog().querySelectorAll('button')].map(textOf)).toEqual([
                'Close',
                'Download config-main.txt',
                'Download training/melee-rules.txt',
            ]);
        });

        it('saves the exact bytes under the name that the API gives', async () => {
            await ask();
            let saved: Blob | undefined;
            let name = '';
            spyOn(URL, 'createObjectURL').and.callFake((blob) => {
                saved = blob as Blob;
                return 'blob:test';
            });
            spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (
                this: HTMLAnchorElement,
            ) {
                name = this.download;
            });
            press('Download training/melee-rules.txt');
            const download = request('/main/download');
            expect(download.request.body).toEqual({ change: 5, file: 'training/melee-rules.txt' });
            download.flush({ name: 'melee-rules.txt', base64: btoa('\xff\r\n') });
            expect(name).toBe('melee-rules.txt');
            expect([...new Uint8Array(await saved!.arrayBuffer())]).toEqual([255, 13, 10]);
        });

        it('shows a refusal in the dialog, where a toast would be covered', async () => {
            await ask();
            press('Download config-main.txt');
            request('/main/download').flush(
                { message: 'This version does not exist.' },
                { status: 404, statusText: 'Not Found' },
            );
            harness.detectChanges();
            // The notice gets its text from an input that the test does not render.
            expect(harness.routeDebugElement!.componentInstance.downloadProblem).toBe(
                'This version does not exist.',
            );
            expect(dialog().querySelector('hf-notice')).not.toBeNull();
            expect(textOf(focused())).toBe('Download config-main.txt');
            press('Close');
            expect(dialog().open).toBeFalse();
        });
    });

    it('says that a config was never on the server and shows its drafts', async () => {
        await open([draft(2, { source: 1, isOpenDraft: true }), draft(1)], {
            configs: [summary({ onServer: false, changedAt: null })],
        });
        expect(text()).toContain('This config has never been on the server.');
        openRow(0);
        const state = (change: number) => ({ ...detail('mine'), shows: 'draft', change, live: [] });
        answer('/main?change=2', state(2));
        answer('/main?change=1', state(1));
        const headings = [...page().querySelectorAll('.ch-heading')];
        expect(headings.map(textOf)).toEqual(['What changed']);
        expect(textOf(page().querySelector('.ch-details'))).not.toContain('server');
        expect(labels()).toEqual(['Open in the editor']);
    });

    it('says that the first draft of a new config is where the history starts', async () => {
        await open([draft(1, { isOpenDraft: true })], {
            configs: [summary({ onServer: false, changedAt: null })],
        });
        openRow(0);
        answer('/main?change=1', detail('first', { shows: 'draft', live: [] }));
        expect(text()).toContain('This is the first version that the dashboard knows.');
        expect(compared).not.toHaveBeenCalled();
    });

    it('can be loaded again when it did not come', async () => {
        await visit();
        answer('', list());
        request('/main/history?limit=30').error(new ProgressEvent('error'));
        harness.detectChanges();
        expect(text()).toContain('The dashboard did not answer.');
        press('Try again');
        expect(focused()).toBe(page().querySelector('h1'));
        answer('', list());
        answer('/main/history?limit=30', { changes: [change(1)], more: false });
        expect(rows().length).toBe(1);
    });

    it('starts over for another config, and drops answers that are still on their way', async () => {
        await open([change(5)], { more: true });
        openRow(0);
        const entry = request('/main?change=5');
        press('Show older');
        const older = http.expectOne((r) => r.params.get('before') === '5');
        await harness.navigateByUrl('/app/game-server/configs/training/history');
        expect(entry.cancelled).toBeTrue();
        expect(older.cancelled).toBeTrue();
        answer('', list());
        answer('/training/history?limit=30', { changes: [change(9)], more: false });
        expect(textOf(page().querySelector('h1'))).toBe('Training');
        expect(rows().length).toBe(1);
        expect(page().querySelector('.ch-details')).toBeNull();
    });
});
