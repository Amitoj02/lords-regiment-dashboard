import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { keepFocus } from './keep-focus';

describe('keepFocus', () => {
    let area: HTMLElement;
    let button: HTMLButtonElement;
    let heading: HTMLElement;

    /** A page that is scrolled down to a button, with the heading out of sight. */
    beforeEach(() => {
        area = document.createElement('div');
        area.style.cssText = 'height: 100px; overflow: auto';
        area.innerHTML =
            '<h2 tabindex="-1">Files</h2><p style="height: 900px"></p><button>Edit</button>';
        heading = area.querySelector('h2')!;
        button = area.querySelector('button')!;
        document.body.append(area);
        area.scrollTop = area.scrollHeight;
    });

    afterEach(() => area.remove());

    function keep(options?: FocusOptions): void {
        keepFocus(area, () => heading, TestBed.inject(Injector), options);
    }

    it('gives the focus a new place when the button that had it is gone', () => {
        button.focus();
        keep();
        button.remove();
        expect(document.activeElement).toBe(document.body);
        TestBed.tick();
        expect(document.activeElement).toBe(heading);
        expect(area.scrollTop).toBe(0);
    });

    it('scrolls nobody to the new place after a change that they did not ask for', () => {
        button.focus();
        keep({ preventScroll: true });
        button.remove();
        const { scrollTop } = area;
        TestBed.tick();
        expect(document.activeElement).toBe(heading);
        expect(area.scrollTop).toBe(scrollTop);
        expect(scrollTop).toBeGreaterThan(0);
    });

    it('goes to the new place when the button is still there but can’t have the focus', () => {
        button.focus();
        keep();
        button.hidden = true;
        button.blur();
        TestBed.tick();
        expect(document.activeElement).toBe(heading);
    });

    it('leaves the focus on a button that stays', () => {
        button.focus();
        keep();
        TestBed.tick();
        expect(document.activeElement).toBe(button);
    });

    it('gives it back to a button that moved, and leaves the page where it is', () => {
        button.focus();
        keep();
        heading.after(button);
        expect(document.activeElement).toBe(document.body);
        const { scrollTop } = area;
        TestBed.tick();
        expect(document.activeElement).toBe(button);
        expect(area.scrollTop).toBe(scrollTop);
        expect(scrollTop).toBeGreaterThan(0);
    });

    it('takes nothing from somebody who was elsewhere on the page', () => {
        keep();
        TestBed.tick();
        expect(document.activeElement).toBe(document.body);
    });
});
