import { dateAndTime, dayOf, whenOf } from './config-dates.util';

describe('config dates', () => {
    const local = (year: number, month: number, day: number, hour = 0, minute = 0) =>
        new Date(year, month - 1, day, hour, minute).toISOString();

    beforeEach(() => {
        jasmine.clock().install();
        jasmine.clock().mockDate(new Date(2026, 0, 1, 19, 0));
    });
    afterEach(() => jasmine.clock().uninstall());

    it('say today and yesterday by the calendar, also across a new year', () => {
        expect(whenOf(local(2026, 1, 1, 0, 5))).toBe('at 00:05');
        expect(whenOf(local(2025, 12, 31, 21, 5))).toBe('yesterday 21:05');
        expect(dayOf(local(2026, 1, 1))).toBe('today');
        expect(dayOf(local(2025, 12, 31))).toBe('yesterday');
    });

    it('name the day otherwise, and the year only when it is another one', () => {
        expect(whenOf(local(2025, 12, 22, 21, 5))).toBe('on 22 December 2025, 21:05');
        jasmine.clock().mockDate(new Date(2025, 11, 30));
        expect(whenOf(local(2025, 12, 22, 21, 5))).toBe('on 22 December, 21:05');
    });

    it('give the date of today as well in a list of times', () => {
        expect(dateAndTime(local(2026, 1, 1, 8, 5))).toBe('1 January, 08:05');
        expect(dateAndTime(local(2025, 12, 31, 21, 5))).toBe('31 December 2025, 21:05');
    });
});
