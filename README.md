> [!CAUTION]
> This README was written by an LLM and hasn't been reviewed by a human yet.

# @cldellow/geocoder

Geocoding as you type, from static files on R2: no server to run.

- Addresses: `327 northlake dr`
- Places by name: `egg fountain`, `tim hortons`
- Where two streets meet: `king & university`
- Towns, regions and countries: `kitchener`, `bc`

Demo: https://chat-maps.github.io/data-geocoder/demo/

SQL over the same name index, in the browser (SQLite's WASM build, with a virtual table read by range request): https://chat-maps.github.io/data-geocoder/sql/

```js
import { openGeocoder } from "@cldellow/geocoder";

const geo = openGeocoder();
const suggestions = await geo.suggest("327 northlake", { near: [-80.52, 43.46] });
// [{ type: "address", label: "327 Northlake Drive", detail: "", text: "327 Northlake Drive", lngLat: [-80.5546, 43.501] }]
```

Each suggestion has `text`, what to put in the search box to pick it, so a box can complete what's typed.

`suggest(text, { near, bbox, limit })` looks in `bbox` (a map's view, `[w, s, e, n]`), else about 20 km round `near` (`[lng, lat]`), else round a place named after a comma (`327 northlake dr, waterloo`). With none of these it suggests only towns, regions and countries.

## Where the data comes from

- Addresses, places by name and crossings: the name index from a chat-maps planet build (`planet-names-YYYYMMDD`, built by chat-maps/website's `tools/goblin`). `NAMES` is the build this version reads; pass `names` to use another.
- Towns, regions and countries: chat-maps/data-places' place index (`PLACES`).

Both are read by HTTP range requests, a few blocks at a time: a suggestion usually reads 10–100 kB.

The code is taken from chat-maps/website (`js/goblin/names.js`, `js/core/namesearch.js`, `js/core/pins.js`, `js/core/places.js`), where it suggests pins on the map.

## Tests

```bash
npm test
```

```bash
npm run test:live
```

`test:live` reads the real files.

## Licence

AGPL-3.0-only, as chat-maps/website, which this code comes from.
