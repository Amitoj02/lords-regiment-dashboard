import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { SharedModule } from '../../shared.module';

@Component({
    template: `
        <div style="height: 700px">
            <hf-app-shell [fill]="fill"><div class="content" style="flex: 1"></div></hf-app-shell>
        </div>
    `,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
class HostComponent {
    fill = false;
}

/** With the real styles, because the gutters that `fill` removes come from the global ones. */
describe('AppShellComponent', () => {
    let fixture: ComponentFixture<HostComponent>;

    function open(fill: boolean): void {
        TestBed.configureTestingModule({
            declarations: [HostComponent],
            imports: [SharedModule],
            providers: [
                provideRouter([]),
                {
                    provide: AuthService,
                    useValue: {
                        currentUser: signal(null),
                        isAdmin: () => false,
                        myProfilePath: () => '/roster',
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(HostComponent);
        fixture.componentInstance.fill = fill;
        fixture.detectChanges();
    }

    function box(selector: string): DOMRect {
        const element = (fixture.nativeElement as HTMLElement).querySelector(selector);
        return element!.getBoundingClientRect();
    }

    it('keeps the gutters and the legal links of an ordinary page', () => {
        open(false);
        expect(box('.content').width).toBeLessThan(box('.appmain').width);
        expect(box('footer').height).toBeGreaterThan(0);
    });

    it('gives a page that fills it everything between the top bar and the bottom bar', () => {
        open(true);
        expect(box('.content').width).toBe(box('.appmain').width);
        expect(box('.content').top).toBe(box('.topbar').bottom);
        // The bottom bar only has a height on narrow windows, so this holds on every width.
        expect(box('.content').height).toBe(
            box('.appmain').height - box('.topbar').height - box('hf-bottom-nav').height,
        );
        expect(fixture.nativeElement.querySelector('footer.appshell-footer')).toBeNull();
    });
});
