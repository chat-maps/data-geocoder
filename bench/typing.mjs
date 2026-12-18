// SPDX-License-Identifier: AGPL-3.0-only
// What a person typing costs: each query in queries.json typed a character at a time,
// as someone would, into one search box. Each keystroke asks for suggestions (unless
// the next comes within the debounce), without waiting for the last to answer, as a
// search box does. It reports what was read over the network (all of it: the name
// index and the place index), with a browser's cache in front, in bytes as sent; how
// long after the last key the final suggestions came; whether what's wanted is in the
// top 3 then; whether, once shown, it went away as more was typed (LOST); and the
// keys at which nothing at all was shown (BLANK).
//
// A query's "expect" is a part of the wanted label; with "exact", the whole label; with
// "detail", a part its second line must have too. With "first", it must be first, not
// only in the top 3. "same" lists labels of what is the same thing (a station's other
// parts): one of them in the top 3 beside it is shown twice (TWICE).
//
//   node bench/typing.mjs [--names URL] [--debounce MS] [--wpm N] [--typos P]
//                         [--seed N] [--warm] [--fast] [--only TEXT] [--near PLACE]
//                         [--json FILE]
//
// --warm: one geocoder for every query, as one visit with many searches; else a fresh
//         one (and an empty cache) each, as a first search.
// --fast: don't wait between keys; ask for each keystroke's suggestions only once the
//         last's came. Quicker, and its requests and bytes are about the same, but no
//         times worth reading.
// --trace: (with --fast) each keystroke's reads, time and top three.
// --typos P: a slip, a key beside the right one, then backspace, with chance P a key.
import { open, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { brotliCompressSync, gzipSync, constants as zlib } from "node:zlib";
import { openGeocoder, NAMES } from "../src/index.js";

const { values: opt } = parseArgs({
  options: {
    names: { type: "string", default: NAMES },
    debounce: { type: "string", default: "0" },
    wpm: { type: "string", default: "40" },
    typos: { type: "string", default: "0.03" },
    seed: { type: "string", default: "1" },
    warm: { type: "boolean", default: false },
    fast: { type: "boolean", default: false },
    only: { type: "string" },
    near: { type: "string" },
    trace: { type: "boolean", default: false },
    json: { type: "string" },
  },
});
const debounce = +opt.debounce;
const { places, queries } = JSON.parse(await readFile(new URL("./queries.json", import.meta.url), "utf8"));

// A small seeded random, so each run types the same.
let seed = +opt.seed >>> 0 || 1;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
// Time between keys: about 60000 / (wpm × 5) ms, some much slower (a pause to think).
const gap = () => {
  const mean = 60000 / (+opt.wpm * 5);
  const g = mean * Math.exp(0.5 * Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand()) - 0.125);
  return rand() < 0.05 ? g + 600 : g;
};
const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const beside = (c) => {
  for (const row of ROWS) {
    const i = row.indexOf(c);
    if (i >= 0) return row[i + (i > 0 && (i === row.length - 1 || rand() < 0.5) ? -1 : 1)];
  }
  return null;
};
// The keys typed, as what the box holds after each, and when.
function keystrokes(text) {
  const out = [];
  let t = 0, box = "";
  for (const c of text) {
    const slip = /[a-z]/.test(c) && rand() < +opt.typos && beside(c);
    if (slip) {
      out.push({ t: (t += gap()), box: box + slip });
      out.push({ t: (t += gap() + 150), box }); // noticed, backspace
    }
    out.push({ t: (t += gap()), box: (box += c) });
  }
  return out;
}

// What a body took to send: fetch hands it over decompressed, so, when it came
// compressed, about what Cloudflare would have made of it (brotli at 4 matches it).
const wire = (body, enc) => enc === "br" ? brotliCompressSync(Buffer.from(body), { params: { [zlib.BROTLI_PARAM_QUALITY]: 4 } }).length
  : enc === "gzip" ? gzipSync(Buffer.from(body)).length : body.byteLength;

// The network, with a browser's cache: a read of a URL and range already read is free,
// unless the file says not to keep it, or the read not to use what's kept (no-cache:
// the place index's pointer), when it's asked again (a request, but no body: unchanged).
// (A local build, --names file:///…: by range as from a server, and counted as if from one.)
const fileFetch = async (u, init) => {
  const url = new URL(u);
  url.search = "";
  const m = /bytes=(\d+)-(\d+)/.exec(init?.headers?.Range ?? init?.headers?.range ?? "");
  if (!m) return new Response(await readFile(url));
  const fh = await open(url);
  try {
    const length = +m[2] - +m[1] + 1, buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, +m[1]);
    return new Response(buf.subarray(0, bytesRead), { status: 206 });
  } finally { await fh.close(); }
};
function network() {
  const seen = new Map();
  const n = { requests: 0, bytes: 0, ms: 0 };
  const fetchFn = async (u, init) => {
    u = String(u);
    const range = init?.headers?.Range ?? init?.headers?.range ?? "";
    if (u.startsWith("file:") && u.endsWith(".wasm")) return fileFetch(u); // (the zstd decoder, beside src/names.js: not counted)
    const key = `${u} ${range}`;
    if (seen.has(key) && (seen.get(key).ask || init?.cache === "no-cache")) {
      const { body, status, headers } = await seen.get(key);
      n.requests++;
      return new Response(body.slice(0), { status, headers });
    }
    if (!seen.has(key)) {
      const p = (async () => {
        const t0 = performance.now();
        const r = u.startsWith("file:") ? await fileFetch(u, init) : await fetch(u, init);
        const body = await r.arrayBuffer();
        n.requests++; n.bytes += wire(body, r.headers.get("content-encoding")); n.ms += performance.now() - t0;
        if (/no-cache|no-store/.test(r.headers.get("cache-control") || "")) p.ask = true;
        return { body, status: r.status, headers: [...r.headers] };
      })();
      p.catch(() => seen.delete(key));
      seen.set(key, p);
    }
    const { body, status, headers } = await seen.get(key);
    return new Response(body.slice(0), { status, headers });
  };
  return { fetchFn, n };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const p90 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)] : 0; };

let shared = null;
const rows = [];
for (const q of queries) {
  if (opt.only && !q.text.includes(opt.only)) continue;
  if (opt.near && q.near !== opt.near) continue;
  const net = !opt.warm || !shared ? network() : shared.net;
  const geo = !opt.warm || !shared ? openGeocoder({ names: opt.names, fetch: net.fetchFn }) : shared.geo;
  if (opt.warm) shared = { net, geo };
  const before = { ...net.n };
  const near = places[q.near];
  const keys = keystrokes(q.text);
  // A keystroke asks unless the next comes within the debounce; the last always does.
  const asks = keys.filter((k, i) => i === keys.length - 1 || keys[i + 1].t - k.t >= debounce);
  let last = null, lastAt = 0;
  // What the box showed as typed: each answer, if nothing was asked after it meanwhile.
  const shown = [];
  const t0 = performance.now();
  if (opt.fast) {
    for (const k of asks) {
      const n0 = { ...net.n }, t1 = performance.now();
      last = await geo.suggest(k.box, { near });
      shown.push({ box: k.box, items: last });
      if (opt.trace) console.log(`  ${JSON.stringify(k.box).padEnd(34)} ${String(net.n.requests - n0.requests).padStart(3)} req ${((net.n.bytes - n0.bytes) / 1e3).toFixed(0).padStart(5)} kB ${(performance.now() - t1).toFixed(0).padStart(5)} ms | ${last.slice(0, 3).map((s) => `${s.label} ‹${s.detail}›`).join(" · ") || "(nothing)"}`);
    }
  } else {
    let pending = [], asked = 0;
    for (const k of asks) {
      const wait = t0 + k.t + debounce - performance.now();
      if (wait > 0) await sleep(wait);
      const n = ++asked;
      const p = geo.suggest(k.box, { near }).catch((e) => ({ error: e }));
      p.then((items) => n === asked && !items.error && shown.push({ box: k.box, items }));
      pending.push(p);
      if (k === asks.at(-1)) { lastAt = performance.now(); last = await p; }
    }
    await Promise.all(pending);
  }
  // Lost: what's wanted shown (in the top 3), then not, as more was typed.
  const want = q.expect.toLowerCase(), same = (q.same ?? []).map((l) => l.toLowerCase());
  const wanted = (s) => (q.exact ? s.label.toLowerCase() === want : s.label.toLowerCase().includes(want)) &&
    (!q.detail || (s.detail ?? "").toLowerCase().includes(q.detail.toLowerCase()));
  const has = (items) => items.slice(0, q.first ? 1 : 3).some(wanted);
  const firstAt = shown.findIndex((x) => has(x.items));
  // (Not for a slip, before its backspace: what's typed then isn't the start of the query.)
  // Blank: nothing at all shown, for what's typed of the query (two characters or more).
  const blank = shown.filter((x) => q.text.startsWith(x.box) && [...x.box.trim()].length >= 2 && !x.items.length).map((x) => x.box);
  const lost = firstAt < 0 ? [] : shown.slice(firstAt + 1).filter((x) => q.text.startsWith(x.box) && !has(x.items)).map((x) => x.box);
  const answerMs = opt.fast ? 0 : performance.now() - lastAt;
  if (last?.error) throw last.error;
  const top = last.slice(0, 3);
  const at = top.findIndex(wanted), found = q.first && at > 0 ? -1 : at;
  const twice = at >= 0 && top.some((s, i) => i !== at && same.includes(s.label.toLowerCase()));
  rows.push({
    text: q.text, near: q.near, keys: keys.length, asks: asks.length,
    requests: net.n.requests - before.requests, kB: (net.n.bytes - before.bytes) / 1e3,
    answerMs, found, twice, lost, blank, top: top.map((s) => `${s.label} · ${s.detail}`),
  });
  const r = rows.at(-1);
  console.log(`${q.text.padEnd(34)} ${String(r.asks).padStart(3)} asks ${String(r.requests).padStart(4)} req ${r.kB.toFixed(0).padStart(6)} kB ${opt.fast ? "" : `${r.answerMs.toFixed(0).padStart(5)} ms `}${found >= 0 ? `#${found + 1}` : at > 0 ? `#${at + 1} NOT FIRST` : "MISS"}${twice ? " TWICE" : ""}${lost.length ? ` LOST at ${lost.map((b) => JSON.stringify(b)).join(", ")}` : ""}${blank.length ? ` BLANK at ${blank.map((b) => JSON.stringify(b)).join(", ")}` : ""} | ${r.top[0] ?? "(none)"}`);
}

const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
const hits = rows.filter((r) => r.found >= 0).length;
console.log(`\n${rows.length} queries: ${sum("requests")} requests, ${sum("kB").toFixed(0)} kB` +
  (opt.fast ? "" : `, after the last key: median ${median(rows.map((r) => r.answerMs)).toFixed(0)} ms, p90 ${p90(rows.map((r) => r.answerMs)).toFixed(0)} ms`) +
  `; found in the top 3: ${hits}/${rows.length}; lost while typing: ${rows.filter((r) => r.lost.length).length}; shown twice: ${rows.filter((r) => r.twice).length}; keys showing nothing: ${rows.reduce((a, r) => a + r.blank.length, 0)}`);
if (opt.json) await writeFile(opt.json, JSON.stringify({ opt, rows }, null, 1));
