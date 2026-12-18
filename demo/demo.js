import { openGeocoder } from "../src/index.js";

const geo = openGeocoder();
const $ = (id) => document.getElementById(id);
const input = $("q"), list = $("results"), stats = $("stats");
const map = new maplibregl.Map({ container: "map", style: "https://tiles.openfreemap.org/styles/positron", center: [-80.52, 43.46], zoom: 12 });
map.addControl(new maplibregl.NavigationControl(), "top-right");
const marker = new maplibregl.Marker({ color: "#2563eb" });

let shown = [], sel = -1, asked = 0;
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });

function show(items) {
  shown = items;
  sel = items.length ? 0 : -1;
  list.replaceChildren(...items.map((s, i) => {
    const li = el("li", i === sel ? "sel" : "");
    li.append(el("span", "label", s.label), el("span", "type", s.type), ...(s.detail ? [el("span", "detail", s.detail)] : []));
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(s); });
    return li;
  }));
  if (!items.length && input.value.trim()) list.replaceChildren(el("li", "muted", "Nothing yet: keep typing."));
}

function pick(s) {
  input.value = s.text;
  list.replaceChildren();
  marker.setLngLat(s.lngLat).addTo(map);
  if (s.bbox) map.fitBounds([[s.bbox[0], s.bbox[1]], [s.bbox[2], s.bbox[3]]], { padding: 40, maxZoom: 16 });
  else map.flyTo({ center: s.lngLat, zoom: Math.max(map.getZoom(), 16) });
}

// Within the map's view when it's a city or so; else round its middle.
const where = () => {
  const b = map.getBounds(), near = map.getCenter().toArray();
  return map.getZoom() >= 11 ? { near, bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] } : { near };
};

let timer;
async function suggest() {
  const text = input.value, n = ++asked, t0 = performance.now();
  const before = await geo.traffic();
  try {
    const items = await geo.suggest(text, where());
    if (n !== asked) return; // typed on meanwhile
    show(items);
    const after = await geo.traffic();
    stats.textContent = `${items.length} suggestions in ${Math.round(performance.now() - t0)} ms; name index: ${Math.round((after.bytes - before.bytes) / 1e3)} kB in ${after.requests - before.requests} requests (${Math.round(after.bytes / 1e3)} kB so far)`;
  } catch (err) {
    if (n === asked) stats.textContent = `error: ${err.message}`;
  }
}
input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(suggest, 60); });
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
