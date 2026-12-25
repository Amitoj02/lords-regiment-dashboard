import {
    ConfigChange,
    ConfigList,
    ConfigSummary,
    OpenChange,
} from '../../../core/models/game-config.model';
import { GameServerStatus } from '../../../core/models/game-server.model';
import { BadgeVariant } from '../../../shared/components/badge/badge.component';
import { dayOf, whenOf } from './config-dates.util';

export interface ConfigBadge {
    text: string;
    variant: BadgeVariant;
    /** More about it, shown on hover. */
    title?: string;
}

/** Why the game should not start now: as a warning, and in the question before it starts anyway. */
export interface StartFault {
    warning: string;
    question: string;
}

const NAMES = new Intl.ListFormat('en-US', { type: 'conjunction' });

/** What the next start reads, and whether that is news to the running game. Empty when unknown. */
export function startLineOf(status: GameServerStatus): string {
    const { state, config } = status;
    if (!config?.starts) return '';
    const title = config.startsTitle ?? config.starts;
    const running = !!state && state !== 'offline';
    if (running && config.waiting === 'config') {
        return withOneEnd(`A restart switches it to ${title}.`);
    }
    const starts = withOneEnd(`Starts with ${title}.`);
    return running && config.waiting === 'files' && !faultsOf(status).length
        ? `${starts} A restart brings in the new version.`
        : starts;
}

/** Everything that is wrong with the files of the next start. */
export function faultsOf({ config }: GameServerStatus): StartFault[] {
    if (!config) return [];
    const { incomplete, missing = [], inPart = [] } = config;
    const faults: StartFault[] = [];
    if (missing.length) faults.push(faultIn(missing, 'not on the server', 'back'));
    if (incomplete.length) {
        faults.push(faultIn(incomplete, 'incomplete on the server', 'repaired'));
    }
    if (inPart.length) {
        const fault = `Only some of the files of the last version arrived: ${inWords(inPart)}.`;
        faults.push({
            warning: `${fault} Don’t restart the server before the others are there too.`,
            question: `${fault} The game would read new and old files together. It is better to have the others there first.`,
        });
    }
    return faults;
}

/** "Main, Training, and Sky". */
export function inWords(names: string[]): string {
    return NAMES.format(names);
}

/** A title can end with a period of its own, such as "Friday 26.12.", and one is enough. */
export function withOneEnd(sentence: string): string {
    return sentence.replace(/([.!?…])\.$/, '$1');
}

export function badgesOf(config: ConfigSummary, startsNext: boolean): ConfigBadge[] {
    const badges: ConfigBadge[] = [];
    if (startsNext) badges.push({ text: 'Starts next', variant: 'brass' });
    if (!config.onServer) badges.push({ text: 'Not on the server', variant: '' });
    if (config.health === 'cut_off') badges.push({ text: 'Cut off', variant: 'ox' });
    if (config.health === 'broken') badges.push({ text: 'Incomplete', variant: 'ox' });
    if (config.health === 'missing_file') badges.push({ text: 'File missing', variant: 'ox' });
    if (config.draft) badges.push({ text: 'Draft', variant: 'blue' });
    if (config.works) {
        const { at, isLive } = config.works;
        const title = `The version from ${dayOf(at)} is marked as working.`;
        badges.push(
            isLive
                ? { text: 'Known to work', variant: 'laurel', title }
                : {
                      text: 'Has a version that works',
                      variant: '',
                      title: `${title} It is in the history.`,
                  },
        );
    }
    if (config.archived) badges.push({ text: 'Archived', variant: '' });
    return badges;
}

/** Who changed the text on the server last. Empty for a config that was never there. */
export function lastChangeOf({
    changedAt,
    changedBy,
    changedOutside,
    firstSeen,
}: ConfigSummary): string {
    if (firstSeen) return 'Not changed since the dashboard first saw it';
    if (changedOutside) return 'Changed outside the dashboard';
    return changedAt ? `Changed ${whenOf(changedAt)}${byOf(changedBy)}` : '';
}

/** Whose draft is open, or an empty string. */
export function draftLineOf({ draft }: ConfigSummary): string {
    return draft ? `Draft saved ${whenOf(draft.savedAt)}${byOf(draft.savedBy)}` : '';
}

/** Why the server cannot run this config, or an empty string when it can. */
export function obstacleOf(config: ConfigSummary, { start, canWrite }: ConfigList): string {
    if (!config.onServer) {
        const missing =
            config.id === start.configId
                ? 'The server starts with this one, but the file is not there. Don’t restart the server before it is back.'
                : 'It has to be on the server before anyone can switch to it.';
        const neverThere = !config.changedAt;
        return neverThere && canWrite
            ? `${missing} To put it there, open it with Edit, then choose Review & save.`
            : missing;
    }
    if (config.health === 'cut_off') {
        return `The file on the server is incomplete.${repairOf(config)}`;
    }
    if (config.health === 'broken') {
        const orGoBack = config.firstSeen ? '' : ' or go back to an earlier version in the history';
        const repair = canWrite ? ` To repair it, open it with Edit${orGoBack}.` : '';
        return `The text on the server is incomplete.${repair}`;
    }
    if (config.health === 'missing_file') {
        return `It needs a file that is not on the server: ${inWords(config.missingFiles)}.`;
    }
    if (config.health === 'unknown') {
        return 'The dashboard can’t tell what the server has of this config. Check again to find out.';
    }
    return '';
}

/** How to get a complete file onto the server again, as a sentence that follows another one. */
export function repairOf({ changedAt, draft }: ConfigSummary): string {
    const ways = [
        // Without a date, the server never had a complete version.
        ...(changedAt ? ['go back to a complete version in the history'] : []),
        ...(draft ? ['put the draft on the server'] : []),
    ];
    return ways.length ? ` To repair it, ${ways.join(' or ')}.` : '';
}

export function openChangeLineOf({ kind, title, by, since }: OpenChange): string {
    const who = by ?? 'Someone';
    const what =
        kind === 'put'
            ? `${who} started putting ${title} on the server ${whenOf(since)}. Nobody can tell yet whether it arrived.`
            : `${who} started switching to ${title} ${whenOf(since)}. Nobody can tell yet whether it worked.`;
    return `${what} The dashboard keeps checking. Until then nobody can switch configs.`;
}

/**
 * The file to offer a way back to: the one the server started with before the
 * newest switch, or null when that switch was itself the way back.
 */
export function fileBeforeSwitch(newestFirst: ConfigChange[]): string | null {
    let previous: ConfigChange['start'] = null;
    let wentBack = false;
    for (const { start, outcome } of [...newestFirst].reverse()) {
        if (!start || outcome !== 'done') continue;
        wentBack = !wentBack && previous?.from === start.to && previous.to === start.from;
        previous = start;
    }
    return wentBack ? null : (previous?.from ?? null);
}

/** The rule of the API, which refuses any other name. */
const FILE_NAME = /^config-[a-z0-9]+(-[a-z0-9]+)*\.txt$/;
const LONGEST_FILE_NAME = 60;

/** "Friday Night" → "config-friday-night.txt". Empty when the title has no letter that fits. */
export function fileNameFor(title: string): string {
    const words = title
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, LONGEST_FILE_NAME - 'config-.txt'.length)
        .replace(/^-|-$/g, '');
    return words && `config-${words}.txt`;
}

/** What is wrong with the name of a new file, or an empty string. */
export function fileNameProblem(file: string, taken: Pick<ConfigSummary, 'file'>[]): string {
    if (file.length > LONGEST_FILE_NAME) {
        return `The file name can have at most ${LONGEST_FILE_NAME} characters.`;
    }
    if (!FILE_NAME.test(file)) {
        return 'The file name has to look like config-friday-night.txt, with small letters, numbers and dashes.';
    }
    return taken.some((config) => config.file === file) ? `There is already a ${file}.` : '';
}

function faultIn(files: string[], what: string, repaired: string): StartFault {
    const [are, theyAre, them] =
        files.length === 1 ? ['is', 'it is', 'it'] : ['are', 'they are', 'them'];
    const fault = `${inWords(files)} ${are} ${what}.`;
    return {
        warning: `${fault} Don’t restart the server before ${theyAre} ${repaired}.`,
        question: `${fault} The game would run with only a part of its settings. It is better to have ${them} ${repaired} first.`,
    };
}

function byOf(name: string | null): string {
    return name ? ` by ${name}` : '';
}
