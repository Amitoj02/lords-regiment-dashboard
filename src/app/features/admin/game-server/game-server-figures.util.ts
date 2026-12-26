import { GameServerStatus } from '../../../core/models/game-server.model';

/** One usage tile. */
export interface Figure {
    label: string;
    value: string;
    /** The limit the value counts towards, or empty when there is nothing to say. */
    foot: string;
}

const UNKNOWN = '—';
const NO_BREAK_SPACE = '\u00a0';
const BYTE_UNITS = ['Bytes', 'KiB', 'MiB', 'GiB', 'TiB'];

/**
 * The usage tiles. Units and rounding follow the hosting panel's own page, so
 * that someone comparing the two reads the same numbers. Before the first status
 * is there they are blank, and take as much room as later.
 */
export function figuresOf(status: Partial<GameServerStatus>): Figure[] {
    return [
        {
            label: 'Players',
            value: orUnknown(status.players?.online, String),
            foot: limitLabel(status.players?.max, String),
        },
        { label: 'Uptime', value: orUnknown(status.uptimeMs, formatUptime), foot: '' },
        {
            label: 'CPU',
            value: orUnknown(status.cpuPercent, (percent) => `${percent.toFixed(2)}%`),
            foot: limitLabel(status.cpuLimitPercent, (percent) => `${percent}%`),
        },
        {
            label: 'Memory',
            value: orUnknown(status.memoryBytes, formatBytes),
            foot: limitLabel(status.memoryLimitBytes, formatBytes),
        },
        {
            label: 'Disk',
            value: orUnknown(status.diskBytes, formatBytes),
            foot: limitLabel(status.diskLimitBytes, formatBytes),
        },
        { label: 'Network in', value: orUnknown(status.networkRxBytes, formatBytes), foot: '' },
        { label: 'Network out', value: orUnknown(status.networkTxBytes, formatBytes), foot: '' },
    ];
}

/** 1536 → "1.5 KiB". */
export function formatBytes(bytes: number): string {
    if (bytes < 1) return '0 Bytes';
    const step = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1);
    return `${Number((bytes / 1024 ** step).toFixed(2))} ${BYTE_UNITS[step]}`;
}

/** "3h 7m 42s", or "2d 3h 7m" once there are days to count. */
export function formatUptime(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    const days = Math.floor(seconds / 86_400);
    const hours = Math.floor(seconds / 3600) % 24;
    const minutes = Math.floor(seconds / 60) % 60;
    return days > 0 ? `${days}d ${hours}h ${minutes}m` : `${hours}h ${minutes}m ${seconds % 60}s`;
}

function orUnknown(value: number | null | undefined, format: (value: number) => string): string {
    return typeof value === 'number' ? format(value) : UNKNOWN;
}

function limitLabel(limit: number | null | undefined, format: (value: number) => string): string {
    if (limit === undefined) return NO_BREAK_SPACE;
    return limit === null ? 'no limit' : `of ${format(limit)}`;
}
