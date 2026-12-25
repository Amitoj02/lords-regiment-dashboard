import { TestBed } from '@angular/core/testing';
import type { ConfigFiles } from 'holdfast-config-builder/core';
import { firstValueFrom } from 'rxjs';
import { ConfigBuilderLoaderService } from './config-builder-loader.service';
import { ConfigComparisonService, ConfigDifference } from './config-comparison.service';

function config(files: Record<string, string>): ConfigFiles {
    return {
        entry: 'config-main.txt',
        files: Object.entries(files).map(([name, text]) => ({ name, text })),
    };
}

describe('ConfigComparisonService', () => {
    let log: jasmine.Spy<typeof console.error>;

    beforeEach(() => (log = spyOn(console, 'error')));

    function compare(
        loadCore: () => Promise<unknown>,
        before: ConfigFiles,
        after: ConfigFiles,
    ): Promise<readonly ConfigDifference[]> {
        TestBed.configureTestingModule({
            providers: [{ provide: ConfigBuilderLoaderService, useValue: { loadCore } }],
        });
        return firstValueFrom(TestBed.inject(ConfigComparisonService).compare(before, after));
    }

    async function counted(
        before: Record<string, string>,
        after: Record<string, string>,
    ): Promise<string[]> {
        const gone = () => Promise.reject(new Error('gone after a deploy'));
        return (await compare(gone, config(before), config(after))).map(({ text }) => text);
    }

    const before = config({ 'config-main.txt': 'a\nb' });
    const after = config({ 'config-main.txt': 'a\nc' });

    it('uses the words of the editor', async () => {
        const words = [{ title: 'Round 2, Fort Christina', text: 'Round time from 20 to 25' }];
        const describeChanges = jasmine.createSpy().and.returnValue(words);
        expect(await compare(() => Promise.resolve({ describeChanges }), before, after)).toEqual(
            words,
        );
        expect(describeChanges).toHaveBeenCalledOnceWith(before, after);
    });

    it('takes the word of the editor that nothing changed', async () => {
        const describeChanges = () => [];
        expect(await compare(() => Promise.resolve({ describeChanges }), before, before)).toEqual(
            [],
        );
    });

    it('counts lines when the editor does not load, and logs why', async () => {
        const gone = new Error('gone after a deploy');
        const [difference] = await compare(() => Promise.reject(gone), before, after);
        expect(difference.text).toBe('1 line changed in config-main.txt');
        expect(log).toHaveBeenCalledOnceWith('Failed to load the code that compares configs', gone);
    });

    it('counts lines when the editor fails, and logs where, without a text of the config', async () => {
        const describeChanges = function failsHere() {
            throw new TypeError('Cannot read server_password not-a-real-password-1\nrc set x y');
        };
        const core = () => Promise.resolve({ describeChanges });
        const [difference] = await compare(core, before, after);
        expect(difference.text).toBe('1 line changed in config-main.txt');
        const logged = log.calls.allArgs().flat().map(textOf).join(' ');
        expect(logged).toContain('Failed to compare two versions of a config');
        expect(logged).toContain('TypeError');
        expect(logged).toContain('failsHere');
        expect(logged).not.toMatch(/server_password|not-a-real|rc set/);
    });

    /** All that a console shows of a value. */
    function textOf(value: unknown): string {
        return value instanceof Error
            ? [value.message, value.stack, textOf(value.cause)].join(' ')
            : String(value);
    }

    it('counts a replaced line once, and new and removed ones too', async () => {
        expect(
            await counted({ 'config-main.txt': 'a\nb\nc' }, { 'config-main.txt': 'a\nB\nc\nd\ne' }),
        ).toEqual(['3 lines changed in config-main.txt']);
    });

    it('does not call it nothing when lines only moved', async () => {
        expect(await counted({ 'config-main.txt': 'a\nb' }, { 'config-main.txt': 'b\na' })).toEqual(
            ['Lines moved in config-main.txt'],
        );
    });

    it('names files that came and went, and leaves out the ones that stayed the same', async () => {
        expect(
            await counted(
                { 'config-main.txt': 'a', 'old-rules.txt': 'x' },
                { 'config-main.txt': 'a', 'training/melee-rules.txt': 'y' },
            ),
        ).toEqual(['training/melee-rules.txt is new', 'old-rules.txt is not used anymore']);
    });

    it('finds nothing in two equal versions', async () => {
        expect(await counted({ 'config-main.txt': 'a' }, { 'config-main.txt': 'a' })).toEqual([]);
    });
});
