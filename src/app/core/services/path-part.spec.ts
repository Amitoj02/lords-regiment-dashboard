import { pathPart } from './path-part';

describe('pathPart', () => {
    /** Where the browser really sends a request to. */
    const asked = (id: string) =>
        new URL(`/api/gallery/${pathPart(id)}/view`, 'https://example.org').pathname.split('/');

    it('leaves an id as it is', () => {
        expect(pathPart('Ab3dE6gH9jKl')).toBe('Ab3dE6gH9jKl');
        expect(asked('Ab3dE6gH9jKl')).toEqual(['', 'api', 'gallery', 'Ab3dE6gH9jKl', 'view']);
    });

    for (const id of ['../b', '..\\b', '%2e%2e/b', '.\t./b', '/b', 'a?b', 'a#b', '..', '.']) {
        it(`keeps ${JSON.stringify(id)} in its place`, () => {
            expect(asked(id).length).toBe(5);
            expect(asked(id).slice(0, 3)).toEqual(['', 'api', 'gallery']);
            expect(asked(id)[4]).toBe('view');
        });
    }
});
