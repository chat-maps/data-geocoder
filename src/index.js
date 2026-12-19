// SPDX-License-Identifier: AGPL-3.0-only
// Geocoding as you type, from static files read by byte range: addresses ("327
// northlake dr"), places by name ("egg fountain", "tim hortons") and where two streets
// meet ("king & university") from a planet build's name index, and towns, regions and
// countries from the place index. Each suggestion says what to put in the box, so a
// search box can complete what's typed.
import { nameSearch } from "./namesearch.js";
import { searchPlaces, PLACES } from "./places.js";
import { addressPrefix, addressMatches, crossingIn, crossingPins, nameSuggestions, streetFirst, suggestionLines } from "./match.js";

export { searchPlaces, PLACES };

/** The name index the planet build of 2026-12-18 made (its second). */
export const NAMES = "https://files.furfle.com/site/goblin/planet-names-20261218c";

// How far round `near` to look, with no box given: about 20 km.
const AROUND = 0.18;
// How far round it to look next, for an address with none that near: about 300 km.
const WIDER = 2.7;
const boxAround = ([x, y], r = AROUND) => {
  const dx = r / Math.cos((y * Math.PI) / 180);
  return [x - dx, y - r, x + dx, y + r];
};
const middle = ([w, s, e, n]) => [(w + e) / 2, (s + n) / 2];
const km = (a, b) => Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110.54);
const loose = (s) => String(s ?? "").normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Kinds of place that are a whole town or more, not a thing in one. (The things in one, a
// university or a park, are the name index's: those nearby.)
const SETTLED = new Set(["country", "region", "state", "province", "county", "city", "town", "village", "hamlet", "megacity", "municipality", "localadmin", "locality", "borough", "suburb", "neighbourhood", "quarter", "district"]);
// Of those, the big ones: worth suggesting however far away. Smaller ones, only near.
const BIG = new Set(["country", "region", "state", "province", "county", "city", "megacity"]);
const NEAR_KM = 100;
// A town said last without a comma ("marymoor park seattle"): what's in it, or just outside
// (Marymoor Park, 18 km from Seattle's middle); not what's only far off ("blue jaye": not
// "blue" round Jayena, Spain).
const BY_TOWN_KM = 30;
const pointOf = (f) => f.point ?? f.geometry.coordinates;
const byTown = (f, near) => !f.far || km(pointOf(f), near) <= BY_TOWN_KM;
// How well known a place is (its QRank, in tenths of a power of ten: the place index's q):
// enough to be first anywhere by its name alone (London, Paris, Manchester: 60 and up;
// Union, Kentucky 44); or, within NEAR_KM, enough to be first by name (Kitchener, 53;
// Waterloo, 51), and to come second as its name's typed, within STARTS_KM.
const KNOWN = 58, LOCAL_KNOWN = 50, STARTS_KM = 1000;

/**
 * @typedef {object} Suggestion
 * @property {"address"|"street"|"crossing"|"poi"|"place"} type
 *   (a street: for an address whose number isn't mapped, the street it's on)
 * @property {string} label   what it's called ("327 Northlake Drive", "Tim Hortons")
 * @property {string} detail  what tells it apart: for one from the name index, its town last before
 *   its kind, where the index says ("Waterloo", "near King Street, Waterloo · cafe"); for a
 *   place, its kind and where it is ("city · Ontario, Canada")
 * @property {string} text    what to put in the box to pick it
 * @property {[number, number]} lngLat
 * @property {number[]} [bbox]  a place's box [w, s, e, n]
 */

/**
 * A geocoder over a name index and a place index, opened as it's first asked.
 * @param {object} [opts]
 * @param {string} [opts.names]   the name index's folder (NAMES)
 * @param {string} [opts.places]  the place index's pointer (PLACES)
 * @param {typeof fetch} [opts.fetch]
 */
export function openGeocoder({ names = NAMES, places = PLACES, fetch: fetchFn = globalThis.fetch } = {}) {
  const index = nameSearch(names, { fetch: fetchFn });
  const placesLike = (q, near, limit) => searchPlaces(q, { near, limit, index: places, fetch: fetchFn }).catch(() => []);

  /**
   * Suggestions for what's typed so far, the likeliest first. Things in the name index
   * are looked for in `bbox`, else round `near` (about 20 km), else round the place
   * after a comma ("327 northlake dr, waterloo"); with none of those, only places.
   * @param {string} text
   * @param {{ near?: [number, number], bbox?: number[], limit?: number }} [opts]
   * @returns {Promise<Suggestion[]>}
   */
  async function suggest(text, opts) {
    return withTowns(await find(text, opts));
  }
  async function find(text, { near = null, bbox = null, limit = 8, town = null, streetsToo = true } = {}) {
    let main = String(text ?? "").trim();
    if (!main) return [];
    // "…, waterloo": where to look. (`town`: a place already found, said last without a comma.)
    let where = town;
    const asked = { near, bbox };
    // (A part not begun, "327 northlake drive, w" or "…, kitchener, o": as if not there.)
    if (!where && /,\s*\S?$/.test(main)) main = main.slice(0, main.lastIndexOf(",")).trim();
    const comma = main.lastIndexOf(",");
    if (!where && comma > 0) {
      // "…, kitchener, on": the town and its region together, if what's found is the town
      // so named; else the last part alone.
      const before = main.lastIndexOf(",", comma - 1);
      if (before > 0) {
        const [p] = await placesLike(main.slice(before + 1).trim(), near, 1);
        const said = loose(main.slice(before + 1, comma));
        if (p && (loose(p.name) === said || loose(p.matched) === said)) { where = p; main = main.slice(0, before).trim(); }
      }
      if (!where) {
        [where] = await placesLike(main.slice(comma + 1).trim(), near, 1);
        if (where) main = main.slice(0, comma).trim();
      }
    }
    if (where) { bbox = where.bbox; near = middle(where.bbox); }
    if (!bbox && near) bbox = boxAround(near);
    if (bbox && !near) near = middle(bbox);
    // (Towns and bigger by this name: looked for only where they're shown, not for an
    // address or a crossing.)
    const placesFound = () => (where ? Promise.resolve([]) : placesLike(main, near, limit));
    if (!bbox) return (await placesFound()).map(placeSuggestion);
    const opts = { bbox, near };

    // A house number alone ("35"): the nearest addresses so numbered, then places whose
    // names start with it ("Block 35").
    const number = /^(\d+[a-z]?)$/i.exec(main)?.[1].toLowerCase();
    const addr = addressPrefix(main) || (number ? { number, street: "" } : null);
    if (addr && !addr.street) {
      const [fs, named] = await Promise.all([index.numbered(addr.number, opts), index.like(main, opts)]);
      const at = nearestFirst(addressMatches(fs, { ...addr, prefix: true }), near).map((a) => addressSuggestion(a));
      const also = poiSuggestions(named, main, near, 2);
      return [...at.slice(0, limit - also.length), ...also].slice(0, limit);
    }
    if (addr) {
      const [here, named] = await Promise.all([addressesIn(addr, opts), index.like(main, opts)]);
      // None here: maybe the street's last word or two are a town said without a comma
      // ("827 fairfield victoria"). Only then: else every street's last word ("dr", "du",
      // "str") is looked up as a town, a request or two and up to 200 kB a key.
      const inTowns = !here.length && !where ? await addressesInTown(addr, near) : [];
      let at = [...inTowns, ...here.filter((a) => !inTowns.some((t) => sameSpot(t, a)))];
      // None: the street itself, if there's one so called here, with its number not mapped
      // ("3102 blue jaye lane": Blue Jaye Lane, Twinsburg); first, before any further off.
      const streets = at.length || !streetsToo ? [] : (await index.streetsNamed(addr.street, opts)).slice(0, STREETS).map((f) => streetSuggestion(f, addr.number));
      // None: further away, round `near` (about 300 km).
      if (!at.length && !where) at = await addressesIn(addr, { bbox: boxAround(near, WIDER), near }, null, near);
      // Still none: anywhere, the nearest first, so that there's something while it's
      // typed on ("827 fairf", from Kitchener: 827 Fairfield Road, Victoria).
      if (!at.length && !where) at = nearestFirst(addressMatches(await index.anywhere(addr.number, addr.street), { ...addr, prefix: true }), near).map((a) => addressSuggestion(a, null, near));
      // None in the town said, as far as it's typed ("…, wat": Waterford, say): as if it
      // weren't said, till it's typed far enough to be the right one.
      if (!at.length && !streets.length && where) return find(main, { ...asked, limit });
      // Still none, and the street in more than one word: maybe its last is a town being
      // typed ("827 fairfield v"): those without it, until the town is found. (Addresses
      // only: not the streets starting as what's left does, "3102 blue jaye": Bluebird Trail.)
      const words = addr.street.split(/\s+/);
      if (!at.length && !streets.length && words.length > 1) return find([addr.number, ...words.slice(0, -1)].join(" "), { near, bbox, limit, streetsToo: false });
      const also = poiSuggestions(named, main, near, 2).filter((s) => !at.some((a) => a.label === s.label));
      return [...streets, ...at.slice(0, limit - also.length - streets.length), ...also].slice(0, limit);
    }
    // Street first ("oudegracht 100"): those round `near`, if any; then, as for any
    // name, what's so called ("route 66").
    const back = !addr && streetFirst(main);
    if (back) {
      const [fs, named] = await Promise.all([index.streets(back.street, back.number, opts), index.like(main, opts)]);
      const at = nearestFirst(addressMatches(fs, { ...back, prefix: true }), near).map((a) => addressSuggestion(a));
      if (at.length) {
        const also = poiSuggestions(named, main, near, 2).filter((s) => !at.some((a) => a.label === s.label));
        return [...at.slice(0, limit - also.length), ...also].slice(0, limit);
      }
    }

    const cross = crossingIn(main);
    if (cross) {
      // (The other street not begun, "king and ": only if the first's words are said whole,
      // King Street's; "fish and " is likelier a fish and chips shop than Fisher Mills Road.)
      const whole = cross.b ? 0 : loose(cross.a).split(" ").length;
      const [at, named] = await Promise.all([index.crossings(cross.a, cross.b, opts).then((fs) => fs.filter((f) => f.score >= whole)), index.like(main, opts)]);
      if (at.length) {
        const also = poiSuggestions(named, main, near, 2);
        return [...crossingPins(at, near, limit - also.length).map((c) => crossingSuggestion(c, townAt(at, c))), ...also].slice(0, limit);
      }
    }

    // (Here only, a name alone: further away too, with few near.) A town's station, said
    // with a word for one ("kitchener station", "stazione verona", "zürich hb"): looked
    // for too, as stations are called after their town, not with the word.
    const station = stationQuery(main);
    const [all, found, stations] = await Promise.all([index.like(main, { ...opts, far: true }), placesFound(), station ? stationsCalled(station, main, opts) : []]);
    const named = town ? all.filter((f) => byTown(f, near)) : all;
    // None near: maybe the last word or two are a town said without a comma ("marymoor
    // park seattle", or as far as it's typed, "… sea"): what's so called in the first such
    // town that has any. (Only then, as for addresses: a request or two to look it up.)
    if (!where && !named.some((f) => !f.far)) {
      for (const tries of await townsSaidLast(main, near)) {
        // (Each one's names looked up, and round it, just outside: Marymoor Park is in Redmond,
        // by Seattle; then the first with any, in full.)
        const has = await Promise.all(tries.map(({ rest, place }) => index.like(rest, { bbox: place.bbox, near: middle(place.bbox), far: true }).then((fs) => fs.some((f) => byTown(f, middle(place.bbox))))));
        const i = has.indexOf(true);
        if (i >= 0) return find(tries[i].rest, { town: tries[i].place, limit });
      }
    }
    const others = await (async () => {
    // Towns and bigger, a small one only near ("egg": not Egg, Switzerland, from Kitchener);
    // none for what starts with a number ("35": not 35 Ward, Yangon).
    const kept = /^\d/.test(main) ? [] : found.filter((p) => SETTLED.has(p.kind) && (BIG.has(p.kind) || km(near, middle(p.bbox)) <= NEAR_KM));
    // (A town from the name index that's one of those, so called and in it: once, as the
    // place index has it, "Owen Sound · city · Ontario, Canada".)
    const inside = ([x, y], [w, s, e, n]) => x >= w && x <= e && y >= s && y <= n;
    // (A town or village named just as typed before what's called after it: Tobermory, not
    // Tobermory Airport, which Wikidata knows better.)
    const isTown = (s) => s.settled && loose(s.label) === loose(main);
    const found1 = poiSuggestions(named, main, near, limit).filter((s) => !s.settled || !kept.some((p) => loose(p.name) === loose(s.label) && inside(s.lngLat, p.bbox)));
    const found2 = [...found1.filter(isTown), ...found1.filter((s) => !isTown(s))];
    // (With none near, those further away: after the places, which are what's likelier meant.)
    const far = named.some((f) => f.far) ? found2 : [], pois = far.length ? [] : found2;
    const ps = kept.map(placeSuggestion);
    // A city or bigger named just as typed first ("kitchener"), if it's well known or
    // near: not Union, Kentucky over Union Station, from Toronto. One whose name starts
    // as typed ("kitch", "manc") second, after the best of what's near, if it's as well
    // known and not too far. Then what's in the box ("uptown": Waterloo's, before
    // Mississauga's); then the other places, at least two kept for them.
    const q = loose(main);
    const away = (p) => km(near, middle(p.bbox));
    const exactI = kept.findIndex((p, i) => BIG.has(p.kind) && loose(ps[i].label) === q && (p.q >= KNOWN || (p.q >= LOCAL_KNOWN && away(p) <= NEAR_KM)));
    const exact = exactI >= 0 ? [ps[exactI]] : [];
    const startsI = exact.length || [...q].length < 3 ? -1
      : kept.findIndex((p, i) => BIG.has(p.kind) && loose(ps[i].label).startsWith(q) && p.q >= LOCAL_KNOWN && away(p) <= STARTS_KM);
    const starts = startsI >= 0 ? [ps[startsI]] : [];
    const rest = ps.filter((p) => !exact.includes(p) && !starts.includes(p));
    const room = limit - exact.length - starts.length;
    const keep = Math.min(rest.length, Math.max(2, room - pois.length));
    const shown = pois.slice(0, room - keep);
    return [...exact, ...shown.slice(0, 1), ...starts, ...shown.slice(1), ...rest.slice(0, keep), ...far].slice(0, limit);
    })();
    if (!stations.length) return others;
    // The word typed out (or a short one whole, "hb"): the stations first, unless something
    // is called just as typed ("union station": Union Station, not the subway's Union).
    // Begun ("kitchener st", a street maybe): after the rest.
    const also = others.filter((o) => !stations.some((s) => s.label === o.label && km(s.lngLat, o.lngLat) < 0.5));
    const first = station.sure && !others.some((o) => loose(o.label) === loose(main));
    return (first ? [...stations.slice(0, 2), ...also] : [...also, ...stations]).slice(0, limit);
  }

  // Stations called `name` or starting so ("verona": Verona Porta Nuova; as typed so far,
  // when it's typed after the word: "stazione ver"), in the box or
  // (none there) further away: one named as typed first ("Union Station"), then one named
  // just `name` ("Union"), then the best known, then the nearest. (A station's platforms
  // and entrances, of its name and close by, are one.)
  async function stationsCalled({ name, begun }, typed, { bbox, near }) {
    const q = loose(name), all = loose(typed);
    const fs = (await index.like(name, { bbox, near, far: true })).filter((f) => isStation(f.properties) && (loose(f.properties.name) === q || loose(f.properties.name).startsWith(begun ? q : `${q} `)));
    const best = (s) => nearestNamed(fs, { label: s.text, lng: s.lngLat[0], lat: s.lngLat[1] });
    return poiSuggestions(fs, name, near, 8)
      .map((s) => ({ s, typed: loose(s.text) === all, exact: loose(s.text) === q, qrank: best(s)?.qrank || 0, km: km(near, s.lngLat) }))
      .sort((a, b) => b.typed - a.typed || b.exact - a.exact || b.qrank - a.qrank || a.km - b.km)
      .map((x) => x.s);
  }

  // Addresses numbered as typed on a street starting as typed, in the box, nearest first.
  // (`from`: say how far each is from there, where it has no town.)
  async function addressesIn(addr, { bbox, near }, town = null, from = null) {
    const fs = await index.addresses(addr.number, addr.street, { bbox, near });
    return nearestFirst(addressMatches(fs, { ...addr, prefix: true }), near).map((a) => addressSuggestion(a, town, from));
  }
  // The same, with the street's last word or two a town ("fairfield victoria", or as far
  // as it's typed, "fairfield vic"): in each town or bigger so called (at most five),
  // the likeliest first.
  async function addressesInTown(addr, near) {
    const tries = await townsSaidLast(addr.street, near);
    return (await Promise.all(tries.flat().map(({ rest, place }) => addressesIn({ number: addr.number, street: rest }, { bbox: place.bbox, near: middle(place.bbox) }, place)))).flat();
  }
  // The towns or bigger that the last two words, then the last one, of `text` may be
  // ("fairfield victoria", or as far as it's typed, "fairfield vic"): for each, a list of
  // { rest, place }, at most five, the likeliest first.
  async function townsSaidLast(text, near) {
    const words = String(text).trim().split(/\s+/);
    const tries = [];
    for (let k = Math.min(2, words.length - 1); k >= 1; k--) {
      const said = words.slice(-k).join(" "), rest = words.slice(0, -k).join(" ");
      // (The last word may be the start of the town's name, still being typed: "vic".)
      // (Only as the start of one that's well known or near, though: "sea", Seattle; not
      // "jaye", Jayena, Spain, from Kitchener.)
      const begun = (p) => p.q >= LOCAL_KNOWN || (near && km(near, middle(p.bbox)) <= NEAR_KM);
      const fits = (p) => loose(p.name) === loose(said) || (k === 1 && [...said].length >= 3 && loose(p.name).startsWith(loose(said)) && begun(p));
      // (The first three, and the next two big ones: so that villages named just so,
      // "victor", don't keep out the city it's the start of, Victoria.)
      const firstAndBig = (ps) => [...ps.slice(0, 3), ...ps.slice(3).filter((p) => BIG.has(p.kind)).slice(0, 2)];
      tries.push(placesLike(said, null, 8).then((ps) => firstAndBig(ps.filter((p) => SETTLED.has(p.kind) && fits(p))).map((place) => ({ rest, place }))));
    }
    return Promise.all(tries);
  }

  // Each suggestion's town, from its id (`town`, left out of what's returned): last in
  // its second line, before its kind ("near King Street, Waterloo · cafe"); an address's,
  // unless the address says one or it was looked for in one. A town, village or part of
  // one from the name index: what it is, then the town it's in, if another ("village";
  // "neighbourhood · Waterloo"), as the place index's are.
  async function withTowns(list) {
    const names = await Promise.all(list.map((s) => index.townOf(s.town).catch(() => null)));
    return list.map(({ town: _, away = "", where = "", kind = "", settled = false, place = "", ...s }, i) => {
      const town = names[i]?.name || "";
      if (s.type === "poi" && settled) return { ...s, detail: [place.replace(/_/g, " "), loose(town) !== loose(s.label) ? town : ""].filter(Boolean).join(" · ") };
      if (s.type === "address") return { ...s, detail: s.detail || town || away };
      if (s.type === "crossing" || s.type === "street") return { ...s, detail: town };
      if (s.type === "poi") return { ...s, detail: [where && town ? `${where}, ${town}` : where || town, kind].filter(Boolean).join(" · ") };
      return s;
    });
  }

  return {
    suggest,
    /** What's been read of the name index so far: { bytes, requests }. */
    traffic: async () => ({ ...(await index.traffic()) }),
  };
}

// Words for a railway station, after its town's name ("kitchener station", "zürich hb")
// or before it ("stazione verona", "gare de lyon"), as loose() writes them.
const STATION_AFTER = ["station", "stn", "hauptbahnhof", "hbf", "hb", "bahnhof", "bhf", "gare", "stazione", "estacion", "estacao", "stacja", "dworzec", "nadrazi"];
const STATION_BEFORE = new Set(["station", "stazione", "gare", "bahnhof", "estacion", "estacao", "stacja", "dworzec", "nadrazi"]);
const STATION_SHORT = new Set(["stn", "hbf", "hb", "bhf"]); // (whole as typed: sure)
const OF = new Set(["de", "di", "du", "del", "della", "do", "da", "d"]);
/** A station asked for by a word for one and a name: { name, sure, begun } (sure: the word
 *  typed out, or a short one whole; else just begun, "kitchener st"; begun: the name after
 *  the word, maybe still being typed, "stazione ver"), or null. */
export function stationQuery(text) {
  const words = loose(text).split(" ").filter(Boolean);
  if (words.length < 2) return null;
  const last = words.at(-1);
  const after = last.length >= 2 && STATION_AFTER.find((w) => w.startsWith(last));
  if (after) {
    // ("kitchener train station", "railway station")
    const name = words.slice(0, -1).filter((w, i, ws) => !(i === ws.length - 1 && ws.length > 1 && (w === "train" || w === "railway"))).join(" ");
    if ([...name].length >= 3) return { name, sure: last.length >= 3 || STATION_SHORT.has(last) };
  }
  if (STATION_BEFORE.has(words[0])) {
    const name = words.slice(OF.has(words[1]) ? 2 : 1).join(" ");
    if ([...name].length >= 3) return { name, sure: true, begun: true };
  }
  return null;
}
const isStation = (p) => p.railway === "station" || p.railway === "halt" || p.public_transport === "station";

const nearestFirst = (as, near) => as.sort((a, b) => km(near, [a.lng, a.lat]) - km(near, [b.lng, b.lat]));
// (`place`: the town it was looked for in, which it then says; else the town its address
// says. `town` and `away`: for withTowns, which says the index's town, else how far it is
// from `from`.)
const addressSuggestion = (a, place = null, from = null) => {
  const [label, town = ""] = a.label.split(/, (?=[^,]+$)/);
  const away = from ? `${Math.round(km(from, [a.lng, a.lat])).toLocaleString("en")} km away` : "";
  const where = place ? [place.name, place.context].filter(Boolean).join(", ") : town || a.city || "";
  return { type: "address", label, detail: where, text: place ? `${label}, ${place.name}` : a.label, lngLat: [a.lng, a.lat], town: a.town, away };
};
const sameSpot = (a, b) => a.label === b.label && km(a.lngLat, b.lngLat) < 0.1;
// A street, for an address on it whose number isn't mapped: what's typed, the number
// with the street's name, to pick it.
const streetSuggestion = (f, number) => ({ type: "street", label: f.properties.name, detail: "", text: `${number} ${f.properties.name}`, lngLat: f.geometry.coordinates, town: f.town });
// (At most this many of them: a street so called in each of two towns.)
const STREETS = 2;
const crossingSuggestion = (c, town) => ({ type: "crossing", label: c.label, detail: "", text: c.label, lngLat: [c.lng, c.lat], town });
// The feature of a pin's name nearest it (namedPins makes one pin of several), and its town.
const nearestNamed = (features, pin) => {
  let best = null, bestD = Infinity;
  for (const f of features) {
    if (f.properties.name !== pin.label && f.properties.alt_name !== pin.label) continue;
    const [x, y] = f.point || f.geometry.coordinates;
    const d = Math.hypot(x - pin.lng, y - pin.lat);
    if (d < bestD) (best = f), (bestD = d);
  }
  return best;
};
const townAt = (features, pin) => nearestNamed(features, pin)?.town;
const placeSuggestion = (p) => ({ type: "place", label: p.name, detail: [p.kind?.replace(/_/g, " "), p.context].filter(Boolean).join(" · "), text: p.context ? `${p.name}, ${p.context.split(", ")[0]}` : p.name, lngLat: middle(p.bbox), bbox: p.bbox });

// Whether a feature is a town or bigger, or a part of one, and which ({ settled, place }).
const settledOf = (f) => (SETTLED.has(f?.properties.place) ? { settled: true, place: f.properties.place } : { settled: false });
// Places by name: one per place, with where it is when it has no address ("near King
// Street", worked out when the index was built).
function poiSuggestions(features, typed, near, limit) {
  const pins = nameSuggestions(features, typed, limit, { near });
  const streets = new Map();
  for (const p of pins) {
    let best = null, bestD = 1e-3;
    for (const f of features) {
      if (!f.where || (f.properties.name !== p.label && f.properties.alt_name !== p.label)) continue;
      const [x, y] = f.point || f.geometry.coordinates;
      const d = Math.hypot(x - p.lng, y - p.lat);
      if (d < bestD) (best = f), (bestD = d);
    }
    if (best) streets.set(`${p.lng},${p.lat}`, best.where);
  }
  return suggestionLines(pins, streets).map((line, i) => ({ type: "poi", label: line.name, detail: line.detail, text: pins[i].label, lngLat: [pins[i].lng, pins[i].lat], town: townAt(features, pins[i]), where: line.where, kind: line.kind, ...settledOf(nearestNamed(features, pins[i])) }));
}
