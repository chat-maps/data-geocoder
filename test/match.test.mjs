// Unit tests for src/match.js and the parts of src/index.js that read nothing. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { addressPrefix, addressMatches, crossingIn, streetKey, houseNumbers, nameSuggestions, otherOrdinalLetter, streetLookup, streetStarts } from "../src/match.js";
import { regionOfCode, searchPlaces } from "../src/places.js";

test("an address being typed: its number and as much of the street as there is", () => {
  assert.deepEqual(addressPrefix("327 northlake dr"), { number: "327", street: "northlake dr" });
  assert.deepEqual(addressPrefix("12b "), { number: "12b", street: "" });
  assert.equal(addressPrefix("tim hortons"), null);
  assert.equal(addressPrefix("327"), null);
  assert.deepEqual(addressPrefix("350 5th ave"), { number: "350", street: "5th ave" }); // (a street can start with a number)
});

test("streets compare without case, dots or their usual short forms", () => {
  assert.equal(streetKey("Northlake Drive"), streetKey("northlake dr."));
  assert.equal(streetKey("Fifth Street"), streetKey("5th St"));
  assert.deepEqual(houseNumbers("404-406"), ["404", "405", "406"]);
});

test("a numbered street's first letter written the other way, for looking it up", () => {
  assert.equal(otherOrdinalLetter("second avenue"), "2");
  assert.equal(otherOrdinalLetter("Twenty-First St"), "2");
  assert.equal(otherOrdinalLetter("2nd ave"), "s");
  assert.equal(otherOrdinalLetter("21st street"), "t");
  assert.equal(otherOrdinalLetter("100th st"), "h");
  assert.equal(otherOrdinalLetter("dekay street"), null);
  assert.equal(otherOrdinalLetter("401 highway"), null);
});

test("addresses on a street that starts as typed, one each", () => {
  const at = (n, street, x) => ({ type: "Feature", properties: { "addr:housenumber": n, "addr:street": street }, geometry: { type: "Point", coordinates: [x, 43] } });
  const fs = [at("327", "Northlake Drive", -80.55), at("327", "Northfield Drive East", -80.53), at("327", "King Street", -80.5)];
  assert.deepEqual(addressMatches(fs, { number: "327", street: "northlake d", prefix: true }).map((a) => a.label), ["327 Northlake Drive"]);
  assert.deepEqual(addressMatches(fs, { number: "327", street: "north", prefix: true }).map((a) => a.label), ["327 Northfield Drive East", "327 Northlake Drive"]);
});

test("an address written two ways is one; the same number and street far apart, two", () => {
  const at = (n, street, x) => ({ type: "Feature", properties: { "addr:housenumber": n, "addr:street": street }, geometry: { type: "Point", coordinates: [x, 43] } });
  const fs = [at("100", "Queen St W", -79.384), at("100", "Queen Street West", -79.383), at("100", "Queen Street West", -80.5)];
  assert.deepEqual(addressMatches(fs, { number: "100", street: "queen st w", prefix: true }).map((a) => a.label), ["100 Queen Street West", "100 Queen Street West"]);
});

test("two streets said to meet", () => {
  assert.deepEqual(crossingIn("king & university"), { a: "king", b: "university" });
  assert.deepEqual(crossingIn("erb at westmount"), { a: "erb", b: "westmount" });
  assert.deepEqual(crossingIn("king and"), { a: "king", b: "" });
  assert.equal(crossingIn("tim hortons"), null);
});

test("a region's code alone, unless it's a word too", () => {
  assert.equal(regionOfCode("bc"), "british columbia");
  assert.equal(regionOfCode("on"), null);
});

test("the place index's pointer read once, not each search", async () => {
  let reads = 0;
  const fetchFn = async () => { reads++; return new Response("", { status: 404 }); }; // (no index: no places)
  assert.deepEqual(await searchPlaces("victoria", { fetch: fetchFn, index: "https://example.invalid/latest.json" }), []);
  assert.deepEqual(await searchPlaces("victor", { fetch: fetchFn, index: "https://example.invalid/latest.json" }), []);
  assert.equal(reads, 1);
});

test("many places by a name, quickly: each looked for among its own name's, not every one", () => {
  const fs = Array.from({ length: 20000 }, (_, i) => ({ type: "Feature", properties: { name: `Central ${i}`, amenity: "cafe" }, geometry: { type: "Point", coordinates: [-73.98 + (i % 200) * 0.001, 40.75 + Math.floor(i / 200) * 0.001] } }));
  const t0 = performance.now();
  assert.equal(nameSuggestions(fs, "central", 8).length, 8);
  assert.ok(performance.now() - t0 < 1000, `${Math.round(performance.now() - t0)} ms`);
});

test("a street as far as it's typed: what to look it up by, and whether a name fits", () => {
  assert.equal(streetLookup("queen st w"), "queen");
  assert.equal(streetLookup("northlake drive"), "northlake");
  assert.equal(streetLookup("st clair ave"), "st clair");
  assert.equal(streetLookup("blue jaye l"), "blue jaye l");
  assert.ok(streetStarts("queen st w")("Queen Street West"));
  assert.ok(streetStarts("blue jaye l")("Blue Jaye Lane"));
  assert.ok(!streetStarts("queen st w")("Queen Street East"));
});
