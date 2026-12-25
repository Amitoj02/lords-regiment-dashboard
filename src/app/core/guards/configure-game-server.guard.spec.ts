import { TestBed } from '@angular/core/testing';
import {
    ActivatedRouteSnapshot,
    provideRouter,
    Router,
    RouterStateSnapshot,
} from '@angular/router';
import { configureGameServerGuard } from './configure-game-server.guard';
import { AuthService } from '../services/auth.service';

function runGuard(signedIn: boolean, ...capabilities: string[]) {
    TestBed.configureTestingModule({
        providers: [
            {
                provide: AuthService,
                useValue: {
                    isAuthenticated: () => signedIn,
                    hasCapability: (c: string) => capabilities.includes(c),
                },
            },
            provideRouter([]),
        ],
    });
    return TestBed.runInInjectionContext(() =>
        configureGameServerGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
}

function redirect(result: unknown): string {
    return TestBed.inject(Router).serializeUrl(result as ReturnType<Router['createUrlTree']>);
}

describe('configureGameServerGuard', () => {
    it('lets in someone who may edit the configs', () => {
        expect(runGuard(true, 'configure_game_server')).toBe(true);
    });

    it('keeps out someone who may only run the server, because the files hold its passwords', () => {
        expect(redirect(runGuard(true, 'control_game_server', 'reinstall_game_server'))).toBe(
            '/app/game-server',
        );
    });

    it('turns away someone who is signed out', () => {
        expect(redirect(runGuard(false, 'configure_game_server'))).toBe('/app/game-server');
    });
});
