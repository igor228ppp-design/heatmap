import { Readable } from 'node:stream';

import {
    Logger,
    MessagePacketType,
    ParserConfiguration
} from '#root/index.js';

import { DeadlockParser } from '#citadel/index.js';

import { DemoErrorCode, DemoParseError } from './errors.js';
import { classifyDemoGame, readDemoFileHeader, validateSource2Header } from './header.js';
import { DeadlockMovementObserver } from './DeadlockMovementObserver.js';

const ENGINE_VENDOR = '@deademx/engine (citadel movement build)';

const DEFAULT_MAX_FILE_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAX_RECORDS = 150000;
const DEFAULT_STREAM_CHUNK_BYTES = 4 * 1024 * 1024;
const DEFAULT_FALLBACK_TICK_RATE = 32;

/**
 * Parses a raw Source 2 `.dem` replay with the Deadlock (Citadel) schema
 * registry and extracts per-player world positions, sampled roughly once per
 * second (every ~tickrate ticks).
 *
 * The function only ever returns real data decoded by the engine. When a
 * demo cannot be validated or yields no supported entities, a structured
 * {@link DemoParseError} is thrown — never synthetic data.
 *
 * @public
 * @param {Buffer|Uint8Array} input complete demo file contents
 * @param {Object} [options]
 * @param {number} [options.maxFileBytes] hard size cap, default 512 MiB
 * @param {number} [options.maxRecords] record cap (safety downsample), default 150000
 * @param {number|null} [options.sampleIntervalTicks] override sampling stride
 * @returns {Promise<DeadlockMovementResult>}
 */
async function parseDeadlockMovement(input, options = {}) {
    const startedAt = Date.now();
    const logs = [];
    const warnings = [];

    const log = line => logs.push(line);

    const buffer = toUint8Array(input);

    const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;

    log(`[engine] ${ENGINE_VENDOR}`);
    log(`[engine] received ${buffer.length} bytes (${(buffer.length / 1024 / 1024).toFixed(1)} MiB)`);

    if (buffer.length === 0) {
        throw new DemoParseError(
            DemoErrorCode.EMPTY_FILE,
            'The file is empty — nothing to parse.',
            [ 'Received 0 bytes. Upload the original .dem replay file written by the game.' ],
            logs
        );
    }

    if (buffer.length > maxFileBytes) {
        throw new DemoParseError(
            DemoErrorCode.FILE_TOO_LARGE,
            `The file is too large (${(buffer.length / 1024 / 1024).toFixed(0)} MiB). Maximum supported size is ${Math.round(maxFileBytes / 1024 / 1024)} MiB.`,
            [ `Size cap: ${maxFileBytes} bytes; received: ${buffer.length} bytes.` ],
            logs
        );
    }

    // 1. Container-level validation (magic + prefix). Fast, no allocation.
    validateSource2Header(buffer, logs);

    // 2. First-frame validation + CDemoFileHeader decode. Catches corrupt or
    //    truncated files before the streaming pipeline starts.
    const fileHeader = readDemoFileHeader(buffer, logs);

    // 3. Game gate: reject demos that provably belong to another game.
    const classification = classifyDemoGame(fileHeader);

    log(`[engine] game classification: ${classification.verdict} (${classification.reason})`);

    if (classification.verdict === 'foreign') {
        throw new DemoParseError(
            DemoErrorCode.NOT_DEADLOCK_DEMO,
            'This demo is not a Deadlock match.',
            [
                classification.reason,
                headerSummary(fileHeader),
                'Only Deadlock (Citadel) replays are supported. Player movement heatmaps are built from CCitadelPlayerPawn entities, which this demo does not contain.'
            ],
            logs
        );
    }

    if (classification.verdict === 'unknown') {
        warnings.push('Could not positively identify the game from the demo header — proceeding and verifying entities instead.');
    }

    // 4. Stream-parse with the focused message set: entity packets (+ the
    //    engine's critical bootstrap packets: server info, string tables).
    const parser = new DeadlockParser(
        new ParserConfiguration({
            messagePacketTypes: [ MessagePacketType.SVC_PACKET_ENTITIES ]
        }),
        new Logger(createLogSink(log))
    );

    const observer = new DeadlockMovementObserver(parser, {
        sampleIntervalTicks: options.sampleIntervalTicks ?? null,
        logger: log
    });

    try {
        log('[engine] streaming demo through parser (entity packets only)…');

        await parser.parse(Readable.from(chunkBytes(buffer, DEFAULT_STREAM_CHUNK_BYTES)));
    } catch (error) {
        throw new DemoParseError(
            DemoErrorCode.CORRUPTED_DEMO,
            'The demo could not be parsed — the stream is corrupted or truncated.',
            [
                error instanceof Error ? `Engine: ${error.message}` : String(error),
                `Bytes consumed before failure: unknown (streamed ${buffer.length} bytes).`,
                'If this is an official replay downloaded from the game, the download may be incomplete.'
            ],
            logs
        );
    } finally {
        try {
            await parser.dispose();
        } catch (disposeError) {
            warnings.push(`Parser dispose failed: ${disposeError instanceof Error ? disposeError.message : String(disposeError)}`);
        }
    }

    log(`[engine] parse finished: ${observer.counts.entityEvents} entity mutation events, ${observer.allClassNames.size} entity classes observed`);

    // 5. Post-parse entity verification (game re-classification for
    //    ambiguous headers + mandatory pawn presence).
    if (classification.verdict !== 'deadlock' && observer.citadelClassNames.size === 0) {
        throw new DemoParseError(
            DemoErrorCode.NOT_DEADLOCK_DEMO,
            'This demo does not appear to be a Deadlock match — no Citadel entities were found.',
            [
                classification.reason,
                headerSummary(fileHeader),
                `Entity classes observed in stream: ${observer.allClassNames.size}. None contain the "Citadel" prefix used by Deadlock.`
            ],
            logs
        );
    }

    if (observer.pawnCount === 0) {
        throw new DemoParseError(
            DemoErrorCode.NO_PLAYER_PAWNS,
            'Demo header validated, but no supported Deadlock player position entities were found.',
            [
                `Looked for: CCitadelPlayerPawn (primary), C_BasePlayerPawn and any class containing "Citadel" + "Pawn".`,
                `Citadel classes observed: ${observer.citadelClassNames.size > 0 ? [ ...observer.citadelClassNames ].sort().slice(0, 40).join(', ') : 'none'}.`,
                `Entity classes observed in total: ${observer.allClassNames.size}. Entity mutation events: ${observer.counts.entityEvents}.`,
                headerSummary(fileHeader)
            ],
            logs
        );
    }

    const demo = parser.getDemo();

    const { tickInterval, tickRate } = resolveTiming(demo, observer);

    if (tickRate === DEFAULT_FALLBACK_TICK_RATE) {
        warnings.push(`Could not read the server tick rate from the demo; assuming ${DEFAULT_FALLBACK_TICK_RATE} ticks/second for the time axis.`);
    }

    // 6. Emit compact public records: { t, playerId, playerName, hero, team, x, y, z }.
    let records = observer.records.map(record => ({
        t: round2(record.tick * tickInterval),
        tick: record.tick,
        playerId: record.playerId,
        playerName: record.playerName,
        hero: record.hero,
        team: record.team,
        x: record.x,
        y: record.y,
        z: record.z
    }));

    const entityRecordCount = records.length;

    if (records.length > DEFAULT_MAX_RECORDS || (options.maxRecords && records.length > options.maxRecords)) {
        const cap = Math.min(options.maxRecords ?? DEFAULT_MAX_RECORDS, DEFAULT_MAX_RECORDS);

        records = downsampleRecords(records, cap, log);

        warnings.push(`Position data exceeded the safety cap and was downsampled from ${entityRecordCount} to ${records.length} records.`);
    }

    log(`[engine] sampled ${entityRecordCount} position records across ${observer.getTimeline().sampledTicks} sample ticks`);

    if (records.length === 0) {
        throw new DemoParseError(
            DemoErrorCode.NO_POSITIONS,
            'The demo parsed successfully, but produced 0 position records.',
            [
                `Supported player pawns found: ${observer.pawnCount} (creates: ${observer.counts.pawnCreates}).`,
                `Pawns without a recognizable origin field: ${observer.counts.noOriginField ?? 0}; origin read errors: ${observer.counts.originErrors ?? 0}; samples skipped for invalid origin: ${observer.counts.skippedInvalidOrigin}; skipped spectators: ${observer.counts.skippedSpectator}; samples from pawns without a linked player controller: ${observer.counts.skippedUnlinked ?? 0}.`,
                'None of the supported player pawns exposed a decodable origin field (m_vecAbsOrigin / m_vecOrigin). The demo may be from a version with an incompatible entity schema.',
                headerSummary(fileHeader)
            ],
            logs
        );
    }

    if (observer.counts.skippedSpectator > 0) {
        warnings.push(`Ignored ${observer.counts.skippedSpectator} position sample(s) belonging to spectators.`);
    }

    if ((observer.counts.skippedUnlinked ?? 0) > 0) {
        warnings.push(`Skipped ${observer.counts.skippedUnlinked} sample(s) from pawn entities with no linked player controller (spectator shells or dummies).`);
    }

    const players = observer.buildPlayers();

    const timeline = observer.getTimeline();

    const playbackSeconds = resolvePlaybackSeconds(observer, tickInterval);

    const meta = {
        mapName: stringOrNull(fileHeader.mapName),
        serverName: stringOrNull(fileHeader.serverName),
        game: stringOrNull(fileHeader.game),
        gameDirectory: stringOrNull(fileHeader.gameDirectory),
        buildNum: fileHeader.buildNum ?? null,

        durationSeconds: round2(playbackSeconds),
        tickRate: round2(tickRate),
        ticks: {
            first: timeline.firstServerTick,
            last: timeline.lastServerTick
        },
        sampledTicks: timeline.sampledTicks,
        sampleIntervalTicks: observer.effectiveSampleIntervalTicks,

        positionsParsed: records.length,
        playersTracked: players.length,
        pawnsFound: observer.pawnCount,
        controllersFound: observer.counts.controllerCreates,

        worldBounds: observer.worldBounds,

        fileBytes: buffer.length,
        parseMs: Date.now() - startedAt,
        engine: ENGINE_VENDOR
    };

    log(`[engine] done in ${meta.parseMs} ms: ${records.length} records, ${players.length} players, duration ${meta.durationSeconds}s @ ${meta.tickRate} tps`);

    return {
        meta,
        players: players.map(player => ({
            playerId: player.playerId,
            accountId: player.accountId,
            playerName: player.playerName,
            hero: player.hero,
            team: player.team,
            recordCount: player.recordCount,
            firstSeen: player.firstSeen === null ? null : round2(player.firstSeen * tickInterval),
            lastSeen: player.lastSeen === null ? null : round2(player.lastSeen * tickInterval)
        })),
        records,
        warnings,
        logs
    };
}

/**
 * The exact structured error raised when the header validates but no
 * supported player position entities exist in the demo.
 *
 * @public
 */
function createNoPlayerPawnsError(logs = []) {
    return new DemoParseError(
        DemoErrorCode.NO_PLAYER_PAWNS,
        'Demo header validated, but no supported Deadlock player position entities were found.',
        [],
        logs
    );
}

/**
 * @protected
 */
function resolveTiming(demo, observer) {
    const serverTickRate = demo.server !== null ? demo.server.tickRate : null;

    if (typeof serverTickRate === 'number' && Number.isFinite(serverTickRate) && serverTickRate > 0) {
        return { tickInterval: 1 / serverTickRate, tickRate: serverTickRate };
    }

    const fileInfo = observer.fileInfoPacket;

    if (fileInfo && typeof fileInfo.playbackTicks === 'number' && typeof fileInfo.playbackTime === 'number' && fileInfo.playbackTime > 0) {
        const rate = fileInfo.playbackTicks / fileInfo.playbackTime;

        return { tickInterval: 1 / rate, tickRate: rate };
    }

    return { tickInterval: 1 / DEFAULT_FALLBACK_TICK_RATE, tickRate: DEFAULT_FALLBACK_TICK_RATE };
}

/**
 * @protected
 */
function resolvePlaybackSeconds(observer, tickInterval) {
    const fileInfo = observer.fileInfoPacket;

    if (fileInfo && typeof fileInfo.playbackTime === 'number' && fileInfo.playbackTime > 0) {
        return fileInfo.playbackTime;
    }

    const timeline = observer.getTimeline();

    if (timeline.firstServerTick !== null && timeline.lastServerTick !== null && timeline.lastServerTick > timeline.firstServerTick) {
        return (timeline.lastServerTick - timeline.firstServerTick) * tickInterval;
    }

    return 0;
}

/**
 * Keeps the earliest samples per player at an even stride so the heatmap
 * stays representative while capping payload size.
 *
 * @protected
 */
function downsampleRecords(records, maxRecords, log) {
    const factor = records.length / maxRecords;
    const stride = Math.ceil(factor);

    const keepEvery = new Map();

    const result = [];

    for (const record of records) {
        const seen = keepEvery.get(record.playerId) ?? 0;

        if (seen % stride === 0) {
            result.push(record);
        }

        keepEvery.set(record.playerId, seen + 1);
    }

    log(`[engine] downsampled positions: stride ${stride} per player (${records.length} → ${result.length} records)`);

    return result;
}

/**
 * @protected
 */
function* chunkBytes(buffer, chunkSize) {
    for (let offset = 0; offset < buffer.length; offset += chunkSize) {
        yield buffer.subarray(offset, Math.min(offset + chunkSize, buffer.length));
    }
}

/**
 * @protected
 */
function toUint8Array(input) {
    if (input instanceof Uint8Array) {
        return input;
    }

    if (input instanceof ArrayBuffer) {
        return new Uint8Array(input);
    }

    if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }

    throw new TypeError('parseDeadlockMovement expects a Buffer or Uint8Array');
}

/**
 * @protected
 * @param {function(string): void} log
 */
function createLogSink(log) {
    const format = (level, args) => {
        // Trace/debug engine lines (string-table churn etc.) are far too
        // noisy for the diagnostics panel; keep info and above.
        if (level === 'trace' || level === 'debug') {
            return;
        }

        const line = args
            .map(arg => {
                if (typeof arg === 'string') {
                    return arg;
                }

                try {
                    return JSON.stringify(arg);
                } catch (error) {
                    return String(arg);
                }
            })
            .join(' ');

        if (line.trim().length > 0) {
            log(`[engine:${level}] ${line}`.slice(0, 500));
        }
    };

    return {
        trace: (...args) => format('trace', args),
        debug: (...args) => format('debug', args),
        info: (...args) => format('info', args),
        warn: (...args) => format('warn', args),
        error: (...args) => format('error', args)
    };
}

/**
 * @protected
 */
function headerSummary(header) {
    return `Header: game="${header.game ?? ''}" directory="${header.gameDirectory ?? ''}" map="${header.mapName ?? ''}" server="${header.serverName ?? ''}" stamp="${header.demoFileStamp ?? ''}" build=${header.buildNum ?? 'n/a'}`;
}

/**
 * @protected
 */
function round2(value) {
    return Math.round(value * 100) / 100;
}

/**
 * @protected
 */
function stringOrNull(value) {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * @typedef {Object} DeadlockMovementRecord
 * @property {number} t seconds since demo start
 * @property {number} tick server tick of the sample
 * @property {number} playerId stable identity (controller-backed)
 * @property {string} playerName
 * @property {number|null} hero hero identifier when decodable
 * @property {number} team team number (m_iTeamNum)
 * @property {number} x world X
 * @property {number} y world Y
 * @property {number} z world Z
 */

/**
 * @typedef {Object} DeadlockMovementResult
 * @property {Object} meta demo metadata (duration, tick rate, counts, bounds)
 * @property {Array<Object>} players tracked player identities
 * @property {Array<DeadlockMovementRecord>} records sampled position records
 * @property {Array<string>} warnings non-fatal observations
 * @property {Array<string>} logs captured engine log lines
 */

export { parseDeadlockMovement, createNoPlayerPawnsError };
