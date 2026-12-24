// The demo page: suggestions as you type, near the middle of the map, and a log of
// each call with what it read. It reads the library from the repo's src/, as laid out
// on Pages (see .github/workflows/pages.yml) and on any branch, through raw.githack.com.
import { openGeocoder } from "../src/index.js";

// Every request the library makes goes through this fetch, both indexes', so the log
// can say how many it made and how much they read: over the network ("live"), or from
// the browser's cache ("cached": its resource timing says none was sent, transferSize 0;
// files.furfle.com lets it say, with Timing-Allow-Origin). (What the library already
// holds it doesn't ask for at all.)
const live = { n: 0, b: 0 }, cached = { n: 0, b: 0 };
const urls = new Set(), arrived = new Map(), waiting = new Map(); // url -> entries / resolves
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) {
    if (!urls.has(e.name)) continue;
    const w = waiting.get(e.name);
    if (w?.length) w.shift()(e);
    else arrived.set(e.name, [...(arrived.get(e.name) || []), e]);
  }
}).observe({ type: "resource" });
// (A request's timing comes once its body is read; any one of the same URL's will do, as
// only the sums are shown. None in a second: counted as live.)
const timingOf = (url) => {
  if (arrived.get(url)?.length) return Promise.resolve(arrived.get(url).shift());
  return new Promise((resolve) => {
    waiting.set(url, [...(waiting.get(url) || []), resolve]);
    setTimeout(() => { const w = waiting.get(url), i = w.indexOf(resolve); if (i >= 0) w.splice(i, 1), resolve(null); }, 1000);
  });
};
async function counted(url, init) {
  const href = new URL(String(url), location.href).href;
  urls.add(href);
  const res = await fetch(url, init);
  const body = await res.arrayBuffer();
  const t = await timingOf(href);
  const into = t && t.transferSize === 0 && t.decodedBodySize > 0 ? cached : live;
  into.n++;
  into.b += t?.encodedBodySize || Number(res.headers.get("content-length")) || body.byteLength;
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
const counts = () => [live.n, live.b, cached.n, cached.b];
const geo = openGeocoder({ fetch: counted });
const $ = (id) => document.getElementById(id);
const input = $("q"), list = $("results"), spinner = $("spinner"), stats = $("stats");
const map = new maplibregl.Map({ container: "map", style: "https://tiles.openfreemap.org/styles/positron", center: [-80.52, 43.46], zoom: 12 });
map.addControl(new maplibregl.NavigationControl(), "top-right");
const marker = new maplibregl.Marker({ color: "#2563eb" });

let shown = [], sel = -1, asked = 0;
const el = (tag, cls, text, kids = []) => { const e = Object.assign(document.createElement(tag), { className: cls, textContent: text ?? "" }); e.append(...kids); return e; };

function show(items) {
  shown = items;
  sel = items.length ? 0 : -1;
  list.replaceChildren(...items.map((s, i) => {
    const li = el("li", i === sel ? "sel" : "");
    li.append(el("span", "label", s.label), el("span", "type", s.type), ...(s.detail ? [el("span", "detail", s.detail)] : []));
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(s); });
    return li;
  }));
  if (!items.length && input.value.trim()) list.replaceChildren(el("li", "muted", emptyNote(input.value)));
}

// Why there's nothing: a number waiting for its street; too short for the library to look
// (a name at 2 letters: none if too many start so); or nothing so called near the map's
// middle (at 1 letter, only its likeliest are looked for).
function emptyNote(text) {
  if (/^\s*\d+[a-z]?\s*$/i.test(text)) return "A house number: now its street.";
  const letters = [...text.replace(/[\s\d,&]/g, "")].length;
  if (letters === 2) return "Keep typing: too many names start so.";
  return "No matches near the middle of the map. Move the map, or add a town after a comma.";
}

function pick(s) {
  input.value = s.text;
  list.replaceChildren();
  marker.setLngLat(s.lngLat).addTo(map);
  if (s.bbox) map.fitBounds([[s.bbox[0], s.bbox[1]], [s.bbox[2], s.bbox[3]]], { padding: 40, maxZoom: 16 });
  else map.flyTo({ center: s.lngLat, zoom: Math.max(map.getZoom(), 16) });
}

// Round the map's middle (the library looks about 20 km round it).
const where = () => ({ near: map.getCenter().toArray() });

// One call, logged at the bottom with what it cost, newest first, and what it found
// as a comment after it.
const round = (x) => Number(x.toFixed(3));
const note = (items) => (items.length ? `${items.length} ${items.length === 1 ? "suggestion" : "suggestions"}: ${items.slice(0, 3).map((s) => `${s.label} (${s.type})`).join(", ")}${items.length > 3 ? ", …" : ""}` : "nothing");
function logCall(code, [n, b, cn, cb], ms, comment) {
  $("calls").prepend(el("tr", "", "", [
    el("td", "", n + cn ? `${n} live${cn ? `, ${cn} cached` : ""}` : "0 (already read)"),
    el("td", "", `${kb(b)}${cn ? `, ${kb(cb)} cached` : ""}`),
    el("td", "", `${ms} ms`),
    el("td", "", code, [el("span", "comment", `  // ${comment}`)]),
  ]));
  while ($("calls").rows.length > 50) $("calls").lastChild.remove();
}

// The input's spinner, while any call is still out; and below it, what the last call
// that finished cost, and what every call so far has.
let pending = 0;
const kb = (b) => (b < 10240 ? `${(b / 1024).toFixed(1)} KB` : b < 10485760 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
// (One line each, their columns lined up: what, how long, live, cached.)
const statsLine = (what, ms, [n, b, cn, cb]) => [what, ms, `${n} live`, kb(b), `${cn} cached`, kb(cb)].map((t, i) => el("span", i ? "num" : "", t));
const showStats = (ms, read) => stats.replaceChildren(...statsLine("last", `${ms} ms`, read), ...statsLine("total", "", counts()));
const since = (c0) => counts().map((v, i) => v - c0[i]);

let timer;
async function suggest() {
  const text = input.value, n = ++asked, t0 = performance.now();
  const c0 = counts();
  spinner.hidden = !++pending;
  const at = where();
  const args = `{ near: [${at.near.map(round)}] }`;
  const code = `await geo.suggest(${JSON.stringify(text)}, ${args})`;
  try {
    const items = await geo.suggest(text, at);
    logCall(code, since(c0), Math.round(performance.now() - t0), note(items));
    if (n === asked) show(items); // (else typed on meanwhile)
  } catch (err) {
    logCall(code, since(c0), Math.round(performance.now() - t0), `error: ${err.message}`);
    if (n === asked) { show([]); list.replaceChildren(el("li", "muted", `The search failed: ${err.message}`)); }
  } finally {
    spinner.hidden = !--pending;
    // (Another call's reads, made meanwhile, are counted in this one's too: they share
    // the fetch. Only the latest one typed says its own.)
    if (n === asked) showStats(Math.round(performance.now() - t0), since(c0));
  }
}
// (Once typing stops for 150 ms: most people type faster than that, so a word is looked
// for a few times, not at each letter.)
input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(suggest, 150); });
input.addEventListener("keydown", (e) => {
  if (!shown.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    sel = (sel + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
    [...list.children].forEach((li, i) => li.classList.toggle("sel", i === sel));
  } else if (e.key === "Tab" && sel >= 0) { e.preventDefault(); input.value = shown[sel].text + " "; suggest(); }
  else if (e.key === "Enter" && sel >= 0) { e.preventDefault(); pick(shown[sel]); }
  else if (e.key === "Escape") list.replaceChildren();
});

// #q=…: that, typed.
const fromHash = () => {
  const q = new URLSearchParams(location.hash.slice(1)).get("q");
  if (q) { input.value = q; input.focus(); map.loaded() ? suggest() : map.once("load", suggest); }
};
addEventListener("hashchange", fromHash);
fromHash();
