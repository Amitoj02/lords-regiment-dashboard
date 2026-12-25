import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
    ConfigChanges,
    ConfigDetail,
    ConfigDownload,
    ConfigHistory,
    ConfigList,
    ConfigSummary,
    DraftToSave,
    GameConfigError,
    GameConfigErrorCode,
    GameConfigErrorDetails,
    NewConfig,
    PutPlan,
    PutRequest,
    PutResult,
    SavedConfigDraft,
    StartConfigChange,
} from '../models/game-config.model';
import { pathPart } from './path-part';

/** The most entries of a history that the API gives at once. */
export const LONGEST_HISTORY_PAGE = 100;

/**
 * The configs of the regiment's Holdfast server. A draft only lives in the
 * dashboard; `put` and `setStart` are the two calls that change the server.
 */
@Injectable({ providedIn: 'root' })
export class GameConfigService {
    private readonly http = inject(HttpClient);
    private readonly base = `${environment.apiBaseUrl}/game-server/configs`;

    /** What the dashboard knows already. It answers while the hosting panel is silent. */
    list(): Observable<ConfigList> {
        return this.http.get<ConfigList>(this.base);
    }

    /** Looks at the server first, then answers like `list`. */
    check(): Observable<ConfigList> {
        return this.http.post<ConfigList>(`${this.base}/check`, {});
    }

    /** Starts a new config as a draft. Nothing is written to the server. */
    create(config: NewConfig): Observable<{ id: string }> {
        return this.http.post<{ id: string }>(this.base, config);
    }

    update(id: string, changes: ConfigChanges): Observable<ConfigSummary> {
        return this.http.patch<ConfigSummary>(`${this.base}/${pathPart(id)}`, changes);
    }

    /** Without `change` the open draft or else the live text, with it the state after that change. */
    get(id: string, change?: number): Observable<ConfigDetail> {
        const params = change === undefined ? undefined : { change };
        return this.http.get<ConfigDetail>(`${this.base}/${pathPart(id)}`, { params });
    }

    saveDraft(id: string, draft: DraftToSave): Observable<SavedConfigDraft> {
        return this.http.put<SavedConfigDraft>(`${this.base}/${pathPart(id)}/draft`, draft);
    }

    /** Only while `change` is the open draft. It stays in the history. */
    deleteDraft(id: string, change: number): Observable<void> {
        return this.http.delete<void>(`${this.base}/${pathPart(id)}/draft`, { params: { change } });
    }

    /** What a put would do. Reads the database only. */
    previewPut(id: string, request: Omit<PutRequest, 'expects'>): Observable<PutPlan> {
        return this.http.post<PutPlan>(`${this.base}/${pathPart(id)}/put/preview`, request);
    }

    /** Writes to the server and reads every file back, which can take over a minute. */
    put(id: string, request: PutRequest): Observable<PutResult> {
        return this.http.post<PutResult>(`${this.base}/${pathPart(id)}/put`, request);
    }

    /** Newest first. `before` is the last change of the page before. */
    history(id: string, before?: number, limit = 30): Observable<ConfigHistory> {
        const params: Record<string, number> = before === undefined ? { limit } : { before, limit };
        return this.http.get<ConfigHistory>(`${this.base}/${pathPart(id)}/history`, { params });
    }

    /** Which config the server reads at its next start. */
    setStart(change: StartConfigChange): Observable<ConfigList> {
        return this.http.put<ConfigList>(`${this.base}/start`, change);
    }

    /** The value behind a mark. The API records who asked. */
    reveal(id: string, mark: string): Observable<{ value: string }> {
        return this.http.post<{ value: string }>(`${this.base}/${pathPart(id)}/reveal`, { mark });
    }

    /** One file with its passwords. The API records who asked. */
    download(id: string, change: number, file: string): Observable<ConfigDownload> {
        return this.http.post<ConfigDownload>(`${this.base}/${pathPart(id)}/download`, {
            change,
            file,
        });
    }
}

/** The answer to an address that the API doesn't know. */
const NO_SUCH_ADDRESS = /^Cannot [A-Z]+ \//;

interface ErrorBody {
    message?: string | string[];
    code?: GameConfigErrorCode | null;
    details?: GameConfigErrorDetails;
}

/**
 * Reads an error of this service. The API words its refusals for the reader. A
 * crash or a proxy's error page says nothing useful, and like a lost connection it
 * leaves open whether the request went through.
 */
export function gameConfigErrorOf(err: unknown): GameConfigError {
    // The API's own words for this are the name of an exception.
    if (err instanceof HttpErrorResponse && err.status === 429) {
        const message = 'That was too often in a short time. Wait a minute, then try again.';
        return { message, code: null, details: {} };
    }
    // During an update the pages can be there before the API that they belong to.
    if (err instanceof HttpErrorResponse && NO_SUCH_ADDRESS.test(err.error?.message)) {
        const message = 'The dashboard is being updated, so the configs aren’t available yet.';
        return { message, code: null, details: {} };
    }
    if (err instanceof HttpErrorResponse && err.status !== 500) {
        const { message, code = null, details = {} }: ErrorBody = err.error ?? {};
        // The checks on a request's fields answer with a list.
        if (message) return { message: [message].flat().join(' '), code, details };
    }
    return {
        message: 'The dashboard did not answer. Check your connection, then try again.',
        code: 'no_answer',
        details: {},
    };
}
