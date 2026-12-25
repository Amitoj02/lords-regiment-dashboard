import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { ConfigChange, ConfigList, ConfigSummary } from '../../../../core/models/game-config.model';
import { GameServerStatus } from '../../../../core/models/game-server.model';
import { AuthService } from '../../../../core/services/auth.service';
import { ToastService } from '../../../../core/services/toast.service';
import { SharedModule } from '../../../../shared/shared.module';
import { asksBeforeReload, sendClose } from '../../../../shared/testing/browser-events';
import { ConfigDeleteDraftDialogComponent } from '../config-delete-draft-dialog/config-delete-draft-dialog.component';
import { ConfigNewDialogComponent } from '../config-new-dialog/config-new-dialog.component';
import { ConfigRenameDialogComponent } from '../config-rename-dialog/config-rename-dialog.component';
import { ConfigSwitchDialogComponent } from '../config-switch-dialog/config-switch-dialog.component';
import { ConfigPanelComponent } from './config-panel.component';

const URL = '/api/game-server/configs';
const NOW = new Date(2026, 11, 23, 19, 0);

/** A local time on a day of December 2026. NOW is the 23rd, 19:00. */
function december(day: number, hour: number, minute = 0): string {
    return new Date(2026, 11, day, hour, minute).toISOString();
}

function config(id: string, overrides: Partial<ConfigSummary> = {}): ConfigSummary {
    return {
        id,
        title: id[0].toUpperCase() + id.slice(1),
        file: `config-${id}.txt`,
        archived: false,
        onServer: true,
        health: 'ok',
        missingFiles: [],
        changedAt: december(22, 21, 5),
        changedBy: 'Nolt',
        changedOutside: false,
        firstSeen: false,
        draft: null,
        works: null,
        ...overrides,
    };
}

const REEDS_DRAFT = { change: 4, savedAt: december(23, 18), savedBy: 'Reed' };
/** Only the dashboard has it. */
const NEVER_THERE: Partial<ConfigSummary> = {
    onServer: false,
    changedAt: null,
    changedBy: null,
    draft: REEDS_DRAFT,
};
const FIRST_SEEN: Partial<ConfigSummary> = {
    changedOutside: true,
    changedBy: null,
    firstSeen: true,
};

function listOf(overrides: Partial<ConfigList> = {}): ConfigList {
    return {
        configs: [config('main'), config('training')],
        start: { file: 'config-main.txt', configId: 'main', editable: true },
        canWrite: true,
        seenAt: NOW.toISOString(),
        serverProblem: null,
        busy: null,
        ...overrides,
    };
}

const STARTS_TRAINING = { file: 'config-training.txt', configId: 'training', editable: true };

function switched(from: string, to: string): ConfigChange {
    return {
        id: 1,
        kind: 'start',
        at: december(22, 20),
        by: 'Nolt',
        files: [],
        arrived: [],
        outcome: 'done',
        isLive: false,
        isWorking: false,
        isOpenDraft: false,
        source: null,
        sourceKind: null,
        through: null,
        start: { from: `config-${from}.txt`, to: `config-${to}.txt` },
    };
}

describe('ConfigPanelComponent', () => {
    let fixture: ComponentFixture<ConfigPanelComponent>;
    let http: HttpTestingController;
    let toast: jasmine.SpyObj<ToastService>;
    let power: { signal: string; title: string }[];
    let hidden: boolean;

    /** Opens the page. `history` holds the switches the start config remembers. */
    function open(
        list: ConfigList | null = listOf(),
        {
            capabilities = ['configure_game_server', 'control_game_server'],
            state = 'running' as GameServerStatus['state'] | 'silent',
            history = [] as ConfigChange[],
        } = {},
    ): void {
        toast = jasmine.createSpyObj<ToastService>('ToastService', ['success', 'error']);
        TestBed.configureTestingModule({
            imports: [SharedModule],
            declarations: [
                ConfigPanelComponent,
                ConfigSwitchDialogComponent,
                ConfigNewDialogComponent,
                ConfigRenameDialogComponent,
                ConfigDeleteDraftDialogComponent,
            ],
            providers: [
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                provideRouter([]),
                {
                    provide: AuthService,
                    useValue: { hasCapability: (c: string) => capabilities.includes(c) },
                },
                { provide: ToastService, useValue: toast },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(ConfigPanelComponent);
        fixture.componentRef.setInput(
            'status',
            state === 'silent'
                ? null
                : {
                      availability: 'available',
                      state,
                      availableSignals:
                          state === 'offline' ? ['start', 'restart'] : ['restart', 'stop'],
                  },
        );
        power = [];
        fixture.componentInstance.powerNow.subscribe((signal) => power.push(signal));
        fixture.detectChanges();
        if (!list) return;
        answer(http.expectOne({ method: 'GET', url: URL }), list);
        answerHistory(history);
    }

    function answer(request: TestRequest, body: object): void {
        request.flush(body);
        fixture.detectChanges();
    }

    function refuse(request: TestRequest, status: number, body: object): void {
        request.flush(body, { status, statusText: 'Refused' });
        fixture.detectChanges();
    }

    /** The history is asked for only where a switch is possible. */
    function answerHistory(changes: ConfigChange[]): void {
        const asked = http.match((r) => r.url.endsWith('/history'));
        for (const request of asked) answer(request, { changes, more: false });
    }

    function look(): TestRequest {
        return http.expectOne({ method: 'POST', url: `${URL}/check` });
    }

    function page(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    function textOf(element: Element | null): string {
        return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    function row(title: string): HTMLElement {
        const found = [...page().querySelectorAll<HTMLElement>('.cfg-row')].find(
            (r) => textOf(r.querySelector('h3')) === title,
        );
        if (!found) throw new Error(`There is no row "${title}"`);
        return found;
    }

    function titles(): string[] {
        return [...page().querySelectorAll('.cfg-row h3')].map(textOf);
    }

    function badges(title: string): string[] {
        return [...row(title).querySelectorAll('.badge')].map(textOf);
    }

    function dialog(): HTMLDialogElement | null {
        return page().querySelector('dialog[open]');
    }

    function button(label: string, within: Element = page()): HTMLButtonElement | undefined {
        return [...within.querySelectorAll('button')].find((b) => textOf(b) === label);
    }

    function press(label: string, within: Element = dialog() ?? page()): void {
        const target = button(label, within);
        if (!target || isOff(target)) throw new Error(`"${label}" cannot be pressed`);
        target.focus();
        target.click();
        fixture.detectChanges();
    }

    /** Some only look off, because they would lose the focus otherwise. */
    function isOff({ disabled, ariaDisabled }: HTMLButtonElement): boolean {
        return disabled || ariaDisabled === 'true';
    }

    /** Where the keyboard goes on. */
    function focused(): string {
        TestBed.tick();
        return textOf(document.activeElement);
    }

    /** Escape. Answers whether the dialog would close. */
    function pressEscape(): boolean {
        const event = new Event('cancel', { cancelable: true });
        dialog()!.dispatchEvent(event);
        return !event.defaultPrevented;
    }

    function actionsIn(open: Element | null): string[] {
        return [...(open?.querySelectorAll('.gs-dialog-actions button') ?? [])].map(textOf);
    }

    async function type(id: string, value: string): Promise<void> {
        await fixture.whenStable();
        const input = page().querySelector<HTMLInputElement>(`#${id}`)!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    beforeEach(() => {
        hidden = false;
        spyOnProperty(document, 'hidden').and.callFake(() => hidden);
        jasmine.clock().install();
        jasmine.clock().mockDate(NOW);
    });

    afterEach(() => {
        jasmine.clock().uninstall();
        http.verify();
    });

    describe('comparing with the server', () => {
        it('trusts a look that is less than a minute old', () => {
            open(listOf({ seenAt: december(23, 18, 59) }));
            http.expectNone(`${URL}/check`);
            expect(textOf(page())).toContain('Compared with the server at 18:59');
        });

        it('looks when the last one is older, and shows the list meanwhile', () => {
            open(listOf({ seenAt: december(23, 14, 5) }));
            expect(titles()).toEqual(['Main', 'Training']);
            expect(textOf(page())).toContain('Comparing with the server…');
            expect(isOff(button('Check again')!)).toBeTrue();

            answer(look(), listOf());
            expect(textOf(page())).toContain('Compared with the server at 19:00');
        });

        it('looks once at a time, and leaves the focus where it was', () => {
            open();
            press('Check again');
            button('Check again')!.click();
            answer(look(), listOf());
            expect(focused()).toBe('Check again');
        });

        it('looks when nobody ever has', () => {
            open(
                listOf({
                    configs: [],
                    seenAt: null,
                    start: { ...STARTS_TRAINING, configId: null },
                }),
            );
            answer(look(), listOf());
            answerHistory([]);
            expect(titles()).toEqual(['Main', 'Training']);
        });

        it('looks again when asked to', () => {
            open();
            press('Check again');
            answer(look(), listOf({ configs: [config('main')] }));
            expect(titles()).toEqual(['Main']);
        });

        it('tells the page after every look, which can warn at once then', () => {
            open();
            const told = jasmine.createSpy();
            fixture.componentInstance.news.subscribe(told);
            press('Check again');
            expect(told).not.toHaveBeenCalled();
            answer(look(), listOf({ configs: [config('main', { health: 'broken' })] }));
            expect(badges('Main')).toEqual(['Starts next', 'Incomplete']);
            expect(told).toHaveBeenCalledTimes(1);
        });

        it('does not keep asking by itself', () => {
            open();
            jasmine.clock().tick(600_000);
            expect(http.match(() => true)).toEqual([]);
        });

        it('says why the server could not be read, and keeps the list', () => {
            open(listOf({ seenAt: december(23, 14, 5) }));
            answer(
                look(),
                listOf({
                    seenAt: december(23, 14, 5),
                    serverProblem: 'The hosting panel is not answering.',
                }),
            );
            expect(textOf(page().querySelector('hf-notice'))).toBe(
                'The hosting panel is not answering. You can still edit and save drafts.',
            );
            expect(textOf(page())).toContain('Compared with the server at 14:05');
            expect(titles()).toEqual(['Main', 'Training']);
            // The same second look would fail again, so only a person asks for it.
            http.expectNone(`${URL}/check`);
        });

        it('looks every half minute after a silence, until a look has worked', () => {
            const silent = listOf({ serverProblem: 'The hosting panel is not answering.' });
            open(silent);
            // The page does this once the server answers again.
            fixture.componentInstance.keepLooking();
            answer(look(), silent);
            jasmine.clock().tick(29_999);
            http.expectNone(`${URL}/check`);
            jasmine.clock().tick(1);
            look().error(new ProgressEvent('error'));
            jasmine.clock().tick(30_000);
            answer(look(), listOf());
            expect(page().querySelector('hf-notice')).toBeNull();
            jasmine.clock().tick(600_000);
            http.expectNone(`${URL}/check`);
        });

        it('leaves every config open for work meanwhile, because a draft needs no server', async () => {
            const silent = listOf({
                configs: [
                    config('main'),
                    config('training', { draft: REEDS_DRAFT }),
                    config('friday', NEVER_THERE),
                    config('old', { archived: true }),
                ],
                seenAt: december(23, 14, 5),
                serverProblem: 'The hosting panel is not answering.',
            });
            open(silent, { state: 'silent' });
            answer(look(), silent);
            press('Show archived');
            const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
            const opened = () => navigate.calls.allArgs().map(([address]) => address.toString());

            const links = [...page().querySelectorAll<HTMLElement>('.cfg-row a')];
            expect(links.map(textOf)).toEqual(titles().flatMap(() => ['Edit', 'History']));
            links.forEach((link) => link.click());
            expect(opened()).toEqual(
                ['main', 'training', 'friday', 'old'].flatMap((id) => [
                    `/app/game-server/configs/${id}`,
                    `/app/game-server/configs/${id}/history`,
                ]),
            );

            press('New config');
            await type('gs-new-name', 'Sunday');
            press('Create and edit');
            answer(http.expectOne({ method: 'POST', url: URL }), { id: 'sunday' });
            expect(opened().at(-1)).toBe('/app/game-server/configs/sunday');
        });

        it('keeps the list when the dashboard itself does not answer the look', () => {
            open();
            press('Check again');
            look().error(new ProgressEvent('error'));
            fixture.detectChanges();
            // Without the dashboard, nothing can be saved there either.
            expect(textOf(page().querySelector('hf-notice'))).toBe(
                'The dashboard did not answer. Check your connection, then try again.',
            );
            expect(titles()).toEqual(['Main', 'Training']);

            press('Check again');
            refuse(look(), 409, { message: 'Another check is running.' });
            expect(textOf(page().querySelector('hf-notice'))).toBe(
                'Another check is running. You can still edit and save drafts.',
            );
        });

        it('offers another try when there is no list at all', () => {
            open(null);
            http.expectOne(URL).error(new ProgressEvent('error'));
            fixture.detectChanges();
            expect(textOf(page())).toContain('The configs could not be loaded.');

            press('Try again');
            expect(focused()).toBe('Configuration');
            answer(http.expectOne(URL), listOf());
            answerHistory([]);
            expect(titles()).toEqual(['Main', 'Training']);
        });
    });

    describe('a row', () => {
        const cases: [string, Partial<ConfigSummary>, string[], string][] = [
            ['changed here', {}, [], 'Changed yesterday 21:05 by Nolt'],
            ['changed today', { changedAt: december(23, 18, 40) }, [], 'Changed at 18:40 by Nolt'],
            [
                'changed by someone who left',
                { changedAt: december(1, 9), changedBy: null },
                [],
                'Changed on 1 December, 09:00',
            ],
            [
                'changed elsewhere',
                { changedOutside: true, changedBy: null },
                [],
                'Changed outside the dashboard',
            ],
            [
                'that nobody has changed yet',
                FIRST_SEEN,
                [],
                'Not changed since the dashboard first saw it',
            ],
            [
                'with a draft',
                { draft: REEDS_DRAFT },
                ['Draft'],
                'Changed yesterday 21:05 by Nolt Draft saved at 18:00 by Reed',
            ],
            [
                'with a draft that nobody has put on the server yet',
                { ...FIRST_SEEN, draft: REEDS_DRAFT },
                ['Draft'],
                'Not changed since the dashboard first saw it Draft saved at 18:00 by Reed',
            ],
            [
                'that is only a draft',
                NEVER_THERE,
                ['Not on the server', 'Draft'],
                'Draft saved at 18:00 by Reed It has to be on the server before anyone can switch to it. To put it there, open it with Edit, then choose Review & save.',
            ],
            [
                'that was deleted on the server',
                { onServer: false },
                ['Not on the server'],
                'Changed yesterday 21:05 by Nolt It has to be on the server before anyone can switch to it.',
            ],
            [
                'cut off',
                { health: 'cut_off' },
                ['Cut off'],
                'Changed yesterday 21:05 by Nolt The file on the server is incomplete. To repair it, go back to a complete version in the history.',
            ],
            [
                'cut off on its first way there',
                {
                    health: 'cut_off',
                    changedAt: null,
                    changedBy: null,
                    draft: REEDS_DRAFT,
                },
                ['Cut off', 'Draft'],
                'Draft saved at 18:00 by Reed The file on the server is incomplete. To repair it, put the draft on the server.',
            ],
            [
                'with an incomplete text',
                { health: 'broken', changedOutside: true, changedBy: null },
                ['Incomplete'],
                'Changed outside the dashboard The text on the server is incomplete. To repair it, open it with Edit or go back to an earlier version in the history.',
            ],
            [
                'whose text was incomplete from the start',
                { health: 'broken', ...FIRST_SEEN },
                ['Incomplete'],
                'Not changed since the dashboard first saw it The text on the server is incomplete. To repair it, open it with Edit.',
            ],
            [
                'without its shared files',
                { health: 'missing_file', missingFiles: ['a.txt', 'event/b.txt'] },
                ['File missing'],
                'Changed yesterday 21:05 by Nolt It needs a file that is not on the server: a.txt and event/b.txt.',
            ],
            [
                'whose text the dashboard can’t read or tell',
                { health: 'unknown' },
                [],
                'Changed yesterday 21:05 by Nolt The dashboard can’t tell what the server has of this config. Check again to find out.',
            ],
            [
                'marked as working',
                { works: { change: 2, at: december(20, 20), isLive: true } },
                ['Known to work'],
                'Changed yesterday 21:05 by Nolt',
            ],
            [
                'that is not the version marked as working',
                { works: { change: 2, at: december(20, 20), isLive: false } },
                ['Has a version that works'],
                'Changed yesterday 21:05 by Nolt',
            ],
        ];
        for (const [name, overrides, expected, sentence] of cases) {
            it(`${name}: badges and sentence`, () => {
                open(listOf({ configs: [config('main'), config('training', overrides)] }));
                expect(badges('Training')).toEqual(expected);
                const lines = [...row('Training').querySelectorAll('.cfg-line')].map(textOf);
                expect(lines.join(' ')).toBe(sentence);
            });
        }

        for (const [isLive, color, title] of [
            [true, true, 'The version from 20 December is marked as working.'],
            [
                false,
                false,
                'The version from 20 December is marked as working. It is in the history.',
            ],
        ] as const) {
            it(`vouches only for the version that works, which is live: ${isLive}`, () => {
                const works = { change: 2, at: december(20, 20), isLive };
                open(listOf({ configs: [config('main'), config('training', { works })] }));
                const badge = row('Training').querySelector<HTMLElement>('.badge')!;
                expect(badge.classList.contains('laurel')).toBe(color);
                expect(badge.title).toBe(title);
            });
        }

        it('shows the file name and the ways into the config', () => {
            open();
            expect(textOf(row('Training').querySelector('.cfg-file'))).toBe('config-training.txt');
            const links = [...row('Training').querySelectorAll('a')].map((a) => [
                textOf(a),
                a.getAttribute('href'),
            ]);
            expect(links).toEqual([
                ['Edit', '/app/game-server/configs/training'],
                ['History', '/app/game-server/configs/training/history'],
            ]);
        });

        it('marks the one that starts next, which can be neither switched to nor archived', () => {
            open();
            expect(badges('Main')).toEqual(['Starts next']);
            expect(button('Switch to this', row('Main'))).toBeUndefined();
            expect(button('Archive', row('Main'))).toBeUndefined();
            expect(button('Switch to this', row('Training'))).toBeDefined();
        });

        it('warns when the file of the next start is gone', () => {
            open(listOf({ configs: [config('main', { onServer: false })] }));
            expect(badges('Main')).toEqual(['Starts next', 'Not on the server']);
            expect(textOf(row('Main'))).toContain('Don’t restart the server before it is back.');
        });

        for (const overrides of [
            { onServer: false },
            { health: 'cut_off' },
            { health: 'broken' },
            { health: 'missing_file', missingFiles: ['a.txt'] },
            { health: 'unknown' },
        ] as Partial<ConfigSummary>[]) {
            it(`cannot be switched to, and says why: ${JSON.stringify(overrides)}`, () => {
                open(listOf({ configs: [config('main'), config('training', overrides)] }));
                const target = button('Switch to this', row('Training'))!;
                expect(target.disabled).toBeTrue();
                const reason = document.getElementById(target.getAttribute('aria-describedby')!);
                expect(textOf(reason)).not.toBe('');
            });
        }
    });

    describe('when switching is not possible', () => {
        const locks: [string, Partial<ConfigList>, string][] = [
            [
                'this dashboard only reads',
                { canWrite: false },
                'This dashboard only reads the server for now.',
            ],
            [
                'the hosting panel locks the setting',
                { start: { ...listOf().start, editable: false } },
                'The hosting panel doesn’t let the dashboard change',
            ],
            [
                'the hosting panel hides the setting',
                { start: { file: null, configId: null, editable: false } },
                'The hosting panel doesn’t show which config',
            ],
        ];
        for (const [name, overrides, sentence] of locks) {
            it(`says so instead of offering it: ${name}`, () => {
                open(listOf(overrides));
                expect(textOf(page())).toContain(sentence);
                expect(button('Switch to this')).toBeUndefined();
                expect(textOf(page())).not.toContain('Switch back');
                expect(row('Training').querySelectorAll('a').length).toBe(2);
                expect(button('New config')).toBeDefined();
            });
        }

        it('sends nobody to a way that this dashboard doesn’t have', () => {
            open(
                listOf({
                    configs: [
                        config('main', { health: 'broken' }),
                        config('training', NEVER_THERE),
                    ],
                    canWrite: false,
                }),
            );
            const obstacles = [...page().querySelectorAll('[id^=cfg-obstacle-]')].map(textOf);
            expect(obstacles).toEqual([
                'The text on the server is incomplete.',
                'It has to be on the server before anyone can switch to it.',
            ]);
        });
    });

    describe('while nobody knows how a change ended', () => {
        const busy = listOf({
            busy: {
                id: 9,
                kind: 'put',
                configId: 'main',
                title: 'Main',
                by: 'Reed',
                since: december(23, 18, 40),
            },
        });

        it('names it and holds back every switch', () => {
            open(busy);
            expect(textOf(page().querySelector('hf-notice'))).toContain(
                'Reed started putting Main on the server at 18:40. Nobody can tell yet whether it arrived. The dashboard keeps checking.',
            );
            expect(button('Switch to this', row('Training'))?.disabled).toBeTrue();
        });

        it('keeps checking, also after a look that failed, until it is settled', () => {
            open(busy);
            jasmine.clock().tick(30_000);
            look().error(new ProgressEvent('error'));
            jasmine.clock().tick(30_000);
            answer(look(), listOf());
            expect(button('Switch to this', row('Training'))?.disabled).toBeFalse();
            jasmine.clock().tick(600_000);
            http.expectNone(`${URL}/check`);
        });

        it('asks for nothing in a hidden tab or after the page is left', () => {
            hidden = true;
            open(busy);
            jasmine.clock().tick(90_000);
            expect(http.match(`${URL}/check`)).toEqual([]);
            hidden = false;
            fixture.destroy();
            jasmine.clock().tick(90_000);
            expect(http.match(`${URL}/check`)).toEqual([]);
        });
    });

    describe('switching', () => {
        const starting = (): TestRequest => http.expectOne({ method: 'PUT', url: `${URL}/start` });
        /** The list that the page reads again after a refusal. */
        const reading = (): TestRequest => http.expectOne({ method: 'GET', url: URL });

        /** What the page does after a switch that worked. */
        function settle(): void {
            answerHistory([switched('main', 'training')]);
            answer(look(), listOf({ start: STARTS_TRAINING }));
        }

        it('says what happens, and that a draft is not part of it', () => {
            open(listOf({ configs: [config('main'), config('training', { draft: REEDS_DRAFT })] }));
            press('Switch to this', row('Training'));
            expect(textOf(dialog())).toContain('Switch to Training?');
            // Enter would do something else if the dialog itself had the focus.
            expect(focused()).toBe('Cancel');
            expect(textOf(dialog())).toContain('The server reads it at its next start.');
            expect(textOf(dialog())).toContain(
                'The draft from today isn’t on the server and won’t be used.',
            );
            http.expectNone(`${URL}/start`);

            const question = dialog()!;
            press('Cancel');
            sendClose(question);
            expect(dialog()).toBeNull();
            expect(document.activeElement).toBe(button('Switch to this', row('Training'))!);
        });

        it('tells the page at once, which also names the config of the next start', () => {
            open();
            const told = jasmine.createSpy();
            fixture.componentInstance.news.subscribe(told);
            press('Switch to this', row('Training'));
            press('At the next restart');
            const request = starting();
            expect(told).not.toHaveBeenCalled();
            answer(request, listOf({ start: STARTS_TRAINING }));
            expect(told).toHaveBeenCalledTimes(1);
            settle();
        });

        it('waits for the next restart when asked to', () => {
            open();
            press('Switch to this', row('Training'));
            expect(textOf(dialog())).not.toContain('draft');
            press('At the next restart');
            const request = starting();
            expect(request.request.body).toEqual({
                configId: 'training',
                insteadOf: 'config-main.txt',
            });
            answer(request, listOf({ start: STARTS_TRAINING }));
            settle();

            expect(dialog()).toBeNull();
            expect(power).toEqual([]);
            expect(badges('Training')).toEqual(['Starts next']);
            expect(toast.success).toHaveBeenCalledOnceWith(
                'The server reads Training at its next start.',
            );
        });

        it('restarts a running server only after the switch is known to have worked', () => {
            open();
            press('Switch to this', row('Training'));
            expect(actionsIn(dialog())).toEqual([
                'Cancel',
                'At the next restart',
                'Switch and restart now',
            ]);
            expect(textOf(dialog())).toContain('everyone playing is disconnected');

            press('Switch and restart now');
            expect(power).toEqual([]);
            answer(starting(), listOf({ start: STARTS_TRAINING }));
            expect(power).toEqual([{ signal: 'restart', title: 'Training' }]);
            settle();
        });

        it('starts a server that is off, which disconnects nobody', () => {
            open(listOf(), { state: 'offline' });
            press('Switch to this', row('Training'));
            expect(actionsIn(dialog())).toEqual([
                'Cancel',
                'At the next restart',
                'Switch and start',
            ]);
            expect(textOf(dialog())).not.toContain('disconnected');
            press('Switch and start');
            answer(starting(), listOf({ start: STARTS_TRAINING }));
            expect(power).toEqual([{ signal: 'start', title: 'Training' }]);
            settle();
        });

        it('offers no restart to someone without that right, or while the server is silent', () => {
            open(listOf(), { capabilities: ['configure_game_server'] });
            press('Switch to this', row('Training'));
            expect(actionsIn(dialog())).toEqual(['Cancel', 'At the next restart']);
            expect(textOf(dialog())).not.toContain('disconnected');

            TestBed.resetTestingModule();
            open(listOf(), { state: 'silent' });
            press('Switch to this', row('Training'));
            expect(actionsIn(dialog())).toEqual(['Cancel', 'At the next restart']);
        });

        it('cannot be closed or sent twice while the answer is on its way', () => {
            open();
            press('Switch to this', row('Training'));
            expect(pressEscape()).toBeTrue();
            press('At the next restart');
            expect(pressEscape()).toBeFalse();
            expect(dialog()!.getAttribute('closedby')).toBe('none');
            expect([...dialog()!.querySelectorAll('button')].every(isOff)).toBeTrue();
            button('Switch and restart now')!.click();
            refuse(starting(), 503, { message: 'The hosting panel is not answering.' });
            answer(reading(), listOf());
            expect(textOf(dialog())).toContain('The hosting panel is not answering.');
            expect(isOff(button('Cancel', dialog()!)!)).toBeFalse();
            expect(focused()).toBe('At the next restart');
        });

        it('asks before the page is left, because nobody would restart the server then', () => {
            open();
            press('Switch to this', row('Training'));
            expect(fixture.componentInstance.leavingPrompt).toBeNull();
            press('Switch and restart now');
            expect(fixture.componentInstance.leavingPrompt).toBe(
                'The switch is still on its way to the server. If you leave now, the server is not restarted. Leave anyway?',
            );
            expect(asksBeforeReload()).toBeTrue();
            refuse(starting(), 503, { message: 'The hosting panel is not answering.' });
            answer(reading(), listOf());
            expect(fixture.componentInstance.leavingPrompt).toBeNull();
            expect(asksBeforeReload()).toBeFalse();

            press('At the next restart');
            expect(fixture.componentInstance.leavingPrompt).toBe(
                'The switch is still on its way to the server. Leave anyway?',
            );
            starting();
        });

        it('shows who was faster, and switches from what the server starts with now', () => {
            open(listOf({ configs: [config('main'), config('sky'), config('training')] }));
            press('Switch to this', row('Training'));
            press('Switch and restart now');
            refuse(starting(), 409, {
                message: 'Somebody changed it in the meantime. The server starts with Sky now.',
                code: 'start_changed',
                details: { file: 'config-sky.txt' },
            });
            expect(textOf(dialog())).toContain(
                'Somebody changed it in the meantime. The server starts with Sky now.',
            );
            expect(power).toEqual([]);
            answer(
                look(),
                listOf({
                    configs: [config('sky'), config('main'), config('training')],
                    start: { file: 'config-sky.txt', configId: 'sky', editable: true },
                }),
            );
            answerHistory([]);
            expect(badges('Sky')).toEqual(['Starts next']);

            press('At the next restart');
            const second = starting();
            expect(second.request.body.insteadOf).toBe('config-sky.txt');
            answer(second, listOf({ start: STARTS_TRAINING }));
            settle();
        });

        const refusals: [string, number, { message: string; code?: string }][] = [
            [
                'the server starts',
                409,
                {
                    message:
                        'The server was started a moment ago. Nothing was sent. Try again in a moment.',
                    code: 'server_changing',
                },
            ],
            [
                'the hosting panel refuses',
                503,
                {
                    message:
                        'Its account on the hosting panel needs more rights. The server still starts with the same config as before.',
                },
            ],
            [
                'it is not ready',
                422,
                { message: 'rules.txt is not on the server.', code: 'not_ready' },
            ],
        ];
        for (const [name, status, body] of refusals) {
            it(`says why it was refused, and does not call that unclear: ${name}`, () => {
                open();
                press('Switch to this', row('Training'));
                press('Switch and restart now');
                refuse(starting(), status, body);
                answer(reading(), listOf());
                expect(textOf(dialog()!.querySelector('[role=alert]'))).toBe(body.message);
                expect(textOf(dialog())).not.toContain('Nobody can tell');
                expect(power).toEqual([]);
                http.expectNone(`${URL}/check`);
                expect(isOff(button('At the next restart', dialog()!)!)).toBeFalse();
            });
        }

        // Two officers can be at it at once, and the button is still there for one of them.
        it('shows the list as it is when the config was archived in the meantime', () => {
            const message = 'This config is in the archive. Take it out first.';
            open();
            press('Switch to this', row('Training'));
            press('At the next restart');
            refuse(starting(), 409, { message });
            answer(
                reading(),
                listOf({ configs: [config('main'), config('training', { archived: true })] }),
            );
            expect(titles()).toEqual(['Main']);
            expect(textOf(dialog()!.querySelector('[role=alert]'))).toBe(message);

            const question = dialog()!;
            press('Cancel');
            sendClose(question);
            expect(focused()).toBe('Configuration');
        });

        it('has nothing left to do when somebody else switched to the same config', () => {
            open();
            press('Switch to this', row('Training'));
            press('At the next restart');
            refuse(starting(), 409, {
                message: 'Reed already switched to Training.',
                code: 'start_changed',
            });
            answer(look(), listOf({ start: STARTS_TRAINING }));
            answerHistory([]);
            expect(textOf(dialog())).toContain('The server starts with Training already.');
            expect(actionsIn(dialog())).toEqual(['Close']);
            expect(focused()).toBe('Close');
        });

        it('never takes a lost answer for a failure or a success', () => {
            open();
            press('Switch to this', row('Training'));
            press('Switch and restart now');
            starting().error(new ProgressEvent('error'));
            fixture.detectChanges();
            expect(textOf(dialog())).toContain(
                'Nobody can tell yet whether the switch arrived. The dashboard keeps checking.',
            );
            expect(actionsIn(dialog())).toEqual(['Close']);
            expect(focused()).toBe('Close');
            expect(power).toEqual([]);
            expect(toast.success).not.toHaveBeenCalled();
            answer(look(), listOf());
        });

        it('really keeps checking after a lost answer, and says how it ended', () => {
            open();
            press('Switch to this', row('Training'));
            press('Switch and restart now');
            starting().error(new ProgressEvent('error'));
            look().error(new ProgressEvent('error'));
            jasmine.clock().tick(30_000);
            answer(look(), listOf({ serverProblem: 'The hosting panel is not answering.' }));
            expect(textOf(dialog())).toContain('Nobody can tell yet whether the switch arrived.');
            jasmine.clock().tick(30_000);
            answer(look(), listOf({ start: STARTS_TRAINING }));
            answerHistory([]);
            expect(textOf(dialog())).toContain(
                'The switch arrived. The server reads Training at its next start. It was not restarted.',
            );
            expect(power).toEqual([]);
            jasmine.clock().tick(600_000);
            http.expectNone(`${URL}/check`);
        });

        for (const title of ['Main', 'Friday 26.12.']) {
            it(`says when a switch whose answer got lost did not arrive: ${title}`, () => {
                const list = () =>
                    listOf({ configs: [config('main', { title }), config('training')] });
                open(list());
                press('Switch to this', row('Training'));
                press('At the next restart');
                starting().error(new ProgressEvent('error'));
                fixture.detectChanges();
                answer(look(), list());
                const start = title.replace(/\.$/, '');
                expect(textOf(dialog())).toContain(
                    `The switch has not arrived so far. The server starts with ${start}. Close this and try again in a minute.`,
                );
            });
        }

        it('does not restart when the server starts with something else after all', () => {
            open();
            press('Switch to this', row('Training'));
            press('Switch and restart now');
            answer(starting(), listOf());
            expect(dialog()).not.toBeNull();
            expect(power).toEqual([]);
            expect(toast.success).not.toHaveBeenCalled();
            answer(look(), listOf());
        });

        it('does not restart when the API could not tell how the switch ended', () => {
            open();
            press('Switch to this', row('Training'));
            press('Switch and restart now');
            const unsettled = listOf({
                // The panel may show the new one before the API has seen it settle.
                start: STARTS_TRAINING,
                busy: {
                    id: 9,
                    kind: 'start',
                    configId: 'training',
                    title: 'Training',
                    by: 'Nolt',
                    since: NOW.toISOString(),
                },
            });
            answer(starting(), unsettled);
            answerHistory([]);
            expect(textOf(dialog())).toContain('Nobody can tell yet');
            expect(power).toEqual([]);
            answer(look(), unsettled);
            expect(textOf(dialog())).toContain('Nobody can tell yet');
            expect(textOf(page())).toContain('Nolt started switching to Training at 19:00.');
        });
    });

    describe('when somebody else changes something while the page is open', () => {
        const BEFORE = listOf({ revision: 'r1' });
        const TRAINING_NEXT = listOf({ start: STARTS_TRAINING, revision: 'r2' });
        const reading = (): TestRequest => http.expectOne({ method: 'GET', url: URL });

        /** The page asks for the status all the time, and that names the revision of the newest list. */
        function hear(revision?: string): void {
            const config = { starts: 'config-main.txt', startsTitle: 'Main', revision };
            fixture.componentRef.setInput('status', {
                availability: 'available',
                state: 'running',
                availableSignals: ['restart', 'stop'],
                config: { ...config, waiting: 'nothing', incomplete: [] },
            });
            fixture.detectChanges();
        }

        it('reads the list again, so that it says what the server has now', () => {
            open(BEFORE);
            hear('r1');
            http.expectNone(URL);

            hear('r2');
            answer(reading(), TRAINING_NEXT);
            answerHistory([switched('main', 'training')]);
            expect(badges('Training')).toContain('Starts next');
            expect(badges('Main')).not.toContain('Starts next');
            expect(button('Switch back to Main')).toBeTruthy();
            hear('r2');
            http.expectNone(URL);

            const changed = config('training', { changedAt: december(23, 18, 58), draft: null });
            hear('r3');
            answer(reading(), {
                ...TRAINING_NEXT,
                configs: [changed, config('friday', NEVER_THERE)],
                revision: 'r3',
            });
            expect(titles()).toEqual(['Training', 'Friday']);
            expect(textOf(row('Training'))).toContain('Changed at 18:58 by Nolt');
        });

        it('reads it only once more while the status is still the older one', () => {
            open(BEFORE);
            hear('r0');
            answer(reading(), BEFORE);
            hear('r0');
            hear('r1');
            expect(http.match(URL)).toEqual([]);

            // Somebody has taken a change back, and this time the list is the older one.
            hear('r0');
            expect(http.match(URL).length).toBe(1);
        });

        it('reads it once at a time', () => {
            open(BEFORE);
            hear('r2');
            const request = reading();
            hear('r3');
            expect(http.match(URL)).toEqual([]);
            answer(request, { ...BEFORE, revision: 'r2' });
            hear('r3');
            expect(http.match(URL).length).toBe(1);
        });

        it('tries again after half a minute when the list does not come, and stays quiet', () => {
            open(BEFORE);
            hear('r2');
            refuse(reading(), 500, {});
            jasmine.clock().tick(29_999);
            hear('r2');
            http.expectNone(URL);
            jasmine.clock().tick(1);
            hear('r2');
            answer(reading(), TRAINING_NEXT);
            answerHistory([]);
            expect(badges('Training')).toContain('Starts next');
            expect(toast.error).not.toHaveBeenCalled();
        });

        it('leaves the list alone under an open question, which is about what it showed', () => {
            open(BEFORE);
            press('Switch to this', row('Training'));
            hear('r2');
            http.expectNone(URL);

            press('Cancel');
            hear('r2');
            const request = reading();
            press('Rename', row('Training'));
            answer(request, TRAINING_NEXT);
            expect(badges('Main')).toEqual(['Starts next']);

            press('Cancel');
            hear('r2');
            answer(reading(), TRAINING_NEXT);
            answerHistory([]);
            expect(badges('Training')).toEqual(['Starts next']);
        });

        it('knows of no change as long as the API names no revision', () => {
            for (const [ofList, ofStatus] of [[undefined, 'r2'], ['r1'], []]) {
                open(listOf({ revision: ofList }));
                hear(ofStatus);
                http.expectNone(URL);
                TestBed.resetTestingModule();
            }
            open(BEFORE);
            for (const config of [null, undefined]) {
                const status = { availability: 'available', availableSignals: [], config };
                fixture.componentRef.setInput('status', status);
                fixture.detectChanges();
            }
            expect(http.match(URL)).toEqual([]);
        });

        describe('and moves nobody who is reading further down', () => {
            /** Opens the list with little room, and goes down to something in it. */
            function openAt(find: () => HTMLElement): { target: HTMLElement; scrolled: number } {
                open(BEFORE);
                page().style.cssText = 'display: block; height: 60px; overflow: auto';
                const target = find();
                target.focus();
                target.scrollIntoView();
                expect(page().scrollTop).toBeGreaterThan(0);
                return { target, scrolled: page().scrollTop };
            }

            it('leaves the focus on what they were at, also when its row moved', () => {
                const { target, scrolled } = openAt(() => row('Training').querySelectorAll('a')[1]);
                hear('r2');
                const [main, training] = BEFORE.configs;
                answer(reading(), { ...TRAINING_NEXT, configs: [training, main] });
                answerHistory([]);
                expect(titles()).toEqual(['Training', 'Main']);
                TestBed.tick();
                expect(document.activeElement).toBe(target);
                expect(page().scrollTop).toBe(scrolled);
            });

            it('puts the focus on the heading without going there when the button is gone', () => {
                const { scrolled } = openAt(() => button('Archive', row('Training'))!);
                hear('r2');
                answer(reading(), TRAINING_NEXT);
                answerHistory([]);
                expect(focused()).toBe('Configuration');
                expect(page().scrollTop).toBe(scrolled);
            });

            it('does the same when the list comes from a look at the server', () => {
                const { scrolled } = openAt(() => button('Archive', row('Training'))!);
                fixture.componentInstance.keepLooking();
                answer(look(), TRAINING_NEXT);
                answerHistory([]);
                expect(focused()).toBe('Configuration');
                expect(page().scrollTop).toBe(scrolled);
            });
        });
    });

    describe('switching back', () => {
        it('stands on the panel after a switch, whoever made it', () => {
            open(listOf({ start: STARTS_TRAINING }), { history: [switched('main', 'training')] });
            press('Switch back to Main');
            expect(textOf(dialog())).toContain('Switch to Main?');
            press('At the next restart');
            const request = http.expectOne(`${URL}/start`);
            expect(request.request.body).toEqual({
                configId: 'main',
                insteadOf: 'config-training.txt',
            });
            answer(request, listOf());
            answerHistory([switched('training', 'main'), switched('main', 'training')]);
            answer(look(), listOf());
            expect(textOf(page())).not.toContain('Switch back');
        });

        for (const health of ['cut_off', 'broken'] as const) {
            it(`is not offered to a config that cannot run: ${health}`, () => {
                open(
                    listOf({
                        configs: [config('main', { health }), config('training')],
                        start: STARTS_TRAINING,
                    }),
                    { history: [switched('main', 'training')] },
                );
                expect(textOf(page())).not.toContain('Switch back');
            });
        }

        it('is not offered to a config that was archived', () => {
            open(
                listOf({
                    configs: [config('main', { archived: true }), config('training')],
                    start: STARTS_TRAINING,
                }),
                { history: [switched('main', 'training')] },
            );
            expect(textOf(page())).not.toContain('Switch back');
        });

        it('ignores a history that comes late, when the server starts with another one by then', () => {
            const configs = [config('main'), config('sky'), config('training')];
            open(null);
            answer(http.expectOne(URL), listOf({ configs, start: STARTS_TRAINING }));
            const late = http.expectOne((r) => r.url === `${URL}/training/history`);
            press('Check again');
            answer(look(), listOf({ configs }));
            const history = http.expectOne((r) => r.url === `${URL}/main/history`);
            answer(history, { changes: [switched('sky', 'main')], more: false });
            if (!late.cancelled) {
                answer(late, { changes: [switched('main', 'training')], more: false });
            }
            expect(button('Switch back to Sky')).toBeDefined();
        });

        it('is left out quietly when the history does not answer', () => {
            open(null);
            answer(http.expectOne(URL), listOf());
            http.expectOne((r) => r.url === `${URL}/main/history`).error(
                new ProgressEvent('error'),
            );
            fixture.detectChanges();
            expect(textOf(page())).not.toContain('Switch back');
            expect(toast.error).not.toHaveBeenCalled();
        });
    });

    describe('a new config', () => {
        const creating = (): TestRequest => http.expectOne({ method: 'POST', url: URL });

        it('gets its file name from the title and opens in the editor', async () => {
            open();
            const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
            press('New config');
            expect(button('Create and edit')?.disabled).toBeTrue();

            await type('gs-new-name', 'Friday Night');
            expect(page().querySelector<HTMLInputElement>('#gs-new-file')!.value).toBe(
                'config-friday-night.txt',
            );
            press('Create and edit');
            const request = creating();
            expect(request.request.body).toEqual({
                title: 'Friday Night',
                file: 'config-friday-night.txt',
                copyOf: 'main',
            });
            answer(request, { id: 'friday' });
            expect(dialog()).toBeNull();
            expect(navigate).toHaveBeenCalledOnceWith(['/app/game-server/configs', 'friday']);
        });

        it('keeps a file name that somebody typed, and checks it while they type', async () => {
            open();
            press('New config');
            await type('gs-new-file', 'Friday.txt');
            expect(textOf(dialog())).toContain('has to look like config-friday-night.txt');
            await type('gs-new-file', 'config-main.txt');
            expect(textOf(dialog())).toContain('There is already a config-main.txt.');
            await type('gs-new-file', 'config-friday.txt');
            await type('gs-new-name', 'Something else');
            expect(page().querySelector<HTMLInputElement>('#gs-new-file')!.value).toBe(
                'config-friday.txt',
            );
            expect(button('Create and edit')?.disabled).toBeFalse();
        });

        it('starts from the config that Copy was pressed on', async () => {
            open();
            press('Copy', row('Training'));
            expect(textOf(dialog()!.querySelector('h2'))).toBe('Copy Training');
            await type('gs-new-name', 'Recruits');
            expect(page().querySelector<HTMLSelectElement>('#gs-new-source')!.value).toBe(
                'training',
            );
            press('Create and edit');
            const request = creating();
            expect(request.request.body.copyOf).toBe('training');
            refuse(request, 409, { message: 'There is already a file with this name.' });
            expect(textOf(dialog())).toContain('There is already a file with this name.');
            expect(focused()).toBe('Create and edit');
        });

        it('stays open until the answer is there, which could land in another dialog', async () => {
            open();
            press('New config');
            await type('gs-new-name', 'Friday Night');
            press('Create and edit');
            expect(pressEscape()).toBeFalse();
            expect(dialog()!.getAttribute('closedby')).toBe('none');
            expect([...dialog()!.querySelectorAll('button')].every(isOff)).toBeTrue();
            button('Create and edit')!.click();
            refuse(creating(), 409, { message: 'There is already a file with this name.' });
            expect(pressEscape()).toBeTrue();
            expect(dialog()!.hasAttribute('closedby')).toBeFalse();
            press('Cancel');
            expect(dialog()).toBeNull();
        });
    });

    describe('deleting a draft', () => {
        const withDraft = (draft: ConfigSummary['draft'] = REEDS_DRAFT): ConfigList =>
            listOf({
                configs: [
                    config('main'),
                    config('training', { draft }),
                    config('old', { archived: true }),
                ],
            });
        const deleting = (): TestRequest =>
            http.expectOne({ method: 'DELETE', url: `${URL}/training/draft?change=4` });
        const reading = (): TestRequest => http.expectOne({ method: 'GET', url: URL });

        it('asks first, and says whose it is and what stays', () => {
            open(withDraft());
            press('Delete draft', row('Training'));
            expect(textOf(dialog()!.querySelector('h2'))).toBe('Delete the draft of Training?');
            expect(textOf(dialog())).toContain('Draft saved at 18:00 by Reed.');
            expect(textOf(dialog())).toContain(
                'The server stays as it is. The draft stays in the history under Earlier drafts.',
            );
            expect(focused()).toBe('Cancel');

            const question = dialog()!;
            press('Cancel');
            sendClose(question);
            expect(dialog()).toBeNull();
            expect(focused()).toBe('Delete draft');
        });

        it('deletes the one that the row showed, and nothing on the server', () => {
            open(withDraft());
            press('Delete draft', row('Training'));
            press('Delete draft');
            deleting().flush(null, { status: 204, statusText: 'No Content' });
            answer(reading(), withDraft(null));
            expect(dialog()).toBeNull();
            expect(toast.success).toHaveBeenCalledOnceWith(
                'The draft of Training is deleted. Nothing on the server changed.',
            );
            expect(badges('Training')).toEqual([]);
            expect(button('Delete draft', row('Training'))).toBeUndefined();
            expect(focused()).toBe('Configuration');
        });

        const newer = { change: 6, savedAt: december(23, 18, 55), savedBy: 'Nolt' };
        for (const [name, details, sentence] of [
            [
                'somebody saved a newer one',
                newer,
                'Nolt saved a newer draft at 18:55. Nothing was deleted.',
            ],
            [
                'a former member saved a newer one',
                { ...newer, savedBy: null },
                'Somebody saved a newer draft at 18:55. Nothing was deleted.',
            ],
            [
                'it is not open anymore',
                {},
                'This draft is not open anymore. Somebody put it on the server or deleted it.',
            ],
        ] as [string, Partial<typeof newer>, string][]) {
            it(`says so when somebody was faster, and shows the list as it is: ${name}`, () => {
                open(withDraft());
                press('Delete draft', row('Training'));
                press('Delete draft');
                refuse(deleting(), 409, {
                    message: 'What the API says to somebody who saves a draft.',
                    code: 'newer_draft',
                    details,
                });
                expect(textOf(dialog()!.querySelector('[role=alert]'))).toBe(sentence);
                expect(actionsIn(dialog())).toEqual(['Close']);
                expect(focused()).toBe('Close');
                expect(toast.success).not.toHaveBeenCalled();

                answer(reading(), withDraft('savedAt' in details ? newer : null));
                const question = dialog()!;
                press('Close');
                sendClose(question);
                expect(focused()).toBe('savedAt' in details ? 'Delete draft' : 'Configuration');
            });
        }

        it('says why it was refused, and can be tried again', () => {
            open(withDraft());
            press('Delete draft', row('Training'));
            press('Delete draft');
            refuse(deleting(), 429, { message: 'ThrottlerException: Too Many Requests' });
            expect(textOf(dialog()!.querySelector('[role=alert]'))).toBe(
                'That was too often in a short time. Wait a minute, then try again.',
            );
            http.expectNone({ method: 'GET', url: URL });

            press('Delete draft');
            expect(dialog()!.querySelector('[role=alert]')).toBeNull();
            const message = 'Nolt is putting this draft on the server, so it can’t be deleted.';
            refuse(deleting(), 409, { message, code: 'busy' });
            expect(textOf(dialog()!.querySelector('[role=alert]'))).toBe(message);
            expect(actionsIn(dialog())).toEqual(['Cancel', 'Delete draft']);
        });

        it('stays open until the answer is there, and asks only once for it', () => {
            open(withDraft());
            press('Delete draft', row('Training'));
            expect(pressEscape()).toBeTrue();
            press('Delete draft');
            expect(pressEscape()).toBeFalse();
            expect(dialog()!.getAttribute('closedby')).toBe('none');
            expect([...dialog()!.querySelectorAll('button')].every(isOff)).toBeTrue();
            button('Delete draft', dialog()!)!.click();
            deleting();
        });

        it('is not offered where nothing would be left, or where there is none', () => {
            open(
                listOf({
                    configs: [config('main'), config('training', NEVER_THERE)],
                }),
            );
            expect(button('Delete draft')).toBeUndefined();
        });
    });

    describe('putting the list in order', () => {
        it('renames a config without touching its file', async () => {
            open();
            press('Rename', row('Training'));
            await type('gs-rename-name', ' Drill ');
            press('Rename');
            const request = http.expectOne({ method: 'PATCH', url: `${URL}/training` });
            expect(request.request.body).toEqual({ title: 'Drill' });
            answer(request, config('training', { title: 'Drill' }));
            answer(
                http.expectOne(URL),
                listOf({ configs: [config('main'), config('training', { title: 'Drill' })] }),
            );
            expect(dialog()).toBeNull();
            expect(titles()).toEqual(['Main', 'Drill']);
        });

        it('stays open until the new name is stored', async () => {
            open();
            press('Rename', row('Training'));
            await type('gs-rename-name', 'Drill');
            press('Rename');
            expect(pressEscape()).toBeFalse();
            expect(dialog()!.getAttribute('closedby')).toBe('none');
            expect([...dialog()!.querySelectorAll('button')].every(isOff)).toBeTrue();
            button('Rename', dialog()!)!.click();
            const request = http.expectOne({ method: 'PATCH', url: `${URL}/training` });
            refuse(request, 409, { message: 'Another config has this name.' });
            expect(textOf(dialog())).toContain('Another config has this name.');
            expect(focused()).toBe('Rename');
            expect(pressEscape()).toBeTrue();
        });

        it('hides archived configs until somebody asks for them, and brings them back', () => {
            open(listOf({ configs: [config('main'), config('old', { archived: true })] }));
            expect(titles()).toEqual(['Main']);

            press('Show archived');
            expect(titles()).toEqual(['Main', 'Old']);
            expect(badges('Old')).toEqual(['Archived']);
            expect(button('Switch to this', row('Old'))).toBeUndefined();

            press('Bring back', row('Old'));
            const request = http.expectOne({ method: 'PATCH', url: `${URL}/old` });
            expect(request.request.body).toEqual({ archived: false });
            answer(request, config('old'));
            answer(http.expectOne(URL), listOf({ configs: [config('main'), config('old')] }));
            expect(titles()).toEqual(['Main', 'Old']);
            expect(button('Hide archived')).toBeUndefined();
            expect(focused()).toBe('Archive');
        });

        it('has the config of the next start in the list, also when that is in the archive', () => {
            const [main, training] = listOf().configs;
            const archived = config('training', { archived: true });
            open(listOf({ configs: [archived, main], start: STARTS_TRAINING }));
            expect(titles()).toEqual(['Training', 'Main']);
            expect(badges('Training')).toEqual(['Starts next', 'Archived']);
            expect(button('Switch to this', row('Training'))).toBeUndefined();
            // There is nothing else in the archive.
            expect(button('Show archived')).toBeUndefined();

            press('Bring back', row('Training'));
            const request = http.expectOne({ method: 'PATCH', url: `${URL}/training` });
            expect(request.request.body).toEqual({ archived: false });
            answer(request, training);
            const old = config('old', { archived: true });
            answer(
                http.expectOne(URL),
                listOf({ configs: [training, main, old], start: STARTS_TRAINING }),
            );
            expect(badges('Training')).toEqual(['Starts next']);
            expect(button('Archive', row('Training'))).toBeUndefined();
            press('Show archived');
            expect(titles()).toEqual(['Training', 'Main', 'Old']);
        });

        it('keeps the keyboard at the list when the archived row is gone', () => {
            open();
            press('Archive', row('Training'));
            button('Archive', row('Training'))!.click();
            answer(http.expectOne(`${URL}/training`), config('training', { archived: true }));
            answer(
                http.expectOne(URL),
                listOf({ configs: [config('main'), config('training', { archived: true })] }),
            );
            expect(focused()).toBe('Show archived');
        });

        it('says why a config could not be archived, and shows what made the list an old one', () => {
            open();
            press('Archive', row('Training'));
            refuse(http.expectOne(`${URL}/training`), 409, {
                message: 'The server starts with this config.',
            });
            expect(toast.error).toHaveBeenCalledOnceWith('The server starts with this config.');
            answer(http.expectOne(URL), listOf({ start: STARTS_TRAINING }));
            answerHistory([]);
            expect(badges('Training')).toEqual(['Starts next']);
            expect(button('Archive', row('Training'))).toBeUndefined();
        });

        it('keeps the button when the dashboard did not answer', () => {
            open();
            press('Archive', row('Training'));
            refuse(http.expectOne(`${URL}/training`), 500, {});
            expect(toast.error).toHaveBeenCalledTimes(1);
            http.expectNone(URL);
            expect(focused()).toBe('Archive');
            expect(isOff(button('Archive', row('Training'))!)).toBeFalse();
        });
    });
});
