import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PublicGameServerService } from './public-game-server.service';

describe('PublicGameServerService', () => {
    it('reads the number of players where every visitor may ask for it', () => {
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
        });
        const service = TestBed.inject(PublicGameServerService);
        const httpMock = TestBed.inject(HttpTestingController);
        const seen: unknown[] = [];
        service.getPlayers().subscribe((players) => seen.push(players));
        service.getPlayers().subscribe((players) => seen.push(players));

        const [known, unknown] = httpMock.match('/api/public/game-server');
        known.flush({ players: { online: 12, max: 150 } });
        unknown.flush({ players: null });
        expect(seen).toEqual([{ online: 12, max: 150 }, null]);
        httpMock.verify();
    });
});
