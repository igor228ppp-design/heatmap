import {
  Parser,
  ParserConfiguration,
  MessagePacketType,
  InterceptorStage,
  DemoPacketType,
} from "@deademx/deadlock";
import { Readable } from "node:stream";

const pawnClass = "CCitadelPlayerPawn";
const controllerClass = "CCitadelPlayerController";
const prefix = "CBodyComponent.m_skeletonInstance.m_vecOrigin.";

function coordinates(pawn) {
  const cell = ["X", "Y", "Z"].map((axis) =>
    pawn.getField(prefix + "m_cell" + axis),
  );
  const offset = ["X", "Y", "Z"].map((axis) =>
    pawn.getField(prefix + "m_vec" + axis),
  );
  if (![...cell, ...offset].every(Number.isFinite)) return null;
  const modern = cell[2] >= 48;
  const width = 512;
  const center = modern ? 64 : 32;
  // Cell deltas are in 512-unit steps. Offsets are already in world units.
  return cell.map(
    (n, i) => Math.round(((n - center) * width + offset[i]) * 10) / 10,
  );
}

function* chunks(buffer) {
  const size = 1024 * 1024;
  for (let i = 0; i < buffer.length; i += size)
    yield buffer.subarray(i, i + size);
}

export async function movement(buffer) {
  const start = Date.now();
  const parser = new Parser(
    new ParserConfiguration({
      messagePacketTypes: [MessagePacketType.SVC_PACKET_ENTITIES],
      entityClasses: [pawnClass, controllerClass],
    }),
  );
  const records = [],
    players = new Map();
  let rate = 64,
    next = 0,
    sampledTicks = 0,
    last = 0,
    mapName = null;
  parser.registerPostInterceptor(InterceptorStage.DEMO_PACKET, (packet) => {
    if (packet.type === DemoPacketType.DEM_FILE_HEADER)
      mapName = packet.data?.mapName ?? null;
    if (packet.getIsInitial() || packet.tick < next || packet.tick > 10000000)
      return;
    const demo = parser.getDemo();
    if (!demo.server) return;
    rate = Math.round(demo.server.tickRate) || 64;
    const t = packet.tick / rate;
    next = packet.tick + rate;
    last = t;
    sampledTicks++;
    for (const c of demo.getEntitiesByClassName(controllerClass)) {
      const team = c.getField("m_iTeamNum");
      const handle = c.getField("m_hHeroPawn");
      if (
        !c.active ||
        ![2, 3].includes(team) ||
        !Number.isInteger(handle) ||
        handle <= 0
      )
        continue;
      const pawn = demo.getEntityByHandle(handle);
      if (
        !pawn?.active ||
        pawn.class.name !== pawnClass ||
        pawn.getField("m_iHealth") <= 0 ||
        pawn.getField("m_lifeState") > 0
      )
        continue;
      const xyz = coordinates(pawn);
      if (!xyz) continue;
      const [x, y, z] = xyz;
      const steam = c.getField("m_steamID");
      const id =
        typeof steam === "bigint"
          ? Number(steam - 76561197960265728n)
          : c.getField("m_unEconAccountID");
      const accountId =
        Number.isSafeInteger(id) && id > 0 && id <= 4294967295 ? id : null;
      const playerId = c.index;
      const playerName = c.getField("m_iszPlayerName") || "Игрок " + playerId;
      const hero = c.getField("m_PlayerDataGlobal.m_nHeroID") || null;
      const p = players.get(playerId) ?? {
        playerId,
        playerName,
        accountId,
        hero,
        team,
        recordCount: 0,
        firstSeen: t,
      };
      p.accountId ??= accountId;
      if (accountId && p.accountId !== accountId) p.accountId = -1;
      p.hero = hero ?? p.hero;
      p.playerName = playerName;
      p.team = team;
      p.lastSeen = t;
      p.recordCount++;
      players.set(playerId, p);
      if (records.length >= 200000) throw Error("Слишком много позиций");
      records.push({ playerId, playerName, team, hero, t, x, y, z });
    }
  });
  try {
    await parser.parse(Readable.from(chunks(buffer)));
    if (!records.length) throw Error("В записи не обнаружены позиции игроков");
    return {
      players: [...players.values()],
      records,
      warnings: [],
      logs: ["@deademx/deadlock 5.3.0"],
      meta: {
        mapName: mapName === "start" ? "Midtown" : mapName,
        serverName: null,
        game: "Deadlock",
        gameDirectory: "citadel",
        buildNum: null,
        durationSeconds: last,
        tickRate: rate,
        sampledTicks,
        sampleIntervalTicks: rate,
        positionsParsed: records.length,
        playersTracked: players.size,
        pawnsFound: players.size,
        controllersFound: players.size,
        worldBounds: null,
        fileBytes: buffer.length,
        parseMs: Date.now() - start,
        engine: "@deademx/deadlock 5.3.0",
      },
    };
  } finally {
    await parser.dispose();
  }
}
