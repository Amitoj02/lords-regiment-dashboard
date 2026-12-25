import { Injectable, inject } from '@angular/core';
import type { ConfigFiles } from 'holdfast-config-builder/core';
import { Observable, catchError, defer, from, map, of } from 'rxjs';
import { ConfigBuilderCore, ConfigBuilderLoaderService } from './config-builder-loader.service';

/** One thing that is different, such as "Round 3, Fort Christina" and what changed there. */
export interface ConfigDifference {
    title: string;
    text: string;
}

/**
 * Says what is different between two versions of a config, in the words of the
 * config editor. It counts lines instead when the editor's code did not load or
 * failed, so that a change never looks like none.
 */
@Injectable({ providedIn: 'root' })
export class ConfigComparisonService {
    private readonly loader = inject(ConfigBuilderLoaderService);

    /** Compares only once the editor's code is there, and not at all if nobody waits for it. */
    compare(before: ConfigFiles, after: ConfigFiles): Observable<readonly ConfigDifference[]> {
        return defer(() => from(this.loader.loadCore())).pipe(
            catchError((err: unknown) => {
                console.error('Failed to load the code that compares configs', err);
                return of(null);
            }),
            map(
                (core) =>
                    (core && differencesOf(core, before, after)) ?? countedLines(before, after),
            ),
        );
    }
}

/** Null when the editor's code fails. */
function differencesOf(
    core: ConfigBuilderCore,
    before: ConfigFiles,
    after: ConfigFiles,
): readonly ConfigDifference[] | null {
    try {
        return core.describeChanges(before, after);
    } catch (err) {
        // Only where it failed: the message could quote the config.
        const { message, stack = '' } = err as Error;
        console.error('Failed to compare two versions of a config', stack.replace(message, ''));
        return null;
    }
}

function countedLines(before: ConfigFiles, after: ConfigFiles): ConfigDifference[] {
    const old = new Map(before.files.map(({ name, text }) => [name, text]));
    const now = new Map(after.files.map(({ name, text }) => [name, text]));
    return [...new Set([...now.keys(), ...old.keys()])]
        .filter((name) => old.get(name) !== now.get(name))
        .map((name) => ({ title: '', text: differenceIn(name, old.get(name), now.get(name)) }));
}

function differenceIn(name: string, before?: string, after?: string): string {
    if (before === undefined) return `${name} is new`;
    if (after === undefined) return `${name} is not used anymore`;
    const lines = changedLines(before, after);
    if (lines === 0) return `Lines moved in ${name}`;
    return `${lines} ${lines === 1 ? 'line' : 'lines'} changed in ${name}`;
}

/** A replaced line is one line gone and one line new, and counts once. */
function changedLines(before: string, after: string): number {
    const left = new Map<string, number>();
    const old = before.split('\n');
    for (const line of old) left.set(line, (left.get(line) ?? 0) + 1);
    const now = after.split('\n');
    let kept = 0;
    for (const line of now) {
        const count = left.get(line) ?? 0;
        if (count === 0) continue;
        left.set(line, count - 1);
        kept++;
    }
    return Math.max(old.length, now.length) - kept;
}
