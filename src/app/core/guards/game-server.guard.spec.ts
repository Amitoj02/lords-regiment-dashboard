import { TestBed } from '@angular/core/testing';
import {
    ActivatedRouteSnapshot,
    provideRouter,
    Router,
    RouterStateSnapshot,
} from '@angular/router';
import { gameServerGuard } from './game-server.guard';
import { isStaff } from './staff.guard';
import { GAME_SERVER_CAPABILITIES } from '../models/game-server.model';
import { AuthService } from '../services/auth.service';

function holding(...capabilities: string[]): AuthService {
    return {
        isAuthenticated: () => true,
        hasCapability: (c: string) => capabilities.includes(c),
    } as AuthService;
}

function runGuard(auth: AuthService) {
    TestBed.configureTestingModule({
        providers: [{ provide: AuthService, useValue: auth }, provideRouter([])],
    });
    return TestBed.runInInjectionContext(() =>
        gameServerGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
}

function redirect(result: unknown): string {
    return TestBed.inject(Router).serializeUrl(result as ReturnType<Router['createUrlTree']>);
}

describe('gameServerGuard (T-0318)', () => {
    for (const capability of GAME_SERVER_CAPABILITIES) {
        it(`lets in someone whose only capability is ${capability}`, () => {
            expect(runGuard(holding(capability))).toBe(true);
        });

        it(`counts ${capability} as staff, or /app would turn them away first`, () => {
            expect(isStaff(holding(capability))).toBe(true);
        });
    }

    it('sends staff without any of them to the overview', () => {
        expect(redirect(runGuard(holding('manage_events', 'manage_settings')))).toBe(
            '/app/overview',
        );
    });

    it('turns away someone who is signed out', () => {
        const signedOut = { ...holding(...GAME_SERVER_CAPABILITIES), isAuthenticated: () => false };
        expect(redirect(runGuard(signedOut as AuthService))).toBe('/app/overview');
    });
});
