import { ConfigChange } from '../../../core/models/game-config.model';
import { GameServerConfigStatus, GameServerStatus } from '../../../core/models/game-server.model';
import {
    faultsOf,
    fileBeforeSwitch,
    fileNameFor,
    fileNameProblem,
    startLineOf,
    withOneEnd,
} from './config-words.util';

describe('a sentence that ends with a title', () => {
    it('has one end, also when the title brings its own', () => {
        expect(withOneEnd('It starts with Main.')).toBe('It starts with Main.');
        expect(withOneEnd('It starts with Friday 26.12..')).toBe('It starts with Friday 26.12.');
        expect(withOneEnd('It starts with Who wins?.')).toBe('It starts with Who wins?');
    });
});

describe('what is wrong with the files of the next start', () => {
    function running(config: Partial<GameServerConfigStatus>): GameServerStatus {
        const main = { starts: 'config-main.txt', startsTitle: 'Main', waiting: 'files' };
        return {
            state: 'running',
            config: { ...main, incomplete: [], ...config },
        } as GameServerStatus;
    }

    const ONE = ['config-main.txt'];
    const TWO = ['config-main.txt', 'global-settings.txt'];
    const cases: [Partial<GameServerConfigStatus>, string, string][] = [
        [
            { missing: ONE },
            'config-main.txt is not on the server. Don’t restart the server before it is back.',
            'config-main.txt is not on the server. The game would run with only a part of its settings. It is better to have it back first.',
        ],
        [
            { missing: TWO },
            'config-main.txt and global-settings.txt are not on the server. Don’t restart the server before they are back.',
            'config-main.txt and global-settings.txt are not on the server. The game would run with only a part of its settings. It is better to have them back first.',
        ],
        [
            { incomplete: ONE },
            'config-main.txt is incomplete on the server. Don’t restart the server before it is repaired.',
            'config-main.txt is incomplete on the server. The game would run with only a part of its settings. It is better to have it repaired first.',
        ],
        [
            { incomplete: TWO },
            'config-main.txt and global-settings.txt are incomplete on the server. Don’t restart the server before they are repaired.',
            'config-main.txt and global-settings.txt are incomplete on the server. The game would run with only a part of its settings. It is better to have them repaired first.',
        ],
        [
            { inPart: ['global-settings.txt'] },
            'Only some of the files of the last version arrived: global-settings.txt. Don’t restart the server before the others are there too.',
            'Only some of the files of the last version arrived: global-settings.txt. The game would read new and old files together. It is better to have the others there first.',
        ],
        [
            { inPart: TWO },
            'Only some of the files of the last version arrived: config-main.txt and global-settings.txt. Don’t restart the server before the others are there too.',
            'Only some of the files of the last version arrived: config-main.txt and global-settings.txt. The game would read new and old files together. It is better to have the others there first.',
        ],
    ];
    for (const [config, warning, question] of cases) {
        it(`is a warning and a question, and no new version is promised: ${JSON.stringify(config)}`, () => {
            expect(faultsOf(running(config))).toEqual([{ warning, question }]);
            expect(startLineOf(running(config))).toBe('Starts with Main.');
        });
    }

    it('can be more than one thing', () => {
        const all = { missing: ['new.txt'], incomplete: ['old.txt'], inPart: ONE };
        const begins = faultsOf(running(all)).map(({ warning }) => warning.split('.txt')[0]);
        expect(begins).toEqual([
            'new',
            'old',
            'Only some of the files of the last version arrived: config-main',
        ]);
    });

    it('is nothing as long as the API doesn’t say so, or says nothing of files at all', () => {
        for (const config of [{}, { missing: [], inPart: [] }]) {
            expect(faultsOf(running(config))).toEqual([]);
            expect(startLineOf(running(config))).toBe(
                'Starts with Main. A restart brings in the new version.',
            );
        }
        expect(faultsOf({ config: null } as GameServerStatus)).toEqual([]);
        expect(faultsOf({} as GameServerStatus)).toEqual([]);
    });
});

describe('the file name of a new config', () => {
    const accepted = (title: string) => fileNameProblem(fileNameFor(title), []) === '';

    it('is made from the title', () => {
        expect(fileNameFor('Friday Night')).toBe('config-friday-night.txt');
        expect(fileNameFor('  Émile’s 2nd: line-battle! ')).toBe(
            'config-emile-s-2nd-line-battle.txt',
        );
    });

    it('is one the API accepts, however long the title is', () => {
        expect(
            accepted('Saturday evening training for the new recruits of the regiment'),
        ).toBeTrue();
        // Cut right behind a space, which must not leave a dash at the end.
        expect(accepted(`${'a'.repeat(48)} b`)).toBeTrue();
    });

    it('is left to the officer when nothing of the title fits', () => {
        expect(fileNameFor('Тренировка')).toBe('');
    });

    it('is refused for the same reasons as by the API', () => {
        for (const file of ['friday.txt', 'config-Friday.txt', 'config-.txt', 'config-a--b.txt']) {
            expect(fileNameProblem(file, [])).toContain('has to look like config-friday-night.txt');
        }
        expect(fileNameProblem(`config-${'a'.repeat(50)}.txt`, [])).toBe(
            'The file name can have at most 60 characters.',
        );
        expect(fileNameProblem('config-main.txt', [{ file: 'config-main.txt' }])).toBe(
            'There is already a config-main.txt.',
        );
    });
});

describe('the way back after a switch', () => {
    /** Switches in the order they happened, "main>training". Read like a history, newest first. */
    function before(...switches: string[]): string | null {
        return fileBeforeSwitch(
            switches
                .map((entry) => {
                    const [from, to] = entry.replace('?', '').split('>');
                    const outcome = entry.endsWith('?') ? 'not_written' : 'done';
                    return { start: { from: from || null, to }, outcome } as ConfigChange;
                })
                .reverse(),
        );
    }

    it('leads to what the server started with before', () => {
        expect(before('main>training')).toBe('main');
        expect(before('main>training', 'training>event')).toBe('training');
    });

    it('is gone once somebody used it', () => {
        expect(before('main>training', 'training>main')).toBeNull();
    });

    it('is there again the next evening', () => {
        expect(before('main>training', 'training>main', 'main>training')).toBe('main');
    });

    it('ignores a switch that did not work', () => {
        expect(before('main>training', 'training>main?')).toBe('main');
    });

    it('needs to know what was there before', () => {
        expect(before()).toBeNull();
        expect(before('>main')).toBeNull();
    });
});
