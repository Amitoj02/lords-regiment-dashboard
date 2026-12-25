import { Injector, afterNextRender } from '@angular/core';

/**
 * Call this before a change that may cost somebody the focus: the button they just pressed can
 * be gone afterwards, or its row stands somewhere else, and the browser lets go of it then too.
 * The focus would fall to the page, where a screen reader starts over.
 *
 * Whatever had the focus gets it back where it is now, without scrolling. Only when it is gone
 * the focus goes to `fallback`, and `options` can keep the page from scrolling there.
 * `area` is where the change happens: a focus outside of it is left alone.
 */
export function keepFocus(
    area: HTMLElement,
    fallback: () => HTMLElement | null | undefined,
    injector: Injector,
    options?: FocusOptions,
): void {
    const { activeElement } = document;
    if (!(activeElement instanceof HTMLElement) || !area.contains(activeElement)) return;
    const isLost = () => document.activeElement === document.body;
    afterNextRender(
        () => {
            if (isLost()) activeElement.focus({ preventScroll: true });
            if (isLost()) fallback()?.focus(options);
        },
        { injector },
    );
}
