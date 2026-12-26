import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    HostListener,
    OnInit,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, catchError, of, switchMap, timer } from 'rxjs';
import { GameServerPlayers } from '../../../core/models/game-server.model';
import { PublicGameServerService } from '../../../core/services/public-game-server.service';

/** Often enough to call it "now". */
const POLL_MS = 30_000;

/**
 * How many players are on the regiment's game server right now (T-0321), for every
 * visitor. It shows nothing at all while that is not known: a server that is off, one
 * that publishes no numbers, and an older API all look like that.
 */
@Component({
    selector: 'hf-players-online',
    templateUrl: './players-online.component.html',
    styleUrls: ['./players-online.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class PlayersOnlineComponent implements OnInit {
    players: GameServerPlayers | null = null;

    private polling?: Subscription;

    private readonly gameServer = inject(PublicGameServerService);
    private readonly destroyRef = inject(DestroyRef);

    ngOnInit(): void {
        this.poll();
    }

    /** Nobody is looking at a hidden tab, so it asks for nothing and catches up on return. */
    @HostListener('document:visibilitychange')
    poll(): void {
        this.polling?.unsubscribe();
        if (document.hidden) return;
        this.polling = timer(0, POLL_MS)
            .pipe(
                switchMap(() => this.gameServer.getPlayers().pipe(catchError(() => of(null)))),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe((players) => (this.players = players));
    }
}
