import { expect, type Locator, type Page } from '@playwright/test';
import type { Field } from 'holdfast-config-builder/core';

/** What a person can see and do in the editor. The tests know nothing else about it. */
export class Editor {
    /** The rounds of the list. A label tells everything that the row shows. */
    readonly rounds: Locator;
    readonly selected: Locator;
    readonly configText: Locator;
    readonly dialog: Locator;
    readonly undo: Locator;
    readonly review: Locator;

    constructor(private readonly page: Page) {
        this.rounds = page.getByRole('button', { name: /^Round \d+, / });
        this.selected = this.rounds.and(page.locator('[aria-current="true"]'));
        this.configText = page.getByRole('region', { name: 'Config text' });
        this.dialog = page.getByRole('dialog');
        this.undo = page.getByRole('button', { name: /^(Undo: |Nothing to undo)/ });
        this.review = page.getByRole('region', { name: 'Review' });
    }

    /** The editor hides its list behind the round when it is this narrow. */
    private get isNarrow(): boolean {
        return this.page.viewportSize()!.width < 660;
    }

    /** A string has to be the whole name. */
    button(name: string | RegExp): Locator {
        return this.page.getByRole('button', { name, exact: true });
    }

    /** The row of a setting, by its name in the file. */
    field(name: Field): Locator {
        return this.page.locator(`[data-field="${name}"]`);
    }

    async type(name: Field, value: number): Promise<void> {
        await this.field(name).getByRole('textbox').fill(String(value));
        await this.page.keyboard.press('Enter');
    }

    async expectFocusIn(name: Field): Promise<void> {
        await expect(this.field(name).locator(':focus')).toHaveCount(1);
    }

    // ── The list ─────────────────────────────────────────────────────────────

    round(number: number): Locator {
        return this.page.getByRole('button', { name: new RegExp(`^Round ${number}, `) });
    }

    row(number: number): Locator {
        return this.page.getByRole('listitem').filter({ has: this.round(number) });
    }

    /** The names of the maps, in the order of the list. */
    async expectMaps(...names: string[]): Promise<void> {
        const maps = async () => {
            const labels = await this.rounds.evaluateAll((all) => all.map((one) => one.ariaLabel));
            return labels.map((label) => /^Round \d+, (.+?)\. /.exec(label ?? '')?.[1]);
        };
        await expect.poll(maps).toEqual(names);
    }

    async openRound(number: number): Promise<void> {
        await this.showList();
        // On the name: the buttons of the selected round lie over the middle of its row.
        await this.round(number).click({ position: { x: 90, y: 20 } });
        await expect(this.page.getByRole('region', { name: 'Selected round' })).toBeVisible();
    }

    async openServerSettings(): Promise<void> {
        await this.showList();
        await this.button(/^Server settings/)
            .first()
            .click();
        await expect(this.page.getByRole('region', { name: 'Server settings' })).toBeVisible();
    }

    /** Leaves the round that covers the list on a phone. */
    async showList(): Promise<void> {
        const back = this.button('Back to list');
        if (this.isNarrow && (await back.isVisible())) await back.click();
    }

    async moveDown(number: number): Promise<void> {
        if (this.isNarrow) {
            await this.button(new RegExp(`^Actions for round ${number}, `)).click();
            await this.page.getByRole('menuitem', { name: 'Move down' }).click();
        } else {
            await this.row(number)
                .getByRole('button', { name: /^Move down/ })
                .click();
        }
    }

    /** In the map browser, which has a list of modes when there is little room. */
    async chooseMode(name: string): Promise<void> {
        const mode = new RegExp(`^${name}`);
        if (this.isNarrow) {
            await this.dialog.getByRole('button', { name: /^Mode: / }).click();
            await this.page.getByRole('option', { name: mode }).click();
        } else {
            await this.dialog.getByRole('button', { name: mode }).click();
        }
    }

    // ── The toolbar, which is a menu when there is little room ───────────────

    async openReview(): Promise<void> {
        await this.button(/^Review &/).click();
        await expect(this.review).toBeVisible();
    }

    async viewConfig(): Promise<void> {
        if (await this.configText.isVisible()) return;
        if (this.isNarrow) {
            await this.button('More').click();
            await this.page.getByRole('menuitem', { name: 'View config' }).click();
        } else {
            await this.button('View config').first().click();
        }
        await expect(this.configText).toBeVisible();
    }

    private async closeConfig(): Promise<void> {
        await this.button('Close the config').click();
        await expect(this.configText).toBeHidden();
    }

    /** Does something while the config is open. On a phone the config covers everything else. */
    async besideConfig(work: () => Promise<void>): Promise<void> {
        if (this.isNarrow && (await this.configText.isVisible())) await this.closeConfig();
        await work();
        if (this.isNarrow) await this.viewConfig();
    }

    /** What "View config" shows, without the numbers of the lines. */
    async config(): Promise<string> {
        await this.viewConfig();
        const text = await this.configText.innerText();
        await this.closeConfig();
        return text
            .split('\n')
            .filter((line) => !/^\d+$/.test(line.trim()))
            .map((line) => line.trimEnd())
            .join('\n');
    }

    /** The line of a setting in the config view: the first one is that of the first round. */
    line(setting: string, index = 0): Locator {
        return this.configText
            .getByRole('button')
            .filter({ hasText: new RegExp(`^\\d*\\s*${setting} `) })
            .nth(index);
    }
}
