import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GameServerService } from './game-server.service';

describe('GameServerService', () => {
    let service: GameServerService;
    let httpMock: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
        });
        service = TestBed.inject(GameServerService);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    it('reads the status', () => {
        service.getStatus().subscribe();
        expect(httpMock.expectOne('/api/game-server').request.method).toBe('GET');
    });

    it('sends a power signal in the body', () => {
        service.sendPowerSignal('restart').subscribe();
        const { request } = httpMock.expectOne('/api/game-server/power');
        expect(request.method).toBe('POST');
        expect(request.body).toEqual({ signal: 'restart' });
    });

    it('starts a reinstall', () => {
        service.reinstall().subscribe();
        expect(httpMock.expectOne('/api/game-server/reinstall').request.method).toBe('POST');
    });
});
