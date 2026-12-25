import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiRank, mapRank } from '../models/api.model';
import { Rank } from '../models/member.model';
import { LinkDiscordResult, toLinkResult } from './link-discord-result';
import { pathPart } from './path-part';

export interface RankPayload {
    name?: string;
    /** Storage key of a freshly-uploaded rank icon (backend resolves it to imageUrl). */
    imageKey?: string;
    precedence?: number;
    discordRoleName?: string;
}

@Injectable({ providedIn: 'root' })
export class RanksService {
    private readonly http = inject(HttpClient);
    private readonly base = `${environment.apiBaseUrl}/ranks`;

    getAll(): Observable<Rank[]> {
        return this.http.get<ApiRank[]>(this.base).pipe(map((rows) => rows.map(mapRank)));
    }

    create(payload: RankPayload): Observable<Rank> {
        return this.http.post<ApiRank>(this.base, payload).pipe(map(mapRank));
    }

    update(id: string, payload: RankPayload): Observable<Rank> {
        return this.http.patch<ApiRank>(`${this.base}/${pathPart(id)}`, payload).pipe(map(mapRank));
    }

    delete(id: string): Observable<void> {
        return this.http.delete<void>(`${this.base}/${pathPart(id)}`);
    }

    /** Reorder the ladder: `order` is rank ids top → bottom (precedence 1..N). */
    reorder(order: string[]): Observable<Rank[]> {
        return this.http
            .post<ApiRank[]>(`${this.base}/reorder`, { order })
            .pipe(map((rows) => rows.map(mapRank)));
    }

    linkDiscord(
        id: string,
        discordRoleId: string,
        discordRoleName?: string,
    ): Observable<LinkDiscordResult<Rank>> {
        return this.http
            .post<ApiRank>(`${this.base}/${pathPart(id)}/link-discord`, {
                discordRoleId,
                discordRoleName,
            })
            .pipe(map(toLinkResult(mapRank)));
    }

    /** An unlink is a re-link to nothing, so it queues a run too — holders LOSE the role. */
    unlinkDiscord(id: string): Observable<LinkDiscordResult<Rank>> {
        return this.http
            .post<ApiRank>(`${this.base}/${pathPart(id)}/unlink-discord`, {})
            .pipe(map(toLinkResult(mapRank)));
    }
}
