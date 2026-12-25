import { provideHttpClient, withXhr } from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
    ConfigSummary,
    PutPlan,
    PutPlanFile,
    PutResult,
} from '../../../../core/models/game-config.model';
import { GameServerConfigStatus } from '../../../../core/models/game-server.model';
import { AuthService } from '../../../../core/services/auth.service';
import { asksBeforeReload, sendClose } from '../../../../shared/testing/browser-events';
import { SharedModule } from '../../../../shared/shared.module';
import { PutDialogComponent } from './put-dialog.component';

const PREVIEW = '/api/game-server/configs/main/put/preview';
const PUT = '/api/game-server/configs/main/put';
const STATUS = '/api/game-server';
const POWER = '/api/game-server/power';

const CONFIG: ConfigSummary = {
    id: 'main',
    title: 'Main',
    file: 'config-main.txt',
    archived: false,
    onServer: true,
    health: 'ok',
    missingFiles: [],
    changedAt: '2026-12-22T21:05:00',
    changedBy: 'Nolt',
    changedOutside: false,
    firstSeen: false,
    draft: null,
    works: null,
};

/** A copy that nobody has put on the server yet. */
const NEW_COPY = { onServer: false, changedAt: null, changedBy: null, health: 'unknown' } as const;

function file(name: string, overrides: Partial<PutPlanFile> = {}): PutPlanFile {
    return {
        name,
        linesChanged: 12,
        isNew: false,
        readBy: [],
        changedElsewhereSince: false,
        ...overrides,
    };
}

const SHARED = file('global-settings.txt', {
    linesChanged: 1,
    readBy: [
        { id: 'training', title: 'Training' },
        { id: 'event', title: 'Event night' },
    ],
});

function plan(overrides: Partial<PutPlan> = {}): PutPlan {
    const files = overrides.files ?? [file('config-main.txt')];
    return {
        files,
        secrets: [],
        secretsToChoose: [],
        warnings: [],
        isStartConfig: true,
        problems: [],
        expects: Object.fromEntries(files.map(({ name }) => [name, 'v1'])),
        ...overrides,
    };
}

function result(outcome: PutResult['outcome'], files: PutResult['files'] = []): PutResult {
    return { outcome, change: 51, files };
}

describe('PutDialogComponent', () => {
    let fixture: ComponentFixture<PutDialogComponent>;
    let http: HttpTestingController;
    let closed: number;
    let finished: PutResult[];

    function open(
        purpose: 'put' | 'go-back' = 'put',
        capabilities: string[] = ['control_game_server'],
        config: Partial<ConfigSummary> = {},
    ): void {
        TestBed.configureTestingModule({
            imports: [SharedModule],
            declarations: [PutDialogComponent],
            providers: [
                provideRouter([]),
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                {
                    provide: AuthService,
                    useValue: { hasCapability: (c: string) => capabilities.includes(c) },
                },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(PutDialogComponent);
        fixture.componentRef.setInput('config', { ...CONFIG, ...config });
        fixture.componentRef.setInput('change', 50);
        fixture.componentRef.setInput('purpose', purpose);
        fixture.componentRef.setInput('changeLabel', 'the version from 22 December, 21:05');
        fixture.componentRef.setInput('shown', {
            'config-main.txt': 'v1',
            'global-settings.txt': 'v1',
        });
        closed = 0;
        finished = [];
        fixture.componentInstance.closed.subscribe(() => closed++);
        fixture.componentInstance.finished.subscribe((answer) => finished.push(answer));
        fixture.detectChanges();
        fixture.componentInstance.open();
        fixture.detectChanges();
    }

    function openWith(overrides: Partial<PutPlan> = {}, purpose: 'put' | 'go-back' = 'put'): void {
        open(purpose);
        preview(overrides);
    }

    /** Answers the outstanding question about what would happen. Returns what was asked. */
    function preview(overrides: Partial<PutPlan> = {}): unknown {
        return answer(PREVIEW, plan(overrides)).request.body;
    }

    function answer(url: string, body: object): TestRequest {
        const request = http.expectOne(url);
        request.flush(body);
        fixture.detectChanges();
        return request;
    }

    function refuse(url: string, status: number, body: object): void {
        http.expectOne(url).flush(body, { status, statusText: 'Refused' });
        fixture.detectChanges();
    }

    function dialog(): HTMLDialogElement {
        return fixture.nativeElement.querySelector('dialog');
    }

    function text(element: Element = dialog()): string {
        return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    const heading = () => text(dialog().querySelector('h2')!);

    function button(label: string): HTMLButtonElement | undefined {
        return [...dialog().querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === label,
        );
    }

    /** One that is off for a moment only looks off. */
    function isOff(label: string): boolean {
        const { disabled, ariaDisabled } = button(label)!;
        return disabled || ariaDisabled === 'true';
    }

    function press(label: string): void {
        if (!button(label) || isOff(label)) throw new Error(`"${label}" cannot be pressed`);
        button(label)!.click();
        fixture.detectChanges();
    }

    function tick(name: string): HTMLInputElement {
        const label = [...dialog().querySelectorAll('label')].find((l) =>
            l.textContent?.includes(name),
        );
        const input = label?.querySelector('input');
        if (!input) throw new Error(`There is no choice for ${name}`);
        return input;
    }

    function choose(name: string): void {
        tick(name).click();
        fixture.detectChanges();
    }

    /** One of the two answers to the question about a password. */
    function decide(password: string, choice: 'old' | 'off'): void {
        const question = [...dialog().querySelectorAll('fieldset')].find(
            (set) => text(set.querySelector('legend')!) === password,
        )!;
        question.querySelectorAll('input')[choice === 'old' ? 0 : 1].click();
        fixture.detectChanges();
    }

    /** What is listed below each sentence about files. */
    function listed(): Record<string, string[]> {
        const lists = [...dialog().querySelectorAll('.put-files')];
        return Object.fromEntries(
            lists.map((list) => [
                text(list.previousElementSibling!),
                [...list.querySelectorAll('.put-name')].map((name) => text(name)),
            ]),
        );
    }

    /** What the browser sends to a dialog before Escape closes it. */
    function pressEscape(): Event {
        const event = new Event('cancel', { cancelable: true });
        dialog().dispatchEvent(event);
        return event;
    }

    /** Ends the put. `waiting`: whether a restart brings something, if the dialog asks for that. */
    function end(
        outcome: PutResult['outcome'],
        files?: PutResult['files'],
        waiting: GameServerConfigStatus['waiting'] = 'files',
    ): TestRequest {
        const put = answer(PUT, result(outcome, files));
        for (const status of http.match(STATUS)) status.flush({ config: { waiting } });
        fixture.detectChanges();
        return put;
    }

    function putAndAnswer(...ending: Parameters<typeof end>): void {
        press('Put on the server');
        end(...ending);
    }

    afterEach(() => {
        http.verify();
        fixture.destroy();
    });

    describe('before anything is sent', () => {
        it('says which files get replaced, how many lines change and who else reads them', () => {
            openWith({
                files: [file('config-main.txt'), SHARED, file('new-rules.txt', { isNew: true })],
            });
            expect(text()).toContain('config-main.txt 12 lines change.');
            expect(text()).toContain(
                'global-settings.txt 1 line changes. Training and Event night read this file too.',
            );
            expect(text()).toContain('new-rules.txt New on the server.');
        });

        it('does not say of a new file that it replaces one', () => {
            const added = file('config-main.txt', { isNew: true });
            openWith({ files: [added] });
            expect(listed()).toEqual({ 'These files go on the server:': ['config-main.txt'] });

            TestBed.resetTestingModule();
            const alsoAdded = file('new-rules.txt', { isNew: true });
            openWith({ files: [added, SHARED, alsoAdded] }, 'go-back');
            expect(listed()).toEqual({
                'These files on the server get replaced:': ['global-settings.txt'],
                'These files go on the server:': ['config-main.txt', 'new-rules.txt'],
            });
            const described = [...dialog().querySelectorAll('[aria-describedby]')].map((input) =>
                text(dialog().querySelector(`#${input.getAttribute('aria-describedby')}`)!),
            );
            expect(described).toEqual([
                '1 line changes. Training and Event night read this file too.',
                'New on the server.',
            ]);
        });

        it('names the passwords that change and never shows a value', () => {
            openWith({
                secrets: [
                    { name: 'server_password', effect: 'switched_on' },
                    { name: 'discord_webhook_warning_id', effect: 'switched_off' },
                    { name: 'server_admin_password', effect: 'changed' },
                    { name: 'a_setting_from_later', effect: 'changed' },
                ],
            });
            expect(text()).toContain('Join password is switched on');
            expect(text()).toContain('Warning webhook ID is switched off');
            expect(text()).toContain('Admin password changes');
            expect(text()).toContain('a_setting_from_later changes');
        });

        it('says when it counts, because the server can restart by itself', () => {
            openWith();
            expect(text()).toContain(
                'It counts from the next start, also when the server restarts by itself.',
            );
        });

        it('does not promise a start to a config that the server does not start with', () => {
            openWith({ isStartConfig: false });
            expect(text()).toContain('It is used when someone switches to Main.');
            expect(text()).not.toContain('next start');
        });

        it('ends its sentences once, also when the title brings a period of its own', () => {
            open('put', [], { title: 'Friday 26.12.' });
            preview({ isStartConfig: false });
            expect(text()).toContain('It is used when someone switches to Friday 26.12. Cancel');
            putAndAnswer('done');
            expect(text()).toContain(
                'On the server. It is used when someone switches to Friday 26.12. Close',
            );
        });

        it('shows the problems and offers no way around them', () => {
            openWith({ problems: ['Round 2 has no end.', 'The admin password is a placeholder.'] });
            expect(text()).toContain('Round 2 has no end.');
            expect(text()).toContain('The admin password is a placeholder.');
            expect(button('Put on the server')?.disabled).toBeTrue();
        });

        it('says first what else the put does, and does not stop it', () => {
            const warnings = [
                'This also switches the join password of Training off.',
                'Line 3 of config-main.txt gets an earlier password, not today’s.',
            ];
            openWith({ warnings });
            const notice = dialog().querySelector('hf-notice[role=alert]')!;
            expect(notice.querySelector('.n-title')?.textContent).toBe('Read this first');
            expect([...notice.querySelectorAll('li')].map((li) => li.textContent)).toEqual(
                warnings,
            );
            const send = button('Put on the server')!;
            const isAbove = notice.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING;
            expect(isAbove).toBeTruthy();
            expect(send.disabled).toBeFalse();
            press('Put on the server');
            end('done');
        });

        it('has nothing to warn about when the API names nothing', () => {
            openWith({ warnings: [] });
            expect(dialog().querySelector('hf-notice')).toBeNull();
            expect(button('Put on the server')?.disabled).toBeFalse();
        });

        it('has nothing to send when the server has the same texts', () => {
            openWith({ files: [] });
            expect(text()).toContain('The server already has exactly this version.');
            expect(button('Put on the server')).toBeUndefined();
        });

        it('sends nothing while it is still finding out what would change', () => {
            open();
            expect(text()).toContain('Looking at what would change…');
            expect(button('Put on the server')).toBeUndefined();
            preview();
        });

        it('can be asked again when that did not work', () => {
            open();
            refuse(PREVIEW, 503, { message: 'The dashboard is starting.' });
            expect(text()).toContain('The dashboard is starting.');
            button('Try again')!.focus();
            press('Try again');
            TestBed.tick();
            expect(document.activeElement).toBe(dialog().querySelector('h2'));
            preview();
            expect(button('Put on the server')?.disabled).toBeFalse();
        });

        it('sends nothing after Cancel', () => {
            openWith();
            press('Cancel');
            expect(dialog().open).toBeFalse();
        });

        it('tells the page that it is gone', () => {
            openWith();
            press('Cancel');
            sendClose(dialog());
            expect(closed).toBe(1);
        });
    });

    describe('when the server has another version by now than the page showed', () => {
        const moved = { expects: { 'config-main.txt': 'v2' } };

        it('does not replace it, and says how to go on', () => {
            openWith(moved);
            expect(text()).toContain(
                'The server’s version changed since you opened this page, so nothing was sent. Close this and go through the review again. It compares with the new version then.',
            );
            expect(text()).not.toContain('12 lines change');
            expect(
                [...dialog().querySelectorAll('button')].map((b) => b.textContent?.trim()),
            ).toEqual(['Close']);
        });

        it('sends the officer to the history when it is about going back', () => {
            openWith(moved, 'go-back');
            expect(text()).toContain(
                'Close this and look at the newest entries of the history first.',
            );
            expect(button('Put on the server')).toBeUndefined();
        });

        it('does the same when only the attempt itself found out', () => {
            openWith();
            press('Put on the server');
            refuse(PUT, 409, {
                message: 'The file on the server changed.',
                code: 'changed_on_server',
                details: { files: ['config-main.txt'] },
            });
            preview(moved);
            expect(text()).toContain('The server’s version changed since you opened this page');
            expect(button('Put on the server')).toBeUndefined();
        });

        it('has nothing against it when the texts are the same all the same', () => {
            openWith({ ...moved, files: [] });
            expect(text()).toContain('The server already has exactly this version.');
        });

        it('asks nothing about a file that the page never showed', () => {
            openWith({
                files: [file('config-main.txt'), file('new-rules.txt', { isNew: true })],
                expects: { 'config-main.txt': 'v1', 'new-rules.txt': null },
            });
            expect(button('Put on the server')?.disabled).toBeFalse();
        });

        it('does not mind another version of a file that it leaves alone', () => {
            const expects = { 'config-main.txt': 'v1', 'global-settings.txt': 'v2' };
            openWith({ expects });
            expect(button('Put on the server')?.disabled).toBeFalse();
            press('Cancel');

            TestBed.resetTestingModule();
            openWith({ files: [file('config-main.txt'), SHARED], expects });
            expect(button('Put on the server')).toBeUndefined();
        });

        it('knows which files it has put there itself', () => {
            openWith();
            putAndAnswer('not_written', [
                { name: 'config-main.txt', state: 'on_server' },
                { name: 'global-settings.txt', state: 'not_written' },
            ]);
            press('Try again');
            preview(moved);
            expect(button('Put on the server')?.disabled).toBeFalse();
        });
    });

    describe('a password that nobody can fill in alone', () => {
        const secretsToChoose = ['server_password', 'server_admin_password'];

        it('waits until the officer has decided about each one', () => {
            openWith({ secretsToChoose });
            expect(button('Put on the server')?.disabled).toBeTrue();
            expect(text()).toContain('Choose what to do with each password first.');

            // The API asks no longer for one that it knows the choice for.
            decide('Join password', 'old');
            preview({ secretsToChoose: ['server_admin_password'] });
            expect(button('Put on the server')?.disabled).toBeTrue();
            decide('Admin password', 'off');
            preview();

            press('Put on the server');
            const { request } = end('done');
            expect(request.body.secrets).toEqual({
                server_password: 'old',
                server_admin_password: 'off',
            });
        });

        it('shows what the choice does, and sends the versions it was worked out with', () => {
            openWith({
                secretsToChoose: ['server_password'],
                warnings: ['This also switches the join password of Training on.'],
            });
            decide('Join password', 'off');
            const asked = preview({
                files: [file('config-main.txt', { linesChanged: 3 })],
                warnings: ['This also switches the join password of Event night off.'],
                expects: { 'config-main.txt': 'v1', 'rules.txt': 'v7' },
            });
            expect(asked).toEqual({ change: 50, secrets: { server_password: 'off' } });
            expect(text()).toContain('config-main.txt 3 lines change.');
            expect(text()).toContain('the join password of Event night off');
            expect(text()).not.toContain('Training');

            press('Put on the server');
            expect(end('done').request.body).toEqual({
                change: 50,
                secrets: { server_password: 'off' },
                expects: { 'config-main.txt': 'v1', 'rules.txt': 'v7' },
            });
        });

        it('stays as it is while the answer to a choice is on its way, but sends nothing', () => {
            const warnings = ['This also switches the join password of Training on.'];
            openWith({ secretsToChoose: ['server_password'], warnings });
            const { offsetHeight } = dialog();
            tick('Leave it switched off').focus();
            choose('Leave it switched off');
            TestBed.tick();
            // The question that had to be answered first is gone.
            expect(offsetHeight - dialog().offsetHeight).toBeLessThan(50);
            expect(text()).toContain('config-main.txt 12 lines change.');
            expect(text()).toContain(warnings[0]);
            expect(document.activeElement).toBe(tick('Leave it switched off'));
            expect(isOff('Put on the server')).toBeTrue();
            button('Put on the server')!.click();
            http.expectNone(PUT);

            preview();
            TestBed.tick();
            expect(document.activeElement).toBe(tick('Leave it switched off'));
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('listens only to the answer about the newest choice', () => {
            openWith({ secretsToChoose: ['server_password'] });
            choose('Leave it switched off');
            choose('Use the one from back then');
            const [older, newer] = http.match(PREVIEW);
            expect(older.cancelled).toBeTrue();
            expect(newer.request.body.secrets).toEqual({ server_password: 'old' });
            newer.flush(plan());
            fixture.detectChanges();
            press('Put on the server');
            expect(end('done').request.body.secrets).toEqual({
                server_password: 'old',
            });
        });

        it('can be decided the other way after a choice that leaves nothing to send', () => {
            openWith({ secretsToChoose: ['server_password'] });
            choose('Leave it switched off');
            preview({ files: [] });
            expect(text()).toContain('The server already has exactly this version.');
            expect(text()).not.toContain('lines change');
            expect(button('Put on the server')).toBeUndefined();

            choose('Use the one from back then');
            preview();
            expect(text()).toContain('config-main.txt 12 lines change.');
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('says why a choice could not be worked out, and keeps it for another try', () => {
            openWith({ secretsToChoose: ['server_password'] });
            tick('Leave it switched off').focus();
            choose('Leave it switched off');
            refuse(PREVIEW, 503, { message: 'The dashboard is starting.' });
            TestBed.tick();
            expect(text()).toContain('The dashboard is starting.');
            expect(document.activeElement).toBe(dialog().querySelector('h2'));

            press('Try again');
            expect(preview({ secretsToChoose: ['server_password'] })).toEqual({ change: 50 });
            expect(preview()).toEqual({ change: 50, secrets: { server_password: 'off' } });
            expect(tick('Leave it switched off').checked).toBeTrue();
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('offers both answers in words', () => {
            openWith({ secretsToChoose: ['server_password'] });
            expect(text()).toContain('Join password');
            expect(text()).toContain('Use the one from back then');
            expect(text()).toContain('Leave it switched off');
        });

        it('has a "back then" for a config that is gone from the server', () => {
            open('go-back', [], { onServer: false });
            preview({ secretsToChoose: ['server_password'] });
            expect(text()).toContain('Use the one from back then');
            expect(text()).toContain('Leave it switched off');
            // There are none to keep.
            expect(text()).not.toContain('keep today’s values');
        });

        it('does not speak of a "back then" that a new copy never had', () => {
            open('put', [], NEW_COPY);
            preview({ secretsToChoose: ['server_password', 'server_admin_password'] });
            expect(text()).not.toContain('back then');
            expect(text()).not.toContain('Leave it');
            const [join] = dialog().querySelectorAll('fieldset');
            const answers = [...join.querySelectorAll('label')].map((label) => text(label));
            expect(answers).toEqual(['Use the one from when the copy was made', 'Switch it off']);
        });

        it('asks when only the attempt itself found out', () => {
            openWith();
            press('Put on the server');
            refuse(PUT, 409, {
                message: 'Choose what to do with the join password.',
                code: 'choose_secrets',
                details: { names: ['server_password'] },
            });
            expect(text()).toContain('Choose what to do with the join password.');
            expect(button('Put on the server')?.disabled).toBeTrue();
            choose('Leave it switched off');
            preview();
            press('Put on the server');
            expect(end('done').request.body.secrets).toEqual({
                server_password: 'off',
            });
        });
    });

    describe('going back', () => {
        const files = [file('config-main.txt'), SHARED];

        it('says what it goes back to and that passwords stay', () => {
            openWith({ files }, 'go-back');
            expect(text()).toContain('Go back to the version from 22 December, 21:05?');
            expect(text()).toContain('Passwords and webhooks keep today’s values.');
        });

        it('has one tick for every shared file, and none for the main file', () => {
            openWith({ files }, 'go-back');
            expect(tick('global-settings.txt').checked).toBeTrue();
            expect(dialog().querySelectorAll('input[type=checkbox]').length).toBe(1);
        });

        it('leaves out a shared file that another config changed since', () => {
            open('go-back');
            preview({ files: [files[0], { ...SHARED, changedElsewhereSince: true }] });
            expect(preview()).toEqual({ change: 50, files: ['config-main.txt'] });
            expect(tick('global-settings.txt').checked).toBeFalse();
            expect(text()).toContain('Another config changed it since then.');
            press('Put on the server');
            expect(end('done').request.body.files).toEqual(['config-main.txt']);
        });

        it('works out again what happens to the passwords when the choice changes', () => {
            openWith(
                { files, secrets: [{ name: 'server_password', effect: 'switched_off' }] },
                'go-back',
            );
            choose('global-settings.txt');
            expect(isOff('Put on the server')).toBeTrue();
            expect(preview({ expects: { 'config-main.txt': 'v1', 'new.txt': null } })).toEqual({
                change: 50,
                files: ['config-main.txt'],
            });
            expect(text()).not.toContain('Join password');
            expect(tick('global-settings.txt').checked).toBeFalse();
            press('Put on the server');
            expect(end('done').request.body).toEqual({
                change: 50,
                expects: { 'config-main.txt': 'v1', 'new.txt': null },
                files: ['config-main.txt'],
            });
        });

        it('asks only about the passwords of the files that are ticked', () => {
            const both = ['server_password', 'server_admin_password'];
            openWith({ files, secretsToChoose: both }, 'go-back');
            choose('Leave it switched off');
            preview({ files, secretsToChoose: ['server_admin_password'] });

            choose('global-settings.txt');
            const chosen = { change: 50, files: ['config-main.txt'] };
            expect(preview({ secretsToChoose: ['server_password'] })).toEqual(chosen);
            expect(preview()).toEqual({ ...chosen, secrets: { server_password: 'off' } });
            expect(text()).not.toContain('Admin password');
            expect(tick('Leave it switched off').checked).toBeTrue();
            press('Put on the server');
            expect(end('done').request.body).toEqual({
                ...chosen,
                secrets: { server_password: 'off' },
                expects: { 'config-main.txt': 'v1' },
            });
        });

        it('listens only to the answer about the newest choice', () => {
            openWith({ files }, 'go-back');
            choose('global-settings.txt');
            choose('global-settings.txt');
            const [older, newer] = http.match(PREVIEW);
            expect(older.cancelled).toBeTrue();
            newer.flush(plan({ files }));
            fixture.detectChanges();
            expect(tick('global-settings.txt').checked).toBeTrue();
            expect(isOff('Put on the server')).toBeFalse();
        });

        it('needs at least one file', () => {
            openWith({ files: [SHARED] }, 'go-back');
            choose('global-settings.txt');
            preview({ files: [] });
            expect(text()).toContain('Choose at least one file.');
            expect(button('Put on the server')?.disabled).toBeTrue();
        });
    });

    describe('while it runs', () => {
        it('names the stored change and the versions it showed, and no text', () => {
            openWith({ expects: { 'config-main.txt': 'v1', 'new.txt': null } });
            press('Put on the server');
            expect(http.expectOne(PUT).request.body).toEqual({
                change: 50,
                expects: { 'config-main.txt': 'v1', 'new.txt': null },
            });
        });

        it('says that it can take a minute and offers nothing to press', () => {
            openWith();
            press('Put on the server');
            expect(text()).toContain('Putting it on the server. This can take a minute.');
            expect(dialog().querySelectorAll('button, a').length).toBe(0);
            http.expectOne(PUT);
        });

        it('cannot be closed by accident', () => {
            openWith();
            expect(asksBeforeReload()).toBeFalse();
            press('Put on the server');
            expect(dialog().getAttribute('closedby')).toBe('none');
            expect(pressEscape().defaultPrevented).toBeTrue();
            expect(asksBeforeReload()).toBeTrue();
            end('done');
            expect(asksBeforeReload()).toBeFalse();
        });

        it('is sent once, however often the button is pressed', () => {
            openWith();
            const send = button('Put on the server')!;
            send.click();
            send.click();
            expect(http.match(PUT).length).toBe(1);
        });

        it('lets Escape close it before and afterwards', () => {
            openWith();
            expect(dialog().getAttribute('closedby')).toBeNull();
            expect(pressEscape().defaultPrevented).toBeFalse();
            putAndAnswer('done');
            expect(dialog().getAttribute('closedby')).toBeNull();
            expect(pressEscape().defaultPrevented).toBeFalse();
        });

        it('keeps the focus in the dialog when the button goes away', () => {
            openWith();
            press('Put on the server');
            expect(dialog().contains(document.activeElement)).toBeTrue();
            http.expectOne(PUT);
        });

        it('goes on when the page is left, because the server may be at work on it', () => {
            openWith();
            press('Put on the server');
            fixture.destroy();
            expect(http.expectOne(PUT).cancelled).toBeFalse();
        });
    });

    describe('afterwards', () => {
        it('says that it is on the server, and since when it counts', () => {
            openWith();
            putAndAnswer('done');
            expect(text()).toContain('On the server. It counts from the next start.');
            expect(finished).toEqual([result('done')]);
        });

        it('stays open to say so', () => {
            openWith();
            putAndAnswer('done');
            expect(dialog().open).toBeTrue();
            press('Close');
            expect(dialog().open).toBeFalse();
        });

        it('says it when there was nothing to do', () => {
            openWith();
            putAndAnswer('nothing_to_do');
            expect(text()).toContain('The server already has this version. Nothing was changed.');
        });

        const failures: [PutResult['outcome'], string][] = [
            ['not_written', 'It did not arrive. The server still has the version from before.'],
            ['cut_off', 'Don’t restart the server before this is repaired.'],
            ['replaced', 'Somebody else changed the file on the server at the same time'],
            ['unknown', 'Nobody can tell yet whether it arrived. The dashboard keeps checking.'],
        ];
        for (const [outcome, sentence] of failures) {
            it(`never calls ${outcome} a success`, () => {
                openWith();
                putAndAnswer(outcome);
                expect(text()).toContain(sentence);
                expect(text()).not.toContain('On the server.');
                expect(button('Restart now')).toBeUndefined();
                expect(finished).toEqual([result(outcome)]);
            });
        }

        const inPart: PutResult['files'] = [
            { name: 'global-settings.txt', state: 'on_server' },
            { name: 'config-main.txt', state: 'not_written' },
        ];
        const endings: [string, PutResult, string][] = [
            ['done', result('done'), 'Main is on the server'],
            ['nothing to do', result('nothing_to_do'), 'Nothing had to be changed'],
            ['not written', result('not_written'), 'Main did not arrive'],
            ['written in part', result('not_written', inPart), 'Not everything arrived'],
            ['cut off', result('cut_off'), 'Only a part of Main arrived'],
            ['replaced', result('replaced'), 'Your version is not on the server'],
            ['unknown', result('unknown'), 'Not clear yet whether Main arrived'],
        ];
        for (const [name, { outcome, files }, ending] of endings) {
            it(`does not go on asking in its heading, but says how it ended: ${name}`, () => {
                openWith();
                expect(heading()).toBe('Put Main on the server?');
                putAndAnswer(outcome, files);
                expect(heading()).toBe(ending);
            });
        }

        it('says in its heading that the version from before is back', () => {
            openWith({}, 'go-back');
            putAndAnswer('done');
            expect(heading()).toBe('Went back to the version from 22 December, 21:05');
        });

        it('says what became of each file when only some arrived', () => {
            openWith();
            putAndAnswer('not_written', inPart);
            expect(text()).toContain('Only some of the files arrived.');
            expect(text()).toContain('global-settings.txt: on the server');
            expect(text()).toContain('config-main.txt: not changed');
        });

        it('looks again before it tries again', () => {
            openWith();
            putAndAnswer('not_written');
            button('Try again')!.focus();
            press('Try again');
            TestBed.tick();
            expect(document.activeElement).toBe(dialog().querySelector('h2'));
            expect(heading()).toBe('Put Main on the server?');
            preview({ files: [file('config-main.txt', { linesChanged: 3 })] });
            expect(text()).toContain('config-main.txt 3 lines change.');
            putAndAnswer('done');
        });

        it('treats a lost answer as unknown, not as a failure that can be repeated', () => {
            openWith();
            press('Put on the server');
            http.expectOne(PUT).error(new ProgressEvent('error'));
            fixture.detectChanges();
            expect(text()).toContain('Nobody can tell yet whether it arrived.');
            expect(button('Try again')).toBeUndefined();
            expect(dialog().querySelector('a')?.getAttribute('href')).toBe('/app/game-server');
            expect(finished).toEqual([{ outcome: 'unknown', change: null, files: [] }]);
        });
    });

    describe('when it is refused', () => {
        const reasons: [string, number, { message: string; code?: string }][] = [
            ['busy', 409, { message: 'Reed is putting Training on the server.', code: 'busy' }],
            [
                'the server starts',
                409,
                {
                    message:
                        'The server was started a moment ago. Nothing was sent. Try again in a moment.',
                    code: 'server_changing',
                },
            ],
            ['read only', 403, { message: 'This dashboard only reads.', code: 'read_only' }],
            // Nothing arrived, so nobody has to find out how it ended.
            [
                'the hosting panel refuses',
                503,
                {
                    message:
                        'Its account on the hosting panel needs more rights. Nothing was changed on the server.',
                },
            ],
            [
                'a stored text can’t be read',
                503,
                { message: 'The stored text of config-main.txt can’t be read.' },
            ],
        ];
        for (const [name, status, body] of reasons) {
            it(`says why and can be tried again: ${name}`, () => {
                openWith();
                press('Put on the server');
                refuse(PUT, status, body);
                expect(text(dialog().querySelector('hf-notice[role=alert]')!)).toBe(body.message);
                expect(text()).not.toContain('Nobody can tell');
                expect(text()).not.toContain('did not answer');
                expect(dialog().querySelector('a')).toBeNull();
                expect(finished).toEqual([]);

                press('Put on the server');
                expect(text()).not.toContain(body.message);
                end('done');
                expect(text()).toContain('On the server.');
            });
        }

        it('does not bring the reason back after a later attempt got further', () => {
            openWith();
            press('Put on the server');
            refuse(PUT, 503, { message: 'Nothing was changed on the server.' });
            putAndAnswer('not_written');
            press('Try again');
            preview();
            expect(text()).not.toContain('Nothing was changed on the server.');
        });

        it('compares again when a file changed that the page never showed', () => {
            openWith();
            press('Put on the server');
            refuse(PUT, 409, {
                message: 'The file on the server changed.',
                code: 'changed_on_server',
                details: { files: ['new.txt'] },
            });
            expect(text()).toContain(
                'The server’s version changed in the meantime, so nothing was sent.',
            );
            const expects = { 'config-main.txt': 'v1', 'new.txt': 'v2' };
            preview({ files: [file('new.txt', { linesChanged: 3 })], expects });
            expect(text()).toContain('new.txt 3 lines change.');
            press('Put on the server');
            expect(end('done').request.body.expects).toEqual(expects);
        });

        it('lists what has to be fixed first', () => {
            openWith();
            press('Put on the server');
            refuse(PUT, 422, {
                message: 'This is not ready.',
                code: 'not_ready',
                details: { problems: ['event/round-rules.txt is not on the server.'] },
            });
            expect(text()).toContain('event/round-rules.txt is not on the server.');
            expect(button('Put on the server')?.disabled).toBeTrue();
        });
    });

    describe('restarting', () => {
        it('uses the new version at once, and says who that throws out', () => {
            openWith();
            putAndAnswer('done');
            expect(text()).toContain('A restart disconnects everyone who is playing.');
            button('Restart now')!.focus();
            press('Restart now');
            button('Restart now')!.click();
            expect(answer(POWER, {}).request.body).toEqual({ signal: 'restart' });
            TestBed.tick();
            expect(text()).toContain('The server restarts now.');
            expect(button('Restart now')).toBeUndefined();
            expect(document.activeElement).toBe(dialog().querySelector('h2'));
        });

        it('is not offered without the right to it', () => {
            open('put', ['configure_game_server']);
            preview();
            putAndAnswer('done');
            expect(button('Restart now')).toBeUndefined();
        });

        describe('when the server is running with this version already', () => {
            const SENTENCE = 'On the server. The server is already running with this version.';

            it('is not offered, because it would throw everybody out for nothing', () => {
                openWith({}, 'go-back');
                putAndAnswer('done', [], 'nothing');
                expect(text()).toContain(SENTENCE);
                expect(text()).not.toContain('It counts from the next start.');
                expect(text()).not.toContain('A restart disconnects everyone');
                expect(button('Restart now')).toBeUndefined();
            });

            it('says so without the right to restart it too', () => {
                open('put', ['configure_game_server']);
                preview();
                putAndAnswer('done', [], 'nothing');
                expect(text()).toContain(SENTENCE);
            });

            it('forgets that with the next put', () => {
                openWith({}, 'go-back');
                putAndAnswer('done', [], 'nothing');
                press('Close');
                fixture.componentInstance.open();
                fixture.detectChanges();
                preview();
                putAndAnswer('done');
                expect(button('Restart now')).toBeDefined();
            });
        });

        describe('while nobody knows yet whether it brings something', () => {
            beforeEach(() => {
                openWith();
                press('Put on the server');
            });

            it('is not there to press, and neither is a button whose place it would take', () => {
                answer(PUT, result('done'));
                // The page behind the dialog can go on.
                expect(finished).toEqual([result('done')]);
                expect(text()).toContain('Putting it on the server. This can take a minute.');
                expect(dialog().querySelectorAll('button, a').length).toBe(0);
                answer(STATUS, { config: { waiting: 'files' } });
                expect(button('Close')).toBeDefined();
                expect(button('Restart now')).toBeDefined();
            });

            it('is offered when the status does not know it either', () => {
                answer(PUT, result('done'));
                answer(STATUS, { config: null });
                expect(text()).toContain('On the server. It counts from the next start.');
                expect(button('Restart now')).toBeDefined();
            });

            it('is offered when the status can’t be read', () => {
                answer(PUT, result('done'));
                refuse(STATUS, 502, { message: 'The hosting panel did not answer.' });
                expect(text()).toContain('On the server. It counts from the next start.');
                expect(text()).not.toContain('The hosting panel did not answer.');
                expect(button('Restart now')).toBeDefined();
            });

            it('is offered when the status takes too long, and stays then', () => {
                jasmine.clock().install();
                answer(PUT, result('done'));
                jasmine.clock().tick(5000);
                jasmine.clock().uninstall();
                fixture.detectChanges();
                expect(http.expectOne(STATUS).cancelled).toBeTrue();
                expect(button('Restart now')).toBeDefined();
            });
        });

        it('is not offered for a config that a restart would not start', () => {
            openWith({ isStartConfig: false });
            // Whatever the status says is about the config that it does start with.
            putAndAnswer('done', [], 'nothing');
            expect(text()).toContain('On the server. It is used when someone switches to Main.');
            expect(button('Restart now')).toBeUndefined();
        });

        it('says why it did not work', () => {
            openWith();
            putAndAnswer('done');
            button('Restart now')!.focus();
            press('Restart now');
            refuse(POWER, 409, { message: 'The server is being installed.' });
            expect(text()).toContain('The server is being installed.');
            expect(button('Restart now')?.ariaDisabled).toBeNull();
            expect(document.activeElement).toBe(button('Restart now')!);
        });

        it('does not call for a second restart when the answer got lost', () => {
            openWith();
            putAndAnswer('done');
            press('Restart now');
            http.expectOne(POWER).error(new ProgressEvent('error'));
            fixture.detectChanges();
            expect(text()).toContain('Check the server’s status before trying again.');
        });
    });

    it('starts from the beginning when it is opened again', () => {
        openWith({ secretsToChoose: ['server_password'] });
        choose('Leave it switched off');
        preview();
        putAndAnswer('done');
        press('Close');
        fixture.componentInstance.open();
        fixture.detectChanges();
        preview({ secretsToChoose: ['server_password'] });
        expect(text()).not.toContain('On the server.');
        expect(button('Put on the server')?.disabled).toBeTrue();
    });
});
