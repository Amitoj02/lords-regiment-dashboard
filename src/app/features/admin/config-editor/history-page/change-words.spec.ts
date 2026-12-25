import { ConfigChange } from '../../../../core/models/game-config.model';
import { ChangeSurroundings, doerOf, sentenceOf } from './change-words';

const YEAR = new Date().getFullYear();

function change(overrides: Partial<ConfigChange> = {}): ConfigChange {
    return {
        id: 9,
        kind: 'put',
        at: `${YEAR}-12-22T21:05:00`,
        by: 'Nolt',
        files: ['config-main.txt'],
        arrived: [],
        outcome: 'done',
        isLive: false,
        isWorking: false,
        isOpenDraft: false,
        source: 8,
        sourceKind: 'draft',
        through: null,
        start: null,
        ...overrides,
    };
}

const around: ChangeSurroundings = {
    titleOf: (file) =>
        ({ 'config-main.txt': 'Main', 'config-training.txt': 'Training' })[file] ?? file,
    timeOf: (id) => (id === 3 ? `${YEAR}-12-20T19:30:00` : null),
};

const back = { sourceKind: 'earlier', source: 3 } as const;
const switched = (from: string | null, to = 'config-training.txt'): Partial<ConfigChange> => ({
    kind: 'start',
    files: [],
    source: null,
    sourceKind: null,
    start: { from, to },
});

describe('what happened to a config, in one sentence', () => {
    const sentences: [string, Partial<ConfigChange>, string][] = [
        [
            'a text nobody here put there',
            { kind: 'found' },
            'This version was found on the server.',
        ],
        ['a draft', { kind: 'draft' }, 'Saved a draft.'],
        ['a put', {}, 'Put a new version on the server.'],
        [
            'a put that never arrived',
            { outcome: 'not_written' },
            'Tried to put a new version on the server, but it didn’t arrive.',
        ],
        [
            'a put that was cut off',
            { outcome: 'cut_off' },
            'Tried to put a new version on the server, but only a part of it arrived.',
        ],
        [
            'a put that met another text',
            { outcome: 'replaced' },
            'Tried to put a new version on the server, but somebody else changed the file at the same time.',
        ],
        [
            'which files of a put arrived',
            { outcome: 'not_written', arrived: ['global-settings.txt', 'rules.txt'] },
            'Tried to put a new version on the server, but only global-settings.txt and rules.txt arrived.',
        ],
        [
            'which files arrived in full before one was cut off',
            { outcome: 'cut_off', arrived: ['global-settings.txt'] },
            'Tried to put a new version on the server, but only global-settings.txt arrived in full.',
        ],
        [
            'which files arrived before one met another text',
            { outcome: 'replaced', arrived: ['global-settings.txt'] },
            'Tried to put a new version on the server, but only global-settings.txt arrived, because somebody else changed another file at the same time.',
        ],
        [
            'which files of another config’s put arrived here',
            {
                outcome: 'not_written',
                arrived: ['rules.txt'],
                through: { id: 't', title: 'Training' },
            },
            'Tried to put a new version of Training on the server, but only rules.txt arrived. It shares a file with this config.',
        ],
        [
            'a put that arrived, without its files',
            { arrived: ['config-main.txt'] },
            'Put a new version on the server.',
        ],
        [
            'a put whose end nobody knows',
            { outcome: null },
            'Sent a new version to the server. Nobody can tell yet whether it arrived.',
        ],
        ['going back', back, 'Went back to the version from 20 December, 19:30.'],
        [
            'going back to an entry that is not on screen',
            { ...back, source: 2 },
            'Went back to an earlier version.',
        ],
        [
            'going back without success',
            { ...back, outcome: 'not_written' },
            'Tried to go back to the version from 20 December, 19:30, but it didn’t arrive.',
        ],
        [
            'going back when nobody knows the end',
            { ...back, outcome: null },
            'Sent the version from 20 December, 19:30 to the server again. Nobody can tell yet whether it arrived.',
        ],
        [
            'a put through another config',
            { through: { id: 't', title: 'Training' } },
            'Put a new version of Training on the server. It shares a file with this config.',
        ],
        [
            'going back through another config',
            { ...back, through: { id: 't', title: 'Training' } },
            'Went back to an earlier version of Training. It shares a file with this config.',
        ],
        ['a switch', switched('config-main.txt'), 'Switched the server from Main to Training.'],
        [
            'a switch to a file that has no name here',
            switched('config-main.txt', 'serverconfig_old.txt'),
            'Switched the server from Main to serverconfig_old.txt.',
        ],
        [
            'the start config that the first look found',
            { ...switched(null), by: null },
            'The server starts with Training.',
        ],
        [
            'a switch that never arrived',
            { ...switched('config-main.txt'), outcome: 'not_written' },
            'Tried to switch the server to Training, but it didn’t arrive.',
        ],
        [
            'a switch that met another one',
            { ...switched('config-main.txt'), outcome: 'replaced' },
            'Tried to switch the server to Training, but somebody else chose another config at the same time.',
        ],
        [
            'a switch whose end nobody knows',
            { ...switched('config-main.txt'), outcome: null },
            'Switched the server to Training. Nobody can tell yet whether it arrived.',
        ],
    ];
    for (const [what, overrides, sentence] of sentences) {
        it(`tells ${what}`, () => {
            expect(sentenceOf(change(overrides), around)).toBe(sentence);
        });
    }

    it('ends once, also when a title brings a period of its own', () => {
        const title = 'Friday 26.12.';
        const names = { ...around, titleOf: () => title };
        const tell = (overrides: Partial<ConfigChange>) => sentenceOf(change(overrides), names);
        expect(tell(switched('config-main.txt'))).toBe(
            `Switched the server from ${title} to ${title}`,
        );
        expect(tell(switched(null))).toBe(`Switched the server to ${title}`);
        expect(tell({ ...switched(null), by: null })).toBe(`The server starts with ${title}`);
        expect(tell({ ...switched(null), outcome: null })).toBe(
            `Switched the server to ${title} Nobody can tell yet whether it arrived.`,
        );
        expect(tell({ ...back, through: { id: 'f', title } })).toBe(
            `Went back to an earlier version of ${title} It shares a file with this config.`,
        );
    });
});

describe('who did it', () => {
    it('names the member', () => {
        expect(doerOf(change())).toBe('Nolt');
    });

    it('does not blame the outside for a put by somebody who is gone', () => {
        expect(doerOf(change({ by: null }))).toBe('A former member');
    });

    it('says when nobody in the dashboard did it', () => {
        expect(doerOf(change({ kind: 'found', by: null }))).toBe('Outside the dashboard');
        expect(doerOf(change({ ...switched(null), by: null }))).toBe('Outside the dashboard');
    });
});
