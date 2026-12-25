import { expect, test } from '@playwright/test';

import { answerForFonts } from './officer';

// Which form the addresses have is up to Google, each time the app is built.
for (const address of ['s/inter/v20/latin.woff2', 'l/font?kit=abc&skey=def&v=v20']) {
    test(`a font is answered on this computer: ${address}`, async ({ context, page }) => {
        await answerForFonts(context);
        const size = await page.evaluate(async (url) => {
            const answer = await fetch(url);
            return (await answer.arrayBuffer()).byteLength;
        }, `https://fonts.gstatic.com/${address}`);
        expect(size).toBeGreaterThan(1000);
    });
}
