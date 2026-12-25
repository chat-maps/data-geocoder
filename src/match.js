// SPDX-License-Identifier: MIT
// Matching what's typed against what the name index found: addresses ("35 Dekay St"),
// places by name, and where two streets meet. (From chat-maps/website js/core/pins.js,
// where these are the map's pins.)

import { NAME_KEYS, norm } from "./normalize.js";

/**
 * The house numbers an addr:housenumber value stands for, as typed but
 * lower case: "35", "12B" → ["12b"], "404,406,408" or "404;406" (a list),
 * "404-408" (a range: every number, at most 50).
 */
export function houseNumbers(value) {
  const out = [];
  for (const part of String(value ?? "").toLowerCase().split(/\s*[,;]\s*/)) {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (range && +range[2] > +range[1] && +range[2] - +range[1] <= 50) for (let n = +range[1]; n <= +range[2]; n++) out.push(String(n));
    else if (part) out.push(part.replace(/\s+/g, ""));
  }
  return out;
}

// Street names, compared without case, accents, dots or their usual
// abbreviations ("Fort St." = "fort street").
const SHORT = {
  street: "st", avenue: "ave", av: "ave", road: "rd", drive: "dr", boulevard: "blvd", crescent: "cres", court: "ct",
  place: "pl", lane: "ln", terrace: "terr", highway: "hwy", parkway: "pkwy", circle: "cir", square: "sq", trail: "trl",
  saint: "st", north: "n", south: "s", east: "e", west: "w", crt: "ct", heights: "hts",
};
// Numbered streets, spelled out or not ("Fifth Street" = "5th St",
// "Twenty-First Ave" = "21st Ave").
const ORDINAL = Object.fromEntries(("first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth " +
  "fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth").split(" ").map((w, i) => [w, i + 1]));
for (const [i, w] of "twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth".split(" ").entries()) ORDINAL[w] = 20 + 10 * i;
ORDINAL.hundredth = 100;
const TENS = Object.fromEntries("twenty thirty forty fifty sixty seventy eighty ninety".split(" ").map((w, i) => [w, 20 + 10 * i]));
const nth = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
function ordinals(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (TENS[w] && ORDINAL[words[i + 1]] < 10) out.push(nth(TENS[w] + ORDINAL[words[++i]]));
    else if (ORDINAL[w]) out.push(nth(ORDINAL[w]));
    else out.push(w);
  }
  return out;
}

// The other ways a street's first word is written, as OSM has both: a numbered street's
// ("second avenue", "2nd"; "2nd ave", "second"; "42nd st", "forty"), a shortened one's
// ("st clair", "saint"; "north main", "n").
const WORD_OF = Object.fromEntries([...Object.entries(ORDINAL), ...Object.entries(TENS)].map(([w, n]) => [n, w]));
function otherFirstWords(words) {
  const [w] = words;
  if (ORDINAL[w] || (TENS[w] && ORDINAL[words[1]] < 10)) return [ordinals(words)[0]];
  const n = /^(\d+)(st|nd|rd|th)$/.exec(w)?.[1];
  if (n) return [WORD_OF[+n] || WORD_OF[+n - (+n % 10)]].filter(Boolean);
  const short = SHORT[w] || w;
  return [short, ...Object.keys(SHORT).filter((k) => SHORT[k] === short)].filter((k) => k !== w);
}
/**
 * How the names of streets starting as `street` does may start in the name index, as far as
 * `letters` letters: each way its first word is written ("st clair", 3: "st ", "sai", "str").
 */
export function streetStarts(street, letters) {
  const words = norm(street).trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const starts = [words, ...otherFirstWords(words).map((w) => [w, ...words.slice(1)])].map((ws) => [...ws.join(" ")].slice(0, letters).join(""));
  // (None that another's rows have already: "n" has "nor"'s.)
  return [...new Set(starts)].filter((s, _, all) => !all.some((o) => o !== s && s.startsWith(o)));
}

export const streetKey = (s) => ` ${ordinals(String(s).normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/['’`]/g, "")
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean)).map((w) => SHORT[w] || w).join(" ")} `;

// A street key without its type ("central spur rd" → "central spur"), to
// match when only that differs.
const TYPES = new Set(["st", "ave", "rd", "dr", "blvd", "cres", "ct", "pl", "ln", "terr", "hwy", "pkwy", "cir", "sq", "trl", "way", "close", "mews", "row", "walk", "gate", "hts"]);
// (Not the first word: "St Clair", "Terrace Ave".)
const withoutType = (key) => ` ${key.trim().split(" ").filter((w, i) => i === 0 || !TYPES.has(w)).join(" ")} `;

const middle = (g) => {
  if (g.type === "Point") return g.coordinates;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c) => (typeof c[0] === "number" ? ((w = Math.min(w, c[0])), (e = Math.max(e, c[0])), (s = Math.min(s, c[1])), (n = Math.max(n, c[1]))) : c.forEach(walk));
  walk(g.coordinates);
  return [(w + e) / 2, (s + n) / 2];
};
const round6 = (x) => Math.round(x * 1e6) / 1e6;

/**
 * The start of an address being typed ("35 De"), for suggestions: its
 * house number and as much of the street as there is (maybe ""), or null.
 */
export function addressPrefix(text) {
  const m = /^\s*(\d+[a-z]?)\s+([^,]*)?$/i.exec(String(text));
  return m ? { number: m[1].toLowerCase(), street: (m[2] || "").trim() } : null;
}

/**
 * An address typed street first, as much of Europe writes them ("oudegracht 100",
 * "unter den linden 77", "rynek główny 1"): { number, street }, or null. The street has a
 * letter in it, and isn't two streets said to meet ("king & 7").
 */
export function streetFirst(text) {
  const m = /^\s*([^,&/]*\p{L}[^,&/]*?)\s+(\d+[a-z]?)\s*$/iu.exec(String(text));
  return m && !/\s(?:and|at)\s/i.test(` ${m[1]} `) ? { number: m[2].toLowerCase(), street: m[1].trim() } : null;
}

// Without case, accents or punctuation, but unabbreviated ("dekay stre…").
const plain = (s) => ` ${String(s).normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/['’`]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;

/**
 * The places among `features` (those with that house number) on a street
 * called `street`, one per street (and town): [{label, lng, lat}]. An address
 * mapped as both a point and a building counts once, at the point.
 * `prefix`: the street is the start of the name, being typed ("dekay st", "de").
 * With no match, a street whose name differs only by its type matches
 * ("Central Spur Rd" finds OSM's "Central Spur").
 */
const SAME_KM = 1;
export function addressMatches(features, { number, street, prefix = false }) {
  const want = streetKey(street);
  // (A last word typed in full and shortened, "north" as "n", is a whole word: not the
  // start of one, as "n" is of "Newport".)
  const last = plain(street).trim().split(" ").pop();
  const start = [" " + want.trim() + (streetKey(last).trim() !== last ? " " : ""), " " + plain(street).trim()];
  const fits = prefix ? (name) => streetKey(name).startsWith(start[0]) || plain(name).startsWith(start[1]) : (name) => streetKey(name).includes(want);
  const numbered = features.filter((f) => houseNumbers(f.properties?.["addr:housenumber"]).includes(number) && f.properties["addr:street"] && f.geometry);
  // (A street however it's written, "Queen St W" or "Queen Street West", is one: the same
  // number on it within SAME_KM is one place, written whichever way is longest.)
  const on = (fit) => {
    const byStreet = new Map(); // street, as a key, and where -> its features
    const spots = new Map(); // street, as a key -> where it's been found
    const keyOf = new Map(); // street as written -> as a key, and whether it fits
    for (const f of numbered) {
      const street = f.properties["addr:street"];
      if (!keyOf.has(street)) keyOf.set(street, fit(street) ? streetKey(street) : null);
      const key = keyOf.get(street);
      if (key === null) continue;
      const [x, y] = middle(f.geometry);
      if (!spots.has(key)) spots.set(key, []);
      let at = spots.get(key).find((k) => Math.hypot((k.x - x) * Math.cos((y * Math.PI) / 180), k.y - y) * 111 < SAME_KM);
      if (!at) { at = { key, x, y }; spots.get(key).push(at); byStreet.set(at, []); }
      byStreet.get(at).push(f);
    }
    return byStreet;
  };
  let byStreet = on(fits);
  // None: maybe one side has the street's type and the other doesn't, or
  // another ("Central Spur Rd" where OSM has "Central Spur").
  const core = withoutType(want);
  if (!byStreet.size && !prefix && core.trim()) byStreet = on((name) => withoutType(streetKey(name)) === core);
  // On one street, a town tells places apart; one without a town is the
  // same place as the one with (often a building beside its address point).
  const places = [];
  for (const fs of byStreet.values()) {
    const towns = [...new Set(fs.map((f) => f.properties["addr:city"]).filter(Boolean))];
    for (const town of towns.length > 1 ? towns : [null]) {
      const mine = town ? fs.filter((f) => f.properties["addr:city"] === town) : fs;
      const longest = (fs) => fs.reduce((a, b) => (b.properties["addr:street"].length > a.properties["addr:street"].length ? b : a));
      const points = mine.filter((f) => f.geometry.type === "Point");
      places.push({ f: longest(points.length ? points : mine), town });
    }
  }
  const showTown = places.some((x) => x.town);
  return places.map(({ f, town }) => {
    const p = f.properties;
    const [lng, lat] = middle(f.geometry);
    // The number asked for, as OSM writes it (one of a list: "404,406,408").
    const n = String(p["addr:housenumber"]).split(/\s*[,;]\s*/).find((x) => x.toLowerCase().replace(/\s+/g, "") === number) || number.toUpperCase();
    // (`city`: the town its address says; `town`: the index's, by where it is.)
    return { label: `${n} ${p["addr:street"]}${showTown && town ? `, ${town}` : ""}`, lng: round6(lng), lat: round6(lat), ...(p["addr:city"] ? { city: p["addr:city"] } : {}), ...(f.town ? { town: f.town } : {}) };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

/** Two streets said to meet, in a name to pin ("king and university", "king & weber",
 *  "erb at westmount", "king/university"): { a, b } as said, else null. The second not
 *  said yet ("king and"): b is "". */
export function crossingIn(name) {
  const t = String(name).trim();
  const m = /^(.+?)\s+(?:and|&|at)\s+(.+)$/i.exec(t) || /^(.+?)\s*[&/]\s*(.+)$/.exec(t) || /^(.+?)\s+(?:and|&|at)$/i.exec(t) || /^(.+?)\s*[&/]$/.exec(t);
  return m ? { a: m[1].trim(), b: (m[2] || "").trim() } : null;
}

/** Pins for crossings (js/core/namesearch.js crossings), the nearest `near` first. */
export function crossingPins(features, near, limit = 8) {
  const d = (c) => (near ? Math.hypot(c.lng - near[0], (c.lat - near[1]) * 1.4) : 0);
  return namedPins(features).sort((a, b) => d(a) - d(b)).slice(0, limit);
}

/**
 * Pins for the features found by a name: one per place. Features of the same
 * brand (or else name), or the same address and one name in the other, within about 300 m of each other
 * are one place (a building and its grounds; a Walmart, its pharmacy and its
 * garden centre; a museum and its historic site; a neighbourhood and its
 * post office), but not a natural feature (natural, water, waterway) and
 * one that isn't (James Bay, the bay and the neighbourhood). The pin goes on the place's
 * most exact feature, named by the shortest name with an address, else the
 * shortest name; the address helps choose between places.
 * @param {(f: object) => number} [score]  how likely a feature is the place meant: a place
 *   takes its best part's, as `score`, and that part's kind word
 * @returns {{label: string, lng: number, lat: number, offer: string, score?: number}[]}
 */
export function namedPins(features, score = null) {
  // A feature's box, and whether two boxes come within ~300 m of each other.
  const boxOf = (g) => { let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity; const walk = (c) => (typeof c[0] === "number" ? ((w = Math.min(w, c[0])), (e = Math.max(e, c[0])), (s = Math.min(s, c[1])), (n = Math.max(n, c[1]))) : c.forEach(walk)); walk(g.coordinates); return [w, s, e, n]; };
  const M = 0.0027; // ~300 m, in degrees of latitude
  const close = (a, b) => { const k = M / Math.cos((a[1] * Math.PI) / 180); return a[0] - k <= b[2] && b[0] - k <= a[2] && a[1] - M <= b[3] && b[1] - M <= a[3]; };
  const size = ([w, s, e, n]) => (e - w) * (n - s);
  const places = [], byKey = new Map(), byAddr = new Map();
  // Points first, then the smallest areas: a place's pin goes on its most exact feature.
  const fs = features.filter((f) => f.geometry).map((f) => ({ f, box: boxOf(f.geometry) })).sort((a, b) => size(a.box) - size(b.box));
  for (const { f, box } of fs) {
    const p = f.properties || {};
    const key = p.brand || p.name;
    const one = { name: p.name || p.brand, addr: pinLabelFor({ ...p, name: "" }), kind: kindWord(p), score: score ? score(f) : 0 };
    // The same brand or name, or the same address, close by: one place (a
    // neighbourhood and its post office, #110); but a place and a natural
    // feature of its name are two (issue #134: James Bay, the neighbourhood
    // and the bay).
    const sort = p.natural || p.water || p.waterway ? "nature" : "made";
    // (At one address, only names one of which says the other: a campus and its rink are two, #351.)
    const alike = (a, b) => { const [m, n] = [looseName(a), looseName(b)]; return ` ${m} `.includes(` ${n} `) || ` ${n} `.includes(` ${m} `); };
    // (Only those of its name or its address can be: looked up, not every place so far.)
    const maybe = [...(byKey.get(key) || []), ...((one.addr && byAddr.get(one.addr)) || [])].sort((a, b) => a.i - b.i);
    const same = maybe.find((x) => x.sort === sort && close(x.box, box) && (x.key === key || x.parts.some((q) => q.addr === one.addr && alike(q.name, one.name))));
    if (same) {
      same.parts.push(one);
      same.box = [Math.min(same.box[0], box[0]), Math.min(same.box[1], box[1]), Math.max(same.box[2], box[2]), Math.max(same.box[3], box[3])];
      if (one.addr && !(byAddr.get(one.addr) || []).includes(same)) byAddr.set(one.addr, [...(byAddr.get(one.addr) || []), same]);
    } else {
      const place = { i: places.length, key, sort, at: middle(f.geometry), box, parts: [one] };
      places.push(place);
      byKey.set(key, [...(byKey.get(key) || []), place]);
      if (one.addr) byAddr.set(one.addr, [...(byAddr.get(one.addr) || []), place]);
    }
  }
  const out = places.map(({ at, parts }) => {
    const byLength = [...parts].sort((a, b) => a.name.length - b.name.length);
    const named = byLength.find((x) => x.addr && x.name) || byLength[0];
    const addr = named.addr || parts.find((x) => x.addr)?.addr || "";
    const best = parts.reduce((a, b) => (b.score > a.score ? b : a));
    return { label: named.name, lng: round6(at[0]), lat: round6(at[1]), offer: addr ? `${named.name}, ${addr}` : named.name, kind: best.kind || parts.find((x) => x.kind)?.kind || "", ...(score ? { score: best.score } : {}) };
  });
  // Choices that would still read alike say what they are ("(park)").
  const counts = out.reduce((m, x) => m.set(x.offer, (m.get(x.offer) || 0) + 1), new Map());
  return out.map(({ kind, ...x }) => (counts.get(x.offer) > 1 && kind ? { ...x, offer: `${x.offer} (${kind})` } : x))
    .sort((a, b) => a.offer.localeCompare(b.offer));
}

// What a feature is, in a word or two: its main tag's value ("nature reserve").
const KIND_KEYS = ["amenity", "shop", "tourism", "leisure", "historic", "natural", "landuse", "building", "highway", "railway", "public_transport", "office", "place"];
const kindWord = (p) => { const k = KIND_KEYS.find((k) => p[k] && p[k] !== "yes"); return k ? String(p[k]).replace(/_/g, " ") : ""; };

/** A label for a pin dropped on a feature: its address, else its name, else "". */
export function pinLabelFor(props = {}) {
  if (props["addr:full"]) return props["addr:full"]; // (the name index's, in its country's order)
  if (props["addr:housenumber"] && props["addr:street"]) return `${props["addr:housenumber"]} ${props["addr:street"]}`;
  return props.name || "";
}

const kmFrom = (c, pin) => Math.hypot((pin.lng - c[0]) * 111.32 * Math.cos((c[1] * Math.PI) / 180), (pin.lat - c[1]) * 110.54);
// Names compared loosely: no accents, case or punctuation.
// (Kept: the same names are compared over and over.)
const loose = new Map();
const looseName = (s) => {
  const k = String(s ?? "");
  let v = loose.get(k);
  if (v === undefined) {
    if (loose.size > 50000) loose.clear();
    loose.set(k, (v = k.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()));
  }
  return v;
};

// What kinds of place people mean by name, roughly: worth more than a shop or a building.
const KIND_WEIGHT = [
  [3, { amenity: ["university", "college", "hospital", "library", "townhall", "arts_centre", "theatre", "stadium"], tourism: ["museum", "attraction", "zoo", "theme_park", "gallery"], leisure: ["park", "nature_reserve", "stadium", "golf_course", "marina"], railway: ["station"], aeroway: ["aerodrome"], historic: "*", boundary: ["protected_area"] }],
  [1.5, { amenity: ["school", "community_centre", "place_of_worship", "cinema", "marketplace"], shop: ["mall", "supermarket", "department_store"], leisure: ["sports_centre", "playground", "pitch", "garden"], landuse: ["retail", "education"], tourism: ["hotel"], place: "*" }],
];
const kindWeight = (p) => {
  for (const [w, kinds] of KIND_WEIGHT) for (const [k, vs] of Object.entries(kinds)) if (p[k] && (vs === "*" || vs.includes(p[k]))) return w;
  return 0;
};
// A feature's size in m² (0 for a point), from its box.
const areaOf = (g) => {
  if (!/Polygon/.test(g?.type || "")) return 0;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c) => (typeof c[0] === "number" ? ((w = Math.min(w, c[0])), (e = Math.max(e, c[0])), (s = Math.min(s, c[1])), (n = Math.max(n, c[1]))) : c.forEach(walk));
  walk(g.coordinates);
  return (e - w) * 111320 * Math.cos((((s + n) / 2) * Math.PI) / 180) * (n - s) * 110540;
};
/**
 * How likely a place is the one meant, by what it is: known to Wikipedia or
 * Wikidata (the strongest sign), the kind of place, and its size (a campus
 * over a building in it).
 */
export function placeScore(f) {
  const p = f.properties || {};
  const known = p.wikidata || p.wikipedia || p["brand:wikidata"] ? 4 : 0;
  const size = Math.max(0, Math.log10(Math.max(1, areaOf(f.geometry))) - 2) * 0.75; // 1,000 m² → 0.75; 1 km² → 3
  return known + kindWeight(p) + size;
}

/**
 * Places to pin whose name starts as typed, at the start of the name or of
 * one of its words ("huro" → Huron Natural Area), the likeliest first
 * (placeScore), those named just as typed before the rest. One choice per place (namedPins), at most `limit`.
 * A leading "the" may be left out of a name, but when it's typed, names that start with it come first.
 * With `near` ([lng, lat], the map's middle), nearer places are likelier: the nearest of a chain first.
 * @param {object[]} features  named features in the area (js/core/data.js namedFeatures)
 * @param {string} typed  what follows "pin "
 * @returns {{label: string, lng: number, lat: number, offer: string}[]}
 */
const EXACT_PLACE = 6, EXACT = 4;
// Whether a feature is a place its name is the name of (a town, a neighbourhood, a bay, an
// area), not a thing of it: a lone house or a field's name ("locality") isn't.
const MINOR_PLACES = new Set(["locality", "isolated_dwelling", "farm", "plot", "allotments"]);
const namesAPlace = (p) => (p.place && !MINOR_PLACES.has(p.place)) || !!p.natural || !!p.boundary;
export function nameSuggestions(features, typed, limit = 8, { near = null } = {}) {
  // ("the" matched or not, "pin the library"; but a name that starts with it, as typed, first.)
  const full = looseName(typed), q = full.replace(/^the /, "");
  if (!q) return []; // (one letter: what the name index finds; it gives none short of two without its tiers table)
  const ranked = new Map(); // brand or name -> [rank, features]
  const rankOf = (v) => { const n = looseName(v); return n.startsWith(q) ? 0 : n.includes(` ${q}`) ? 1 : Infinity; };
  // Found by another of its names ("egg fou": Break, alt_name Egg Fountain, #331): that name, by its own.
  const also = new Map();
  for (const f of features) {
    const p = f.properties || {};
    if (!p.name && !p.brand) continue;
    let best = Math.min(rankOf(p.name), rankOf(p.brand));
    // (Its name then its street, as typed: "starbucks pike place".)
    if (p["addr:street"] && [p.name, p.brand].some((v) => v && looseName(`${v} ${p["addr:street"]}`).startsWith(q))) best = 0;
    if (best === Infinity) {
      const other = NAME_KEYS.filter((k) => k !== "name" && typeof p[k] === "string").flatMap((k) => p[k].split(";")).map((v) => [rankOf(v), v.trim()]).sort((a, b) => a[0] - b[0])[0];
      if (!other || other[0] === Infinity) continue;
      best = other[0];
      for (const k of [p.name, p.brand]) if (k && !also.has(k)) also.set(k, other[1]);
    }
    const key = p.brand || p.name;
    const had = ranked.get(key);
    if (had) (had[0] = Math.min(had[0], best)), had[1].push(f);
    else ranked.set(key, [best, [f]]);
  }
  // One choice per place, whichever of its names matched (the same address,
  // close by); the likeliest first, a little more when its name starts as typed.
  // Those named just as typed first: a neighbourhood's point ("pin james
  // bay") before the better-known shops called after it (issue #134).
  const called = (pin) => looseName(pin.also || pin.label);
  const starts = (pin) => called(pin).startsWith(full);
  // Named just as typed: likelier, a lot for a place of that name (a neighbourhood, a bay,
  // #134: before the shops called after it), less for anything else so called (a taxi stand
  // or a bar called "Louvre" not before the Musée du Louvre, over all of France).
  const exact = (f) => { const n = looseName(f.properties.name || f.properties.brand || ""); return n === q || n === full; };
  const scoreOf = (f) => placeScore(f) + (exact(f) ? (namesAPlace(f.properties) ? EXACT_PLACE : EXACT) : 0);
  return namedPins([...ranked.values()].flatMap(([, fs]) => fs), scoreOf)
    .map((pin) => (rankOf(pin.label) === Infinity && also.has(pin.label) ? { ...pin, also: also.get(pin.label) } : pin))
    // Nearer the map's middle, likelier (#351): a point less at 1 km, 2 at 3, 3.3 at 9, about 4.4 at 20.
    .map((pin) => (near ? { ...pin, score: pin.score - Math.log2(1 + kmFrom(near, pin)) } : pin))
    .sort((a, b) => (full !== q && starts(b) - starts(a)) || b.score + starts(b) - (a.score + starts(a)) || a.label.length - b.label.length || a.offer.localeCompare(b.offer))
    .slice(0, limit)
    .map(({ score, ...pin }) => pin);
}

/**
 * Pin suggestions as two lines (issue #129): the name, then what tells the
 * place apart, shown smaller: its address (from the suggestion's `offer`,
 * "Walmart, 335 Farmers Market Road"), else the streets it's near
 * (`streets`, by "lng,lat": js/core/streets.js, "near King Street West");
 * and its kind where namedPins added one ("(pharmacy)"). `street`: whether
 * it has no address, so its streets would help (not for a neighbourhood,
 * `area`: withAreaPlaces).
 * @param {{label: string, offer?: string, lng?: number, lat?: number}[]} items
 * @param {Map<string, string>} [streets]
 * (`where` and `kind`: the detail's parts.)
 * @returns {{name: string, detail: string, street: boolean, where: string, kind: string}[]}
 */
export function suggestionLines(items, streets = new Map()) {
  return items.map(({ label, offer, lng, lat, area, also }) => {
    // Found by another of its names: that too ("Break (Egg Fountain)").
    const named = (n) => (also ? `${n} (${also})` : n);
    if (!offer || !offer.startsWith(label)) return { name: named(offer || label), detail: "", street: false, where: "", kind: "" };
    let rest = offer.slice(label.length);
    const kind = / \(([^()]+)\)$/.exec(rest);
    if (kind) rest = rest.slice(0, kind.index);
    const addr = rest.replace(/^,\s*/, "");
    const street = !addr && typeof lng === "number" && !area;
    const where = addr || (street && streets.get(`${lng},${lat}`)) || "";
    return { name: named(label), detail: [where, kind?.[1]].filter(Boolean).join(" · "), street, where, kind: kind?.[1] || "" };
  });
}

// Places of a neighbourhood's size, in the place index's kinds.
const AREA_KINDS = new Set(["neighbourhood", "suburb", "quarter", "district", "borough", "ward"]);

/**
 * Pin suggestions with the neighbourhoods of the area whose name starts as
 * typed, from the place index (`places`: js/core/places.js searchPlaces):
 * there are those OSM maps only as a boundary, which the features the
 * suggestions come from leave out (issue #131: Victoria's Downtown). They
 * come first, as what a place's name most likely means ("pin james" in
 * Victoria: James Bay), one named just as typed first; at most three. A
 * neighbourhood the features already have (one of that name in its box that
 * says it's a neighbourhood) isn't repeated; one that only shares its name
 * (James Bay, the bay) doesn't count. Its pin goes in the middle of its box,
 * and it says what it is ("Downtown (district)"); `area` marks it.
 */
export function withAreaPlaces(pins, places, typed, limit = 8) {
  const q = looseName(typed);
  const inBox = (x, [w, s, e, n]) => x.lng >= w && x.lng <= e && x.lat >= s && x.lat <= n;
  const areas = places
    .filter((p) => AREA_KINDS.has(p.kind) && p.bbox && looseName(p.name).startsWith(q))
    .filter((p) => !pins.some((x) => looseName(x.label) === looseName(p.name) && inBox(x, p.bbox) && [...AREA_KINDS].some((k) => x.offer?.endsWith(`(${k})`))))
    .map((p) => { const [w, s, e, n] = p.bbox; return { label: p.name, lng: round6((w + e) / 2), lat: round6((s + n) / 2), offer: `${p.name} (${p.kind})`, area: true }; });
  // Named just as typed first, then the others, before the features: at most three.
  const first = [...areas.filter((a) => looseName(a.label) === q), ...areas.filter((a) => looseName(a.label) !== q)].slice(0, 3);
  return [...first, ...pins].slice(0, limit);
}
