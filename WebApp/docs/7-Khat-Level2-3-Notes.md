# 7-Khat — Level 2 & Level 3 notes

## What is in place

- `scripts/build-network.mjs` builds `data/network.json` from:
  - metro (snapshot in `data/sources/metro/metro-source.json`)
  - BRT (`assets/data/brt-*.csv`, Reza-Babakhani/brt-map)
  - regular buses (`data/sources/tehran-bus/stations.json`, mosayeb-a/tehran-bus-data, ODbL-1.0)
  - shared taxi lines (`data/taxi-lines.json`, hand-written)
- Bus selection: lines 200–499, 701, 800–899 (210 lines). BRT group 1xx and night 9xx are
  left out because BRT comes from brt-map.
- Stops: `m:<EnglishKey>`, `brt:<id>`, `bus:<code>`, `taxi:<slug>`. Lines: `m1`..`m7`,
  `b1`..`b10`, `bus:<number>`, `taxi:<slug>`.
- Transfer (walk) links are computed: BRT↔metro (≤250 m, or ≤400 m with a name match, plus
  a few manual overrides), BRT↔BRT changeline CSV, bus↔metro/BRT (≤100 m, or ≤180 m with
  a name match), taxi↔any stop ≤120 m (up to 8 nearest per taxi square).
- Shared routing code `assets/js/routing.js` is used both in the browser and in
  `/api/route`.
- `server/db.js` + `server/index.js`: zero-dependency Node server (`node:http`,
  `node:sqlite`). `server/data/7khat.db` is generated; it is not committed.

## API

| Route | Notes |
|---|---|
| `GET /api/health` | version, counts, `neshan` on/off |
| `GET /api/network` | full snapshot, `ETag` + 304 support (served from DB) |
| `GET /api/lines?mode=metro\|brt\|bus\|taxi` | line list with stop counts |
| `GET /api/lines/:id` | line detail with ordered stops and coordinates |
| `GET /api/stops?q=&mode=&lat=&lng=&limit=` | search stops, sort by distance when lat/lng given |
| `GET /api/route?from=&to=&mode=fastest\|fewest` | from/to = stop id or Persian/English stop name |
| `GET /api/geo/status` | `{provider:"neshan", available:boolean}` |
| `GET /api/geo/search?q=&lat=&lng=` | Neshan search (cached 24h); empty list + message when no key |
| `GET /api/geo/walk\|drive?from=lat,lng&to=lat,lng` | Neshan direction; falls back to straight-line estimate |
| `GET /api/geo/map?lat=&lng=&zoom=&w=&h=` | Neshan static map image (cached); 503 when no key |

Rate limit: 60 requests/minute per IP on `/api/geo/*`.
The API key is read from `server/.env` (`NESHAN_API_KEY`) and never sent to the browser.

## Run

```
cp server/.env.example server/.env     # then set NESHAN_API_KEY if you have one
node scripts/build-network.mjs         # rebuild data/network.json
node scripts/import-db.mjs             # import into server/data/7khat.db
PORT=8787 node server/index.js         # open http://127.0.0.1:8787/app.html
npm test                               # headless routing/UI checks
```

## Estimates (not real data)

- Ride time per stop: metro 2 min, BRT 2, bus 1.5, taxi 3.5.
- Wait before boarding: metro 4 min, BRT 3, bus 5, taxi 6; walk speed ~80 m/min.
- Transfer penalty: fastest 2 units (1 unit = 2 min), fewest-changes 12 units.
- Fares: metro 0 (free for now, shown as «رایگان»); BRT 8,000; bus 8,000 toman (marked «تقریبی»); taxi fares are a
  fixed number per line from `data/taxi-lines.json` (approximate sample fares).
- Taxi stops, routes and fares are hand-written and approximate. Check them in the field.

## 2D map (tab «نقشه خطوط»)

- Lightweight SVG map in Web Mercator projection; no map library dependency.
- Layers: metro, BRT, taxi on by default; bus (210 lines) off by default.
- Pan (drag), zoom (+/−/wheel), reset; click a line or stop to see details.
- When `NESHAN_API_KEY` is set, `/api/geo/map` provides the static basemap image
  (zoom 10, 1000×800) and the SVG viewBox matches its bounds. Without a key the map uses
  a plain dark background and says so.
- The old 3D metro map tab and the landing page are unchanged (still metro only).

## Still approximate / needs a decision

- Fares for metro/BRT/bus are estimates, not official tariff data.
- Taxi routes/fares/coordinates are curated guesses around named squares.
- Computed walk-transfer links should be checked in the field.
- brt-map has no licence file; confirm permission or replace with ODbL data.
- Architecture doc originally said Fastify + PostgreSQL/PostGIS; this build uses
  built-in `node:http` + `node:sqlite` because neither is installed on this machine.
- The project briefs were found in `docs/`, not `.gitignore/docs/`.
