import { Editor } from './editor';
import type { Officer } from './officer';
import { expect, filesOnServer, test } from './test';

/** Above the editor, when a draft would take back what somebody else put on the server. */
const MOVED_ON = 'The server’s version changed after this draft was started.';
const MAIN = 'config-main.txt';
const SHARED = 'global-settings.txt';

test('two officers have the same draft open', async ({ nolt, signIn }) => {
    const reed = await signIn('Reed');
    const { api } = nolt;
    const { id } = await api.config('Main');
    /** The minutes of every round in the draft that the API has. */
    const draftTimes = async () => {
        const { files } = await api.open(id);
        return [...files[0].content!.matchAll(/^round_time_minutes (\d+)/gm)].map(([, n]) => n);
    };
    const setTime = async (editor: Editor, round: number, minutes: number) => {
        await editor.openRound(round);
        await editor.type('round_time_minutes', minutes);
        await editor.showList();
    };
    const expectTime = (editor: Editor, round: number, minutes: number) =>
        expect(editor.round(round)).toHaveAccessibleName(new RegExp(` ${minutes} minutes\\.`));
    /** Presses "Save draft" and is stopped. */
    const saveTooLate = async (officer: Officer, why: RegExp) => {
        // The browser reports an answer that is not a success as well.
        officer.expects(/\b409\b.*\/draft$/);
        await officer.editor.button('Save draft').first().click();
        const { dialog } = officer.editor;
        await expect(dialog).toHaveAccessibleName(why);
        await expect(dialog).toContainText('Your edits are still here.');
        return dialog;
    };

    await nolt.does('both open it', async () => {
        await nolt.openGameServer();
        await nolt.edit('Main');
        await setTime(nolt.editor, 1, 21);
        await nolt.saveDraft();
        await reed.openGameServer();
        await expect(reed.config('Main')).toContainText('Draft');
        await reed.edit('Main');
        await expect(reed.lastSaved).toContainText('by Nolt');
        await expectTime(reed.editor, 1, 21);
    });

    await reed.does('the second one to save is stopped, and can go on', async () => {
        await setTime(nolt.editor, 1, 22);
        await nolt.saveDraft();
        await setTime(reed.editor, 2, 32);
        const dialog = await saveTooLate(reed, /^Nolt saved a newer draft at \d\d:\d\d\.$/);
        expect(await draftTimes()).toEqual(['22', '25', '25', '20']);

        await dialog.getByRole('button', { name: 'Keep editing' }).click();
        await expect(dialog).toBeHidden();
        await expectTime(reed.editor, 1, 21);
        await expectTime(reed.editor, 2, 32);
        await setTime(reed.editor, 3, 33);
        await expect(reed.lastSaved).toContainText('You have changes that are not saved.');
    });

    await reed.does('the newer draft opens next to the own one', async () => {
        const dialog = await saveTooLate(reed, /^Nolt saved a newer draft /);
        const opened = reed.page.waitForEvent('popup');
        await dialog.getByRole('link', { name: 'Look at it' }).click();
        const other = await opened;
        await expectTime(new Editor(other), 1, 22);
        await expectTime(new Editor(other), 2, 25);
        await other.close();
        await expectTime(reed.editor, 2, 32);
        await expectTime(reed.editor, 3, 33);
    });

    await reed.does('the own draft goes over it, and both are kept', async () => {
        const { dialog } = reed.editor;
        await dialog.getByRole('button', { name: 'Save mine over it' }).click();
        await expect(dialog).toBeHidden();
        await expect(reed.lastSaved).toContainText('by Reed');
        expect(await draftTimes()).toEqual(['21', '32', '33', '20']);

        const { changes } = await api.history(id);
        const drafts = changes.filter(({ kind }) => kind === 'draft');
        expect(drafts.map(({ by, isOpenDraft }) => ({ by, isOpenDraft }))).toEqual([
            { by: 'Reed', isOpenDraft: true },
            { by: 'Nolt', isOpenDraft: false },
            { by: 'Nolt', isOpenDraft: false },
        ]);
    });

    await nolt.does('a draft that is gone can be saved as a new one', async () => {
        await reed.editor.openReview();
        await reed.putOnServer();
        await setTime(nolt.editor, 4, 24);
        const dialog = await saveTooLate(
            nolt,
            /^The draft you started from is not open anymore\.$/,
        );
        expect((await api.config('Main')).draft).toBeNull();
        await dialog.getByRole('button', { name: 'Save mine as a new draft' }).click();
        await expect(dialog).toBeHidden();
        await expect(nolt.lastSaved).toContainText('by Nolt');
        await expect(nolt.lastSaved).not.toContainText('not saved');
        expect(await draftTimes()).toEqual(['22', '25', '25', '24']);
        // This draft was made without what is on the server now.
        await expect(nolt.page.getByText(MOVED_ON)).toBeVisible();
        await nolt.editor.openReview();
        await nolt.editor.button('Put on the server').click();
        await expect(nolt.editor.dialog).toContainText(
            'Putting the draft there takes that change back.',
        );
        await nolt.editor.dialog.getByRole('button', { name: 'Cancel' }).click();
        await nolt.editor.button('Back to editing').click();
    });

    await reed.does('a draft is deleted in the list, but never a newer one', async () => {
        const { page, editor } = reed;
        const onServer = await filesOnServer(api);
        await reed.openGameServer();
        const main = reed.config('Main');
        const ask = main.getByRole('button', { name: 'Delete draft' });
        const confirm = editor.dialog.getByRole('button', { name: 'Delete draft' });
        await expect(main).toContainText(/Draft saved at \d\d:\d\d by Nolt/);
        await ask.click();
        await expect(editor.dialog).toHaveAccessibleName('Delete the draft of Main?');

        await setTime(nolt.editor, 4, 23);
        await nolt.saveDraft();
        reed.expects(/\b409\b.*\/draft\?change=\d+$/);
        await confirm.click();
        await expect(editor.dialog).toContainText(
            /Nolt saved a newer draft at \d\d:\d\d\. Nothing was deleted\./,
        );
        await editor.dialog.getByRole('button', { name: 'Close' }).click();
        expect(await draftTimes()).toEqual(['22', '25', '25', '23']);

        await ask.click();
        await confirm.click();
        await expect(page.getByText('The draft of Main is deleted.')).toBeVisible();
        await expect(ask).toBeHidden();
        expect((await api.config('Main')).draft).toBeNull();
        expect(await filesOnServer(api)).toEqual(onServer);

        await main.getByRole('link', { name: 'History' }).click();
        await page.getByText('Earlier drafts').click();
        const newest = page.getByRole('group').getByRole('listitem').first();
        await newest.getByRole('button', { name: /Nolt Saved a draft\./ }).click();
        await expect(newest).toContainText(/Round 4.*23 minutes/s);
    });
});

test('two officers have configs that read the same file', async ({ nolt, signIn }) => {
    const reed = await signIn('Reed');
    const { api, editor } = nolt;
    const { id } = await api.config('Main');
    const textOnServer = async (file: string) =>
        (await filesOnServer(api)).find(({ name }) => name === file)!.text;
    const isFullAt = (players: number) =>
        expect
            .poll(() => textOnServer(SHARED))
            .toMatch(new RegExp(`^population_high_min_players ${players}\\s*$`, 'm'));

    await nolt.does('a draft holds only the file that was changed', async () => {
        await nolt.openGameServer();
        await nolt.edit('Main');
        await editor.openRound(1);
        await editor.type('round_time_minutes', 21);
        await nolt.saveDraft();
        const { files, change } = await api.open(id);
        const held = files.filter((file) => file.change === change);
        expect(files.map(({ name }) => name)).toEqual([MAIN, SHARED]);
        expect(held.map(({ name }) => name)).toEqual([MAIN]);
    });

    await reed.does('somebody changes the shared file through another config', async () => {
        await reed.openGameServer();
        await reed.edit('Event night');
        await reed.editor.openServerSettings();
        await reed.editor.type('population_high_min_players', 120);
        await expect(reed.editor.dialog).toContainText('Main reads it too');
        await reed.editor.dialog
            .getByRole('button', { name: /^Change it in the shared file/ })
            .click();
        await reed.saveDraft();
        await reed.editor.openReview();
        await reed.putOnServer();
        await isFullAt(120);
    });

    await nolt.does('the draft neither warns about that nor takes it back', async () => {
        await editor.showList();
        await editor.openRound(2);
        await editor.type('round_time_minutes', 26);
        await nolt.saveDraft();
        await editor.openReview();
        await expect(nolt.page.getByText('The server starts with this config.')).toBeVisible();
        await expect(editor.review).toContainText('26 minutes');
        await expect(editor.review).not.toContainText('120');
        await expect(nolt.page.getByText(MOVED_ON)).toBeHidden();
        await nolt.putOnServer();
        expect(await textOnServer(MAIN)).toMatch(/^round_time_minutes 26\s*$/m);
        await isFullAt(120);
    });

    await nolt.does('the history has it as a change of the other one', async () => {
        const { page } = nolt;
        await page.getByRole('link', { name: 'History' }).click();
        const put = /Reed Put a new version of Event night on the server\. It shares a file /;
        await expect(page.getByRole('button', { name: put })).toBeVisible();
        await page.getByText('Earlier drafts').click();
        const saved = page.getByRole('button', { name: /Nolt Saved a draft\./ });
        const drafts = page.getByRole('group').getByRole('listitem').filter({ has: saved });
        for (const [index, minutes] of [26, 21].entries()) {
            await saved.nth(index).click();
            await expect(drafts.nth(index)).toContainText(`${minutes} minutes`);
            await expect(drafts.nth(index)).not.toContainText('120');
        }
    });
});
