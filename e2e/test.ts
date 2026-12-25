import { expect, test as base } from '@playwright/test';

import type { Api } from './api';
import { type Dashboard, startDashboard } from './dashboard';
import { answerForFonts, Officer } from './officer';

export { expect };

/** Settings that hold a password or a webhook, also when their line is switched off. */
const SECRET =
    /^[ \t]*#{0,2} ?(?:server_admin_password|server_password|discord_webhook_\w+) +(\S+)/gm;

interface Fixtures {
    dashboard: Dashboard;
    /** Every password and webhook in the files of the simulated server. */
    passwords: string[];
    /** Takes somebody into the regiment as an admin, and signs them in. */
    signIn: (name: string) => Promise<Officer>;
    nolt: Officer;
}

/** Every test has a dashboard of its own, with an empty database and an untouched game server. */
export const test = base.extend<Fixtures>({
    // eslint-disable-next-line no-empty-pattern -- Playwright reads what a fixture needs from here.
    dashboard: async ({}, use, info) => {
        const dashboard = await startDashboard(info.parallelIndex);
        await use(dashboard);
        await dashboard.stop();
        if (info.status !== info.expectedStatus) {
            await info.attach('the log of the API', { body: dashboard.log() });
        }
    },

    passwords: async ({ dashboard }, use) => {
        const files = await filesOnServer(await dashboard.api.as('owner'));
        const settings = files.flatMap(({ text }) => [...text.matchAll(SECRET)]);
        const passwords = [...new Set(settings.map(([, password]) => password))];
        expect(passwords.length, 'passwords to look for').toBeGreaterThan(5);
        await use(passwords);
    },

    signIn: async ({ browser, dashboard, passwords }, use) => {
        const officers: Officer[] = [];
        await use(async (name) => {
            await dashboard.api.enlist(name);
            const context = await browser.newContext({ baseURL: dashboard.address });
            await answerForFonts(context);
            const page = await context.newPage();
            const api = await dashboard.api.as(name);
            const officer = new Officer(page, api, dashboard, passwords);
            officers.push(officer);
            await page.goto(`/api/auth/discord?as=${name}`);
            await page.waitForURL((url) => !/^\/(api|auth)\//.test(url.pathname));
            return officer;
        });
        for (const officer of officers) {
            await officer.expectNoPasswords();
            officer.expectNoComplaints();
            await officer.page.context().close();
        }
    },

    nolt: async ({ signIn }, use) => use(await signIn('Nolt')),
});

/** The exact text of every file that the server has now, after a fresh look at it. */
export async function filesOnServer(api: Api): Promise<{ name: string; text: string }[]> {
    const texts = new Map<string, string>();
    const { configs } = await api.check();
    for (const { id } of configs.filter(({ onServer }) => onServer)) {
        const { changes } = await api.history(id);
        const newest = changes.find(
            ({ kind, outcome }) => kind === 'found' || (kind === 'put' && outcome === 'done'),
        )!;
        const { live } = await api.open(id);
        for (const { name } of live) texts.set(name, await api.download(id, newest.id, name));
    }
    return [...texts].map(([name, text]) => ({ name, text }));
}
