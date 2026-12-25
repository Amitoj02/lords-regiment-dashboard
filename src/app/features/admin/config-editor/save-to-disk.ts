import { ConfigDownload } from '../../../core/models/game-config.model';

/** Hands a file to the browser's downloads, with the exact bytes that the server has. */
export function saveToDisk({ name, base64 }: ConfigDownload): void {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes]));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name.split('/').at(-1)!;
    anchor.click();
    URL.revokeObjectURL(url);
}
