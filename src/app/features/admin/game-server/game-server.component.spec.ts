import { Component, NO_ERRORS_SCHEMA } from '@angular/core';
import { CommonModule } from '@angular/common';
import { By } from '@angular/platform-browser';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ConfigPanelComponent } from './config-panel/config-panel.component';
import { GameServerComponent } from './game-server.component';
import {
    GameServerConfigStatus,
    GameServerPowerSignal,
    GameServerStatus,
} from '../../../core/models/game-server.model';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { StatTileComponent } from '../../../shared/components/stat-tile/stat-tile.component';

const EVERYTHING = ['control_game_server', 'reinstall_game_server', 'configure_game_server'];

/** What the API offers in each state. */
const SIGNALS: Record<string, GameServerPowerSignal[]> = {
    offline: ['start', 'restart'],
    starting: ['restart', 'stop'],
    running: ['restart', 'stop'],
    stopping: ['restart', 'kill'],
};

function status(overrides: Partial<GameServerStatus> = {}): GameServerStatus {
    const state = overrides.state === undefined ? 'running' : overrides.state;
    return {
        availability: 'available',
        problem: null,
        name: 'Lords | Linebattle',
        address: '203.0.113.7:20100',
        condition: 'ready',
        state,
        live: true,
        availableSignals: state ? SIGNALS[state] : [],
        canReinstall: true,
        uptimeMs: 60_000,
        cpuPercent: 10,
        cpuLimitPercent: 200,
        memoryBytes: 1024,
        memoryLimitBytes: null,
        diskBytes: 1024,
        diskLimitBytes: null,
        networkRxBytes: 1024,
        networkTxBytes: 1024,
        ...overrides,
    };
}

function config(overrides: Partial<GameServerConfigStatus> = {}): GameServerConfigStatus {
    return {
        starts: 'config-main.txt',
        startsTitle: 'Main',
        waiting: 'nothing',
        incomplete: [],
        ...overrides,
    };
}

/** The hosting panel does not answer. */
const SILENT: Partial<GameServerStatus> = {
    availability: 'unavailable',
    problem: 'The game panel is not answering.',
    state: null,
    name: null,
    canReinstall: false,
};

/** Only what the page asks of the list of configs, which has its own spec. */
@Component({
    selector: 'app-config-panel',
    template: '',
    standalone: false,
    providers: [{ provide: ConfigPanelComponent, useExisting: ConfigPanelStub }],
})
class ConfigPanelStub {
    looking = false;
    readonly keepLooking = jasmine.createSpy('keepLooking');
}

describe('GameServerComponent (T-0318)', () => {
    /** Runs a test in fake time and ends it by leaving the page, which must leave no timer. */
    function visit(run: () => void): () => void {
        return fakeAsync(
            () => {
                try {
                    run();
                } finally {
                    fixture.destroy();
                }
            },
            { flush: false },
        );
    }

    let fixture: ComponentFixture<GameServerComponent>;
    let http: HttpTestingController;
    let toast: jasmine.SpyObj<ToastService>;
    let hidden: boolean;

    /** Open the page as someone holding `capabilities`. */
    function open(capabilities: string[] = EVERYTHING): void {
        toast = jasmine.createSpyObj<ToastService>('ToastService', ['success', 'error']);
        TestBed.configureTestingModule({
            imports: [CommonModule],
            declarations: [GameServerComponent, ConfigPanelStub, StatTileComponent],
            providers: [
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                {
                    provide: AuthService,
                    useValue: { hasCapability: (c: string) => capabilities.includes(c) },
                },
                { provide: ToastService, useValue: toast },
            ],
            schemas: [NO_ERRORS_SCHEMA],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(GameServerComponent);
        fixture.detectChanges();
        tick(0);
    }

    /** Answer the outstanding status request. */
    function answer(overrides: Partial<GameServerStatus> = {}): void {
        http.expectOne('/api/game-server').flush(status(overrides));
        fixture.detectChanges();
    }

    /** Let time pass until the page asks for the status again, and answer. Returns the wait. */
    function nextRequestAfter(overrides: Partial<GameServerStatus> = {}): number {
        for (let waited = 0; waited <= 60_000; waited += 100) {
            const [request] = http.match('/api/game-server');
            if (request) {
                request.flush(status(overrides));
                fixture.detectChanges();
                return waited;
            }
            tick(100);
        }
        return Infinity;
    }

    /** Open the page and answer its first request. */
    function openOn(overrides: Partial<GameServerStatus> = {}, capabilities?: string[]): void {
        open(capabilities);
        answer(overrides);
    }

    function page(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    function text(): string {
        return (page().textContent ?? '').replace(/\s+/g, ' ');
    }

    function configPanel(): Element | null {
        return page().querySelector('app-config-panel');
    }

    function button(label: string): HTMLButtonElement | undefined {
        return [...page().querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    }

    function press(label: string): void {
        const target = button(label);
        if (!target || target.disabled) throw new Error(`"${label}" cannot be pressed`);
        target.click();
        fixture.detectChanges();
    }

    /** The power buttons in order, with the ones that cannot be pressed in brackets. */
    function power(): string[] {
        return [...page().querySelectorAll<HTMLButtonElement>('.gs-power button')].map((b) => {
            const label = b.textContent?.trim() ?? '';
            return b.disabled ? `(${label})` : label;
        });
    }

    function openDialog(): string | null {
        return page().querySelector('dialog[open] h2')?.textContent ?? null;
    }

    function powerRequest(signal: GameServerPowerSignal): TestRequest {
        const request = http.expectOne('/api/game-server/power');
        expect(request.request.body).toEqual({ signal });
        return request;
    }

    function setHidden(value: boolean): void {
        hidden = value;
        document.dispatchEvent(new Event('visibilitychange'));
        tick(0);
    }

    beforeEach(() => {
        hidden = false;
        spyOnProperty(document, 'hidden').and.callFake(() => hidden);
    });

    afterEach(() => http.verify());

    describe('power buttons', () => {
        const expected: Record<string, string[]> = {
            offline: ['Start', 'Restart', '(Stop)'],
            starting: ['(Start)', 'Restart', 'Stop'],
            running: ['(Start)', 'Restart', 'Stop'],
            stopping: ['(Start)', 'Restart', 'Kill'],
        };
        for (const state of Object.keys(expected)) {
            it(
                `match the hosting panel while the server is ${state}`,
                visit(() => {
                    openOn({ state: state as GameServerStatus['state'] });
                    expect(power()).toEqual(expected[state]);
                }),
            );
        }

        it(
            'act at once, without asking, and show what the server did',
            visit(() => {
                openOn({ state: 'running' });

                press('Stop');
                expect(openDialog()).toBeNull();
                powerRequest('stop').flush(status({ state: 'stopping' }));
                fixture.detectChanges();

                expect(page().querySelector('.gs-state')?.textContent?.trim()).toBe('Stopping');
                expect(power()).toEqual(['(Start)', 'Restart', 'Kill']);
            }),
        );

        it(
            'cannot be pressed again while an action is on its way',
            visit(() => {
                openOn({ state: 'offline' });
                press('Start');
                expect(power()).toEqual(['(Start)', '(Restart)', '(Stop)']);
                powerRequest('start').flush(status({ state: 'starting' }));
            }),
        );

        it(
            'show why the server refused, then look again',
            visit(() => {
                openOn({ state: 'running' });
                press('Stop');
                powerRequest('stop').flush(
                    { message: 'The server is offline, so it cannot be stopped right now.' },
                    { status: 409, statusText: 'Conflict' },
                );
                expect(toast.error).toHaveBeenCalledOnceWith(
                    'The server is offline, so it cannot be stopped right now.',
                );
                tick(0);
                answer({ state: 'offline' });
                expect(power()).toEqual(['Start', 'Restart', '(Stop)']);
            }),
        );

        it(
            'do not claim to know what happened when no answer came back',
            visit(() => {
                openOn({ state: 'running' });
                press('Stop');
                powerRequest('stop').error(new ProgressEvent('error'));
                expect(toast.error.calls.mostRecent().args[0]).toContain(
                    'Check the server’s status',
                );
                tick(0);
                answer();
            }),
        );
    });

    describe('Kill', () => {
        it(
            'asks first, and only sends once confirmed',
            visit(() => {
                openOn({ state: 'stopping' });

                press('Kill');
                expect(openDialog()).toBe('Kill the server?');
                http.expectNone('/api/game-server/power');

                press('Kill server');
                expect(openDialog()).toBeNull();
                powerRequest('kill').flush(status({ state: 'offline' }));
            }),
        );

        it(
            'sends nothing when cancelled',
            visit(() => {
                openOn({ state: 'stopping' });
                press('Kill');
                press('Cancel');
                expect(openDialog()).toBeNull();
                http.expectNone('/api/game-server/power');
            }),
        );

        it(
            'stops asking once the server has gone down by itself',
            visit(() => {
                openOn({ state: 'stopping' });
                press('Kill');
                tick(1_000);
                answer({ state: 'offline' });
                expect(openDialog()).toBeNull();
            }),
        );
    });

    describe('reinstalling', () => {
        it(
            'asks first, then starts and says so',
            visit(() => {
                openOn();

                press('Reinstall server');
                expect(openDialog()).toBe('Reinstall the server?');
                http.expectNone('/api/game-server/reinstall');

                press('Yes, reinstall it');
                const installing = status({
                    state: null,
                    condition: 'installing',
                    availableSignals: [],
                    canReinstall: false,
                });
                http.expectOne('/api/game-server/reinstall').flush(installing);
                fixture.detectChanges();

                expect(toast.success).toHaveBeenCalledTimes(1);
                expect(page().querySelector('.gs-state')?.textContent?.trim()).toBe('Installing');
                expect(power()).toEqual(['(Start)', '(Restart)', '(Stop)']);
                expect(button('Reinstall server')?.disabled).toBeTrue();
            }),
        );
    });

    describe('each capability on its own', () => {
        it(
            'control_game_server: the power buttons and nothing else',
            visit(() => {
                openOn({}, ['control_game_server']);
                expect(power().length).toBe(3);
                expect(button('Reinstall server')).toBeUndefined();
                expect(configPanel()).toBeNull();
            }),
        );

        it(
            'reinstall_game_server: reinstalling and nothing else',
            visit(() => {
                openOn({}, ['reinstall_game_server']);
                expect(power()).toEqual([]);
                expect(button('Reinstall server')).toBeDefined();
                expect(configPanel()).toBeNull();
            }),
        );

        it(
            'configure_game_server: the configuration panel and nothing else',
            visit(() => {
                openOn({}, ['configure_game_server']);
                expect(power()).toEqual([]);
                expect(button('Reinstall server')).toBeUndefined();
                expect(configPanel()).not.toBeNull();
            }),
        );
    });

    describe('the list of configs', () => {
        it(
            'is there before the first answer and stays while the hosting panel is silent',
            visit(() => {
                open(['configure_game_server']);
                const panel = configPanel();
                expect(panel).not.toBeNull();

                http.expectOne('/api/game-server').error(new ProgressEvent('error'));
                fixture.detectChanges();
                expect(configPanel()).toBe(panel);

                tick(5_000);
                answer(SILENT);
                expect(configPanel()).toBe(panel);

                tick(3_000);
                answer();
                expect(configPanel()).toBe(panel);
            }),
        );

        function stub(): ConfigPanelStub {
            return fixture.debugElement.query(By.directive(ConfigPanelStub)).componentInstance;
        }

        const lost: [string, () => void][] = [
            ['the hosting panel was silent', () => answer(SILENT)],
            [
                'the dashboard did not answer',
                () => http.expectOne('/api/game-server').error(new ProgressEvent('error')),
            ],
        ];
        for (const [name, lose] of lost) {
            it(
                `is compared with the server again, once, after ${name}`,
                visit(() => {
                    openOn();
                    const { keepLooking } = stub();
                    tick(3_000);
                    lose();
                    tick(5_000);
                    lose();
                    expect(keepLooking).not.toHaveBeenCalled();
                    tick(5_000);
                    answer();
                    expect(keepLooking).toHaveBeenCalledTimes(1);
                    tick(3_000);
                    answer();
                    expect(keepLooking).toHaveBeenCalledTimes(1);
                }),
            );
        }

        it(
            'lets a look that is running end first, because it can be from the silence',
            visit(() => {
                openOn(SILENT);
                const panel = stub();
                panel.looking = true;
                tick(3_000);
                answer();
                expect(panel.keepLooking).not.toHaveBeenCalled();
                panel.looking = false;
                tick(3_000);
                answer();
                expect(panel.keepLooking).toHaveBeenCalledTimes(1);
            }),
        );

        it(
            'decides by itself whether to look when the page opens',
            visit(() => {
                openOn();
                expect(stub().keepLooking).not.toHaveBeenCalled();
            }),
        );

        /** The panel speaks up. */
        function say(event: string, value?: unknown): void {
            fixture.debugElement
                .query(By.css('app-config-panel'))
                .triggerEventHandler(event, value);
        }

        it(
            'says at once what a switch or a look at the files has changed',
            visit(() => {
                openOn({ config: config({ startsTitle: 'Main' }) });
                tick(1_000);
                say('news');
                tick(0);
                answer({ config: config({ startsTitle: 'Training', incomplete: ['a.txt'] }) });
                expect(text()).toContain('Starts with Training.');
                press('Restart');
                expect(openDialog()).not.toBeNull();
            }),
        );

        it(
            'restarts the server at once after a switch, because the dialog has asked already',
            visit(() => {
                openOn({ config: config({ incomplete: ['config-main.txt'] }) });
                say('news');
                say('powerNow', { signal: 'restart', title: 'Training' });
                tick(0);
                expect(openDialog()).toBeNull();
                http.expectNone('/api/game-server');
                powerRequest('restart').flush(status());
            }),
        );

        for (const [signal, title, sentence] of [
            ['restart', 'Training', 'The server restarts now with Training.'],
            ['start', 'Friday 26.12.', 'The server starts now with Friday 26.12.'],
        ] as const) {
            it(
                `says what the server does after a switch, once it took the signal: ${signal}`,
                visit(() => {
                    openOn({ state: signal === 'start' ? 'offline' : 'running' });
                    say('news');
                    say('powerNow', { signal, title });
                    const request = powerRequest(signal);
                    expect(toast.success).not.toHaveBeenCalled();
                    request.flush(status({ state: 'starting' }));
                    expect(toast.success).toHaveBeenCalledOnceWith(sentence);
                }),
            );
        }

        it(
            'claims no restart that the server refused after a switch',
            visit(() => {
                openOn();
                say('news');
                say('powerNow', { signal: 'restart', title: 'Training' });
                powerRequest('restart').flush(
                    { message: 'The game panel is not answering.' },
                    { status: 503, statusText: 'Service Unavailable' },
                );
                expect(toast.success).not.toHaveBeenCalled();
                expect(toast.error).toHaveBeenCalledOnceWith('The game panel is not answering.');
                tick(0);
                answer();
            }),
        );
    });

    describe('what the next start reads', () => {
        const HELPER = ['control_game_server'];

        const lines: [Partial<GameServerConfigStatus>, GameServerStatus['state'], string][] = [
            [{}, 'running', 'Starts with Main.'],
            [{ waiting: 'unknown' }, 'running', 'Starts with Main.'],
            [{ startsTitle: null }, 'running', 'Starts with config-main.txt.'],
            [
                { waiting: 'files' },
                'running',
                'Starts with Main. A restart brings in the new version.',
            ],
            [
                { waiting: 'config', startsTitle: 'Training' },
                'running',
                'A restart switches it to Training.',
            ],
            // Nothing runs that a restart could change.
            [{ waiting: 'config', startsTitle: 'Training' }, 'offline', 'Starts with Training.'],
            // A title can bring a period of its own.
            [{ startsTitle: 'Friday 26.12.' }, 'running', 'Starts with Friday 26.12.'],
            [
                { waiting: 'files', startsTitle: 'Friday 26.12.' },
                'running',
                'Starts with Friday 26.12. A restart brings in the new version.',
            ],
            [
                { waiting: 'config', startsTitle: 'Friday 26.12.' },
                'running',
                'A restart switches it to Friday 26.12.',
            ],
        ];
        for (const [overrides, state, sentence] of lines) {
            it(
                `is told to people who only have the power buttons: ${sentence} (${state})`,
                visit(() => {
                    openOn({ state, config: config(overrides) }, HELPER);
                    expect(page().querySelector('.gs-start')?.textContent?.trim()).toBe(sentence);
                }),
            );
        }

        it(
            'has its place before anybody looked at the files, so nothing moves when it comes',
            visit(() => {
                openOn({ config: null }, HELPER);
                const top = () => page().querySelector('.gs-figures')!.getBoundingClientRect().top;
                const before = top();
                tick(3_000);
                answer({ config: config() });
                expect(page().querySelector('.gs-start')?.textContent).toBe('Starts with Main.');
                expect(top()).toBe(before);
            }),
        );

        for (const [name, overrides] of [
            ['an older API', {}],
            ['a hosting panel that hides the setting', { config: config({ starts: null }) }],
        ] as [string, Partial<GameServerStatus>][]) {
            it(
                `is left out with ${name}`,
                visit(() => {
                    openOn(overrides, HELPER);
                    expect(page().querySelector('.gs-start')).toBeNull();
                    expect(page().querySelector('hf-notice')).toBeNull();
                }),
            );
        }
    });

    describe('while something is wrong with the files of the next start', () => {
        const FAULTY = config({
            waiting: 'files',
            incomplete: ['config-main.txt'],
            missing: ['rotation.txt'],
            inPart: ['config-main.txt'],
        });

        function warnings(): (string | undefined)[] {
            const notices = page().querySelectorAll<Element & { body?: string }>('hf-notice');
            return [...notices].map(({ body }) => body);
        }

        it(
            'warns everyone about each thing, and promises no new version',
            visit(() => {
                openOn({ config: FAULTY }, ['reinstall_game_server']);
                expect(warnings()).toEqual([
                    'rotation.txt is not on the server. Don’t restart the server before it is back.',
                    'config-main.txt is incomplete on the server. Don’t restart the server before it is repaired.',
                    'Only some of the files of the last version arrived: config-main.txt. Don’t restart the server before the others are there too.',
                ]);
                expect(text()).not.toContain('new version');
            }),
        );

        for (const [label, signal, state] of [
            ['Start', 'start', 'offline'],
            ['Restart', 'restart', 'running'],
        ] as [string, 'start' | 'restart', GameServerStatus['state']][]) {
            it(
                `${label} asks first`,
                visit(() => {
                    openOn({ state, config: FAULTY });
                    press(label);
                    expect(openDialog()?.trim()).toBe(`${label} with an incomplete config?`);
                    const reasons = page().querySelectorAll('dialog[open] p');
                    expect([...reasons].map((p) => p.textContent)).toEqual([
                        'rotation.txt is not on the server. The game would run with only a part of its settings. It is better to have it back first.',
                        'config-main.txt is incomplete on the server. The game would run with only a part of its settings. It is better to have it repaired first.',
                        'Only some of the files of the last version arrived: config-main.txt. The game would read new and old files together. It is better to have the others there first.',
                    ]);
                    http.expectNone('/api/game-server/power');

                    press(`${label} anyway`);
                    expect(openDialog()).toBeNull();
                    powerRequest(signal).flush(status({ state: 'starting' }));
                }),
            );
        }

        for (const fault of [
            { incomplete: ['config-main.txt'] },
            { missing: ['config-main.txt'] },
            { inPart: ['global-settings.txt'] },
        ] as Partial<GameServerConfigStatus>[]) {
            it(
                `one thing is enough to ask first: ${JSON.stringify(fault)}`,
                visit(() => {
                    openOn({ config: config(fault) });
                    press('Restart');
                    expect(openDialog()).not.toBeNull();
                }),
            );
        }

        it(
            'never holds back Stop',
            visit(() => {
                openOn({ config: FAULTY });
                press('Stop');
                expect(openDialog()).toBeNull();
                powerRequest('stop').flush(status({ state: 'stopping' }));
            }),
        );

        it(
            'stops asking once somebody has repaired everything',
            visit(() => {
                openOn({ config: FAULTY });
                press('Restart');
                tick(3_000);
                answer({ config: config({ inPart: ['config-main.txt'] }) });
                expect(openDialog()).not.toBeNull();
                tick(3_000);
                answer({ config: config() });
                expect(openDialog()).toBeNull();
                expect(warnings()).toEqual([]);
            }),
        );
    });

    describe('keeping up with the server', () => {
        it(
            'asks every 3 seconds while nothing is going on',
            visit(() => {
                openOn({ state: 'running' });
                expect(nextRequestAfter()).toBe(3_000);
            }),
        );

        it(
            'asks every second while the server is changing state',
            visit(() => {
                openOn({ state: 'starting' });
                expect(nextRequestAfter({ state: 'running' })).toBe(1_000);
                expect(nextRequestAfter()).toBe(3_000);
            }),
        );

        it(
            'asks every second for 15 seconds after an action, whatever the state',
            visit(() => {
                // A restart passes through `offline`, which would look like the end of it.
                openOn({ state: 'running' });
                press('Restart');
                powerRequest('restart').flush(status({ state: 'offline' }));
                const waits = Array.from({ length: 16 }, () => nextRequestAfter());
                expect(waits).toEqual([...Array<number>(15).fill(1_000), 3_000]);
            }),
        );

        it(
            'never has two requests out at once, however slow the answer',
            visit(() => {
                openOn();
                tick(60_000);
                expect(http.match('/api/game-server').length).toBe(1);
            }),
        );

        it(
            'drops an answer that was already on its way when a button was pressed',
            visit(() => {
                openOn({ state: 'running' });
                tick(3_000);
                const earlier = http.expectOne('/api/game-server');

                press('Stop');
                expect(earlier.cancelled).toBeTrue();
                powerRequest('stop').flush(status({ state: 'offline' }));
            }),
        );

        it(
            'asks for nothing in a hidden tab and catches up on return',
            visit(() => {
                openOn({ state: 'running' });
                setHidden(true);
                tick(60_000);
                http.expectNone('/api/game-server');

                setHidden(false);
                answer({ state: 'offline' });
                expect(power()).toEqual(['Start', 'Restart', '(Stop)']);
            }),
        );

        it(
            'leaves an action alone when the tab is hidden and shown around it',
            visit(() => {
                openOn({ state: 'running' });
                press('Stop');
                setHidden(true);
                setHidden(false);
                http.expectNone('/api/game-server');
                powerRequest('stop').flush(status({ state: 'offline' }));
            }),
        );

        it(
            'says when it has lost touch, keeps what it knew, and recovers',
            visit(() => {
                openOn({ state: 'running' });
                tick(3_000);
                http.expectOne('/api/game-server').error(new ProgressEvent('error'));
                fixture.detectChanges();
                expect(text()).toContain('may be out of date');
                expect(text()).toContain('Lords | Linebattle');

                tick(5_000);
                answer({ state: 'running' });
                expect(text()).not.toContain('may be out of date');
            }),
        );

        it(
            'stops asking once the page is left',
            visit(() => {
                openOn();
                fixture.destroy();
                tick(60_000);
                expect(http.match('/api/game-server').length).toBe(0);
            }),
        );
    });

    describe('before the first status is there', () => {
        /** Where the list of configs begins. */
        const listTop = () => configPanel()!.getBoundingClientRect().top;

        for (const width of ['350px', '1100px']) {
            it(
                `takes as much room as later, so that nothing moves under a finger: ${width}`,
                visit(() => {
                    open();
                    page().style.cssText = `display: block; width: ${width}`;
                    const before = listTop();
                    const { height } = page().querySelector('.gs-server')!.getBoundingClientRect();
                    expect(height).toBeGreaterThan(100);
                    answer({ config: config(), uptimeMs: 86_399_000 });
                    expect(text()).toContain('23h 59m 59s');
                    expect(listTop()).toBe(before);
                }),
            );
        }

        it(
            'says what is going on, and offers and claims nothing',
            visit(() => {
                open();
                const state = () => page().querySelector('.gs-state')?.textContent?.trim();
                expect(state()).toBe('Checking on the server…');
                expect(power()).toEqual(['(Start)', '(Restart)', '(Stop)']);
                expect(page().querySelector('h2.gs-name')).toBeNull();
                expect(text()).not.toContain('no limit');

                http.expectOne('/api/game-server').error(new ProgressEvent('error'));
                fixture.detectChanges();
                expect(text()).toContain('The status could not be loaded. Trying again…');
                expect(state()).toBe('Checking on the server…');
                tick(5_000);
                answer({ state: 'running' });
                expect(state()).toBe('Running');
            }),
        );
    });

    describe('what it says about the server', () => {
        it(
            'shows the reason, and no controls, when the server cannot be seen',
            visit(() => {
                openOn(SILENT);
                const notice = page().querySelector('hf-notice') as Element & { body?: string };
                expect(notice.body).toBe('The game panel is not answering.');
                expect(page().querySelectorAll('.page button').length).toBe(0);
            }),
        );

        it(
            'warns that the state may lag when the live connection is down',
            visit(() => {
                openOn({ live: false });
                expect(text()).toContain('live connection to the server is down');
            }),
        );

        it(
            'names the state of a server that runs despite a failed reinstall',
            visit(() => {
                openOn({ condition: 'reinstall_failed', state: 'running' });
                expect(page().querySelector('.gs-state')?.textContent?.trim()).toBe('Running');
                expect(page().querySelector('.gs-notice')).not.toBeNull();
            }),
        );

        it(
            'names what has hold of the server when there is no state',
            visit(() => {
                openOn({ condition: 'suspended', state: null, canReinstall: false });
                expect(page().querySelector('.gs-state')?.textContent?.trim()).toBe('Suspended');
            }),
        );
    });
});
