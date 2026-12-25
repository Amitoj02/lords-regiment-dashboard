import mapsWithPicture from './maps-with-picture.json';

/**
 * The address of a map's picture, or nothing for a map that has none. A map that
 * came with a newer version of the game has none, and asking for it would show a
 * broken image. `npm run lint` compares the list with the pictures in the folder.
 */
export function mapPicture(map: string, size: 'small' | 'large'): string | undefined {
    if (!mapsWithPicture.includes(map)) return undefined;
    return `/assets/images/maps/${size === 'small' ? 'sm' : 'lg'}/${map}.jpg`;
}
