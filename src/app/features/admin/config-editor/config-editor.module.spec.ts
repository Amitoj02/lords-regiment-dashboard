import { Component, ChangeDetectionStrategy, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, RouteConfigLoadStart, Router, TitleStrategy } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../../../core/services/auth.service';
import { AppTitleStrategy } from '../../../core/title/app-title.strategy';
import { ConfigBuilderLoaderService } from './config-builder-loader.service';
import { ConfigPanelComponent } from '../game-server/config-panel/config-panel.component';
import { EditorPageComponent } from './editor-page/editor-page.component';
import { HistoryPageComponent } from './history-page/history-page.component';

@Component({
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
class NotFoundComponent {}

describe('the routes of the config editor', () => {
    const originalTitle = document.title;
    let loaded: (string | undefined)[];

    /** Open an address as someone holding `capabilities`. Returns where they ended up. */
    async function open(url: string, ...capabilities: string[]): Promise<string> {
        TestBed.configureTestingModule({
            declarations: [NotFoundComponent],
            providers: [
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                provideRouter([
                    {
                        path: 'app',
                        loadChildren: () => import('../admin.module').then((m) => m.AdminModule),
                    },
                    { path: '**', component: NotFoundComponent },
                ]),
                { provide: TitleStrategy, useExisting: AppTitleStrategy },
                {
                    provide: AuthService,
                    useValue: {
                        currentUser: signal(null),
                        isAuthenticated: () => true,
                        isAdmin: () => false,
                        hasCapability: (c: string) => capabilities.includes(c),
                        myProfilePath: () => '/roster',
                    },
                },
                {
                    provide: ConfigBuilderLoaderService,
                    useValue: { load: () => new Promise(() => undefined) },
                },
            ],
        });
        const router = TestBed.inject(Router);
        loaded = [];
        router.events.subscribe((event) => {
            if (event instanceof RouteConfigLoadStart) loaded.push(event.route.path);
        });
        await RouterTestingHarness.create(url);
        return router.url;
    }

    afterEach(() => {
        document.title = originalTitle;
    });

    it('opens the editor for someone who may edit the configs', async () => {
        expect(await open('/app/game-server/configs/abc', 'configure_game_server')).toBe(
            '/app/game-server/configs/abc',
        );
        expect(document.title).toBe('Config Editor | Lords Regiment');
    });

    it('opens the history, which is not an id', async () => {
        expect(await open('/app/game-server/configs/abc/history', 'configure_game_server')).toBe(
            '/app/game-server/configs/abc/history',
        );
        expect(document.title).toBe('Config History | Lords Regiment');
    });

    for (const page of ['abc', 'abc/history']) {
        it(`sends someone who may only run the server from ${page} to the page they can use`, async () => {
            expect(await open(`/app/game-server/configs/${page}`, 'control_game_server')).toBe(
                '/app/game-server',
            );
        });
    }

    it('sends staff without any right to the server to the overview', async () => {
        expect(await open('/app/game-server/configs/abc', 'manage_events')).toBe('/app/overview');
    });

    it('loads the editor only when it is opened, not with the Game Server page', async () => {
        await open('/app/game-server', 'configure_game_server');
        expect(loaded).not.toContain('game-server/configs');
        await TestBed.inject(Router).navigateByUrl('/app/game-server/configs/abc');
        expect(loaded).toContain('game-server/configs');
    });

    const pages = [
        ['/app/game-server/configs/abc', EditorPageComponent],
        ['/app/game-server/configs/abc/history', HistoryPageComponent],
    ] as const;
    for (const [address, { prototype }] of pages) {
        it(`asks before edits or running work are lost on ${address}`, async () => {
            await open(address, 'configure_game_server');
            spyOn(prototype, 'hasUnsavedChanges').and.returnValue(true);
            const ask = spyOn(window, 'confirm').and.returnValue(false);
            await TestBed.inject(Router).navigateByUrl('/elsewhere');
            expect(ask).toHaveBeenCalled();
            expect(TestBed.inject(Router).url).toBe(address);
        });
    }

    it('asks before the Game Server page is left while a switch is on its way', async () => {
        await open('/app/game-server', 'configure_game_server');
        const onItsWay = spyOnProperty(ConfigPanelComponent.prototype, 'leavingPrompt');
        onItsWay.and.returnValue('It still runs. Leave anyway?');
        const ask = spyOn(window, 'confirm').and.returnValue(false);
        await TestBed.inject(Router).navigateByUrl('/elsewhere');
        expect(ask).toHaveBeenCalledOnceWith('It still runs. Leave anyway?');
        expect(TestBed.inject(Router).url).toBe('/app/game-server');

        onItsWay.and.returnValue(null);
        await TestBed.inject(Router).navigateByUrl('/elsewhere');
        expect(TestBed.inject(Router).url).toBe('/elsewhere');
    });
});
