import type { Locator } from '@playwright/test';

/** What sets an element apart from its neighbors: its colors and its lines. */
export function looksOf(element: Locator): Promise<string> {
    return element.evaluate((node) => {
        const { backgroundColor, boxShadow, color, outline } = getComputedStyle(node);
        return [backgroundColor, boxShadow, color, outline].join(' ');
    });
}
