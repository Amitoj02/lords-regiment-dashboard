import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { GameServerPowerSignal, GameServerStatus } from '../models/game-server.model';

/**
 * The regiment's Holdfast server (T-0318). Both actions answer with the status
 * that followed them, so the caller can show the effect without asking again.
 */
@Injectable({ providedIn: 'root' })
export class GameServerService {
    private readonly http = inject(HttpClient);
    private readonly base = `${environment.apiBaseUrl}/game-server`;

    getStatus(): Observable<GameServerStatus> {
        return this.http.get<GameServerStatus>(this.base);
    }

    sendPowerSignal(signal: GameServerPowerSignal): Observable<GameServerStatus> {
        return this.http.post<GameServerStatus>(`${this.base}/power`, { signal });
    }

    /** Stops the server and runs its installer again, which can delete or change its files. */
    reinstall(): Observable<GameServerStatus> {
        return this.http.post<GameServerStatus>(`${this.base}/reinstall`, {});
    }
}
