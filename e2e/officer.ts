import { join } from 'node:path';

import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';

import type { Api } from './api';
import type { Dashboard } from './dashboard';
import { Editor } from './editor';

/** The site asks Google for its fonts. The tests don't leave this computer, so they answer. */
const FONTS: Record<string, string | undefined> = {
    cormorantgaramond: 'cormorant-garamond.woff2',
    inter: 'inter.woff2',
    jetbrainsmono: 'jetbrains-mono.woff2',
};

/** Only these two may hand out a password, because somebody asked for it. */
const HANDS_OUT_PASSWORDS = /\/(reveal|download)$/;

/** Somebody at work in a browser of their own, and everything that this browser complains about. */
export class Officer {
    readonly editor: Editor;
    /** Above the editor: who saved the draft, and when. */
    readonly lastSaved: Locator;
    private readonly complaints: string[] = [];
    private readonly expected: RegExp[] = [];
    private readonly console: string[] = [];
    private readonly addresses: string[] = [];

    constructor(
        readonly page: Page,
        /** The API as the same person, without the browser. */
        readonly api: Api,
        private readonly dashboard: Dashboard,
        private readonly passwords: string[],
    ) {
        this.editor = new Editor(page);
        this.lastSaved = page.getByRole('paragraph').filter({ hasText: /^\s*Saved / });
        this.listen(page.context());
    }

    /** One part of a test. Afterwards no password of the server may be anywhere. */
    async does(what: string, work: () => Promise<void>): Promise<void> {
        await test.step(what, async () => {
            await work();
            await this.expectNoPasswords();
        });
    }

    /** What a test provokes on purpose is no reason to fail. */
    expects(complaint: RegExp): void {
        this.expected.push(complaint);
    }

    expectNoComplaints(): void {
        const unexpected = this.complaints.filter(
            (complaint) => !this.expected.some((pattern) => pattern.test(complaint)),
        );
        expect(unexpected, 'what the browser complained about').toEqual([]);
    }

    // ── The pages around the editor ──────────────────────────────────────────

    async openGameServer(): Promise<void> {
        await this.page.goto('/app/game-server');
        await this.expectSimulatedServer();
    }

    async expectSimulatedServer(): Promise<void> {
        await expect(
            this.page.getByRole('heading', { name: 'Mock Holdfast Server' }),
        ).toBeVisible();
        await expect(this.page.getByText(/^203\.0\.113\.10:/)).toBeVisible();
    }

    /** One config in the list of the Game Server page. */
    config(title: string): Locator {
        const heading = this.page.getByRole('heading', { name: title, exact: true });
        return this.page.getByRole('listitem').filter({ has: heading });
    }

    async edit(title: string): Promise<void> {
        await this.config(title).getByRole('link', { name: 'Edit' }).click();
        await expect(this.page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
        await expect(this.editor.round(1)).toBeVisible();
    }

    /** On a phone, every line above the editor is one less of the config. */
    async expectLowHeader(): Promise<void> {
        const back = this.page.getByRole('link', { name: 'Game Server' }).getByText('‹');
        const top = (await back.boundingBox())!;
        const bottom = (await this.editor.button('Save draft').first().boundingBox())!;
        expect(bottom.y + bottom.height - top.y, 'the height of the header').toBeLessThan(85);
    }

    /** With the button above the editor. */
    async saveDraft(): Promise<void> {
        await this.editor.button('Save draft').first().click();
        await expect(this.lastSaved).not.toContainText('not saved');
    }

    /** From the review, with every question on the way. */
    async putOnServer(): Promise<void> {
        const { dialog } = this.editor;
        await this.editor.button('Put on the server').click();
        await dialog.getByRole('button', { name: 'Put on the server' }).click();
        await expect(dialog).toContainText('On the server.');
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect(dialog).toBeHidden();
    }

    // ── What the browser did ─────────────────────────────────────────────────

    async expectNoPasswords(): Promise<void> {
        const { answers, log } = this.dashboard;
        const context = this.page.context();
        const pages = await Promise.all(context.pages().map(everythingIn));
        const places = {
            'a page': pages.join('\n'),
            'an address': this.addresses.join('\n'),
            'the storage': JSON.stringify(await context.storageState({ indexedDB: true })),
            'the console': this.console.join('\n'),
            'an answer': answers
                .filter(({ question }) => !HANDS_OUT_PASSWORDS.test(question))
                .map(({ text }) => text)
                .join('\n'),
            'the log of the API': log(),
        };
        const leaks = Object.entries(places)
            .filter(([, text]) => this.passwords.some((password) => text.includes(password)))
            .map(([place]) => place);
        expect(leaks, 'where a password of the server can be read').toEqual([]);
    }

    private listen(context: BrowserContext): void {
        const { address } = this.dashboard;
        context.on('weberror', (error) => this.complaints.push(error.error().message));
        context.on('console', (message) => {
            const text = `${message.text()} ${message.location().url}`;
            this.console.push(text);
            if (['error', 'warning'].includes(message.type())) this.complaints.push(text);
        });
        context.on('requestfailed', (request) => {
            const reason = request.failure()?.errorText;
            // A page that is left takes back what it was still asking for.
            if (reason !== 'net::ERR_ABORTED') this.complaints.push(`${reason} ${request.url()}`);
        });
        context.on('response', (response) => {
            const status = response.status();
            if (status >= 400) this.complaints.push(`${status} ${response.url()}`);
        });
        context.on('request', (request) => {
            const url = request.url();
            this.addresses.push(url);
            const isOwn = url.startsWith(`${address}/`) || /^(blob|data):/.test(url);
            if (!isOwn && !isFont(url)) this.complaints.push(`asked another site: ${url}`);
        });
    }
}

export async function answerForFonts(context: BrowserContext): Promise<void> {
    await context.route(isFont, (route) => {
        const [, , family] = new URL(route.request().url()).pathname.split('/');
        // Some of Google's addresses don't say which font they are for: /l/font?kit=…
        const file = FONTS[family] ?? 'inter.woff2';
        return route.fulfill({
            path: join(__dirname, '../.design-sync/fonts', file),
            contentType: 'font/woff2',
            headers: { 'access-control-allow-origin': '*' },
        });
    });
}

function isFont(url: URL | string): boolean {
    return new URL(url).hostname === 'fonts.gstatic.com';
}

/** The page with what is in its boxes, its address, and what it keeps until the tab is closed. */
function everythingIn(page: Page): Promise<string> {
    return page.evaluate(() => {
        const boxes = document.querySelectorAll<HTMLInputElement>('input, textarea, select');
        return [
            document.documentElement.outerHTML,
            ...[...boxes].map(({ value }) => value),
            location.href,
            JSON.stringify(sessionStorage),
        ].join('\n');
    });
}
