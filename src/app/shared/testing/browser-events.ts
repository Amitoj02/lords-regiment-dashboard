/** Events that a spec has to send, because the browser sends them late, or never. */

/** Answers whether the browser would ask before it reloads the page or closes the tab. */
export function asksBeforeReload(): boolean {
    // Karma listens as well, and takes this for a spec that reloaded the page.
    const karma = window.onbeforeunload;
    window.onbeforeunload = null;
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    window.onbeforeunload = karma;
    return event.defaultPrevented;
}

/**
 * Tells a dialog that it was closed. Chrome does that with the next frame, and
 * draws none while another tab is in front.
 */
export function sendClose(dialog: HTMLDialogElement): void {
    const event = new Event('close');
    // The browser's own event may still follow, and must not count twice.
    dialog.addEventListener(
        'close',
        (sent) => {
            if (sent !== event) sent.stopImmediatePropagation();
        },
        { capture: true },
    );
    dialog.dispatchEvent(event);
}
