import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient, withXhr } from '@angular/common/http';
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Observable } from 'rxjs';
import { GameConfigError } from '../models/game-config.model';
import { GameConfigService, gameConfigErrorOf } from './game-config.service';

const BASE = '/api/game-server/configs';

describe('GameConfigService', () => {
    let service: GameConfigService;
    let httpMock: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
        });
        service = TestBed.inject(GameConfigService);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    function sent(call: Observable<unknown>, method: string, url: string): TestRequest['request'] {
        call.subscribe();
        const { request } = httpMock.expectOne(url);
        expect(request.method).toBe(method);
        return request;
    }

    it('reads the list without making the API look at the server', () => {
        sent(service.list(), 'GET', BASE);
    });

    it('asks for a look at the server', () => {
        sent(service.check(), 'POST', `${BASE}/check`);
    });

    it('starts a new config from another one', () => {
        const config = { title: 'Friday', file: 'config-friday.txt', copyOf: 'abc' };
        expect(sent(service.create(config), 'POST', BASE).body).toEqual(config);
    });

    it('can take the working mark away, which null means and a missing field does not', () => {
        const request = sent(service.update('abc', { works: null }), 'PATCH', `${BASE}/abc`);
        expect(request.body).toEqual({ works: null });
    });

    it('leaves the choice between draft and live text to the API', () => {
        const request = sent(service.get('abc'), 'GET', `${BASE}/abc`);
        expect(request.params.has('change')).toBeFalse();
    });

    it('keeps an id in its place, whatever is in it', () => {
        sent(service.get('../a?b'), 'GET', `${BASE}/..%2Fa%3Fb`);
        sent(service.reveal('../a?b', 'KEPT-VALUE-abc'), 'POST', `${BASE}/..%2Fa%3Fb/reveal`);
    });

    it('reads the state after one change', () => {
        const request = sent(service.get('abc', 7), 'GET', `${BASE}/abc?change=7`);
        expect(request.params.get('change')).toBe('7');
    });

    it('says which draft the edits are based on, so that nobody is overwritten', () => {
        const files = [{ name: 'config-main.txt', content: 'a', from: 7 }];
        const draft = { basedOn: 7, replace: null, files };
        expect(sent(service.saveDraft('abc', draft), 'PUT', `${BASE}/abc/draft`).body).toEqual(
            draft,
        );
    });

    it('deletes only the draft that was shown', () => {
        sent(service.deleteDraft('abc', 7), 'DELETE', `${BASE}/abc/draft?change=7`);
    });

    it('previews a put', () => {
        const put = {
            change: 7,
            files: ['config-main.txt'],
            secrets: { server_password: 'off' as const },
        };
        const request = sent(service.previewPut('abc', put), 'POST', `${BASE}/abc/put/preview`);
        expect(request.body).toEqual(put);
    });

    it('puts a change on the server only over the versions that were shown', () => {
        const put = { change: 7, expects: { 'config-main.txt': 'v1' } };
        expect(sent(service.put('abc', put), 'POST', `${BASE}/abc/put`).body).toEqual(put);
    });

    it('reads the history in pages', () => {
        sent(service.history('abc'), 'GET', `${BASE}/abc/history?limit=30`);
        sent(service.history('abc', 7), 'GET', `${BASE}/abc/history?before=7&limit=30`);
    });

    it('changes the start config only if it still is the one that was shown', () => {
        const change = { configId: 'abc', insteadOf: 'config-main.txt' };
        expect(sent(service.setStart(change), 'PUT', `${BASE}/start`).body).toEqual(change);
    });

    it('keeps a mark out of the address when it asks for the value', () => {
        const request = sent(
            service.reveal('abc', 'KEPT-VALUE-0123456789abcdef'),
            'POST',
            `${BASE}/abc/reveal`,
        );
        expect(request.body).toEqual({ mark: 'KEPT-VALUE-0123456789abcdef' });
    });

    it('downloads one file of a change', () => {
        const request = sent(
            service.download('abc', 7, 'config-main.txt'),
            'POST',
            `${BASE}/abc/download`,
        );
        expect(request.body).toEqual({ change: 7, file: 'config-main.txt' });
    });
});

describe('gameConfigErrorOf', () => {
    function read(status: number, error: unknown): GameConfigError {
        return gameConfigErrorOf(new HttpErrorResponse({ status, error }));
    }

    it('passes on what the API says, with its code and details', () => {
        const details = { change: 8, savedAt: '2026-12-22T18:40:00.000Z', savedBy: 'Nolt' };
        expect(
            read(409, { message: 'There is a newer draft.', code: 'newer_draft', details }),
        ).toEqual({ message: 'There is a newer draft.', code: 'newer_draft', details });
    });

    it('has no code for a refusal that nobody reacts to', () => {
        expect(read(404, { message: 'This config does not exist.' })).toEqual({
            message: 'This config does not exist.',
            code: null,
            details: {},
        });
    });

    it('says in plain words that something was asked too often', () => {
        const answer = { statusCode: 429, message: 'ThrottlerException: Too Many Requests' };
        expect(read(429, answer)).toEqual({
            message: 'That was too often in a short time. Wait a minute, then try again.',
            code: null,
            details: {},
        });
    });

    it('says that the dashboard is being updated when the API is an older one', () => {
        for (const message of [
            'Cannot GET /api/game-server/configs',
            'Cannot POST /api/game-server/configs/check',
        ]) {
            expect(read(404, { statusCode: 404, message })).toEqual({
                message: 'The dashboard is being updated, so the configs aren’t available yet.',
                code: null,
                details: {},
            });
        }
    });

    it('joins the list that the checks on a field answer with', () => {
        expect(read(400, { message: ['title is too long', 'file is taken'] }).message).toBe(
            'title is too long file is taken',
        );
    });

    // After any of these a put may have reached the server, so a page must not say it failed.
    it('says that no answer came when the outcome is open', () => {
        for (const err of [
            new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }),
            new HttpErrorResponse({ status: 504, error: '<html>Gateway Timeout</html>' }),
            new HttpErrorResponse({ status: 500, error: { message: 'Internal server error' } }),
        ]) {
            expect(gameConfigErrorOf(err).code).toBe('no_answer');
        }
    });

    it('reads something that is no answer at all', () => {
        expect(gameConfigErrorOf(new Error('boom')).code).toBe('no_answer');
    });
});
