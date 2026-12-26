import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { GameServerPlayers } from '../models/game-server.model';

/**
 * What anybody who is signed in may know about the game server (T-0321). Guests get a 401
 * (T-0322), so don't ask for them. Apart from `GameServerService`, so that the staff's
 * controls stay out of the public pages' code.
 */
@Injectable({ providedIn: 'root' })
export class PlayersOnlineService {
    private readonly http = inject(HttpClient);

    /** Null when nobody knows, which includes a server that is off. */
    getPlayers(): Observable<GameServerPlayers | null> {
        return this.http
            .get<{ players: GameServerPlayers | null }>(
                `${environment.apiBaseUrl}/game-server/players`,
            )
            .pipe(map(({ players }) => players));
    }
}
