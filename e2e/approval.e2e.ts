import { sampleConfig } from 'holdfast-config-builder/core';

import { looksOf } from './looks';
import { expect, filesOnServer, test } from './test';

const TITLE = 'Friday Lineup';
const FILE = 'config-friday-lineup.txt';
const SPANISH_FARM =
    /^Round 1, Spanish Farm\. Army Battlefield, 20 minutes\. France attacks, Britain /;

test("an officer prepares tonight's event", async ({ nolt }) => {
    const { api, editor, page } = nolt;
    const causeways = page.getByRole('button', { name: /^Round \d+, Causeways\. Army Conquest, / });
    const before = await filesOnServer(api);

    await nolt.does('a new config starts as a draft', async () => {
        await nolt.openGameServer();
        await editor.button('New config').click();
        await editor.dialog.getByRole('textbox', { name: 'Title' }).fill(TITLE);
        await expect(editor.dialog.getByRole('textbox', { name: 'File name' })).toHaveValue(FILE);
        await editor.button('Create and edit').click();
        await expect(page.getByRole('heading', { name: TITLE, level: 1 })).toBeVisible();
        await expect(editor.round(1)).toBeVisible();
        expect(await api.config(TITLE)).toMatchObject({ file: FILE, onServer: false });
    });

    // Nobody types a whole lineup, so its text comes the way the editor would save it.
    const { id, draft } = await api.config(TITLE);
    const [{ text }] = sampleConfig().files.files;
    const from = draft!.change;
    await api.saveDraft(id, from, [{ name: FILE, content: text, from }]);

    await nolt.does('the lineup is opened from the Game Server page', async () => {
        await nolt.openGameServer();
        await expect(nolt.config(TITLE)).toContainText('Not on the server');
        await nolt.edit(TITLE);
        await expect(editor.round(1)).toHaveAccessibleName(SPANISH_FARM);
        await expect(editor.selected).toHaveAccessibleName(/^Round 1, /);
        await expect(causeways).toHaveAccessibleName(/^Round 4, /);
    });

    await nolt.does('a copy has its own rules', async () => {
        await editor.openRound(1);
        await editor.button('Duplicate').click();
        await editor.button('Swap sides').click();
        await editor.type('round_time_minutes', 15);
        await editor.showList();
        await editor.expectMaps(
            'Spanish Farm',
            'Spanish Farm',
            'Highlands',
            'Fort Christina',
            'Causeways',
        );
        await expect(editor.selected).toHaveAccessibleName(/^Round 2, /);
        await expect(editor.round(2)).toHaveAccessibleName(
            /15 minutes\. Britain attacks, France defends/,
        );
        await expect(editor.round(1)).toHaveAccessibleName(SPANISH_FARM);
    });

    await nolt.does('a round moves and stays selected', async () => {
        await editor.moveDown(2);
        await expect(editor.selected).toHaveAccessibleName(/^Round 3, /);
        await editor.moveDown(3);
        await expect(editor.selected).toHaveAccessibleName(/^Round 4, Spanish Farm\. .*15 minutes/);
        await expect(editor.selected).toBeInViewport({ ratio: 1 });
        await expect(editor.round(1)).toHaveAccessibleName(SPANISH_FARM);
    });

    await nolt.does('a map is added in a mode that it is listed for', async () => {
        await editor.button('Add map').click();
        await editor.chooseMode('Army Assault');
        await editor.dialog.getByRole('button', { name: /^Autumn Watch/ }).click();
        await editor.dialog.getByRole('button', { name: 'Add map', exact: true }).click();
        await editor.showList();
        await expect(editor.rounds).toHaveCount(6);
        await expect(editor.round(6)).toHaveAccessibleName(
            /^Round 6, Autumn Watch\. Army Assault, /,
        );
    });

    await nolt.does('trying a number of players shows what would be skipped', async () => {
        const players = page.getByRole('textbox', { name: 'Number of players to try' });
        const config = await editor.config();
        await editor.button('Try 25 players').click();
        await expect(causeways).toHaveAccessibleName(/^Round 5, .*Skipped with 25 players/);
        const why = editor.row(5).getByRole('button', { name: /^Skipped, needs 50/ });
        await why.click();
        await editor.expectFocusIn('population');
        await editor.showList();
        await editor.button('Try 80 players').click();
        await expect(causeways).not.toHaveAccessibleName(/Skipped/);
        await players.fill('49');
        await expect(causeways).toHaveAccessibleName(/Skipped with 49 players/);
        await players.fill('50');
        await expect(causeways).not.toHaveAccessibleName(/Skipped/);
        expect(await editor.config()).toBe(config);
        await expect(editor.undo).toBeEnabled();
    });

    await nolt.does('a problem keeps the draft off the server until it is fixed', async () => {
        await editor.openReview();
        const put = editor.button('Put on the server');
        const problem = page.getByRole('listitem').filter({ hasText: 'protection is 8 seconds' });
        await expect(put).toBeDisabled();
        await expect(page.getByText('Fix the problem first. Your edits are safe.')).toBeVisible();
        await problem.getByRole('button', { name: 'Show me' }).click();
        await editor.expectFocusIn('spawn_immunity_timer');
        await expect(page.getByRole('heading', { name: 'Causeways' })).toBeVisible();
        await editor.type('round_time_minutes', 22);
        await editor.button('Back to review').click();
        await expect(editor.button(/^5\. Causeways, 22 minutes/)).toBeVisible();
        await editor.button('Set to 5 seconds').click();
        await expect(page.getByText('Ready to save', { exact: true })).toBeVisible();
        await expect(put).toBeEnabled();
    });

    await nolt.does('the config view follows every step', async () => {
        await editor.button('Back to editing').click();
        await editor.openRound(4);
        await editor.viewConfig();
        const looks = (index: number) => looksOf(editor.line('map_name', index));
        await expect.poll(async () => (await looks(3)) !== (await looks(0))).toBe(true);
        expect(await looks(1)).toBe(await looks(0));

        const time = editor.line('round_time_minutes', 3);
        await expect(time).toHaveText(/round_time_minutes 15$/);
        await editor.besideConfig(() => editor.button('More round time').click());
        await expect(time).toHaveText(/round_time_minutes 20$/);
        await editor.besideConfig(() => editor.undo.click());
        await expect(time).toHaveText(/round_time_minutes 15$/);

        await editor.line('friendly_fire', 3).click();
        await editor.expectFocusIn('friendly_fire');
        await editor.viewConfig();
        await editor.line('population_medium_min_players').click();
        await editor.expectFocusIn('population_medium_min_players');
        await expect(page.getByRole('region', { name: 'Server settings' })).toBeVisible();
    });

    const arranged = [
        'Spanish Farm',
        'Highlands',
        'Fort Christina',
        'Spanish Farm',
        'Causeways',
        'Autumn Watch',
    ];
    let saved = '';

    await nolt.does('the draft is saved with everything that was arranged', async () => {
        await editor.openReview();
        const save = page.getByRole('region', { name: 'Save' });
        await save.getByRole('button', { name: 'Save draft' }).click();
        await expect(save).toContainText('Draft saved. The running server has not changed.');
        await expect(nolt.lastSaved).toContainText(/Saved \d\d:\d\d by Nolt\./);

        const { shows, by, files, live } = await api.open(id);
        expect({ shows, by, live }).toEqual({ shows: 'draft', by: 'Nolt', live: [] });
        saved = files[0].content!;
        expect(saved.match(/^!map_rotation start$/gm)).toHaveLength(6);
        expect(saved.match(/^!map_rotation end$/gm)).toHaveLength(6);
        expect(saved).toContain('server_admin_password <ADMIN_PASSWORD>');
        expect(saved).not.toContain('••');
    });

    await nolt.does('the next visit shows the same draft', async () => {
        await nolt.openGameServer();
        await expect(nolt.config(TITLE)).toContainText(/Draft saved .+ by Nolt/);
        await nolt.edit(TITLE);
        await editor.expectMaps(...arranged);
        await expect(editor.round(4)).toHaveAccessibleName(
            /15 minutes\. Britain attacks, France defends/,
        );
        await expect(editor.round(5)).toHaveAccessibleName(/22 minutes/);
        await expect(nolt.lastSaved).toContainText(/Saved \d\d:\d\d by Nolt\./);
        await nolt.expectLowHeader();
        expect((await api.open(id)).files[0].content).toBe(saved);
    });

    await nolt.does('the game server has what it had before', async () => {
        expect(await filesOnServer(api)).toEqual(before);
        expect((await api.configs()).start.file).toBe('config-main.txt');
    });
});
