import { readFile } from 'node:fs/promises';

import { expect, filesOnServer, test } from './test';

const MAIN = 'config-main.txt';

test('a new version goes to the server and back again', async ({ nolt }) => {
    const { api, editor, page } = nolt;
    const { id } = await api.config('Main');
    const before = await filesOnServer(api);
    const main = before.find(({ name }) => name === MAIN)!.text;
    const roundTimes = async () => {
        const { live } = await api.open(id);
        return live[0].content!.match(/^round_time_minutes \d+/gm);
    };
    const card = page.getByText(/^(Starts with|A restart switches it to) /);
    const entry = (what: RegExp) => page.getByRole('button', { name: what });
    const { dialog } = editor;

    // Nobody knows what a game has read that was running before the first look at the files.
    await nolt.does('the server starts once more', async () => {
        await nolt.openGameServer();
        await editor.button('Restart').click();
        const state = page.getByRole('status');
        await expect(state.filter({ hasText: 'Stopping' })).toBeVisible();
        await expect(state.filter({ hasText: 'Running' })).toBeVisible();
    });

    await nolt.does('a round of the running config is changed', async () => {
        await expect(card).toHaveText('Starts with Main.');
        await expect(nolt.config('Main')).toContainText('Starts next');
        await nolt.edit('Main');
        await expect(page.getByText('The server has this version.')).toBeVisible();
        await editor.openRound(2);
        await editor.type('round_time_minutes', 30);
        await expect(page.getByText('Not saved yet.')).toBeVisible();
    });

    await nolt.does('saving it leaves the server alone', async () => {
        await nolt.saveDraft();
        await expect(nolt.lastSaved).toContainText('The running server is not affected.');
        expect((await api.config('Main')).draft).toMatchObject({ savedBy: 'Nolt' });
        expect(await filesOnServer(api)).toEqual(before);
    });

    await nolt.does('the new version is put on the server', async () => {
        await editor.openReview();
        await expect(page.getByText('The server starts with this config.')).toBeVisible();
        await editor.button('Put on the server').click();
        await expect(dialog).toHaveAccessibleName('Put Main on the server?');
        await expect(dialog.getByRole('listitem')).toHaveText(
            /config-main\.txt\s+1 line changes\./,
        );
        await expect(dialog).toContainText('It counts from the next start');
        await dialog.getByRole('button', { name: 'Put on the server' }).click();
        await expect(dialog).toContainText('On the server. It counts from the next start.');
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect(page.getByText('The server has this version.')).toBeVisible();

        expect(await api.config('Main')).toMatchObject({ draft: null, changedBy: 'Nolt' });
        expect(await roundTimes()).toEqual([20, 30, 25, 20].map((n) => `round_time_minutes ${n}`));
        const changed = before.map(({ name, text }) => ({
            name,
            text: name === MAIN ? text.replace('_time_minutes 25', '_time_minutes 30') : text,
        }));
        expect(await filesOnServer(api)).toEqual(changed);
    });

    await nolt.does('the history says what happened', async () => {
        await page.getByRole('link', { name: 'History' }).click();
        const put = entry(/Nolt Put a new version on the server\./);
        await expect(put).toContainText('On the server now');
        await put.click();
        await expect(page.getByRole('heading', { name: 'What changed' })).toBeVisible();
        await expect(page.getByRole('listitem').filter({ has: put })).toContainText(
            /Round 2.*30 minutes/s,
        );
        const { changes } = await api.history(id);
        expect(changes[0]).toMatchObject({ kind: 'put', by: 'Nolt', files: [MAIN], isLive: true });
    });

    await nolt.does('the version from before comes back', async () => {
        await entry(/Outside the dashboard This version was found/).click();
        await editor.button('Go back to this version').click();
        await expect(dialog).toHaveAccessibleName(/^Go back to the version from /);
        await expect(dialog).toContainText('Passwords and webhooks keep today’s values.');
        await dialog.getByRole('button', { name: 'Put on the server' }).click();
        await expect(dialog).toContainText('The server is already running with this version.');
        await expect(dialog.getByRole('button', { name: 'Restart now' })).toBeHidden();
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect(entry(/Nolt Went back to the version from /)).toContainText(
            'On the server now',
        );
        expect(await filesOnServer(api)).toEqual(before);
    });

    await nolt.does('a restart would start another config', async () => {
        await page.getByRole('link', { name: 'Game Server' }).last().click();
        await expect(card).toBeVisible();
        await nolt.config('Training').getByRole('button', { name: 'Switch to this' }).click();
        await expect(dialog).toHaveAccessibleName('Switch to Training?');
        await dialog.getByRole('button', { name: 'At the next restart' }).click();
        await expect(card).toHaveText('A restart switches it to Training.');
        await expect(nolt.config('Training')).toContainText('Starts next');
        expect((await api.configs()).start.file).toBe('config-training.txt');
    });

    await nolt.does('the switch is taken back', async () => {
        await editor.button('Switch back to Main').click();
        await expect(dialog).toHaveAccessibleName('Switch to Main?');
        await dialog.getByRole('button', { name: 'At the next restart' }).click();
        await expect(card).toHaveText(/^Starts with Main\./);
        await expect(nolt.config('Main')).toContainText('Starts next');
        await expect(editor.button(/^Switch back to /)).toBeHidden();
        expect((await api.configs()).start.file).toBe(MAIN);
        expect(await filesOnServer(api)).toEqual(before);
    });

    await test.step('a password is only there when somebody asks for it', async () => {
        await nolt.edit('Main');
        await editor.openServerSettings();
        await nolt.expectNoPasswords();
        await editor.button('Show the admin password').click();
        const [, password] = /^server_admin_password (\S+)/m.exec(main)!;
        await expect(editor.field('server_admin_password').getByRole('textbox')).toHaveValue(
            password,
        );
        await editor.button('Hide the admin password').click();
        await nolt.expectNoPasswords();
    });

    await nolt.does('a version is downloaded with its passwords', async () => {
        await page.getByRole('link', { name: 'History' }).click();
        await entry(/Went back to the version from /).click();
        await editor.button('Download').click();
        await expect(dialog).toContainText('The file holds the server’s passwords and webhooks');
        const downloading = page.waitForEvent('download');
        await dialog.getByRole('button', { name: `Download ${MAIN}` }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toBe(MAIN);
        expect(await readFile(await download.path(), 'utf8')).toBe(main);
        await dialog.getByRole('button', { name: 'Close' }).click();
    });
});
