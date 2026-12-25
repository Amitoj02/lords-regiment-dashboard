import { Observable, forkJoin, map, of } from 'rxjs';
import { ConfigDetail, ConfigFileText } from '../../../core/models/game-config.model';

/** File name to the version that the server had. Null when the file was not there. */
export type LiveVersions = Record<string, string | null>;

/** The versions of every file that a page shows. */
export function versionsOf({ files, live }: ConfigDetail): LiveVersions {
    return Object.fromEntries([...files, ...live].map(({ name, version }) => [name, version]));
}

/**
 * Whether what is shown is a draft with a text of its own for this file. A draft leaves
 * every other file alone, and shows it as the server has it.
 */
export function holds({ shows, change }: ConfigDetail, file: ConfigFileText): boolean {
    return shows === 'draft' && file.change === change;
}

/**
 * With the passwords that a put would keep today. One that somebody has replaced since doesn't
 * come back with an old text, so it is no difference, and nobody may take it for the right one.
 */
export function withTodaysPasswords(detail: ConfigDetail): ConfigDetail {
    return { ...detail, files: detail.files.map((file) => asOfToday(file)) };
}

/** A line stays as it was when `isKept` says so. */
function asOfToday(
    file: ConfigFileText,
    isKept: (own: string, today: string) => boolean = () => false,
): ConfigFileText {
    const { content, today } = file;
    if (content === null || !today) return file;
    // Only the marks differ, so both have the same lines.
    const own = content.split('\n');
    const lines = today.split('\n').map((line, at) => (isKept(own[at], line) ? own[at] : line));
    return { ...file, content: lines.join('\n') };
}

/**
 * The files that a draft was made from, and its own, to say what was changed in it. `source` is
 * the draft or the version before it, `server` a version from the time of the draft.
 *
 * A file that the source holds was changed from there. Any other one was made from the server's
 * text at the time, and the draft names that. By now somebody else can have changed it.
 *
 * Both have the passwords of the same day, so only one that somebody typed is a change. One that
 * was typed into the draft stays one when the server has it by now.
 */
export function beforeAndAfter(
    draft: ConfigDetail,
    source: ConfigDetail,
    server: ConfigDetail | null,
    load: (change: number) => Observable<ConfigDetail>,
): Observable<[ConfigFileText[], ConfigFileText[]]> {
    const isInSource = ({ name }: ConfigFileText) =>
        source.files.some((file) => file.name === name && holds(source, file));
    const fromServer = draft.files.filter(
        (file) => file.base && holds(draft, file) && !isInSource(file),
    );
    const baseOf = ({ name, base }: ConfigFileText, versions: (ConfigDetail | null)[]) =>
        versions
            .flatMap((version) => version?.files ?? [])
            .find((file) => file.name === name && file.change === base);
    const known = [source, server];
    const unknown = fromServer.filter((file) => !baseOf(file, known)).map(({ base }) => base!);
    const loaded = unknown.length ? forkJoin([...new Set(unknown)].map(load)) : of([]);
    return loaded.pipe(
        map((versions) => {
            const before = new Map(filesAsOf(source, server).map((file) => [file.name, file]));
            for (const file of fromServer) {
                const base = baseOf(file, [...known, ...versions]);
                if (base) before.set(file.name, base);
            }
            const [typed, typedBefore] = [draft, source].map((version) => version.typed ?? []);
            const isKept = (own: string, today: string) =>
                typedBefore.some((mark) => own.includes(mark)) ||
                typed.some((mark) => own.includes(mark) || today.includes(mark));
            const ofToday = (files: ConfigFileText[]) =>
                files.map((file) => asOfToday(file, isKept));
            return [ofToday([...before.values()]), ofToday(filesAsOf(draft, server))];
        }),
    );
}

/**
 * The files of a version, to compare it with another one. Those that a draft leaves alone
 * come from `server`, a version from the time of the draft. What the server has now can be
 * a change that somebody else made since, and that is not one of the draft.
 */
function filesAsOf(version: ConfigDetail, server: ConfigDetail | null): ConfigFileText[] {
    if (version.shows !== 'draft') return version.files;
    return version.files.map((file) =>
        holds(version, file)
            ? file
            : (server?.files.find(({ name }) => name === file.name) ?? file),
    );
}

/** A shared file can have a version from a time when the config itself was not there. */
export function isBeforeConfig({ files }: ConfigDetail): boolean {
    return files[0].missing;
}
