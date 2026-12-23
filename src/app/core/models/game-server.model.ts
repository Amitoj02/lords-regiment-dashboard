/**
 * The regiment's Holdfast server, as `GET /api/game-server` describes it (T-0318).
 * Mirrors GameServerStatusDto in lords-dashboard-backend.
 */

/**
 * The capabilities that open the Game Server page. Any one of them is enough,
 * which is the rule the API applies too.
 *
 * ⚠️ Keep this file free of imports. `staff.guard` spreads this list into its own
 * while the modules are still loading, and it and `AuthService` import each other.
 * From inside that cycle the list could be read before it exists.
 */
export const GAME_SERVER_CAPABILITIES = [
    'control_game_server',
    'reinstall_game_server',
    'configure_game_server',
] as const;

/** Whether the server can be seen from here at all. */
export type GameServerAvailability = 'available' | 'not_configured' | 'unavailable';

/** Anything but `ready` means something other than the game has hold of the server. */
export type GameServerCondition =
    | 'ready'
    | 'installing'
    | 'install_failed'
    | 'reinstall_failed'
    | 'suspended'
    | 'maintenance'
    | 'transferring'
    | 'restoring_backup';

export type GameServerState = 'offline' | 'starting' | 'running' | 'stopping';

export type GameServerPowerSignal = 'start' | 'stop' | 'restart' | 'kill';

export interface GameServerStatus {
    availability: GameServerAvailability;
    /** Why the server cannot be seen, worded for the reader. Null when it can. */
    problem: string | null;

    name: string | null;
    address: string | null;
    condition: GameServerCondition | null;
    /** Null while there is no game process to describe, e.g. during an install. */
    state: GameServerState | null;
    /** False when `state` may be some 20 seconds behind. */
    live: boolean;

    /**
     * What the server can take right now. The API decides, and refuses anything
     * else, so the page draws its buttons from this and never from `state`.
     */
    availableSignals: GameServerPowerSignal[];
    canReinstall: boolean;

    // Usage. A null figure is unknown; a null limit means there is none.
    uptimeMs: number | null;
    /** 100 per core. */
    cpuPercent: number | null;
    cpuLimitPercent: number | null;
    memoryBytes: number | null;
    memoryLimitBytes: number | null;
    diskBytes: number | null;
    diskLimitBytes: number | null;
    networkRxBytes: number | null;
    networkTxBytes: number | null;
}
