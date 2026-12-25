import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiGalleryItem, PaginatedResponse, mapGalleryItem } from '../models/api.model';
import { GalleryItem } from '../models/gallery.model';
import { PublicMember } from '../models/public-member.model';
import { pathPart } from './path-part';

/** One page of the public roster. */
export interface PublicRosterPage {
    members: PublicMember[];
    total: number;
    page: number;
    limit: number;
    hasPrev: boolean;
    hasNext: boolean;
}

/** Filters the public roster accepts. Deliberately fewer than the member one. */
export interface PublicRosterQuery {
    page?: number;
    limit?: number;
    search?: string;
    rankId?: string;
}

/** Page size for the public roster. Matches what the crawler shell paginates by. */
export const PUBLIC_ROSTER_PAGE_SIZE = 25;

/**
 * How long the browser may answer a public members read from its own HTTP cache.
 *
 * ⚠️ Mirrors the API's `Cache-Control: public, max-age=300` on every
 * `/api/public/members/*` read (backend `PublicMembersController`). If that
 * header changes, change this with it.
 */
export const PUBLIC_MEMBERS_MAX_AGE_MS = 300_000;

/**
 * Sent while a write is fresh (see {@link PublicMembersService.markStale}). A
 * request carrying `Cache-Control: no-cache` is not answered from the browser's
 * cache — it goes to the server, and the answer replaces the cached copy, so a
 * later plain reload of the same URL is fresh too.
 */
const SKIP_BROWSER_CACHE = new HttpHeaders({ 'Cache-Control': 'no-cache' });

/**
 * The anonymous roster/profile API (T-0287).
 *
 * ── WHY THIS IS SEPARATE FROM `MembersService` ──────────────────────────────
 * It talks to a different set of endpoints (`/api/public/members/*`) that carry
 * a different, deliberately smaller projection, and it is the ONLY members
 * service a signed-out visitor may call. Keeping it apart means a public page
 * cannot accidentally reach for `MembersService.getAll()` — which 401s
 * anonymously and, through the JWT interceptor, used to eject the visitor to
 * `/login`.
 *
 * Pages that show more to a signed-in member (last-seen on the roster, the
 * event-history tab on a profile) call BOTH: this one for the body, the
 * authenticated one for the extra. That is the "anonymous shell + enrichment"
 * shape, and it is what keeps the public response identical for every caller
 * and therefore cacheable at the edge.
 */
@Injectable({ providedIn: 'root' })
export class PublicMembersService {
    private readonly http = inject(HttpClient);
    private readonly base = `${environment.apiBaseUrl}/public/members`;

    /** Until when (epoch ms) reads must skip the browser cache. 0 = never. */
    private freshUntil = 0;

    /**
     * Something this tab wrote may have changed what the public projection
     * says — a ban, a suspension, a role, a rank, a medal, a member's own
     * profile — so stop trusting the browser's cached copies of it.
     *
     * The API lets a browser keep every public members read for five minutes,
     * which is right for a visitor and wrong for whoever just acted: they ban a
     * member, go back to the roster, and the browser hands them the page it
     * cached before the ban, banned member and all. So for one cache lifetime
     * after a write, every read here asks the server instead. The server's own
     * rule decides what comes back; nothing in this app re-derives it. After the
     * window, any copy the browser still holds was cached after the write.
     */
    markStale(): void {
        this.freshUntil = Date.now() + PUBLIC_MEMBERS_MAX_AGE_MS;
    }

    /** Request headers for a read: none normally, the cache bypass after a write. */
    private cacheHeaders(): HttpHeaders | undefined {
        return Date.now() < this.freshUntil ? SKIP_BROWSER_CACHE : undefined;
    }

    /** One page of the public roster. */
    getRoster(query: PublicRosterQuery = {}): Observable<PublicRosterPage> {
        let params = new HttpParams()
            .set('page', String(query.page ?? 1))
            .set('limit', String(query.limit ?? PUBLIC_ROSTER_PAGE_SIZE));
        if (query.search) params = params.set('search', query.search);
        if (query.rankId) params = params.set('rankId', query.rankId);

        const headers = this.cacheHeaders();
        return this.http.get<PaginatedResponse<PublicMember>>(this.base, { params, headers }).pipe(
            map((res) => ({
                members: res.data,
                total: res.meta.total,
                page: res.meta.page,
                limit: res.meta.limit,
                hasPrev: res.meta.hasPrev,
                hasNext: res.meta.hasNext,
            })),
        );
    }

    /**
     * One public profile.
     *
     * `handle` is the raw route segment — `@panda` or a 12-char short id. It is
     * encoded rather than interpolated: `@` is a legal path character but a
     * handle arrives from the URL bar, and the API is the only thing that gets
     * to decide whether a segment is well-formed.
     */
    getProfile(handle: string): Observable<PublicMember> {
        const headers = this.cacheHeaders();
        return this.http.get<PublicMember>(`${this.base}/${pathPart(handle)}`, {
            headers,
        });
    }

    /** That member's approved gallery contributions. */
    getGallery(handle: string, limit = 12): Observable<GalleryItem[]> {
        const headers = this.cacheHeaders();
        return this.http
            .get<PaginatedResponse<ApiGalleryItem>>(`${this.base}/${pathPart(handle)}/gallery`, {
                params: new HttpParams().set('limit', String(limit)),
                headers,
            })
            .pipe(map((res) => res.data.map(mapGalleryItem)));
    }
}
