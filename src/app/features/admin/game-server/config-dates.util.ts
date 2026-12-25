/** "today", "yesterday", or the date. */
export function dayOf(iso: string): string {
    const date = new Date(iso);
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (date.toDateString() === now.toDateString()) return 'today';
    return date.toDateString() === yesterday.toDateString() ? 'yesterday' : dateOf(date);
}

/** Made to follow a verb: "at 18:40", "yesterday 21:05", "on 22 December, 21:05". */
export function whenOf(iso: string): string {
    const day = dayOf(iso);
    if (day === 'today') return `at ${timeOf(new Date(iso))}`;
    return day === 'yesterday' ? `yesterday ${timeOf(new Date(iso))}` : `on ${dateAndTime(iso)}`;
}

/** "22 December, 21:05", also for today, so that two times can be compared at a glance. */
export function dateAndTime(iso: string): string {
    const at = new Date(iso);
    return `${dateOf(at)}, ${timeOf(at)}`;
}

export function versionFrom(iso: string): string {
    return `the version from ${dateAndTime(iso)}`;
}

/** "22 December", with the year when it is not this one. */
function dateOf(date: Date): string {
    return date.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    });
}

function timeOf(date: Date): string {
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
