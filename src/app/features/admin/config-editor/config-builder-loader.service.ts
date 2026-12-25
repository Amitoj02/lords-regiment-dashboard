import { Injectable } from '@angular/core';
import { version } from 'holdfast-config-builder/package.json';

export type ConfigBuilderPackage = typeof import('holdfast-config-builder/standalone');
export type ConfigBuilderCore = typeof import('holdfast-config-builder/core');

/**
 * The only place that loads the config editor's package, so that nothing of it is
 * part of any other page and specs can replace it.
 */
@Injectable({ providedIn: 'root' })
export class ConfigBuilderLoaderService {
    private editor?: Promise<ConfigBuilderPackage>;

    /**
     * The editor with its style sheet, which has to be there before it is mounted.
     * A failure is final until the page is loaded again: after a deploy, an open tab
     * asks for a file that is gone, and only a new page knows the new name.
     */
    load(): Promise<ConfigBuilderPackage> {
        this.editor ??= Promise.all([
            import('holdfast-config-builder/standalone'),
            this.addStyleSheet(),
        ]).then(([editor]) => editor);
        return this.editor;
    }

    /** Reading and comparing configs, without the editor. */
    loadCore(): Promise<ConfigBuilderCore> {
        return import('holdfast-config-builder/core');
    }

    private addStyleSheet(): Promise<void> {
        return new Promise((resolve, reject) => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            // Browsers keep .css files for a month without asking again, so a new
            // version of the package needs a new address.
            link.href = `/holdfast-config-builder/dist/style.css?v=${version}`;
            link.onload = () => resolve();
            link.onerror = () => reject(new Error('The style sheet of the editor did not load.'));
            document.head.append(link);
        });
    }
}
