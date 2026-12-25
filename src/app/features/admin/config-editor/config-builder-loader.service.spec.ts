import { TestBed } from '@angular/core/testing';
import { ConfigBuilderLoaderService } from './config-builder-loader.service';

const STYLE_SHEET = 'link[href^="/holdfast-config-builder/"]';

/** These load the real package, so they also fail when an update breaks how it is put together. */
describe('ConfigBuilderLoaderService', () => {
    let loader: ConfigBuilderLoaderService;

    beforeEach(() => {
        loader = TestBed.inject(ConfigBuilderLoaderService);
    });

    afterEach(() => {
        for (const link of document.querySelectorAll(STYLE_SHEET)) link.remove();
    });

    it('gives an editor that can be put into a page and taken out again', async () => {
        const { mountConfigBuilder } = await loader.load();
        const element = document.createElement('div');
        document.body.append(element);
        const mounted = mountConfigBuilder(element, {
            files: { entry: 'config-main.txt', files: [{ name: 'config-main.txt', text: '' }] },
        });
        expect(element.querySelector('.hcb')).not.toBeNull();
        mounted.unmount();
        expect(element.childElementCount).toBe(0);
        element.remove();
    });

    it('has the styles in place before it hands the editor over', async () => {
        await loader.load();
        const link = document.querySelector<HTMLLinkElement>(STYLE_SHEET);
        expect(link?.sheet).not.toBeNull();
        expect(link?.href).toMatch(/\?v=\d+\.\d+\.\d+/);
    });

    it('adds the style sheet once, however often the editor is opened', async () => {
        await Promise.all([loader.load(), loader.load()]);
        await loader.load();
        expect(document.querySelectorAll(STYLE_SHEET).length).toBe(1);
    });

    it('fails when the style sheet is gone, because an editor without styles cannot be used', async () => {
        spyOn(document.head, 'append').and.callFake((...nodes) => {
            nodes.forEach((node) => (node as HTMLLinkElement).dispatchEvent(new Event('error')));
        });
        await expectAsync(loader.load()).toBeRejected();
    });

    it('gives the part that compares configs without the styles', async () => {
        const core = await loader.loadCore();
        expect(core.readConfigFile('a.txt', new Uint8Array([97])).text).toBe('a');
        expect(document.querySelector(STYLE_SHEET)).toBeNull();
    });
});
