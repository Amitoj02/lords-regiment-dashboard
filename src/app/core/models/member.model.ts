import { MemberSocialLink } from './social-link.model';

export type MemberStatus = 'Active' | 'Inactive' | 'Pending';
export type MemberRole = 'Owner' | 'Admin' | 'Moderator' | 'Member' | 'Mercenary' | 'Applicant';
export type Platform = 'steam' | 'xbox' | 'ps';

export interface Medal {
    /** Catalogue id (from the backend). Optional so legacy stub data still types. */
    id?: string;
    /** Short glyph/letter — the fallback label shown when no image is uploaded. */
    letter: string;
    /** Public URL of the uploaded medal image (null → letter fallback tile). */
    imageUrl?: string | null;
    title: string;
    description: string;
    holders?: number;
    /** Total awards (repeatable medals may exceed `holders`). */
    awards?: number;
    /** Display order in the cabinet (lower = shown first). */
    precedence?: number;
    discordLinked?: boolean;
    /** Discord role id linked to this medal (drives the role picker preselect). */
    discordRoleId?: string | null;
    /** Linked Discord role NAME (offline-safe fallback when the roles list is empty). */
    discordRole?: string;
}

export interface Rank {
    /** Rank id (from the backend). Optional so legacy stub data still types. */
    id?: string;
    name: string;
    /** Public URL of the uploaded rank insignia image (null → initials fallback tile). */
    imageUrl?: string | null;
    holders: number;
    discordRole: string;
    discordLinked: boolean;
    order: number;
    /** Discord role id linked to this rank (drives the role picker preselect). */
    discordRoleId?: string | null;
    /**
     * The API depends on this rank's NAME, so it cannot be renamed or deleted —
     * only those two. Optional so legacy stub data still types; read it through
     * {@link mapRank}, which normalises an absent field to `false`.
     */
    isProtected?: boolean;
}

/**
 * A single medal award held by a member (medals are repeatable).
 *
 * The API delivers these in MEDAL CABINET order — `precedence` ascending, the
 * same order /admin/ranks shows — so every view renders the array as given.
 * Nothing here sorts, and `precedence` is deliberately not on this shape: one
 * ordering, decided once, on the server.
 */
export interface MemberMedalAward {
    /** The award (member_medal) id — used to identify a specific award. */
    id: string;
    medalId: string;
    title: string;
    /** Short glyph — the fallback label when the medal has no image. */
    glyph: string;
    /** Public URL of the medal image (null → glyph fallback tile). */
    imageUrl?: string | null;
    /**
     * The CATALOGUE description — what the medal is awarded FOR, identical for
     * every holder and authored on /admin/ranks. This is what a viewer reads to
     * learn what earning it takes, and it is what the profile's Honours &
     * Decorations panel shows. Not `detail`.
     */
    description?: string | null;
    /**
     * This award's own citation — why THIS member received it on THIS occasion
     * (e.g. "Derived from their existing Discord roles"). Per-award, so it says
     * nothing about the medal itself.
     */
    detail?: string | null;
    awardedAt: string;
}

/**
 * Which admin actions the CALLER may perform on THIS member, computed by the
 * server from the same guards the endpoints enforce (backend T-0176/T-0211). The
 * API never reports a permitted flag where the endpoint would 403, so the UI
 * gates on these instead of re-deriving a role hierarchy client-side — a
 * re-derived rule is a rule that can drift.
 *
 * TWO guards, so a single member's block can legitimately MIX true and false:
 *  - MODERATION (`changeRole`, `suspend`, `unsuspend`, `ban`, `unban`) — never
 *    yourself, never the regiment owner, and only against a strictly lower role.
 *  - RANK & MEDALS (`changeRank`, `awardMedal`, `removeMedal`,
 *    `deriveFromDiscord`) — no target rule at all. A decoration is a record of
 *    what someone did, not authority over them, so whoever keeps the service
 *    record keeps all of it: peers, seniors, the regiment owner, and their own
 *    row (backend T-0211).
 *
 * Never infer one flag from another. Against a peer Admin — or on the caller's
 * own record — the four rank/medal flags are true while all five moderation
 * flags are false, and that is the ORDINARY shape of the block, not an edge
 * case.
 */
export interface MemberPermittedActions {
    changeRole: boolean;
    changeRank: boolean;
    awardMedal: boolean;
    removeMedal: boolean;
    suspend: boolean;
    unsuspend: boolean;
    ban: boolean;
    unban: boolean;
    /**
     * Pull across the rank and medals this member's Discord roles already say
     * they earned (backend T-0204). Requires `edit_ranks_medals` and carries no
     * target restriction at all (backend T-0211) — including on your OWN record,
     * where it credits whatever your own Discord roles say you have earned. It
     * refused self until T-0211; the owner removed that.
     */
    deriveFromDiscord: boolean;
}

/** The permitted-action flags, in one place so every read fails closed the same way. */
const PERMITTED_ACTION_KEYS: readonly (keyof MemberPermittedActions)[] = [
    'changeRole',
    'changeRank',
    'awardMedal',
    'removeMedal',
    'suspend',
    'unsuspend',
    'ban',
    'unban',
    'deriveFromDiscord',
];

/**
 * Normalise the raw `permittedActions` block off the wire. Returns `undefined`
 * when the member arrived without one — callers must read that as "nothing
 * permitted", never as "everything permitted" (an older projection, a cached
 * response or a hand-built fixture must not re-open actions the API rejects).
 * Within a present block anything that is not literally `true` is a denial.
 */
export function parsePermittedActions(raw: unknown): MemberPermittedActions | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const src = raw as Record<string, unknown>;
    const parsed = {} as MemberPermittedActions;
    for (const key of PERMITTED_ACTION_KEYS) {
        parsed[key] = src[key] === true;
    }
    return parsed;
}

/** True when the server permits at least one admin action on this member. */
export function hasAnyPermittedAction(m: Member | null | undefined): boolean {
    const actions = m?.permittedActions;
    return !!actions && PERMITTED_ACTION_KEYS.some((key) => actions[key]);
}

/**
 * The single gate for the admin-action modal's trigger. Both mount points — the
 * roster row's `···` and the profile header's "Admin Actions" — call this, so
 * they cannot drift apart (they used to disagree: capabilities vs `isAdmin()`).
 * `hasCapability` is `AuthService.hasCapability`; pass it as an arrow so `this`
 * stays bound.
 */
export function canOpenAdminActions(
    m: Member | null | undefined,
    hasCapability: (capability: string) => boolean,
): boolean {
    if (!hasAnyPermittedAction(m)) {
        return false;
    }
    return canManageMembers(hasCapability);
}

/**
 * The caller-level half of {@link canOpenAdminActions}: holds a capability that
 * could open the admin-action modal on SOMEONE. Gates surfaces that exist only
 * to reach that modal before any member is in hand — the roster's staff-only
 * list of members the public site hides (T-0317). Never a substitute for the
 * per-member check, which also needs the server's `permittedActions`.
 */
export function canManageMembers(hasCapability: (capability: string) => boolean): boolean {
    return hasCapability('edit_ranks_medals') || hasCapability('manage_roles');
}

/**
 * Roles the role dropdown can offer, most senior first. `Owner` is absent on
 * purpose — ownership moves through its own flow, never this control.
 *
 * This is display order plus the caller's own-tier cut (see
 * {@link assignableRolesFor}); it is NOT a client-side copy of the server's
 * hierarchy rule. Whether the caller may touch a given member's role at all
 * comes from `permittedActions.changeRole`.
 */
export const ASSIGNABLE_ROLES: readonly MemberRole[] = [
    'Admin',
    'Moderator',
    'Member',
    'Mercenary',
    'Applicant',
];

/**
 * The role ladder, most senior first.
 *
 * ⚠️ FOR EXPLAINING A REFUSAL, NEVER FOR MAKING ONE. Whether an action is
 * available is `permittedActions`, computed by the server from the very
 * predicate its endpoints enforce — nothing here may gate a control. This exists
 * only so the dialog can say WHY part or all of it is unavailable, and a drift
 * between this list and the server's costs a slightly-off sentence rather than a
 * wrong permission.
 */
const ROLE_LADDER: readonly MemberRole[] = [
    'Owner',
    'Admin',
    'Moderator',
    'Member',
    'Mercenary',
    'Applicant',
];

/**
 * True when `targetRole` stands level with `callerRole` or above it — the reason
 * the server refuses the MODERATION actions against that member: `changeRole`,
 * `suspend`, `unsuspend`, `ban`, `unban`.
 *
 * ⚠️ It does NOT explain a rank or medal refusal. Those four actions dropped
 * every target rule (backend T-0211), so on a peer or a senior they stay
 * available and the dialog is only PARTLY shut. Copy derived from this must say
 * which half is missing, never that the record cannot be managed.
 *
 * The case this exists for: appointing a peer is allowed, moderating one is not,
 * so an Admin who promotes a Moderator to Admin succeeds and loses the
 * moderation half of that record in the same instant. Before the wording landed
 * this was reported as "Permission denied", which read as though the promotion
 * had been rejected.
 *
 * Unknown roles answer false — an unrecognised ladder position is not evidence
 * of anything, and the generic wording is the safe fallback.
 */
export function standsLevelOrAbove(
    callerRole: MemberRole | null | undefined,
    targetRole: MemberRole | null | undefined,
): boolean {
    const caller = ROLE_LADDER.indexOf(callerRole as MemberRole);
    const target = ROLE_LADDER.indexOf(targetRole as MemberRole);
    if (caller === -1 || target === -1) {
        return false;
    }
    // Lower index = more senior, so "caller is not STRICTLY above target".
    return caller >= target;
}

/** "a Moderator" but "an Admin" — roles are shown inline in sentences. */
export function articleFor(role: MemberRole | null | undefined): string {
    return /^[aeiou]/i.test(role ?? '') ? 'an' : 'a';
}

/**
 * The roles `callerRole` may hand out: their own tier and everything below it,
 * so an Admin holding `manage_roles` may appoint another Admin and a Moderator
 * another Moderator — but a Moderator can still never mint an Admin (T-0283,
 * mirroring the server's `canGrantRole`). An unknown or absent role offers
 * nothing (fail closed); the Owner may assign the whole list.
 *
 * The peer entry only ever appears against a target the caller may act on at
 * all — `permittedActions.changeRole` is the separate, server-computed gate, and
 * it stays false for a peer. So this widens who you can PROMOTE, never who you
 * can moderate: the Admin you just appointed is immediately out of your
 * MODERATION reach. Their rank and medals stay yours to set (backend T-0211).
 */
export function assignableRolesFor(callerRole: MemberRole | null | undefined): MemberRole[] {
    if (callerRole === 'Owner') {
        return [...ASSIGNABLE_ROLES];
    }
    const own = ASSIGNABLE_ROLES.indexOf(callerRole as MemberRole);
    if (own === -1) {
        return [];
    }
    return ASSIGNABLE_ROLES.slice(own);
}

export interface Member {
    id: string;
    discordTag: string;
    /** In-game name — the sole display identity (the separate display name was dropped). */
    inGameName: string;
    rank: string;
    /** Rank id (from the backend), needed to change a member's rank. */
    rankId?: string;
    /** Public URL of the member's rank insignia image (null → initials fallback). */
    rankImageUrl?: string | null;
    /** Full medal awards (populated on list + detail; drives roster/profile/dashboard). */
    medalAwards?: MemberMedalAward[];
    role: MemberRole;
    discordLinked: boolean;
    status: MemberStatus;
    lastSeen: string;
    joinedAt?: string;
    eventsAttended?: number;
    suspendedUntil?: string | null;
    bannedAt?: string | null;
    /** Custom or Discord-fallback avatar URL (null → initials tile). */
    avatarUrl?: string | null;
    /** Profile banner URL (null → default banner). */
    bannerUrl?: string | null;
    /** The member's own short prose, or null. Optional so fixtures still type. */
    bio?: string | null;
    /**
     * Linked accounts elsewhere, in display order. Optional for the same reason
     * as {@link permittedActions}: an older API or a hand-built fixture must
     * read as "none", and an absent array is exactly that.
     */
    socialLinks?: MemberSocialLink[];
    /** Write-only: storage key of a freshly-uploaded avatar (sent on self-edit). */
    avatarKey?: string;
    /** Write-only: storage key of a freshly-uploaded banner (sent on self-edit). */
    bannerKey?: string;
    /**
     * Server-computed admin actions the caller may perform on this member.
     * Optional so existing fixtures still type — but absent means NOTHING is
     * permitted, so always read it through {@link hasAnyPermittedAction} or an
     * explicit flag check, never with an "assume allowed" fallback.
     */
    permittedActions?: MemberPermittedActions;
}

// ── Roster status derivation (client-side, T-0184) ───────────────────────────
// The raw `status` field only distinguishes Active/Inactive/Pending. The roster
// pill surfaces a richer, derived status from the moderation fields already on
// the member (bannedAt / suspendedUntil / lastSeen), with no backend change.

/** The roster status shown on the pill, derived from the raw member fields. */
export type DerivedMemberStatus = 'Active' | 'Inactive' | 'Pending' | 'Suspended' | 'Banned';

/** No sign-in for this many days flips a member to Inactive (client-side only). */
export const INACTIVE_AFTER_DAYS = 21;

/**
 * Derive a member's roster status. Precedence (first match wins): Banned
 * (`bannedAt` set) → Suspended (`suspendedUntil` in the future) → Pending
 * (application awaiting review) → Inactive (no sign-in for >21 days) → Active.
 * The Pending check precedes the inactivity check so an applicant with no/old
 * `lastSeen` is never mislabelled Inactive; the inactivity branch is guarded on a
 * truthy `lastSeen` so an empty string (from a null `lastSeenAt`) can't yield NaN.
 */
export function deriveMemberStatus(m: Member, now = Date.now()): DerivedMemberStatus {
    if (m.bannedAt) {
        return 'Banned';
    }
    if (m.suspendedUntil && new Date(m.suspendedUntil).getTime() > now) {
        return 'Suspended';
    }
    if (m.status === 'Pending') {
        return 'Pending';
    }
    if (m.lastSeen && (now - new Date(m.lastSeen).getTime()) / 86_400_000 > INACTIVE_AFTER_DAYS) {
        return 'Inactive';
    }
    return 'Active';
}

/** The badge variant colour for a derived status (Suspended + Banned share ox). */
export function statusVariant(status: DerivedMemberStatus): string {
    switch (status) {
        case 'Active':
            return 'laurel';
        case 'Pending':
            return 'brass';
        case 'Inactive':
            return 'parch';
        case 'Suspended':
        case 'Banned':
            return 'ox';
    }
}

/** A human-readable explanation of a derived status for the pill's hover tooltip. */
export function statusTooltip(m: Member): string {
    const fmt = (iso: string): string =>
        new Date(iso).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    switch (deriveMemberStatus(m)) {
        case 'Banned':
            return m.bannedAt
                ? `Banned on ${fmt(m.bannedAt)} — removed from the regiment.`
                : 'Banned — removed from the regiment.';
        case 'Suspended':
            return m.suspendedUntil
                ? `Suspended until ${fmt(m.suspendedUntil)} — access temporarily restricted.`
                : 'Suspended — access temporarily restricted.';
        case 'Inactive':
            return `Inactive — no sign-in in over ${INACTIVE_AFTER_DAYS} days.`;
        case 'Pending':
            return 'Pending — application awaiting review.';
        case 'Active':
            return `Active — signed in within the last ${INACTIVE_AFTER_DAYS} days.`;
    }
}
