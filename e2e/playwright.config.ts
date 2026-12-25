import { defineConfig } from '@playwright/test';

/** The approval test: officers at work on the game server's configs. `npm run test:approval` runs it. */
export default defineConfig({
    testDir: '.',
    testMatch: '*.e2e.ts',
    outputDir: '../test-results',
    globalSetup: './setup.ts',
    fullyParallel: true,
    workers: 2,
    reporter: 'list',
    timeout: 120_000,
    expect: { timeout: 10_000 },
    use: {
        // The Chrome that is installed on this computer, so that no browser has to be downloaded.
        channel: 'chrome',
        launchOptions: {
            // Without a window, Chrome hides its scrollbars. On a real screen they take up room.
            ignoreDefaultArgs: ['--hide-scrollbars'],
        },
        locale: 'en-US',
        trace: 'retain-on-failure',
    },
    projects: [
        { name: '1440 px', use: { viewport: { width: 1440, height: 900 } } },
        {
            name: '390 px',
            use: {
                viewport: { width: 390, height: 844 },
                hasTouch: true,
                isMobile: true,
                deviceScaleFactor: 2,
            },
        },
    ],
});
