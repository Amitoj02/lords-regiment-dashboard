/**
 * One part of an address of the API, such as an id.
 *
 * It stays one part, whatever is in it: a browser resolves `..` and cuts at `?` before it sends
 * a request. The linter refuses an address with a bare value in it.
 */
export function pathPart(value: string): string {
    // To a browser these two mean "here" and "one up", encoded or not.
    return value === '.' || value === '..' ? '-' : encodeURIComponent(value);
}
