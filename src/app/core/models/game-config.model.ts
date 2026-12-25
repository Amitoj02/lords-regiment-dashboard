/**
 * The configs of the regiment's Holdfast server, as `/api/game-server/configs`
 * describes them. Mirrors the DTOs in lords-dashboard-backend.
 *
 * A config is one main file plus the shared files it imports. Passwords and
 * webhooks never arrive here: the text holds a mark such as `KEPT-VALUE-…` in the
 * place of each, and `reveal` trades one mark for its value.
 */

export interface GameConfigRef {
    id: string;
    title: string;
}

/**
 * `cut_off`: the file on the server is incomplete. `broken`: its text has a round
 * without a start or without an end, or no round at all, or it reads a file that is
 * empty, as after an upload that stopped halfway.
 * `missing_file`: it reads a shared file that is not there. `unknown`: it is not on the
 * server, nobody can tell yet whether a change to one of its files arrived, or its
 * stored text can't be read.
 */
export type GameConfigHealth = 'ok' | 'cut_off' | 'broken' | 'missing_file' | 'unknown';

export interface ConfigSummary {
    id: string;
    title: string;
    file: string;
    archived: boolean;
    onServer: boolean;
    health: GameConfigHealth;
    missingFiles: string[];
    /** The newest text on the server: since when, and by whom. */
    changedAt: string | null;
    changedBy: string | null;
    changedOutside: boolean;
    /** No earlier text is known, so nobody can say since when the server has this one. */
    firstSeen: boolean;
    draft: { change: number; savedAt: string; savedBy: string | null } | null;
    /** The version somebody marked as working. */
    works: { change: number; at: string; isLive: boolean } | null;
}

/** A put or a start change that is running, or whose result nobody knows yet. */
export interface OpenChange {
    id: number;
    kind: 'put' | 'start';
    configId: string;
    title: string;
    by: string | null;
    since: string;
}

export interface ConfigList {
    /** Archived ones too. The start config comes first, then by title. */
    configs: ConfigSummary[];
    /** `file` is null when the hosting panel does not show the setting. */
    start: { file: string | null; configId: string | null; editable: boolean };
    /** False when this dashboard may only read the server's files. */
    canWrite: boolean;
    /** The last complete look at the server. */
    seenAt: string | null;
    /** Why the last look failed, worded for the reader. */
    serverProblem: string | null;
    busy: OpenChange | null;
    /** Changes with anything in here. The server's status names the newest. An older API sends none. */
    revision?: string;
}

export interface NewConfig {
    title: string;
    file: string;
    /** The id of the config to start from. */
    copyOf: string;
}

export interface ConfigChanges {
    title?: string;
    archived?: boolean;
    /** The change to mark as working, or null to take the mark away. */
    works?: number | null;
}

export interface ConfigFileText {
    /** As written after `import`, or the name of the main file. */
    name: string;
    /** The live version, for a put's `expects`. Null when the file is not on the server. */
    version: string | null;
    /**
     * The change that the text comes from: the draft that holds the file, or the one that
     * brought it to the server. Null when the file is missing.
     */
    change: number | null;
    /**
     * For a file that the shown draft holds: the change with the text of the server that it was
     * made from. Null for all others, and when the server had none. An older API sends none.
     */
    base?: number | null;
    /** Null when the file is missing or not readable. */
    content: string | null;
    /**
     * The same text with the marks of the passwords that a put would keep today. Null when
     * nobody has replaced one since. An older API sends none.
     */
    today?: string | null;
    missing: boolean;
    /** False when it is not UTF-8 text, so it can only be downloaded or replaced. */
    readable: boolean;
}

export interface ConfigDetail {
    config: ConfigSummary;
    /** What `files` is. */
    shows: 'live' | 'draft' | 'earlier';
    change: number | null;
    at: string | null;
    by: string | null;
    /** The main file first, then every file it imports, in order. */
    files: ConfigFileText[];
    /** The same config as it is on the server now. Empty when it is not there. */
    live: ConfigFileText[];
    /** For every shared file, the other configs that read it. */
    readBy: Record<string, GameConfigRef[]>;
    /**
     * The marks of the passwords that somebody typed into this draft. All others are those of
     * the day of the put. An older API sends none.
     */
    typed?: string[];
    /** The server has another text by now of a file in this draft than the one it was made from. */
    outdated: boolean;
}

export interface DraftToSave {
    /** The draft whose text the page was made from, also when it isn't open anymore. */
    basedOn: number | null;
    /** Without such a draft: the change of the server whose text the page showed. */
    startedFrom?: number;
    /** The open draft that this one takes the place of, if not `basedOn`. Null: none is open. */
    replace?: number | null;
    /** Without the shared files that the draft leaves alone. */
    files: DraftFile[];
}

export interface DraftFile {
    name: string;
    content: string;
    /** The change that the page's text was made from. Null when the page had none of this file. */
    from: number | null;
}

export interface SavedConfigDraft {
    change: number;
    savedAt: string;
    savedBy: string;
}

export interface PutPlan {
    /** Only the files that would be replaced. */
    files: PutPlanFile[];
    /** Settings that hold a password or webhook, by name. */
    secrets: { name: string; effect: 'switched_on' | 'switched_off' | 'changed' }[];
    /** Settings that need an answer in `PutRequest.secrets`. */
    secretsToChoose: string[];
    /** Sentences to read first. They don't stop the put. */
    warnings: string[];
    isStartConfig: boolean;
    /** Sentences. With any of them the put would be refused. */
    problems: string[];
    /** File name to live version, to send back with the put. */
    expects: Record<string, string | null>;
}

export interface PutPlanFile {
    name: string;
    linesChanged: number;
    isNew: boolean;
    readBy: GameConfigRef[];
    changedElsewhereSince: boolean;
}

/**
 * `old`: the value from back then, which for a new copy is the one its original had
 * when the copy was made. `off`: the line is switched off on the server.
 */
export type SecretChoice = 'old' | 'off';

export interface PutRequest {
    change: number;
    expects: Record<string, string | null>;
    /** Only these files, when going back. The main file is always part of it. */
    files?: string[];
    secrets?: Record<string, SecretChoice>;
}

export interface PutResult {
    /** `unknown`: nobody can tell yet whether it arrived. */
    outcome: 'done' | 'nothing_to_do' | 'not_written' | 'cut_off' | 'replaced' | 'unknown';
    change: number | null;
    files: {
        name: string;
        state: 'on_server' | 'not_written' | 'cut_off' | 'replaced' | 'unknown';
    }[];
}

export interface ConfigChange {
    id: number;
    /** `found`: it was new on the server without the dashboard having put it there. */
    kind: 'found' | 'draft' | 'put' | 'start';
    at: string;
    by: string | null;
    /** Only files that this config reads. */
    files: string[];
    /** Those of `files` that reached the server. */
    arrived: string[];
    /**
     * Null while nobody knows yet how it ended. `replaced`: somebody else's text was
     * there. A put of another config is `done` here once all of `files` arrived.
     */
    outcome: 'done' | 'not_written' | 'cut_off' | 'replaced' | null;
    isLive: boolean;
    isWorking: boolean;
    isOpenDraft: boolean;
    /**
     * For a put, the draft or the earlier state that it sent. For a draft, the draft or the
     * version that it was made from, which the first one of a new config doesn't have.
     */
    source: number | null;
    /** Only for a put. `earlier`: somebody went back to a version from before. */
    sourceKind: 'draft' | 'earlier' | null;
    /** Set when it was done through another config that shares the file. */
    through: GameConfigRef | null;
    start: { from: string | null; to: string } | null;
}

export interface ConfigHistory {
    /** Newest first. */
    changes: ConfigChange[];
    more: boolean;
}

export interface StartConfigChange {
    configId: string;
    /** The file name the page showed, so that a change by somebody else is noticed. */
    insteadOf: string | null;
}

export interface ConfigDownload {
    name: string;
    /** The exact bytes, passwords included. */
    base64: string;
}

/**
 * Why a request was refused, for the refusals that a page reacts to.
 * `no_answer` is the only one the API does not send: nothing usable came back, so
 * the request may have gone through.
 */
export type GameConfigErrorCode =
    | 'newer_draft'
    | 'changed_on_server'
    | 'choose_secrets'
    | 'not_ready'
    | 'start_changed'
    | 'no_answer';

export interface GameConfigErrorDetails {
    /** `newer_draft` */
    change?: number;
    savedAt?: string;
    savedBy?: string | null;
    /** `choose_secrets` */
    names?: string[];
    /** `not_ready` */
    problems?: string[];
}

export interface GameConfigError {
    /** Worded for the reader. */
    message: string;
    code: GameConfigErrorCode | null;
    details: GameConfigErrorDetails;
}
