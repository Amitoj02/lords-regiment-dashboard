import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from '../services/auth.service';

/**
 * Route guard for the config editor and its history. Stricter than
 * `gameServerGuard`, which any game server capability passes: the files hold the
 * server's passwords and webhooks, so being allowed to restart it is not enough.
 */
export const configureGameServerGuard: CanActivateFn = (): boolean | UrlTree => {
    const auth = inject(AuthService);
    const router = inject(Router);

    if (auth.isAuthenticated() && auth.hasCapability('configure_game_server')) {
        return true;
    }
    return router.createUrlTree(['/app/game-server']);
};
