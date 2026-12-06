import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import {
    PUBLIC_MEMBERS_MAX_AGE_MS,
    PUBLIC_ROSTER_PAGE_SIZE,
    PublicMembersService,
} from './public-members.service';

const EMPTY_PAGE = {
    data: [],
    meta: { page: 1, limit: PUBLIC_ROSTER_PAGE_SIZE, total: 0, hasNext: false, hasPrev: false },
};

/**
 * T-0317. The API lets the browser keep every public members read for five
 * minutes. That is right for a visitor and wrong for the staff member who just
 * banned someone: going back to the roster served the copy cached before the
 * ban. After a write, reads skip the browser cache for one cache lifetime.
 */
describe('PublicMembersService — reading past the browser cache after a write (T-0317)', () => {
    let service: PublicMembersService;
    let httpMock: HttpTestingController;

    beforeEach(() => {
        jasmine.clock().install();
        jasmine.clock().mockDate(new Date('2026-12-06T12:00:00Z'));
        TestBed.configureTestingModule({
            providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
        });
        service = TestBed.inject(PublicMembersService);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => {
        httpMock.verify();
        jasmine.clock().uninstall();
    });

    /** The `Cache-Control` request header of the one roster read in flight. */
    function rosterCacheControl(): string | null {
        service.getRoster().subscribe();
        const req = httpMock.expectOne((r) => r.url === '/api/public/members');
        req.flush(EMPTY_PAGE);
        return req.request.headers.get('Cache-Control');
    }

    it('lets the browser cache answer while nothing has been written', () => {
        expect(rosterCacheControl()).toBeNull();
    });

    it('asks the server instead, once something was written', () => {
        service.markStale();
        expect(rosterCacheControl()).toBe('no-cache');
    });

    it('applies to profiles and their galleries too', () => {
        service.markStale();

        service.getProfile('@panda').subscribe();
        const profile = httpMock.expectOne('/api/public/members/%40panda');
        expect(profile.request.headers.get('Cache-Control')).toBe('no-cache');
        profile.flush({});

        service.getGallery('@panda').subscribe();
        const gallery = httpMock.expectOne((r) => r.url === '/api/public/members/%40panda/gallery');
        expect(gallery.request.headers.get('Cache-Control')).toBe('no-cache');
        gallery.flush({ data: [], meta: EMPTY_PAGE.meta });
    });

    it('lasts exactly one cache lifetime — anything cached after that postdates the write', () => {
        service.markStale();

        jasmine.clock().tick(PUBLIC_MEMBERS_MAX_AGE_MS - 1);
        expect(rosterCacheControl()).toBe('no-cache');

        jasmine.clock().tick(1);
        expect(rosterCacheControl()).toBeNull();
    });

    it('restarts the window on every write', () => {
        service.markStale();
        jasmine.clock().tick(PUBLIC_MEMBERS_MAX_AGE_MS - 1000);
        service.markStale();
        jasmine.clock().tick(2000);
        expect(rosterCacheControl()).toBe('no-cache');
    });

    it('still sends the paging and filters with the bypass', () => {
        service.markStale();
        service.getRoster({ page: 3, search: 'nolt', rankId: 'rank-sgt' }).subscribe();
        const req = httpMock.expectOne((r) => r.url === '/api/public/members');
        expect(req.request.params.get('page')).toBe('3');
        expect(req.request.params.get('limit')).toBe(String(PUBLIC_ROSTER_PAGE_SIZE));
        expect(req.request.params.get('search')).toBe('nolt');
        expect(req.request.params.get('rankId')).toBe('rank-sgt');
        req.flush(EMPTY_PAGE);
    });
});
