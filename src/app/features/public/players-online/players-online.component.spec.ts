import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { GameServerPlayers } from '../../../core/models/game-server.model';
import { PublicGameServerService } from '../../../core/services/public-game-server.service';
import { PlayersOnlineComponent } from './players-online.component';

describe('PlayersOnlineComponent (T-0321)', () => {
    let fixture: ComponentFixture<PlayersOnlineComponent>;
    let answer: () => Observable<GameServerPlayers | null>;
    let getPlayers: jasmine.Spy;
    let hidden: boolean;

    beforeEach(() => {
        hidden = false;
        spyOnProperty(document, 'hidden').and.callFake(() => hidden);
        answer = () => of({ online: 12, max: 150 });
        getPlayers = jasmine.createSpy('getPlayers').and.callFake(() => answer());
        TestBed.configureTestingModule({
            declarations: [PlayersOnlineComponent],
            providers: [{ provide: PublicGameServerService, useValue: { getPlayers } }],
        });
        fixture = TestBed.createComponent(PlayersOnlineComponent);
    });

    afterEach(() => fixture.destroy());

    /** What a visitor reads, or null when there is nothing there. */
    function shown(): string | null {
        fixture.detectChanges();
        const line = (fixture.nativeElement as HTMLElement).querySelector('.players-online');
        return line?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    }

    const isLit = () => !!(fixture.nativeElement as HTMLElement).querySelector('.players-dot--on');

    const comeBack = (visible: boolean) => {
        hidden = !visible;
        document.dispatchEvent(new Event('visibilitychange'));
        tick(0);
    };

    it('says how many are on, and follows them', fakeAsync(() => {
        fixture.detectChanges();
        tick(0);
        expect(shown()).toBe('Our server: 12 of 150 players online');
        expect(isLit()).toBeTrue();

        answer = () => of({ online: 13, max: 150 });
        tick(30_000);
        expect(shown()).toBe('Our server: 13 of 150 players online');
        fixture.destroy();
    }));

    it('says that a server is empty, which is not the same as unknown', fakeAsync(() => {
        answer = () => of({ online: 0, max: 150 });
        fixture.detectChanges();
        tick(0);
        expect(shown()).toBe('Our server: 0 of 150 players online');
        expect(isLit()).toBeFalse();
        fixture.destroy();
    }));

    it('shows nothing while nobody knows, and is back when somebody does', fakeAsync(() => {
        answer = () => of(null);
        fixture.detectChanges();
        tick(0);
        expect(shown()).toBeNull();

        answer = () => throwError(() => new Error('an older API answers with 404'));
        tick(30_000);
        expect(shown()).toBeNull();

        answer = () => of({ online: 1, max: 150 });
        tick(30_000);
        expect(shown()).toBe('Our server: 1 of 150 players online');
        fixture.destroy();
    }));

    it('asks for nothing in a hidden tab, and right away when it is looked at again', fakeAsync(() => {
        fixture.detectChanges();
        tick(0);
        expect(getPlayers).toHaveBeenCalledTimes(1);

        comeBack(false);
        tick(300_000);
        expect(getPlayers).toHaveBeenCalledTimes(1);

        comeBack(true);
        expect(getPlayers).toHaveBeenCalledTimes(2);
        fixture.destroy();
    }));

    it('stops asking when the visitor leaves the page', fakeAsync(() => {
        fixture.detectChanges();
        tick(0);
        fixture.destroy();
        tick(300_000);
        expect(getPlayers).toHaveBeenCalledTimes(1);
    }));
});
