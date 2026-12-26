import { GameServerStatus } from '../../../core/models/game-server.model';
import { figuresOf, formatBytes, formatUptime } from './game-server-figures.util';

const GIB = 1024 ** 3;

describe('game server figures (T-0318)', () => {
    it('formats bytes the way the hosting panel does', () => {
        expect(formatBytes(0)).toBe('0 Bytes');
        expect(formatBytes(512)).toBe('512 Bytes');
        expect(formatBytes(1536)).toBe('1.5 KiB');
        expect(formatBytes(4 * GIB)).toBe('4 GiB');
        expect(formatBytes(2.527 * GIB)).toBe('2.53 GiB');
    });

    it('has a unit for anything a server could hold', () => {
        expect(formatBytes(5_000 * 1024 ** 4)).toBe('5000 TiB');
    });

    it('formats uptime to the second, and drops the seconds once there are days', () => {
        expect(formatUptime(0)).toBe('0h 0m 0s');
        expect(formatUptime(11_262_999)).toBe('3h 7m 42s');
        expect(formatUptime(86_399_000)).toBe('23h 59m 59s');
        expect(formatUptime(183_662_000)).toBe('2d 3h 1m');
    });

    it('shows a dash for what is unknown and tells "no limit" apart from a limit', () => {
        const status = {
            uptimeMs: null,
            cpuPercent: 12.345,
            cpuLimitPercent: null,
            memoryBytes: null,
            memoryLimitBytes: 4 * GIB,
            diskBytes: 0,
            diskLimitBytes: 20 * GIB,
            networkRxBytes: null,
            networkTxBytes: null,
            players: { online: 0, max: 150 },
        } as GameServerStatus;

        expect(figuresOf(status)).toEqual([
            { label: 'Players', value: '0', foot: 'of 150' },
            { label: 'Uptime', value: '—', foot: '' },
            { label: 'CPU', value: '12.35%', foot: 'no limit' },
            { label: 'Memory', value: '—', foot: 'of 4 GiB' },
            { label: 'Disk', value: '0 Bytes', foot: 'of 20 GiB' },
            { label: 'Network in', value: '—', foot: '' },
            { label: 'Network out', value: '—', foot: '' },
        ]);
    });

    it('claims no limit before the first status is there, but keeps the room for one', () => {
        const space = '\u00a0';
        expect(figuresOf({})).toEqual([
            { label: 'Players', value: '—', foot: space },
            { label: 'Uptime', value: '—', foot: '' },
            { label: 'CPU', value: '—', foot: space },
            { label: 'Memory', value: '—', foot: space },
            { label: 'Disk', value: '—', foot: space },
            { label: 'Network in', value: '—', foot: '' },
            { label: 'Network out', value: '—', foot: '' },
        ]);
    });

    it('does not know the players of a server that is off, or from an older API', () => {
        const unknown = { label: 'Players', value: '—', foot: '\u00a0' };
        expect(figuresOf({ players: null })[0]).toEqual(unknown);
        expect(figuresOf({ uptimeMs: 1 })[0]).toEqual(unknown);
    });
});
