import { NO_ERRORS_SCHEMA } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { GameServerComponent } from './game-server.component';
import { GameServerPowerSignal, GameServerStatus } from '../../../core/models/game-server.model';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';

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
            declarations: [GameServerComponent],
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
                expect(text()).not.toContain('Configuration');
            }),
        );

        it(
            'reinstall_game_server: reinstalling and nothing else',
            visit(() => {
                openOn({}, ['reinstall_game_server']);
                expect(power()).toEqual([]);
                expect(button('Reinstall server')).toBeDefined();
                expect(text()).not.toContain('Configuration');
            }),
        );

        it(
            'configure_game_server: the configuration panel and nothing else',
            visit(() => {
                openOn({}, ['configure_game_server']);
                expect(power()).toEqual([]);
                expect(button('Reinstall server')).toBeUndefined();
                expect(text()).toContain('Configuration');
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

    describe('what it says about the server', () => {
        it(
            'shows the reason, and no controls, when the server cannot be seen',
            visit(() => {
                openOn({
                    availability: 'unavailable',
                    problem: 'The game panel is not answering.',
                    state: null,
                    name: null,
                    canReinstall: false,
                });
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
                expect(page().querySelector('.gs-interruption')).not.toBeNull();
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
