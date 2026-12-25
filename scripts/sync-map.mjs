import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
const base = "https://api.deadlock-api.com/v1/assets/";
const dir = "public/map";
const source = process.argv[2];
async function json(name) {
  if (source)
    return JSON.parse(await readFile(join(source, name + ".json"), "utf8"));
  const r = await fetch(base + name, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw Error("HTTP " + r.status);
  return r.json();
}
const [map, heroes] = await Promise.all([json("map"), json("heroes")]);
if (
  !Number.isFinite(map.radius) ||
  map.radius < 1000 ||
  !map.zipline_paths?.length ||
  !heroes.length
)
  throw Error("Unexpected assets");
await mkdir(dir, { recursive: true });
const layers = ["mid", "mid_tunnels", "rat_tunnels"];
const images = await Promise.all(
  layers.map(async (key) => {
    if (source) return readFile(join(dir, key + ".png"));
    const url = new URL(map.images[key]);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "assets-bucket.deadlock-api.com"
    )
      throw Error("Invalid asset host");
    const r = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw Error("HTTP " + r.status);
    return Buffer.from(await r.arrayBuffer());
  }),
);
if (images.some((b) => b.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"))
  throw Error("Invalid PNG");
const features = Object.fromEntries(
  ["shops", "teleporters", "soul_urn_pads", "bridge_buffs"].map((k) => [
    k,
    (map.entities[k] || []).map((e) => e.position.slice(0, 2)),
  ]),
);
const data = {
  radius: map.radius,
  lines: map.zipline_paths.map((line) => ({
    color: line.color,
    points: line.P0_points.map(([x, y]) => [
      x + line.origin[0],
      y + line.origin[1],
    ]),
  })),
  features,
};
const names = Object.fromEntries(heroes.map((h) => [h.id, h.name]));
for (const [i, image] of images.entries())
  await writeFile(join(dir, layers[i] + ".png"), image);
await writeFile("src/lib/midtown.json", JSON.stringify(data));
await writeFile("src/lib/heroes.json", JSON.stringify(names));
console.log("Карта обновлена. Пересоберите приложение.");
