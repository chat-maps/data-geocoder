// Offline tests of src/index.js over a small name index made here, as goblin-rs names makes
// one with a towns table and an addrst table (chat-maps/website tools/goblin-rs/src/names.rs):
// each row's town said in its second line, and addresses typed street first. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gzipSync, zstdCompressSync } from "node:zlib";
import { openGeocoder, stationQuery } from "../src/index.js";
import { cellOf, cellCorner, streetAddresses, fieldsOfTable, LOCAL_ZOOM } from "../src/names.js";
import { streetFirst } from "../src/match.js";

const KITCHENER = [-80.4925, 43.4516];
const cell = ([x, y]) => `${LOCAL_ZOOM}/${cellOf([x, y], LOCAL_ZOOM)}`;
const e5 = (v) => String(Math.round(v * 1e5));
// A place's x and y from its cell's corner, in the rows' units (1e-5°).
const fromCorner = (p) => { const [cx, cy] = cellCorner(cell(p)); return [String(Math.round(p[0] * 1e5) - cx), String(Math.round(p[1] * 1e5) - cy)]; };

const DEKAY = [-80.4985, 43.457], EGG = [-80.5421, 43.4711], TOBERMORY = [-81.6648, 45.2551];
// Kitchener's station, called just "Kitchener", and a café of its name further off.
const STATION = [-80.4935, 43.4566], CAFE = [-80.5, 43.45];
const AIRPORT = [-81.629, 45.223];
// Far off, in the namesall table only: under its name then its street.
const PIKE = [-122.3426, 47.6097];
// A tiers row's key: its z6 cell's, under its z4 parent, by the first 4 letters of its key.
const z6 = `6/${cellOf(TOBERMORY, 6)}`, [, x6, y6] = z6.split("/").map(Number);
const tierCorner = (p, z = z6) => { const [cx, cy] = cellCorner(z); return [String(Math.round(p[0] * 1e5) - cx), String(Math.round(p[1] * 1e5) - cy)]; };
// (And its z10 cell's, under its z8 parent, by the first 3 letters.)
const z10 = `10/${cellOf(TOBERMORY, 10)}`, [, x10, y10] = z10.split("/").map(Number), t10 = `8/${x10 >> 2}/${y10 >> 2}|tob|${z10}`;
// Each table's rows: [key, ...fields], as tools/goblin-rs writes them (sorted, below).
const TABLES = {
  towns: [["0", "Kitchener", "city", e5(KITCHENER[0]), e5(KITCHENER[1])], ["1", "Waterloo", "city", "-8052040", "4346430"], ["2", "Tobermory", "village", e5(TOBERMORY[0]), e5(TOBERMORY[1])]],
  addrcell: [[`00~${cell(DEKAY)}|35 dekay street`, "", "", "", ...fromCorner(DEKAY), "0"]],
  addrall: [["35 dekay street", "", "", "", e5(DEKAY[0]), e5(DEKAY[1]), "0"]],
  addrst: [[`00~${cell(DEKAY)}|dekay street`, "", "0", `33,${fromCorner(DEKAY).map((v) => +v - 30).join(",")} 35,${fromCorner(DEKAY).join(",")}`]],
  // (The village with no Wikidata, its airport with: the airport scores higher.)
  tiers: [
    [`4/${x6 >> 2}/${y6 >> 2}|tobe|${z6}`, "Tobermory", "", "place=village", "2", "0", "", "near Highway 6 & Hay Bay Road", ...tierCorner(TOBERMORY), "2"],
    [`4/${x6 >> 2}/${y6 >> 2}|tobe|${z6}`, "Tobermory Airport", "", "aeroway=aerodrome", String(3 | (21 << 2)), "20", "", "", ...tierCorner(AIRPORT), "2"],
    [t10, "Tobermory", "", "place=village", "2", "0", "", "near Highway 6 & Hay Bay Road", ...tierCorner(TOBERMORY, z10), "2"],
    [t10, "Tobermory Airport", "", "aeroway=aerodrome", String(3 | (21 << 2)), "20", "", "", ...tierCorner(AIRPORT, z10), "2"],
  ],
  namesall: [[`starbucks pike place`, "Starbucks", "", "amenity=cafe", "2", "0", "1912 Pike Place", "", e5(PIKE[0]), e5(PIKE[1]), ""]],
  local: [
    [`00~${cell(EGG)}|egg fountain`, "Egg Fountain", "", "amenity=fountain", "2", "0", "", "near Path 2 East", ...fromCorner(EGG), "1"],
    [`00~${cell(STATION)}|kitchener`, "Kitchener", "", "railway=station", String(3 | (40 << 2)), "0", "126 Weber Street West", "", ...fromCorner(STATION), "0"],
    [`00~${cell(CAFE)}|kitchener cafe`, "Kitchener Cafe", "", "amenity=cafe", "2", "0", "", "near King Street", ...fromCorner(CAFE), "0"],
  ],
};

// The same tables as a names-8 build has them: points as cells of the map data's grid (2^26
// a side), a row's area in eighths, an address's things and kind, a town's region and country,
// and where its country says so, a street before its number.
const GRID = 2 ** 26;
const gridX = (e) => Math.round((e / 360e5) * GRID), gridY = (e) => Math.round((Math.asinh(Math.tan((e / 1e5) * (Math.PI / 180))) / (2 * Math.PI)) * GRID);
const EIGHT = Object.fromEntries(Object.entries(TABLES).map(([name, rows]) => [name, rows.map((row) => {
  const f = fieldsOfTable(name, true), at = (k) => f.indexOf(k) + 1, key = row[0].replace(/^00~/, ""), out = [...row];
  const cellKey = { addrcell: () => key.split("|")[0], addrst: () => key.split("|")[0], local: () => key.split("|")[0], tiers: () => key.split("|")[2] }[name]?.();
  const [cx, cy] = cellKey ? cellCorner(cellKey) : [0, 0], [gx, gy] = cellKey ? cellCorner(cellKey, true) : [0, 0];
  const point = (x, y) => [String(gridX(+x + cx) - gx), String(gridY(+y + cy) - gy)];
  if (name === "addrst") { out[at("numbers")] = row[at("numbers")].split(" ").map((v) => { const [n, x, y] = v.split(","); return [n, ...point(x, y), "w1a;n2b"].join(","); }).join(" "); return out; }
  [out[at("x")], out[at("y")]] = point(row[at("x")], row[at("y")]);
  if (at("area")) out[at("area")] = String(8 * +row[at("area")]);
  if (name === "towns") return [...out.slice(0, 5), "Ontario", "Canada"];
  if (name.startsWith("addr")) return [...out.slice(0, 4), "w1a", "0", ...out.slice(4)];
  return out;
})]));
EIGHT.local.push([`00~${cell(CAFE)}|zoo cafe`, "Zoo Cafe", "", "amenity=cafe", "2", "0", "Marzahner Chaussee 189", "", ...EIGHT.local[2].slice(8, 10), "0"]);

// The index's files: a table one block (zstd, no dictionary) and one page listing it
// (gzipped JSON). names-6: its parts as their starts, its lists as their first's offset
// then each one's first key and length.
// (wide: 40 towns, so the towns table's ids are two wide, "00" to "13", as a planet's are
// five; the other tables' rows still name them as written above, "0".)
function makeIndex(format = "names-5", { wide = false } = {}) {
  const files = new Map(), tables = {};
  const like6 = format === "names-6" || format === "names-8", eight = format === "names-8";
  const all = eight ? EIGHT : wide ? { ...TABLES, towns: Array.from({ length: 40 }, (_, i) => TABLES.towns[i] ? [TABLES.towns[i][0].padStart(2, "0"), ...TABLES.towns[i].slice(1)] : [i.toString(36).padStart(2, "0"), `Town ${i}`, "hamlet", "0", "0"]) } : TABLES;
  for (const [name, rows] of Object.entries(all)) {
    const text = rows.map((r) => r.join("\t")).sort().map((line) => `0\t${line}`).join("\n");
    const block = zstdCompressSync(Buffer.from(text));
    const first = text.split("\t")[1];
    const six = like6;
    const page = (eight ? zstdCompressSync : gzipSync)(JSON.stringify(six ? [0, [first, block.length]] : [[first, 0, block.length]]));
    files.set(`${name}.bin`, Buffer.concat([block, page]));
    tables[name] = six
      ? { starts: [0], rows: rows.length, levels: 1, pages: [block.length, [first, page.length]] }
      : { parts: [{ file: `${name}.bin`, start: 0 }], rows: rows.length, levels: 1, pages: [[first, block.length, page.length]] };
  }
  const index = { format, ...(eight ? { cells: true, addrids: true, addrkinds: ["building=yes"] } : {}), kinds: [], areas: [{ id: "00", box: [-180, -90, 180, 90] }], tables };
  return { files, index };
}

function geocoder(format, opts) {
  const { files, index } = makeIndex(format, opts);
  const fetchFn = async (u, init) => {
    u = String(u);
    if (u.endsWith(".wasm")) return new Response(await readFile(new URL(u)));
    if (u === "names://x/index.json") return Response.json(index);
    const file = u.startsWith("names://x/") && files.get(u.slice(10).split("?")[0]);
    if (!file) return new Response("", { status: 404 }); // (the place index: none here)
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
    return new Response(file.subarray(+a, +b + 1), { status: 206 });
  };
  return openGeocoder({ names: "names://x", places: "places://none", fetch: fetchFn });
}

test("an address typed street first: on the street, as typed so far", () => {
  assert.deepEqual(streetFirst("oudegracht 100"), { number: "100", street: "oudegracht" });
  assert.deepEqual(streetFirst("rynek główny 1"), { number: "1", street: "rynek główny" });
  assert.equal(streetFirst("35 dekay st"), null);
  assert.equal(streetFirst("king & 7"), null);
  assert.equal(streetFirst("tim hortons"), null);
});

test("an addrst row's numbers, at their places from the cell's corner", () => {
  const r = { key: "10/284/373|dekay street", street: "Dekay Street", town: "0", numbers: "33,10,20 35,40,50 351,1,2" };
  const [cx, cy] = cellCorner("10/284/373");
  assert.deepEqual(streetAddresses(r, "35"), [{ key: "35 dekay street", number: "35", street: "Dekay Street", x: String(cx + 40), y: String(cy + 50), town: "0" }]);
  assert.deepEqual(streetAddresses(r, "35", { prefix: true }).map((a) => a.number), ["35", "351"]);
  assert.deepEqual(fieldsOfTable("addrcell", true).at(-1), "town");
  assert.equal(fieldsOfTable("addrcell", false).includes("town"), false);
});

test("addresses, numbered first or street first, say their town", async () => {
  const geo = geocoder();
  for (const typed of ["35 dekay st", "dekay st 35"]) {
    const [first] = await geo.suggest(typed, { near: KITCHENER });
    assert.equal(first?.label, "35 Dekay Street", typed);
    assert.equal(first.detail, "Kitchener", typed);
    assert.deepEqual(Object.keys(first).sort(), ["detail", "label", "lngLat", "text", "type"]);
  }
});

test("addresses in a box too big to read cell by cell: a street's, and a number alone", async () => {
  const bbox = [-90, 40, -70, 50];
  for (const format of ["names-5", "names-8"]) for (const typed of ["35 dekay st", "35"]) for (const near of [KITCHENER, undefined]) {
    const [first] = await geocoder(format).suggest(typed, { near, bbox });
    assert.equal(first?.label, "35 Dekay Street", `${format} ${typed} ${near}`);
  }
});

test("a town found by its id, the towns table's ids wider than a row's (a planet's: 3.4M towns)", async () => {
  const geo = geocoder("names-5", { wide: true });
  const [first] = await geo.suggest("35 dekay st", { near: KITCHENER });
  assert.equal(first?.detail, "Kitchener");
});

test("one letter: the likeliest round the map's middle starting so (the tiers table's, at z10)", async () => {
  const got = await geocoder().suggest("t", { near: TOBERMORY });
  assert.deepEqual(got.map((s) => s.label), ["Tobermory Airport", "Tobermory"]);
  assert.equal(got[1].detail, "village");
  assert.deepEqual(await geocoder().suggest("e", { near: TOBERMORY }), []);
});

test("what's called something on a street so called, anywhere (the namesall table): from far away", async () => {
  for (const typed of ["starbucks pike", "starbucks pike place"]) {
    const [first] = await geocoder().suggest(typed, { near: KITCHENER });
    assert.equal(first?.label, "Starbucks", typed);
    assert.match(first.detail, /1912 Pike Place/, typed);
  }
  // (Its street said first: as if said after.)
  const [turned] = await geocoder().suggest("pike place starbucks", { near: KITCHENER });
  assert.deepEqual([turned?.label, turned?.detail.includes("1912 Pike Place")], ["Starbucks", true]);
  // (Its name alone, as typed: it too.)
  assert.equal((await geocoder().suggest("starbucks", { near: KITCHENER }))[0]?.label, "Starbucks");
});

test("a names-6 build (parts as their starts, lists without each offset): the same suggestions", async () => {
  const [five, six] = [geocoder("names-5"), geocoder("names-6")];
  for (const typed of ["35 dekay st", "dekay st 35", "egg fou", "tobermory"]) {
    const got = await six.suggest(typed, { near: KITCHENER });
    assert.ok(got.length, typed);
    assert.deepEqual(got, await five.suggest(typed, { near: KITCHENER }), typed);
  }
});

test("a names-8 build (points on a grid, areas in eighths, more fields, zstd lists): the same suggestions", async () => {
  const [five, eight] = [geocoder("names-5"), geocoder("names-8")];
  for (const typed of ["35 dekay st", "dekay st 35", "dekay st 33", "egg fou", "tobermory", "t", "kitchener station", "starbucks pike place", "pike place starbucks"]) {
    const near = typed === "t" ? TOBERMORY : KITCHENER;
    const got = await eight.suggest(typed, { near }), want = await five.suggest(typed, { near });
    assert.ok(got.length, typed);
    const rest = (all) => all.map(({ lngLat, bbox, ...s }) => s);
    assert.deepEqual(rest(got), rest(want), typed);
    // (Their points, to a metre or so: a grid cell is 0.6 m.)
    got.forEach((s, i) => s.lngLat.forEach((v, k) => assert.ok(Math.abs(v - want[i].lngLat[k]) < 1.5e-5, `${typed}: ${s.lngLat}, not ${want[i].lngLat}`)));
  }
});

test("an address written street first, in its country's order: said as written", async () => {
  const [first] = await geocoder("names-8").suggest("zoo cafe", { near: KITCHENER });
  assert.equal(first?.label, "Zoo Cafe");
  assert.match(first.detail, /^Marzahner Chaussee 189/);
});

test("a station asked for by a word for one, after its town's name or before it", () => {
  assert.deepEqual(stationQuery("kitchener station"), { name: "kitchener", sure: true });
  assert.deepEqual(stationQuery("kitchener train station"), { name: "kitchener", sure: true });
  assert.deepEqual(stationQuery("kitchener st"), { name: "kitchener", sure: false }); // (a street, maybe)
  assert.deepEqual(stationQuery("zürich hb"), { name: "zurich", sure: true });
  assert.deepEqual(stationQuery("stazione di ver"), { name: "ver", sure: true, begun: true });
  assert.equal(stationQuery("kitchener s"), null);
  assert.equal(stationQuery("tim hortons"), null);
});

test("a town's station, said with a word for one: the station called after the town", async () => {
  const geo = geocoder();
  const [first] = await geo.suggest("kitchener station", { near: KITCHENER });
  assert.equal(first?.label, "Kitchener");
  assert.equal(first.detail, "126 Weber Street West, Kitchener");
  // (The word begun, a street's maybe: the station after what else is so called.)
  assert.deepEqual((await geo.suggest("kitchener st", { near: KITCHENER })).map((s) => s.label).at(-1), "Kitchener");
});

test("a place by name says its town after where it is, before its kind", async () => {
  const [first] = await geocoder().suggest("egg fou", { near: KITCHENER });
  assert.equal(first?.label, "Egg Fountain");
  assert.equal(first.detail, "near Path 2 East, Waterloo");
});

test("a place 230 km off, with none so called nearer: from the tiers table", async () => {
  const geo = geocoder();
  const [first, second] = await geo.suggest("tobermory", { near: KITCHENER });
  assert.equal(first?.label, "Tobermory");
  // (A village named as typed before its better-known airport; said as what it is, not
  // "near Highway 6 & Hay Bay Road, Tobermory".)
  assert.equal(first.detail, "village");
  assert.equal(second?.label, "Tobermory Airport");
  assert.equal(second.detail, "Tobermory");
  assert.ok(Math.abs(first.lngLat[0] - TOBERMORY[0]) < 1e-4 && Math.abs(first.lngLat[1] - TOBERMORY[1]) < 1e-4, String(first.lngLat));
  // (Not for what's in the box: "egg fou" is the fountain's, and the box's alone.)
  assert.deepEqual((await geo.suggest("egg fou", { near: KITCHENER })).map((s) => s.label), ["Egg Fountain"]);
});
