// SPDX-License-Identifier: MIT
// Pins by name or address from a sidecar's name index (js/goblin/names.js, #334): as
// features js/core/pins.js picks among, as from js/core/data.js's queries, but read
// from a block or two of the index instead of every tile of the area. Each area of the
// index the map's box touches (js/goblin/names.js areasFor) is searched, side by side.
import { streetStarts } from "./match.js";
import { openNames, nameFeature, addressFeature, streetAddresses, cellsOf, cellOf, likeliest, tierKeys, boxCells, plainStreet, LOCAL_ZOOM, LOCAL_MAX, NAMED_BLOCKS } from "./names.js";
import { norm } from "./normalize.js";

// Whether a feature from the index is in the box, by its point (a square's middle).
const within = (f, bbox) => {
  const [x, y] = f.point || f.geometry.coordinates;
  return !bbox || (x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3]);
};

/** The index at `base`, opened when first asked. */
export function nameSearch(base, options) {
  let opened = null;
  const open = () => (opened ||= openNames(base, options).catch((err) => { opened = null; throw err; }));
  // What `fn` finds in each area the box touches, side by side, all together.
  const inAreas = async (bbox, near, fn) => {
    const ix = await open();
    return (await Promise.all(ix.areasFor(bbox, near).map((id) => fn(ix, id)))).flat();
  };
  // The tiers table's likeliest starting as `q` round `near`: of its cell at each of
  // AROUND_ZOOMS and that cell's siblings; at the finest, of its 3 by 3 cells' siblings (a
  // place just over the edge of its siblings' is as near: Tobermory, from the peninsula's
  // south). None without a tiers table.
  const around = async (q, near) => {
    const ix = await open();
    if (!ix.index.tables.tiers) return [];
    const ring = (z) => {
      const [x, y] = cellOf(near, z).split("/").map(Number), out = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(`${z}/${x + dx}/${y + dy}`);
      return out;
    };
    const rows = (await Promise.all(AROUND_ZOOMS.map((z, i) => likeliest(ix, i ? [`${z}/${cellOf(near, z)}`] : ring(z), q, { kin: true })))).flat();
    return [...new Set(rows)].filter((r) => +r.flags & 2 && nameKeysStartingWith(r, q)).map(nameFeature);
  };
  // What's called as typed anywhere on the planet, by its name and then its street
  // ("marymoor park", "starbucks pike place"): the namesall table's, if there are few
  // enough (ANY_BLOCKS blocks; else none read, only its pages: "starbucks" alone).
  const anyNamed = async (q) => {
    const ix = await open();
    if (!ix.index.tables.namesall) return [];
    const { rows, more } = await ix.search("namesall", q, { area: "", maxBlocks: ANY_BLOCKS });
    return more ? [] : rows.filter((r) => +r.flags & 2).map(nameFeature);
  };
  // One letter typed: the tiers table's groups starting so, of the cells ONE_ZOOM round
  // `near` (its parent's, 16 of them: ~150 km), each of them its group's likeliest; the
  // box's of those. (A block or three, 30-80 kB round Kitchener.)
  const oneLetter = async (q, bbox, near) => {
    const ix = await open();
    if (!ix.index.tables.tiers) return [];
    const [x, y] = cellOf(near, ONE_ZOOM).split("/").map(Number);
    const { rows } = await ix.search("tiers", `${ONE_ZOOM - 2}/${x >> 2}/${y >> 2}|${q}`, { area: "", maxBlocks: ONE_BLOCKS, partial: true });
    return [...new Set(rows)].filter((r) => +r.flags & 2 && nameKeysStartingWith(r, q)).map(nameFeature).filter((f) => within(f, bbox));
  };
  return {
    /** What's read so far: { bytes, requests }. */
    traffic: async () => (await open()).traffic,
    /** A town by its id (a feature's `town`): { name, place, lngLat }, or null. */
    townOf: async (id) => (id ? (await open()).townOf(id) : null),
    /** Places to suggest for "pin <typed>" (js/core/pins.js nameSuggestions picks among
     *  them): in a town or a city, every place of the area whose name has a word starting
     *  so (from the local table, by its map cells), so that typing on never finds more; in
     *  a bigger area, or a cell with too many to read, the likeliest (the top table). From two
   *  letters ("td"); at two, none if there are too many to read (the top table's are by three). */
    /** What's called as typed anywhere, by its name then its street ("starbucks pike place"):
     *  the namesall table's, if few enough (none for an index without it). */
    anywhereNamed: async (typed) => anyNamed(norm(typed).trim()),
    async like(typed, { bbox, near, far = false }) {
      const q = norm(typed).trim();
      const n = [...q].length;
      if (n < 2) return n && near ? oneLetter(q, bbox, near) : [];
      let tiers = null;
      const rows = await inAreas(bbox, near, async (ix, id) => {
        // (The tiers table's, every area's as one, read once for all of them.)
        const top = async () => (ix.index.tables.tiers ? (tiers ||= likeliest(ix, cellsOf(bbox, near), q)) : likeliest(ix, cellsOf(bbox, near), q, { area: id })).then((rows) => rows.filter((x) => nameKeysStartingWith(x, q)));
        const cells = localCells(ix, bbox, near);
        if (cells) {
          // The cells near `near` first; the rest of the box's only if they have too few.
          const inCell = (c) => ix.search("local", `${c}|${q}`, { area: id, maxBlocks: LOCAL_BLOCKS });
          const [first, rest] = nearFirst(cells, near);
          let found = await Promise.all(first.map(inCell));
          const shown = found.flatMap((r) => r.rows).filter((r) => +r.flags & 2 && nameKeysStartingWith(r, q)).length;
          if (rest.length && (shown < NAMES_ENOUGH || found.some((r) => r.more))) found = [...found, ...(await Promise.all(rest.map(inCell)))];
          const more = found.some((r) => r.more);
          return more && n < 3 ? [] : more ? [...found.flatMap((r) => r.rows), ...(await top())] : found.flatMap((r) => r.rows);
        }
        // Every place so called, if they're few enough to read; else the likeliest.
        const [all, likely] = await Promise.all([ix.search("names", q, { area: id }), n === 3 ? top() : null]);
        return !all.more ? all.rows : n < 3 ? [] : likely || (await top());
      });
      const here = [...new Set(rows)].filter((r) => +r.flags & 2).map(nameFeature).filter((f) => within(f, bbox));
      // With `far`: none in the box, and four letters typed (not a slip, "kiy"), the
      // likeliest further away too
      // (the tiers table's, round `near` at each of AROUND_ZOOMS: a town 50 km off,
      // "tobermory"; a city's station across the planet, "wien hauptbahnhof").
      if (!far || here.length || n < FAR_LETTERS || !near) return here;
      // (And what's so called, or so called on a street so called, anywhere: in the box,
      // if its street is what found it. Each said to be from further away: `far`.)
      const [round, any] = await Promise.all([around(q, near), anyNamed(q)]);
      const at = (f) => `${f.properties.name}|${(f.point || f.geometry.coordinates).join(",")}`;
      const seen = new Set(round.map(at));
      return [...round.filter((f) => !within(f, bbox)), ...any.filter((f) => !seen.has(at(f)))].map((f) => (within(f, bbox) ? f : { ...f, far: true }));
    },
    /** Reads ahead what like() will want, while "pin <typed>" is short of 3 letters: the
     *  pages for it, and at two letters every place of the area's cells starting so (if not
     *  too many), so that what's typed next is found with nothing more read. */
    async warm(typed, { bbox, near }) {
      const q = norm(typed).trim();
      const n = [...q].length;
      if (n >= 3) return;
      await inAreas(bbox, near, async (ix, area) => {
        const cells = localCells(ix, bbox, near);
        if (!cells) return void (n && (await Promise.all([ix.warm("names", q, { area }), ...(ix.index.tables.tiers ? tierKeys(cellsOf(bbox, near), q).map((k) => ix.warm("tiers", k, { area: "", maxPages: 2 })) : cellsOf(bbox, near).map((c) => ix.warm("top", `${c}|${q}`, { area, maxPages: 2 })))])));
        if (n === 2) await Promise.all(cells.map((c) => ix.search("local", `${c}|${q}`, { area, maxBlocks: LOCAL_BLOCKS })));
        else await Promise.all(cells.map((c) => ix.warm("local", `${c}|${q}`, { area, maxPages: 64 })));
      });
    },
    /** Reads ahead, for an area just picked, the index and the pages of its cells. */
    async prepare({ bbox, near }) {
      await inAreas(bbox, near, async (ix, area) => {
        const cells = localCells(ix, bbox, near);
        if (cells) await Promise.all(cells.map((c) => ix.warm("local", `${c}|`, { area, maxPages: 64 })));
      });
    },
    /** Places called `name`, or with it as words in a longer name ("pin casa loma"), for
     *  js/core/pins.js pinsForName. */
    async named(name, { bbox }) {
      const q = norm(name).trim();
      if (!q) return [];
      const rows = await inAreas(bbox, null, async (ix, id) => (await ix.search("names", q, { area: id, maxBlocks: NAMED_BLOCKS, partial: true })).rows);
      return rows.filter((r) => r.key === q || r.key.startsWith(`${q} `)).map(nameFeature).filter((f) => within(f, bbox));
    },
    /** Where two streets meet ("pin king and university", #350): points where a street whose
     *  words start as `a`'s do ("king st n": King Street North) meets one whose words start
     *  as `b`'s, a feature a point, called "A & B" in the order said. `best`: only those with
     *  the most words said whole ("king and queen": King Street & Queen Street, not
     *  Kingsway Crescent & Queensway Drive, if there's one). With `b` short of two letters
     *  ("pin king and", "king and q"), only those whose row has `a`'s first: not all of
     *  them, but read without reading every street of a letter. */
    async crossings(a, b, { bbox, best = false }) {
      const p = norm(a).trim(), q = norm(b).trim();
      if (!p) return [];
      // A pair is one row, its names in order (js/goblin/names.js CROSS_FIELDS): under the
      // first word of the one said first in order, so the other is the row's second; unless
      // one's first word starts the other's, when either can be first: under the shorter.
      const [p1, q1] = [p.split(" ")[0], q.split(" ")[0]];
      const short = [...q1].length < 2;
      const under = short ? p1 : p1.startsWith(q1) ? q1 : q1.startsWith(p1) ? p1 : p1 < q1 ? p1 : q1;
      const rows = await inAreas(bbox, null, async (ix, id) => (await ix.search("cross", under, { area: id, maxBlocks: NAMED_BLOCKS, partial: true })).rows);
      const byPoint = new Map();
      for (const r of rows) {
        const [ka, kb] = r.key.split("|");
        // (Either way round: the names said, the row's names as they match.)
        const ab = [wordsStart(ka, p), wordsStart(kb, q)], ba = short ? [-1, -1] : [wordsStart(kb, p), wordsStart(ka, q)];
        const fit = [[ab, `${r.a} & ${r.b}`], [ba, `${r.b} & ${r.a}`]].filter(([[x, y]]) => x >= 0 && y >= 0).sort((m, n) => n[0][0] + n[0][1] - (m[0][0] + m[0][1]))[0];
        if (!fit) continue;
        const score = fit[0][0] + fit[0][1], at = `${r.x},${r.y}`;
        if (!byPoint.has(at) || byPoint.get(at).score < score) byPoint.set(at, { score, name: fit[1], x: +r.x / 1e5, y: +r.y / 1e5, town: r.town });
      }
      let found = [...byPoint.values()].map((c) => ({ type: "Feature", properties: { name: c.name }, score: c.score, ...(c.town ? { town: c.town } : {}), geometry: { type: "Point", coordinates: [c.x, c.y] } })).filter((f) => within(f, bbox));
      if (best) { const top = Math.max(...found.map((f) => f.score)); found = found.filter((f) => f.score === top); }
      return found;
    },
    /** Places numbered `number`, on any street ("35"): those of the map cell round `near`
     *  (the addrcell table), and of the box's other cells only if it has too few. Of a
     *  bigger box, those of the part round `near` (ROUND), then WIDER_ROUND; with too few
     *  there still (the middle of a province), some of the planet's that are in the box. */
    async numbered(number, { bbox, near }) {
      const said = `${String(number).toLowerCase()} `;
      const ix = await open();
      const inBox = (rows) => rows.map(addressFeature).filter((f) => within(f, bbox));
      const cells = addressCells(ix, bbox, near);
      const [first, rest] = cells ? nearFirst(cells, near) : [cellsRound(ix, bbox, near, ROUND), cellsRound(ix, bbox, near, WIDER_ROUND)];
      const found = inBox(await inCells(ix, first, "addrcell", said));
      if (found.length >= ENOUGH) return found;
      found.push(...inBox(await inCells(ix, rest.filter((c) => !first.includes(c)), "addrcell", said)));
      if (found.length >= ENOUGH || cells) return found;
      return inBox((await ix.search("addrall", said, { area: "", maxBlocks: NAMED_BLOCKS, partial: true })).rows);
    },
    /** Places numbered `number` on a street starting as `street` does, typed street first
     *  ("oudegracht 100"): from the addrst table, a row per street of a map cell with all
     *  its numbers, those of the cells round `near` (and of the box's others only if they
     *  have too few). A street as typed, else (its short forms: "queen st w", Queen Street
     *  West) every street of its first word; js/core/pins.js addressMatches tells the rest.
     *  None for an index with no addrst, or a box too big. */
    async streets(street, number, { bbox, near }) {
      const s = plainStreet(street || ""), word = s.split(" ")[0];
      const ix = await open();
      const cells = ix.index.tables.addrst && word ? addressCells(ix, bbox, near) : null;
      if (!cells) return [];
      const inBox = (rows) => rows.flatMap((r) => streetAddresses(r, number)).map(addressFeature).filter((f) => within(f, bbox));
      const look = async (cs) => {
        const found = inBox(await inCells(ix, cs, "addrst", s));
        return found.length || s === word ? found : inBox(await inCells(ix, cs, "addrst", `${word} `));
      };
      const [first, rest] = nearFirst(cells, near);
      const found = await look(first);
      if (found.length >= ENOUGH || !rest.length) return found;
      return [...found, ...(await look(rest))];
    },
    /** Places numbered `number` on a street starting as `street` does, for "pin 35 dekay":
     *  those of the box's cells (addrcell), by the street's first letter, so typing it on
     *  reads no more; for a box too big for that (looking further, with none near), the
     *  planet's (addrall), by its first STREET_LETTERS. js/core/pins.js addressMatches tells
     *  the rest. */
    async addresses(number, street, { bbox, near }) {
      const ix = await open(), cells = addressCells(ix, bbox, near);
      const look = async (start) => {
        const said = `${String(number).toLowerCase()} ${start}`;
        return cells ? inCells(ix, cells, "addrcell", said) : (await ix.search("addrall", said, { area: "", maxBlocks: NAMED_BLOCKS, partial: true })).rows;
      };
      const rows = (await Promise.all(streetStarts(street || "", cells ? 1 : STREET_LETTERS).map(look))).flat();
      return rows.map(addressFeature).filter((f) => within(f, bbox));
    },
    /** Places numbered `number` on a street starting as `street` does, as far as it's
     *  typed ("827 fairf"), anywhere (the addrall table): for when there are none nearer.
     *  A few blocks at most: with the street typed, there are rarely more. */
    async anywhere(number, street) {
      const ix = await open();
      const s = plainStreet(street || "");
      if (!ix.index.tables.addrall || !s) return [];
      const { rows } = await ix.search("addrall", `${String(number).toLowerCase()} ${s}`, { area: "", maxBlocks: ANYWHERE_BLOCKS, partial: true });
      return rows.map(addressFeature);
    },
  };
}

const ANYWHERE_BLOCKS = 4, ANY_BLOCKS = 4;
// None found in the box, with this much typed: those further away (like()), from the tiers
// table's cells round `near` at these zooms (z8: within about 300 km; z6, 1,200; z4, 5,000;
// z2, the planet).
const FAR_LETTERS = 4, AROUND_ZOOMS = [8, 6, 4, 2];

// The box's map cells for the addrcell table (an address under its z10 cell), if it has
// one and the box isn't too big for it (a town's, or round `near`: a few; not the
// wider look, about 300 km).
const addressCells = (ix, bbox, near) => {
  if (!ix.index.tables.addrcell || !bbox) return null;
  const cells = boxCells(bbox, near || [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2], LOCAL_ZOOM);
  return cells.length && cells.length <= ADDRESS_CELLS ? cells : null;
};
const ADDRESS_CELLS = 16;
// A bigger box's cells round `near` (in it, or its nearest point): the part of it within
// `r`° of that.
const cellsRound = (ix, bbox, near, r) => {
  if (!ix.index.tables.addrcell || !bbox) return [];
  const [w, s, e, n] = bbox, [x, y] = near || [(w + e) / 2, (s + n) / 2];
  const at = [Math.min(e, Math.max(w, x)), Math.min(n, Math.max(s, y))];
  return boxCells([Math.max(w, at[0] - r), Math.max(s, at[1] - r), Math.min(e, at[0] + r), Math.min(n, at[1] + r)], at, LOCAL_ZOOM);
};
const ROUND = 0.35, WIDER_ROUND = 1.2; // (up to 9 cells or so, then 60 or more)
// How much of a street addrall is read by: by one letter, a common number's rows are more
// than NAMED_BLOCKS, so some are missed.
const STREET_LETTERS = 3;
// A box's cells (nearest `near` first): those within NEAR_KM of it, read first, and the rest,
// read only if those have too few (fewer than ENOUGH addresses for a number alone,
// NAMES_ENOUGH places for a name). What's near is likelier what's wanted, and a few cells
// are a few reads, not a few for each of up to 16. (Within a distance, not the one cell
// `near` is in: that one alone loses what's just over its edge, Kitchener City Hall 3 km
// away for "ki". Tried with bench/typing.mjs: 2 km, 5 and 10.)
const NEAR_KM = 5, ENOUGH = 3, NAMES_ENOUGH = 8;
const nearFirst = (cells, near) => {
  const first = near ? cells.filter((c, i) => i === 0 || kmToBox(near, cellBox(c)) <= NEAR_KM) : cells;
  return [first, cells.filter((c) => !first.includes(c))];
};
// A table's rows under each cell starting `said`, in each area the cell touches, side by side.
const inCells = async (ix, cells, table, said) => {
  const areas = ix.index.areas || [{ id: "", box: [-180, -90, 180, 90] }];
  const reads = cells.flatMap((c) => areas.filter((a) => meets(a.box, cellBox(c))).map((a) => ix.search(table, `${c}|${said}`, { area: a.id, maxBlocks: NAMED_BLOCKS, partial: true })));
  return (await Promise.all(reads)).flatMap((r) => r.rows);
};
// How far a point is from a box, in km (0 inside it).
const kmToBox = ([x, y], [w, s, e, n]) => Math.hypot(Math.max(w - x, 0, x - e) * Math.cos((y * Math.PI) / 180), Math.max(s - y, 0, y - n)) * 111;
const meets = ([w, s, e, n], b) => w <= b[2] && e >= b[0] && s <= b[3] && n >= b[1];
// A map cell's box ("10/x/y": [w, s, e, n]).
const cellBox = (cell) => {
  const [z, x, y] = cell.split("/").map(Number), k = 2 ** z;
  const lat = (yy) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / k))) * 180) / Math.PI;
  return [(x / k) * 360 - 180, lat(y + 1), ((x + 1) / k) * 360 - 180, lat(y)];
};

// An area's cells in the local table, if it has one and the area isn't too big for it.
const localCells = (ix, bbox, near) => {
  if (!ix.index.tables.local) return null;
  const cells = boxCells(bbox, near, LOCAL_ZOOM);
  return cells.length && cells.length <= LOCAL_MAX ? cells : null;
};
// The most blocks read of a cell for what's typed (~2.5 kB each): more, and it's top's best instead.
const LOCAL_BLOCKS = 24;

// Whether a name's words start as those said do, each ("king st n": "king street north"): how
// many of them are the word whole (-1: they don't start so).
const wordsStart = (key, said) => {
  const k = key.split(" "), s = said.split(" ");
  if (s.length > k.length) return -1;
  let whole = 0;
  for (let i = 0; i < s.length; i++) {
    if (!k[i].startsWith(s[i])) return -1;
    if (k[i] === s[i]) whole++;
  }
  return whole;
};

// Whether one of a row's names has a word from which it starts as q does.
const ONE_ZOOM = 10, ONE_BLOCKS = 8;
const nameKeysStartingWith = (row, q) => [row.name, row.also].some((v) => v && ` ${norm(v).trim()}`.includes(` ${q}`));
