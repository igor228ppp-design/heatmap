import {
    DemoPacketType,
    DemoSource,
    EntityOperation,
    InterceptorStage,
    MessagePacketType
} from '#root/index.js';

/**
 * Deadlock-specific entity walking logic.
 *
 * Player pawns:   `CCitadelPlayerPawn` (primary). Fallbacks:
 * `C_BasePlayerPawn` and any class whose name contains both "Citadel" and
 * "Pawn".
 * Controllers:    `CCitadelPlayerController` (+ base fallbacks). Controllers
 * carry the persistent identity: player name (`m_iszPlayerName`), team
 * (`m_iTeamNum`) and hero identifier. Controllers and pawns are linked via
 * `m_hPawn` / `m_hController` entity handles, which keeps a stable playerId
 * even when the pawn entity is destroyed and re-created across respawns.
 *
 * Origin fields are probed in priority order (absolute origin first, since a
 * pawn's relative `m_vecOrigin` is zero when parented):
 *   m_pSceneNode.m_vecAbsOrigin, m_pSceneNode.m_vecOrigin, m_vecAbsOrigin,
 *   m_vecOrigin, CBodyComponent.m_vecOrigin,
 * followed by a full serializer scan for any path containing m_vecAbsOrigin /
 * m_vecOrigin.
 */

const PAWN_CLASS_NAMES_EXACT = new Set([
    'CCitadelPlayerPawn',
    'C_BasePlayerPawn'
]);

const CONTROLLER_CLASS_NAMES_EXACT = new Set([
    'CCitadelPlayerController',
    'CBasePlayerController',
    'C_BasePlayerController'
]);

const ORIGIN_VECTOR_FIELD_CANDIDATES = [
    'm_pSceneNode.m_vecAbsOrigin',
    'm_pSceneNode.m_vecOrigin',
    'CBodyComponent.m_pSceneNode.m_vecAbsOrigin',
    'CBodyComponent.m_pSceneNode.m_vecOrigin',
    'm_vecAbsOrigin',
    'm_vecOrigin',
    'CBodyComponent.m_vecOrigin'
];

/**
 * Deadlock flattens CNetworkOrigin[CellCoord]QuantizedVector into the scalar
 * component fields m_vecX / m_vecY / m_vecZ. Prefixes are tried in priority
 * order: the body component carries the world space scene node.
 */
const ORIGIN_COMPONENT_PREFIX_CANDIDATES = [
    'CBodyComponent.',
    'CBodyComponent.m_pSceneNode.',
    'm_pSceneNode.',
    ''
];

/**
 * CNetworkOriginCellCoordQuantizedVector composition (mirrors the reference
 * Deadlock SDK): absolute = (cell - CELL_CENTER) * CELL_WIDTH + component.
 */
const ORIGIN_CELL_WIDTH = 1 << 9;
const ORIGIN_CELL_CENTER = 32;

const TEAM_FIELD_NAME = 'm_iTeamNum';
const PAWN_CONTROLLER_FIELD = 'm_hController';
const CONTROLLER_PAWN_FIELD = 'm_hPawn';

const NAME_FIELD_CANDIDATES = [ 'm_iszPlayerName', 'm_szPlayerName', 'm_sPlayerName' ];
const SPECTATOR_FIELD_CANDIDATES = [ 'm_bIsSpectating', 'm_bIsSpectator', 'm_bIsCoach' ];

// Read identity without rounding a 64-bit Steam ID through a JS Number.
function controllerAccount(entity) {
    for (const field of ['m_steamID','m_ulSteamID','m_iSteamID','m_unAccountID','m_iAccountID','m_nAccountID']) {
        const raw = safeGetField(entity, field);
        if (typeof raw === 'number' && !Number.isSafeInteger(raw)) continue;
        if (!['bigint', 'number', 'string'].includes(typeof raw)) continue;
        const text = String(raw);
        if (!/^\d{1,17}$/.test(text)) continue;
        const id = BigInt(text) - (text.length === 17 ? 76561197960265728n : 0n);
        if (id > 0n && id <= 4294967295n) return Number(id);
    }
    return null;
}

const DEFAULT_SAMPLE_INTERVAL_TICKS = 32;
const MIN_SAMPLE_INTERVAL_TICKS = 32;
const MAX_SAMPLE_INTERVAL_TICKS = 64;

const MAX_SAFE_COORDINATE = 1e6;

/**
 * @public
 * @param {string} className
 * @returns {boolean}
 */
function isPlayerPawnClassName(className) {
    if (PAWN_CLASS_NAMES_EXACT.has(className)) {
        return true;
    }

    if (className.includes('Observer') || className.includes('Spectator')) {
        return false;
    }

    return className.includes('Citadel') && className.includes('Pawn');
}

/**
 * @public
 * @param {string} className
 * @returns {boolean}
 */
function isPlayerControllerClassName(className) {
    if (CONTROLLER_CLASS_NAMES_EXACT.has(className)) {
        return true;
    }

    return className.includes('Citadel') && className.includes('Player') && className.includes('Controller');
}

class DeadlockMovementObserver {
    /**
     * @constructor
     * @param {DeadlockParser} parser
     * @param {{ sampleIntervalTicks?: number|null, logger: function(string): void }} options
     */
    constructor(parser, options) {
        this._parser = parser;
        this._logger = options.logger;

        this._sampleIntervalTicks = options.sampleIntervalTicks ?? null;

        this._demoSourceIsReplay = true;

        this._headerPacket = null;
        this._fileInfoPacket = null;

        this._pawns = new Map();
        this._controllers = new Map();
        this._controllerByPawnIndex = new Map();

        this._originPathByClassName = new Map();
        this._heroFieldByClassName = new Map();

        this._counts = {
            pawnCreates: 0,
            controllerCreates: 0,
            entityEvents: 0,
            skippedInvalidOrigin: 0,
            skippedSpectator: 0
        };

        this._records = [];
        this._nextSampleTick = 0;

        this._serverTick = null;
        this._firstServerTick = null;
        this._lastServerTick = null;

        this._sampledTicks = 0;

        this._worldBounds = null;

        this._citadelClassNames = new Set();
        this._allClassNames = new Set();

        this._registerInterceptors();
    }

    /**
     * @public
     * @returns {Array<Object>}
     */
    get records() {
        return this._records;
    }

    /**
     * @public
     * @returns {{ minX: number, maxX: number, minY: number, maxY: number }|null}
     */
    get worldBounds() {
        return this._worldBounds;
    }

    /**
     * @public
     */
    get counts() {
        return this._counts;
    }

    /**
     * @public
     */
    get pawnCount() {
        return this._pawns.size;
    }

    /**
     * @public
     */
    get citadelClassNames() {
        return this._citadelClassNames;
    }

    /**
     * @public
     */
    get allClassNames() {
        return this._allClassNames;
    }

    /**
     * @public
     */
    get headerPacket() {
        return this._headerPacket;
    }

    /**
     * @public
     */
    get fileInfoPacket() {
        return this._fileInfoPacket;
    }

    /**
     * @public
     */
    get effectiveSampleIntervalTicks() {
        return this._sampleIntervalTicks ?? DEFAULT_SAMPLE_INTERVAL_TICKS;
    }

    /**
     * Builds the players table: one row per tracked identity, enriched with
     * controller metadata when a pawn↔controller link was established.
     *
     * @public
     * @returns {Array<{ playerId: number, playerName: string, hero: number|null, team: number, steam: number|null, recordCount: number, firstSeen: number|null, lastSeen: number|null }>}
     */
    buildPlayers() {
        const players = new Map();

        for (const record of this._records) {
            let player = players.get(record.playerId);

            if (player === undefined) {
                player = {
                    playerId: record.playerId,
                    accountId: null,
                    playerName: record.playerName,
                    hero: record.hero ?? null,
                    team: record.team,
                    recordCount: 0,
                    firstSeen: null,
                    lastSeen: null
                };

                players.set(record.playerId, player);
            }

            if (record.accountId != null) {
                if (player.accountId == null) player.accountId = record.accountId;
                else if (player.accountId !== record.accountId) player.accountId = -1;
            }
            player.recordCount += 1;

            if (record.playerName && record.playerName.length > 0) {
                player.playerName = record.playerName;
            }

            if (record.hero !== null && record.hero !== undefined) {
                player.hero = record.hero;
            }

            if (typeof record.team === 'number' && record.team > 0) {
                player.team = record.team;
            }

            player.firstSeen = player.firstSeen === null ? record.tick : Math.min(player.firstSeen, record.tick);
            player.lastSeen = player.lastSeen === null ? record.tick : Math.max(player.lastSeen, record.tick);
        }

        return [ ...players.values() ].sort((a, b) => a.playerId - b.playerId);
    }

    /**
     * @public
     * @returns {{ firstServerTick: number|null, lastServerTick: number|null, sampledTicks: number }}
     */
    getTimeline() {
        return {
            firstServerTick: this._firstServerTick,
            lastServerTick: this._lastServerTick,
            sampledTicks: this._sampledTicks
        };
    }

    /**
     * @protected
     */
    _registerInterceptors() {
        this._parser.registerPostInterceptor(InterceptorStage.DEMO_PACKET, demoPacket => this._onDemoPacket(demoPacket));
        this._parser.registerPostInterceptor(InterceptorStage.ENTITY_PACKET, (demoPacket, messagePacket, events) => this._onEntityPacket(demoPacket, messagePacket, events));
    }

    /**
     * @protected
     * @param {DemoPacket} demoPacket
     */
    _onDemoPacket(demoPacket) {
        if (demoPacket.type === DemoPacketType.DEM_FILE_HEADER && this._headerPacket === null) {
            this._headerPacket = demoPacket.data ?? null;
        } else if (demoPacket.type === DemoPacketType.DEM_FILE_INFO && this._fileInfoPacket === null) {
            this._fileInfoPacket = demoPacket.data ?? null;
        }

        const serverTick = extractServerTick(demoPacket);

        if (serverTick === null || serverTick < 0) {
            return;
        }

        this._serverTick = serverTick;

        this._firstServerTick = this._firstServerTick === null ? serverTick : Math.min(this._firstServerTick, serverTick);
        this._lastServerTick = this._lastServerTick === null ? serverTick : Math.max(this._lastServerTick, serverTick);

        if (this._sampleIntervalTicks === null) {
            const demo = this._parser.getDemo();
            const tickRate = demo.server !== null ? Math.round(demo.server.tickRate) : DEFAULT_SAMPLE_INTERVAL_TICKS;

            this._sampleIntervalTicks = Math.min(Math.max(tickRate, MIN_SAMPLE_INTERVAL_TICKS), MAX_SAMPLE_INTERVAL_TICKS);

            this._logger(`[observer] server tick rate: ${tickRate}; sampling every ${this._sampleIntervalTicks} tick(s) (~1 sample/second)`);
        }

        if (serverTick >= this._nextSampleTick) {
            this._snapshot(serverTick);

            this._sampledTicks += 1;

            this._nextSampleTick = serverTick + this._sampleIntervalTicks;
        }
    }

    /**
     * @protected
     * @param {DemoPacket} demoPacket
     * @param {MessagePacket} messagePacket
     * @param {Array<EntityMutationEvent>} events
     */
    _onEntityPacket(demoPacket, messagePacket, events) {
        for (let i = 0; i < events.length; i++) {
            const event = events[i];

            this._counts.entityEvents += 1;

            const entity = event.entity;
            const className = entity.class.name;

            if (className.includes('Citadel')) {
                this._citadelClassNames.add(className);
            }

            this._allClassNames.add(className);

            if (isPlayerPawnClassName(className)) {
                this._trackPawn(entity, event.operation);
            } else if (isPlayerControllerClassName(className)) {
                this._trackController(entity, event.operation);
            }
        }
    }

    /**
     * @protected
     * @param {Entity} entity
     * @param {EntityOperation} operation
     */
    _trackPawn(entity, operation) {
        if (operation === EntityOperation.CREATE) {
            this._counts.pawnCreates += 1;

            const pawn = {
                index: entity.index,
                entity,
                className: entity.class.name,
                // Fields are often not populated yet at CREATE time (they
                // arrive via baseline/UPDATE), so origin resolution is
                // deferred to the first snapshot.
                origin: null,
                originChecked: false,
                active: true,
                controllerIndex: null,
                firstSeenTick: this._serverTick,
                lastSeenTick: this._serverTick
            };

            this._pawns.set(entity.index, pawn);
        } else if (operation === EntityOperation.LEAVE || operation === EntityOperation.DELETE) {
            const pawn = this._pawns.get(entity.index);

            if (pawn !== undefined && pawn.entity === entity) {
                pawn.active = false;
                pawn.lastSeenTick = this._serverTick;
            }
        } else if (operation === EntityOperation.UPDATE) {
            const pawn = this._pawns.get(entity.index);

            if (pawn !== undefined && pawn.entity === entity) {
                pawn.lastSeenTick = this._serverTick;
            }
        }
    }

    /**
     * @protected
     * @param {Entity} entity
     * @param {EntityOperation} operation
     */
    _trackController(entity, operation) {
        if (operation === EntityOperation.CREATE) {
            this._counts.controllerCreates += 1;

            this._controllers.set(entity.index, { entity, heroFieldResolved: false, heroField: null });

            this._linkPawnFromController(entity);
        } else if (operation === EntityOperation.UPDATE) {
            this._linkPawnFromController(entity);
        } else if (operation === EntityOperation.LEAVE || operation === EntityOperation.DELETE) {
            this._controllers.delete(entity.index);

            for (const [ pawnIndex, controllerIndex ] of this._controllerByPawnIndex) {
                if (controllerIndex === entity.index) {
                    this._controllerByPawnIndex.delete(pawnIndex);
                }
            }
        }
    }

    /**
     * Reverse link: controllers carry `m_hPawn`, so refresh the
     * pawn-index → controller-index lookup whenever a controller mutates.
     *
     * @protected
     * @param {Entity} controllerEntity
     */
    _linkPawnFromController(controllerEntity) {
        const handle = safeGetField(controllerEntity, CONTROLLER_PAWN_FIELD);

        if (typeof handle !== 'number' || handle <= 0) {
            return;
        }

        const pawnEntity = safeGetEntityByHandle(this._parser.getDemo(), handle);

        if (pawnEntity !== null) {
            this._controllerByPawnIndex.set(pawnEntity.index, controllerEntity.index);
        }
    }

    /**
     * Probes the origin encoding on the given pawn entity. Produces an origin
     * descriptor — either a single vector field
     * (`m_vecAbsOrigin` / `m_vecOrigin`, per the Source 2 convention) or the
     * quantized component triplet (`m_vecX/Y/Z`) that Deadlock actually
     * networks. Result is cached per class name.
     *
     * @protected
     * @param {Entity} entity
     * @returns {{ kind: 'vector', path: string } | { kind: 'components', prefix: string } | null}
     */
    _resolveOriginPath(entity) {
        const className = entity.class.name;

        const cached = this._originPathByClassName.get(className);

        if (cached !== undefined) {
            return cached;
        }

        const remember = descriptor => {
            this._originPathByClassName.set(className, descriptor);

            return descriptor;
        };

        for (const candidate of ORIGIN_VECTOR_FIELD_CANDIDATES) {
            if (entity.hasField(candidate)) {
                this._logger(`[observer] ${className}: origin vector field = "${candidate}"`);

                return remember({ kind: 'vector', path: candidate });
            }
        }

        for (const prefix of ORIGIN_COMPONENT_PREFIX_CANDIDATES) {
            if (entity.hasField(prefix + 'm_vecX') && entity.hasField(prefix + 'm_vecY')) {
                this._logger(`[observer] ${className}: origin component fields = "${prefix}m_vecX/Y/Z"`);

                return remember({ kind: 'components', prefix });
            }
        }

        const names = [ ...entity.fieldNames() ];

        const vectorScanned = names.find(name => name.includes('m_vecAbsOrigin')) ?? names.find(name => name.includes('m_vecOrigin'));

        if (vectorScanned !== undefined) {
            this._logger(`[observer] ${className}: origin vector discovered by scan = "${vectorScanned}"`);

            return remember({ kind: 'vector', path: vectorScanned });
        }

        const componentPrefixes = new Set();

        for (const name of names) {
            const match = /(^|\.)m_vecX$/.exec(name);

            if (match !== null) {
                const prefix = name.slice(0, name.length - 'm_vecX'.length);

                if (names.includes(prefix + 'm_vecY')) {
                    componentPrefixes.add(prefix);
                }
            }
        }

        const preferred = [ ...componentPrefixes ].sort((a, b) => originPrefixScore(b) - originPrefixScore(a));

        if (preferred.length > 0) {
            this._logger(`[observer] ${className}: origin components discovered by scan = "${preferred[0]}m_vecX/Y/Z"`);

            return remember({ kind: 'components', prefix: preferred[0] });
        }

        return remember(null);
    }

    /**
     * Reads the current origin of a pawn using its resolved descriptor.
     *
     * @protected
     * @param {Object} pawn
     * @returns {{ x: number, y: number, z: number }|null}
     */
    _readPawnOrigin(pawn) {
        const origin = pawn.origin;

        if (origin === null) {
            return null;
        }

        if (origin.kind === 'vector') {
            return normalizeVector(pawn.entity.getField(origin.path));
        }

        const x = readFloat(pawn.entity.getField(origin.prefix + 'm_vecX'));
        const y = readFloat(pawn.entity.getField(origin.prefix + 'm_vecY'));

        if (x === null || y === null) {
            return null;
        }

        const z = readFloat(pawn.entity.getField(origin.prefix + 'm_vecZ')) ?? 0;

        // Compose the CNetworkOriginCellCoordQuantizedVector absolute world
        // position when the cell indices are networked alongside.
        const cellX = readInteger(pawn.entity.getField(origin.prefix + 'm_cellX'));
        const cellY = readInteger(pawn.entity.getField(origin.prefix + 'm_cellY'));

        if (cellX === null || cellY === null) {
            return { x, y, z };
        }

        const cellZ = readInteger(pawn.entity.getField(origin.prefix + 'm_cellZ')) ?? ORIGIN_CELL_CENTER;

        return {
            x: (cellX - ORIGIN_CELL_CENTER) * ORIGIN_CELL_WIDTH + x,
            y: (cellY - ORIGIN_CELL_CENTER) * ORIGIN_CELL_WIDTH + y,
            z: (cellZ - ORIGIN_CELL_CENTER) * ORIGIN_CELL_WIDTH + z
        };
    }

    /**
     * @protected
     * @param {Entity} controllerEntity
     * @param {Object} controllerState
     * @returns {number|null}
     */
    _resolveHeroField(controllerEntity, controllerState) {
        if (controllerState.heroFieldResolved) {
            return controllerState.heroField;
        }

        controllerState.heroFieldResolved = true;
        controllerState.heroField = null;

        const loggedClasses = this._heroFieldLoggedClasses ?? new Set();

        this._heroFieldLoggedClasses = loggedClasses;

        for (const name of controllerEntity.fieldNames()) {
            const lower = name.toLowerCase();

            if (lower.includes('hero') && (lower.endsWith('id') || lower.includes('heroid') || lower.includes('hero_id'))) {
                controllerState.heroField = name;

                if (!loggedClasses.has(controllerEntity.class.name)) {
                    loggedClasses.add(controllerEntity.class.name);

                    this._logger(`[observer] ${controllerEntity.class.name}: hero identifier field = "${name}"`);
                }

                break;
            }
        }

        return controllerState.heroField;
    }

    /**
     * @protected
     * @param {number} serverTick
     */
    _snapshot(serverTick) {
        const demo = this._parser.getDemo();

        for (const pawn of this._pawns.values()) {
            if (!pawn.active) {
                continue;
            }

            if (!pawn.originChecked) {
                pawn.originChecked = true;
                pawn.origin = this._resolveOriginPath(pawn.entity);

                if (pawn.origin === null) {
                    this._counts.noOriginField = (this._counts.noOriginField ?? 0) + 1;

                    this._logger(`[observer] pawn #${pawn.index} (${pawn.className}) has no recognizable origin field — positions will be skipped for it`);
                }
            }

            if (pawn.origin === null) {
                continue;
            }

            let vec;

            try {
                vec = this._readPawnOrigin(pawn);
            } catch (error) {
                this._counts.originErrors = (this._counts.originErrors ?? 0) + 1;

                continue;
            }

            if (vec === null || Math.abs(vec.x) > MAX_SAFE_COORDINATE || Math.abs(vec.y) > MAX_SAFE_COORDINATE) {
                this._counts.skippedInvalidOrigin += 1;

                continue;
            }

            const team = readInteger(pawn.entity.getField(TEAM_FIELD_NAME));

            const controller = this._linkController(demo, pawn);

            if (controller === null) {
                // A pawn with no player controller is not a match participant
                // (spectator shell, replay dummy, recycled husk) — excluded so
                // the heatmap only contains real player movement.
                this._counts.skippedUnlinked = (this._counts.skippedUnlinked ?? 0) + 1;

                continue;
            }

            if (controller.spectator === true) {
                this._counts.skippedSpectator += 1;

                continue;
            }

            const playerId = controller.index;

            const record = {
                tick: serverTick,
                accountId: controller.accountId,
                playerId,
                playerName: controller !== null ? controller.playerName : '',
                hero: controller !== null ? controller.hero : null,
                team: team ?? (controller !== null ? controller.team : 0),
                x: Math.round(vec.x * 10) / 10,
                y: Math.round(vec.y * 10) / 10,
                z: Math.round(vec.z * 10) / 10
            };

            this._expandBounds(record.x, record.y);

            this._records.push(record);
        }
    }

    /**
     * Resolves (and caches) the controller backing the given pawn and reads
     * its identity fields. Returns null when no controller is linked.
     *
     * @protected
     * @param {Demo} demo
     * @param {Object} pawn
     * @returns {{ index: number, playerName: string, hero: number|null, team: number, spectator: boolean }|null}
     */
    _linkController(demo, pawn) {
        let controllerState = null;

        if (pawn.controllerIndex !== null) {
            controllerState = this._controllers.get(pawn.controllerIndex) ?? null;

            if (controllerState === null) {
                pawn.controllerIndex = null;
            }
        }

        if (controllerState === null) {
            let handle;

            try {
                handle = pawn.entity.getField(PAWN_CONTROLLER_FIELD);
            } catch (error) {
                handle = undefined;
            }

            if (typeof handle === 'number' && handle > 0) {
                const controllerEntity = safeGetEntityByHandle(demo, handle);

                if (controllerEntity !== null && this._controllers.has(controllerEntity.index)) {
                    pawn.controllerIndex = controllerEntity.index;
                    controllerState = this._controllers.get(controllerEntity.index);
                }
            }

            if (controllerState === null) {
                const reverseIndex = this._controllerByPawnIndex.get(pawn.index);

                if (reverseIndex !== undefined && this._controllers.has(reverseIndex)) {
                    pawn.controllerIndex = reverseIndex;
                    controllerState = this._controllers.get(reverseIndex);
                }
            }

            if (controllerState === null) {
                return null;
            }
        }

        const entity = controllerState.entity;

        let playerName = '';

        for (const candidate of NAME_FIELD_CANDIDATES) {
            const value = safeGetField(entity, candidate);

            if (typeof value === 'string' && value.length > 0) {
                playerName = value;
                break;
            }
        }

        let hero = null;

        const heroField = this._resolveHeroField(entity, controllerState);

        if (heroField !== null) {
            const value = safeGetField(entity, heroField);

            hero = typeof value === 'number' ? value : null;
        }

        const team = readInteger(safeGetField(entity, TEAM_FIELD_NAME)) ?? 0;

        let spectator = false;

        for (const candidate of SPECTATOR_FIELD_CANDIDATES) {
            const value = safeGetField(entity, candidate);

            if (typeof value === 'boolean') {
                spectator = value;
                break;
            }
        }

        controllerState.accountId ??= controllerAccount(entity);
        return { index: pawn.controllerIndex, playerName, hero, team, spectator, accountId:controllerState.accountId };
    }

    /**
     * @protected
     */
    _expandBounds(x, y) {
        if (this._worldBounds === null) {
            this._worldBounds = { minX: x, maxX: x, minY: y, maxY: y };

            return;
        }

        this._worldBounds.minX = Math.min(this._worldBounds.minX, x);
        this._worldBounds.maxX = Math.max(this._worldBounds.maxX, x);
        this._worldBounds.minY = Math.min(this._worldBounds.minY, y);
        this._worldBounds.maxY = Math.max(this._worldBounds.maxY, y);
    }
}

/**
 * @protected
 * @param {DemoPacket} demoPacket
 * @returns {number|null}
 */
function extractServerTick(demoPacket) {
    const messagePackets = demoPacket.data?.messagePackets;

    if (Array.isArray(messagePackets)) {
        for (let i = messagePackets.length - 1; i >= 0; i--) {
            const messagePacket = messagePackets[i];

            if (messagePacket.type === MessagePacketType.SVC_PACKET_ENTITIES) {
                const tick = messagePacket.data?.serverTick;

                if (typeof tick === 'number') {
                    return tick;
                }
            }
        }
    }

    if (demoPacket.getIsInitial()) {
        return null;
    }

    return demoPacket.tick;
}

/**
 * @protected
 */
function normalizeVector(value) {
    if (value === null || value === undefined) {
        return null;
    }

    if (ArrayBuffer.isView(value) || Array.isArray(value)) {
        if (value.length < 2) {
            return null;
        }

        return { x: Number(value[0]), y: Number(value[1]), z: Number(value[2] ?? 0) };
    }

    if (typeof value === 'object' && 'x' in value && 'y' in value) {
        return { x: Number(value.x), y: Number(value.y), z: Number(value.z ?? 0) };
    }

    return null;
}

/**
 * Higher score wins when several component prefixes are present:
 * pref the networked body/scene-node origin over eye/attachment vectors.
 *
 * @protected
 */
function originPrefixScore(prefix) {
    const lower = prefix.toLowerCase();

    if (lower.includes('bodycomponent') && lower.includes('scenenode')) {
        return 6;
    }

    if (lower.includes('bodycomponent')) {
        return 5;
    }

    if (lower.includes('scenenode')) {
        return 4;
    }

    if (lower === '') {
        return 3;
    }

    if (lower.includes('eye') || lower.includes('look') || lower.includes('aim') || lower.includes('muzzle') || lower.includes('attachment')) {
        return -1;
    }

    return 1;
}

/**
 * @protected
 */
function readFloat(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }

    if (typeof value === 'bigint') {
        return Number(value);
    }

    return null;
}

/**
 * @protected
 */
function readInteger(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }

    if (typeof value === 'bigint') {
        return Number(value);
    }

    return null;
}

/**
 * @protected
 */
function safeGetField(entity, name) {
    try {
        return entity.getField(name);
    } catch (error) {
        return undefined;
    }
}

/**
 * @protected
 */
function safeGetEntityByHandle(demo, handle) {
    try {
        return demo.getEntityByHandle(handle);
    } catch (error) {
        return null;
    }
}

export { DeadlockMovementObserver, isPlayerPawnClassName, isPlayerControllerClassName, DemoSource };
