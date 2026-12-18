// SPDX-License-Identifier: AGPL-3.0-only
// Towns, regions and countries by name, from chat-maps/data-places' place index
// (one static file, read by byte range). As chat-maps/website js/core/places.js
// ranks them, less what's only the map's.
import { searchPlaces as searchIndex, normalize, REGION_ABBR } from "@cldellow/places";

/** The pointer to the current place index. */
export const PLACES = "https://files.furfle.com/site/places/latest.json";

// Each byte range read at its own address (?r=…, which the bucket ignores): the browser
// reads requests for one address one after another, as its cache may answer the next
// from the last, even when they ask for different ranges.
// (One wrapper per fetch function: @cldellow/places keeps the index it opened, and the
// pointer it read, per fetch function, so a new one each search read them again each time.)
const wrapped = new WeakMap();
const rangeFetch = (fetchFn) => {
  if (!wrapped.has(fetchFn)) wrapped.set(fetchFn, (url, init) => {
    const range = init?.headers?.Range ?? init?.headers?.range;
    const m = typeof url === "string" && range && /^bytes=(\d+)-(\d*)$/.exec(range);
    return fetchFn(m ? `${url}${url.includes("?") ? "&" : "?"}r=${m[1]}-${m[2]}` : url, init);
  });
  return wrapped.get(fetchFn);
};

// Codes that are words too ("on", "me"): a region only after a comma ("Waterloo, ON").
const WORDLIKE_ABBR = new Set(["on", "me", "or", "oh", "ok", "hi", "de", "co", "la", "al", "id", "ne", "ma", "pa", "us", "mo", "mi", "ms", "in", "ar", "nu"]);
/** The region a code alone stands for ("bc": "british columbia"), or null. */
export const regionOfCode = (text) => {
  const w = normalize(text);
  return REGION_ABBR[w] && !WORDLIKE_ABBR.has(w) ? REGION_ABBR[w] : null;
};

const isNamed = (p, q) => normalize(p.name) === q || (p.matched != null && normalize(p.matched) === q);

/**
 * Places by name, as you type ("waterl", "waterloo ontario"), the likeliest first:
 * [{ osm, name, kind, context, bbox [w,s,e,n], matched? }]. Places that would look the
 * same in a list (OSM's two relations for Paris, city and département) once; a region's
 * code alone ("bc") the region first, not a place called that (Boston College is "BC").
 * @param {object} [opts]  limit (8), near [lng, lat], fetch, index (the pointer's URL)
 */
export async function searchPlaces(query, { limit = 8, near, fetch: fetchFn = globalThis.fetch, index = PLACES } = {}) {
  const opts = { near, index, fetch: rangeFetch(fetchFn) };
  const found = await searchIndex(query, { ...opts, limit: limit * 2 });
  const code = regionOfCode(query);
  if (code) {
    const [r] = await searchIndex(code, { ...opts, limit: 1 });
    if (r && isNamed(r, normalize(code))) found.unshift(r);
  }
  const seen = new Set();
  return found.filter((p) => { const k = `${p.name}|${p.context}|${p.bbox}`; return !seen.has(k) && seen.add(k); }).slice(0, limit);
}
