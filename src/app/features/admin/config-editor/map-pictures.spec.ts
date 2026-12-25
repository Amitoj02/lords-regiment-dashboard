import { mapPicture } from './map-pictures';

describe('mapPicture', () => {
    it('gives a picture that this app serves, in both sizes', async () => {
        for (const size of ['small', 'large'] as const) {
            const response = await fetch(mapPicture('FortWinston', size) ?? '');
            expect(response.headers.get('content-type')).toBe('image/jpeg');
        }
    });

    it('gives nothing for a map without a picture, so that no broken image shows', () => {
        expect(mapPicture('AMapFromTheNextUpdate', 'small')).toBeUndefined();
    });
});
