import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { MonoTypeOperatorFunction, Observable, map, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiEvent, ApiMember, PaginatedResponse, mapEvent, mapMember } from '../models/api.model';
import { Member, MemberRole } from '../models/member.model';
import { SocialPlatform } from '../models/social-link.model';
import { RegimentEvent } from '../models/event.model';
import { PublicMembersService } from './public-members.service';
import { pathPart } from './path-part';

/** One linked account on the way OUT — a handle, never a URL (T-0289). */
export interface MemberSocialLinkEdit {
    platform: SocialPlatform;
    handle: string;
}

/** The fields a member may change about themselves (PATCH /members/:id). */
export interface MemberSelfEdit {
    inGameName?: string;
    avatarKey?: string;
    bannerKey?: string;
    /** The vanity handle, without the @. `null` releases it. */
    username?: string | null;
    /** Short prose for the profile. `null` clears it. */
    bio?: string | null;
    /**
     * Linked accounts. WHOLESALE REPLACE, matching the server: omit the key to
     * leave them untouched, send `[]` to remove every one. There is no
     * per-platform endpoint, so an edit that drops one link sends the rest.
     */
    socialLinks?: MemberSocialLinkEdit[];
}

/** Why a vanity handle cannot be claimed (GET /members/me/username-available). */
export type UsernameRejection =
    'invalid' | 'reserved' | 'taken' | 'cooldown_target' | 'cooldown_actor';

export interface UsernameAvailability {
    available: boolean;
    reason?: UsernameRejection;
    /** For `cooldown_actor`: ISO timestamp of when the caller may next rename. */
    retryAfter?: string;
}

/** One side of the public roster's line (GET /members?listing=, backend T-0310). */
export type MemberListing = 'listed' | 'unlisted';

/** A member's service-record timeline entry (GET /members/:id/service-record). */
export interface ServiceRecordEntry {
    id: string;
    occurredAt: string;
    type: string;
    event: string;
    note: string | null;
}

/**
 * What a "Derive data from Discord" run found (backend T-0204). Unlike every
 * other admin action this one does not answer with a bare member: the caller did
 * not know what would happen, so the response says what it did. Finding NOTHING
 * is a success — `rank` null and `medals` empty, with a summary that says so.
 */
export interface DeriveFromDiscordResult {
    member: Member;
    /** The rank pulled across, or null when the rank was left alone. */
    rank: string | null;
    /** Titles of the medals newly credited (ones already held are skipped). */
    medals: string[];
    /** One human sentence, authored by the server so it matches the audit entry. */
    summary: string;
}

/** The raw wire shape of {@link DeriveFromDiscordResult}. */
interface ApiDeriveResult {
    member: ApiMember;
    rank: string | null;
    medals: string[];
    summary: string;
}

@Injectable({ providedIn: 'root' })
export class MembersService {
    private readonly http = inject(HttpClient);
    private readonly publicMembers = inject(PublicMembersService);
    private readonly base = `${environment.apiBaseUrl}/members`;

    /**
     * The roster (first page — the backend caps `limit` at 100).
     *
     * `listing` narrows it to one side of the PUBLIC roster's line, decided by
     * the server's own rule (backend T-0310), so nothing in this app re-derives
     * who is hidden:
     *  - `listed` — exactly the members the public roster shows;
     *  - `unlisted` — the ones it leaves off: applicants, pending, mercenaries,
     *    banned and currently suspended members.
     * Omitted, it is everyone.
     */
    getAll(listing?: MemberListing): Observable<Member[]> {
        const query = listing ? `?listing=${listing}&limit=100` : '?limit=100';
        return this.http
            .get<PaginatedResponse<ApiMember>>(`${this.base}${query}`)
            .pipe(map((res) => res.data.map(mapMember)));
    }

    /**
     * Every write below can change what the PUBLIC projection says about a
     * member — whether they are listed at all, their rank, medals, name, bio —
     * so a successful one tells the public reads to stop trusting the browser's
     * cached copies for a while (see {@link PublicMembersService.markStale}).
     */
    private wrote<T>(): MonoTypeOperatorFunction<T> {
        return tap(() => this.publicMembers.markStale());
    }

    getById(id: string): Observable<Member> {
        return this.http.get<ApiMember>(`${this.base}/${pathPart(id)}`).pipe(map(mapMember));
    }

    /**
     * Self-service profile edit (PATCH). Sends only the fields the backend
     * self-edit DTO accepts: inGameName (the sole display identity) and the
     * storage KEYS of freshly-uploaded avatar/banner images (avatarKey/bannerKey).
     */
    update(id: string, changes: MemberSelfEdit): Observable<Member> {
        const body: Record<string, unknown> = {};
        if (changes.inGameName !== undefined) body['inGameName'] = changes.inGameName;
        if (changes.avatarKey !== undefined) body['avatarKey'] = changes.avatarKey;
        if (changes.bannerKey !== undefined) body['bannerKey'] = changes.bannerKey;
        // `null` is a MEANINGFUL value here — it releases the vanity handle — so
        // this tests for `undefined` rather than truthiness (T-0287).
        if (changes.username !== undefined) body['username'] = changes.username;
        // Same rule for both: `null` clears the bio, `[]` clears every link, and
        // an absent key leaves the server's copy alone.
        if (changes.bio !== undefined) body['bio'] = changes.bio;
        if (changes.socialLinks !== undefined) body['socialLinks'] = changes.socialLinks;
        return this.http
            .patch<ApiMember>(`${this.base}/${pathPart(id)}`, body)
            .pipe(map(mapMember), this.wrote());
    }

    /**
     * Advisory availability probe for the account form (T-0287). The UNIQUE index
     * is what actually decides, so a PATCH can still 409 after this says yes —
     * two members can claim the same handle in the same instant.
     */
    checkUsername(username: string): Observable<UsernameAvailability> {
        return this.http.get<UsernameAvailability>(`${this.base}/me/username-available`, {
            params: { username },
        });
    }

    /** A member's attended events (profile Event History tab, T-0142). */
    getEvents(id: string): Observable<RegimentEvent[]> {
        return this.http
            .get<ApiEvent[]>(`${this.base}/${pathPart(id)}/events`)
            .pipe(map((rows) => rows.map(mapEvent)));
    }

    /** A member's event RSVPs (profile RSVPs tab, T-0142). */
    getRsvps(id: string): Observable<RegimentEvent[]> {
        return this.http
            .get<ApiEvent[]>(`${this.base}/${pathPart(id)}/rsvps`)
            .pipe(map((rows) => rows.map(mapEvent)));
    }

    // ── Admin actions (each returns the updated member) ──────────────────────
    changeRank(id: string, rankId: string, note?: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/rank`, { rankId, note })
            .pipe(map(mapMember), this.wrote());
    }

    changeRole(id: string, role: MemberRole, note?: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/role`, { role, note })
            .pipe(map(mapMember), this.wrote());
    }

    awardMedal(id: string, medalId: string, detail?: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/medals`, { medalId, detail })
            .pipe(map(mapMember), this.wrote());
    }

    removeMedal(id: string, medalId: string): Observable<Member> {
        return this.http
            .delete<ApiMember>(`${this.base}/${pathPart(id)}/medals/${pathPart(medalId)}`)
            .pipe(map(mapMember), this.wrote());
    }

    suspend(id: string, until: string, reason?: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/suspend`, { until, reason })
            .pipe(map(mapMember), this.wrote());
    }

    ban(id: string, reason?: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/ban`, { reason })
            .pipe(map(mapMember), this.wrote());
    }

    unban(id: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/unban`, {})
            .pipe(map(mapMember), this.wrote());
    }

    /** Lift an active suspension (POST /members/:id/unsuspend). Mirrors {@link unban}. */
    unsuspend(id: string): Observable<Member> {
        return this.http
            .post<ApiMember>(`${this.base}/${pathPart(id)}/unsuspend`, {})
            .pipe(map(mapMember), this.wrote());
    }

    /**
     * Credit a member with the rank + medals their Discord roles already carry
     * (POST /members/:id/derive-from-discord). Promotion-only, additive-only on
     * medals, and safe to press twice — see {@link DeriveFromDiscordResult}.
     */
    deriveFromDiscord(id: string): Observable<DeriveFromDiscordResult> {
        return this.http
            .post<ApiDeriveResult>(`${this.base}/${pathPart(id)}/derive-from-discord`, {})
            .pipe(
                map((res) => ({ ...res, member: mapMember(res.member) })),
                this.wrote(),
            );
    }

    getServiceRecord(id: string): Observable<ServiceRecordEntry[]> {
        return this.http.get<ServiceRecordEntry[]>(`${this.base}/${pathPart(id)}/service-record`);
    }
}
