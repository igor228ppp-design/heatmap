/**
 * Public typings for the app-facing surface of @deademx/engine.
 * The engine itself is plain ESM JavaScript; these declarations cover the
 * Deadlock movement extraction API used by the web app.
 */

declare module '@deademx/engine' {
    export type DemoErrorCodeValue =
        | 'EMPTY_FILE'
        | 'FILE_TOO_LARGE'
        | 'WRONG_EXTENSION'
        | 'INVALID_HEADER'
        | 'NOT_DEADLOCK_DEMO'
        | 'CORRUPTED_DEMO'
        | 'NO_PLAYER_PAWNS'
        | 'NO_POSITIONS'
        | 'ENGINE_FAILURE';

    export const DemoErrorCode: {
        EMPTY_FILE: 'EMPTY_FILE';
        FILE_TOO_LARGE: 'FILE_TOO_LARGE';
        WRONG_EXTENSION: 'WRONG_EXTENSION';
        INVALID_HEADER: 'INVALID_HEADER';
        NOT_DEADLOCK_DEMO: 'NOT_DEADLOCK_DEMO';
        CORRUPTED_DEMO: 'CORRUPTED_DEMO';
        NO_PLAYER_PAWNS: 'NO_PLAYER_PAWNS';
        NO_POSITIONS: 'NO_POSITIONS';
        ENGINE_FAILURE: 'ENGINE_FAILURE';
    };

    export class DemoParseError extends Error {
        code: DemoErrorCodeValue;
        details: string[];
        logs: string[];
        toJSON(): { code: DemoErrorCodeValue; message: string; details: string[]; logs: string[] };
    }

    export interface DeadlockMovementRecord {
        /** seconds since demo start */
        t: number;
        /** server tick of the sample */
        tick: number;
        playerId: number;
        playerName: string;
        hero: number | null;
        team: number;
        x: number;
        y: number;
        z: number;
    }

    export interface DeadlockPlayerInfo {
        accountId: number | null;
        playerId: number;
        playerName: string;
        hero: number | null;
        team: number;
        recordCount: number;
        firstSeen: number | null;
        lastSeen: number | null;
    }

    export interface DeadlockDemoMeta {
        mapName: string | null;
        serverName: string | null;
        game: string | null;
        gameDirectory: string | null;
        buildNum: number | null;
        durationSeconds: number;
        tickRate: number;
        ticks: { first: number | null; last: number | null };
        sampledTicks: number;
        sampleIntervalTicks: number;
        positionsParsed: number;
        playersTracked: number;
        pawnsFound: number;
        controllersFound: number;
        worldBounds: { minX: number; maxX: number; minY: number; maxY: number } | null;
        fileBytes: number;
        parseMs: number;
        engine: string;
    }

    export interface DeadlockMovementResult {
        meta: DeadlockDemoMeta;
        players: DeadlockPlayerInfo[];
        records: DeadlockMovementRecord[];
        warnings: string[];
        logs: string[];
    }

    export interface ParseDeadlockMovementOptions {
        maxFileBytes?: number;
        maxRecords?: number;
        sampleIntervalTicks?: number | null;
    }

    export function parseDeadlockMovement(
        input: Uint8Array | ArrayBuffer,
        options?: ParseDeadlockMovementOptions
    ): Promise<DeadlockMovementResult>;

    export function createNoPlayerPawnsError(logs?: string[]): DemoParseError;

    export function validateSource2Header(buffer: Uint8Array, logs?: string[]): { prefixWordA: number; prefixWordB: number };

    export function isPlayerPawnClassName(className: string): boolean;
    export function isPlayerControllerClassName(className: string): boolean;
}
