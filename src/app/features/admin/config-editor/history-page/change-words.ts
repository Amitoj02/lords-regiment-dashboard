import { ConfigChange } from '../../../../core/models/game-config.model';
import { versionFrom } from '../../game-server/config-dates.util';
import { inWords, withOneEnd } from '../../game-server/config-words.util';

/** Only drafts and puts need a member. The server can change without one. */
export function doerOf({ kind, by }: ConfigChange): string {
    if (by) return by;
    return kind === 'draft' || kind === 'put' ? 'A former member' : 'Outside the dashboard';
}

/** What a sentence needs to know that is not part of the change itself. */
export interface ChangeSurroundings {
    /** What people call the config with this main file. */
    titleOf(file: string): string;
    /** When that change was made, if it is known. */
    timeOf(change: number): string | null;
}

/** What happened, for a line that already says who did it. */
export function sentenceOf(change: ConfigChange, around: ChangeSurroundings): string {
    switch (change.kind) {
        case 'found':
            return 'This version was found on the server.';
        case 'draft':
            return 'Saved a draft.';
        case 'put':
            return putSentence(change, around);
        case 'start':
            return startSentence(change, around);
    }
}

const PUT_FAILED = {
    not_written: 'it didn’t arrive',
    cut_off: 'only a part of it arrived',
    replaced: 'somebody else changed the file at the same time',
};

/** The same, when some of its files arrived. */
const PUT_IN_PART = {
    not_written: 'arrived',
    cut_off: 'arrived in full',
    replaced: 'arrived, because somebody else changed another file at the same time',
};

function putSentence(change: ConfigChange, around: ChangeSurroundings): string {
    const { outcome, through } = change;
    const back = change.sourceKind === 'earlier';
    const version = versionOf(change, around);
    const end = through ? ' It shares a file with this config.' : '';

    if (outcome === null) {
        return `Sent ${version} to the server${back ? ' again' : ''}. Nobody can tell yet whether it arrived.${end}`;
    }
    if (outcome === 'done') {
        return `${withOneEnd(back ? `Went back to ${version}.` : `Put ${version} on the server.`)}${end}`;
    }
    const tried = back ? `go back to ${version}` : `put ${version} on the server`;
    const failed = change.arrived.length
        ? `only ${inWords(change.arrived)} ${PUT_IN_PART[outcome]}`
        : PUT_FAILED[outcome];
    return `Tried to ${tried}, but ${failed}.${end}`;
}

function versionOf(
    { sourceKind, source, through }: ConfigChange,
    around: ChangeSurroundings,
): string {
    if (through) {
        return `${sourceKind === 'earlier' ? 'an earlier' : 'a new'} version of ${through.title}`;
    }
    if (sourceKind !== 'earlier') return 'a new version';
    const at = source === null ? null : around.timeOf(source);
    return at ? versionFrom(at) : 'an earlier version';
}

function startSentence(
    { start, outcome, by }: ConfigChange,
    { titleOf }: ChangeSurroundings,
): string {
    const to = start ? titleOf(start.to) : 'another config';
    if (outcome === null) {
        return `${withOneEnd(`Switched the server to ${to}.`)} Nobody can tell yet whether it arrived.`;
    }
    if (outcome === 'replaced') {
        return `Tried to switch the server to ${to}, but somebody else chose another config at the same time.`;
    }
    if (outcome !== 'done') {
        return `Tried to switch the server to ${to}, but it didn’t arrive.`;
    }
    if (start?.from) {
        return withOneEnd(`Switched the server from ${titleOf(start.from)} to ${to}.`);
    }
    // The first look at the server finds a start config that nobody has switched to.
    return withOneEnd(by ? `Switched the server to ${to}.` : `The server starts with ${to}.`);
}
