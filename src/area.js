// SPDX-License-Identifier: AGPL-3.0-only
// Whether a point is in an area (chat-maps/website js/shared/area.js inArea, and what it needs).

/** Is a [lon, lat] point inside any of the area's (Multi)Polygons? */
export function inArea([x, y], area) {
  for (const g of areaIndex(area)) {
    if (x < g.w || x > g.e || y < g.s || y > g.n) continue;
    // Ray casting (a point on an edge may go either way) over the edges
    // that cross the point's band: within one
    // (Multi)Polygon, an odd count of crossings is inside an outer ring and
    // not in a hole.
    const edges = g.bands[Math.min(g.bands.length - 1, Math.floor((y - g.s) / g.h))];
    let inside = false;
    for (let i = 0; i < edges.length; i += 4) {
      const xi = edges[i], yi = edges[i + 1], xj = edges[i + 2], yj = edges[i + 3];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

// Per area, per geometry: its box and its edges sorted into horizontal
// bands, so a point is tested against the few edges level with it rather
// than a city outline's thousands (the area test runs for every feature).
const BANDS = 256;
const areaIndexCache = new WeakMap();
function areaIndex(area) {
  let index = areaIndexCache.get(area);
  if (index) return index;
  index = area.flatMap((g) => {
    const rings = g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : [];
    const pts = rings.flat();
    if (!pts.length) return [];
    const [w, s, e, n] = ringBox(pts); // no spread: rings can have 100k+ points
    // (No more bands than points: a park's few edges, thousands of parks.)
    const count = Math.min(BANDS, pts.length);
    const h = (n - s) / count || 1;
    const bands = Array.from({ length: count }, () => []);
    const band = (y) => Math.min(count - 1, Math.floor((y - s) / h));
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi === yj) continue; // never crossed
        for (let b = band(Math.min(yi, yj)); b <= band(Math.max(yi, yj)); b++) bands[b].push(xi, yi, xj, yj);
      }
    }
    return [{ w, e, s, n, h, bands }];
  });
  areaIndexCache.set(area, index);
  return index;
}

/** [w, s, e, n] of points, by a loop: spreading 100k+ points into Math.min overflows the stack. */
export function ringBox(ring) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of ring) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}
