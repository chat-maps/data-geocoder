// Against the real files (files.furfle.com): the planet's name index and the place
// index. They change with each build, so these check only what should hold for any.
// Run: npm run test:live
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openGeocoder } from "../src/index.js";

// (Node's fetch can't read file: URLs, as the zstd decoder's wasm is.)
const fetchFn = (u, init) => (String(u).startsWith("file:") ? readFile(new URL(u)).then((b) => new Response(b)) : fetch(u, init));
const geo = openGeocoder({ fetch: fetchFn });
const KW = [-80.52, 43.46]; // Kitchener-Waterloo
const first = async (text, opts = { near: KW }) => (await geo.suggest(text, opts))[0];

test("an address", async () => {
  const s = await first("327 northlake dr");
  assert.equal(s.type, "address");
  assert.equal(s.label, "327 Northlake Drive");
});

test("an address in a town said after a comma, wherever the map is", async () => {
  const s = await first("327 northlake drive, waterloo", { near: [-123.37, 48.43] });
  assert.equal(s.label, "327 Northlake Drive");
});

test("an address in a town and its region, the region as typed or not yet", async () => {
  for (const text of ["35 dekay st, kitchener, on", "35 dekay street, kitchener, ontario", "35 dekay st, kitchener, o"]) {
    const s = await first(text, { near: [-123.37, 48.43] });
    assert.equal(s?.label, "35 Dekay Street", text);
  }
});

test("a numbered street spelled out, as OSM writes it with a number", async () => {
  const s = await first("380 second avenue, new york", {});
  assert.equal(s?.label, "380 2nd Avenue");
});

test("a place by another of its names", async () => {
  const s = await first("egg fountain");
  assert.equal(s.type, "poi");
  assert.match(s.label, /Egg Fountain/);
});

test("a chain's places, the nearest first", async () => {
  const all = await geo.suggest("tim hortons", { near: KW });
  assert.ok(all.length >= 4);
  assert.ok(all.every((s) => s.label === "Tim Hortons"));
});

test("where two streets meet", async () => {
  const s = await first("king & university");
  assert.equal(s.type, "crossing");
  assert.match(s.label, /^King Street.* & University Avenue/);
});

test("a street and then \"and\", the other not begun: the streets that cross it near (not King and Queen County, Virginia)", async () => {
  for (const text of ["king and ", "king &"]) {
    const s = await first(text);
    assert.equal(s.type, "crossing", text);
    assert.match(s.label, /^King Street.* & /, text);
  }
});

test("a name with its town said last, no comma, from far away (or as far as the town's typed)", async () => {
  for (const text of ["marymoor park seattle", "marymoor park sea", "space needle seattle"]) {
    const s = await first(text);
    assert.match(s?.label ?? "", /^(Marymoor Park|Space Needle)$/, text);
  }
});

test("a last word that's only the start of a far-off village's name: not taken as that village", async () => {
  // ("blue jaye" from Kitchener: not "blue" round Jayena, Spain.)
  const all = await geo.suggest("blue jaye", { near: KW });
  assert.ok(all.every((s) => Math.abs(s.lngLat[0] - KW[0]) < 30), all.map((s) => `${s.label}, ${s.detail}`).join("; "));
});

test("a name typed alone, from far away (the namesall table): by its name, or its name then its street", async () => {
  assert.equal((await first("marymoor park"))?.label, "Marymoor Park");
  const s = await first("starbucks pike place");
  assert.deepEqual([s?.label, s?.detail], ["Starbucks", "1912 Pike Place, Seattle"]);
  // (Its street said first, from far away or near.)
  for (const near of [KW, [-122.34, 47.61]]) assert.deepEqual([(await first("pike place starbucks", { near }))?.detail], ["1912 Pike Place, Seattle"]);
});

test("a town, and a region by its code", async () => {
  assert.deepEqual([(await first("kitchener")).label, (await first("kitchener")).detail], ["Kitchener", "city · Ontario, Canada"]);
  assert.equal((await first("bc")).label, "British Columbia");
});

test("with nowhere to look, only places", async () => {
  const all = await geo.suggest("tim hortons", {});
  assert.ok(all.every((s) => s.type === "place"));
});

test("an address with its town said last, no comma, wherever the map is", async () => {
  // ("victor": not only the villages called just that.)
  for (const text of ["827 fairfield victoria", "827 fairfield vic", "827 fairfield victor"]) {
    const s = await first(text);
    assert.deepEqual([s.label, s.detail], ["827 Fairfield Road", "Victoria, British Columbia, Canada"], text);
  }
});

test("an address with none nearby: further away, saying its town (else how far)", async () => {
  const s = await first("827 f");
  assert.ok(Math.hypot(s.lngLat[0] - KW[0], s.lngLat[1] - KW[1]) > 0.3, `${s.label}, ${s.lngLat}`);
  assert.ok(s.detail && !/km away$/.test(s.detail), s.detail); // (827 F… Road, Burlington: its addr:city)
});

test("an address with a town still being typed after it: the address without it", async () => {
  const s = await first("327 northlake dr w", { near: [-80.0, 43.3] });
  assert.equal(s.label, "327 Northlake Drive");
});

test("what's near first: no far-off places for a number, nor small far-off ones", async () => {
  const n35 = await geo.suggest("35", { near: KW });
  assert.ok(n35.every((s) => s.type !== "place"));
  assert.ok(n35[0].type === "address" && n35[0].label.startsWith("35 "));
  assert.ok((await geo.suggest("egg", { near: KW })).every((s) => s.type !== "place" || s.detail.includes("Ontario")));
  assert.equal((await first("uptown")).type, "poi");
});

test("something all the way while an address is typed, from far away if need be", async () => {
  assert.match((await first("827 fairf")).label, /^827 Fairf/); // (none within 300 km of Kitchener)
  for (const text of ["327 northlake drive, w", "327 northlake drive, wat"]) assert.equal((await first(text, { near: [-123.37, 48.43] })).label, "327 Northlake Drive", text);
  assert.equal((await first("350 5th ave", { near: [-73.98, 40.75] })).label, "350 5th Avenue");
});

test("an address found near reads nothing of the place index", async () => {
  const places = [];
  const g = openGeocoder({ fetch: (u, init) => (String(u).includes("/site/places/") && places.push(String(u)), fetchFn(u, init)) });
  assert.equal((await g.suggest("327 northlake dr", { near: KW }))[0].label, "327 Northlake Drive");
  assert.deepEqual(places, []);
});

test("a town by its name first only if it's well known or near; one being typed, among the first", async () => {
  const toronto = [-79.38, 43.65], london = [-0.12, 51.51];
  assert.notEqual((await first("union", { near: toronto })).type, "place"); // (Union Station, not Union, Kentucky)
  assert.equal((await first("london", { near: [2.35, 48.86] })).label, "London");
  for (const [text, near, town] of [["kitch", toronto, "Kitchener"], ["manc", london, "Manchester"]]) {
    assert.ok((await geo.suggest(text, { near })).slice(0, 3).some((s) => s.type === "place" && s.label === town), text);
  }
});

test("a number alone: the nearest, also just over a map cell's edge", async () => {
  const near = [-80.509, 43.452]; // (a kilometre west of a z10 cell's edge, in Kitchener)
  const s = (await geo.suggest("12", { near })).find((x) => x.type === "address");
  assert.ok(Math.hypot((s.lngLat[0] - near[0]) * 81, (s.lngLat[1] - near[1]) * 111) < 0.3, s.label);
});

test("marks that are part of a letter count: ぎふ finds a Gifu place, きふ doesn't", async () => {
  const gifu = await geo.suggest("ぎふ", {});
  assert.ok(gifu.some((s) => s.type === "place" && s.label.startsWith("ぎふ")), JSON.stringify(gifu.map((s) => s.label)));
  assert.ok(!(await geo.suggest("きふ", {})).some((s) => s.label.startsWith("ぎふ")));
});
