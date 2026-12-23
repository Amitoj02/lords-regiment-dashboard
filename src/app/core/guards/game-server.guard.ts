import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { GAME_SERVER_CAPABILITIES } from '../models/game-server.model';
import { AuthService } from '../services/auth.service';

/**
 * Route guard for `/app/game-server` (T-0318). Any one game server capability
 * gets in, and the page then shows only the controls that go with the ones held.
 * The sidebar entry reads the same list, so link and route cannot disagree.
 */
export const gameServerGuard: CanActivateFn = (): boolean | UrlTree => {
    const auth = inject(AuthService);
    const router = inject(Router);

    if (auth.isAuthenticated() && GAME_SERVER_CAPABILITIES.some((c) => auth.hasCapability(c))) {
        return true;
    }
    return router.createUrlTree(['/app/overview']);
};
