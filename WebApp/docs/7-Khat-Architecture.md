# 7-Khat — Architecture (Stage 3)

This doc covers the whole target system. Level 1 (BRT, now) is a static step on the
way there. Each level adds one mode and keeps the older modes working.

## Stack

### Today (Level 1)
- Static site: HTML + CSS + plain JavaScript (ES module, no build step).
- `app.html` + `assets/js/app.js` do all routing in the browser.
- Data is plain JS files in `assets/data/` (metro in `app.js`, BRT in `brt-data.js`).
- No backend, no database, no secrets.

### Target (from Level 2)
- Frontend: keep the same static site. No framework move. Data comes from `/api/*` JSON
  with the same shape as today's data files, so the UI code does not change.
- Backend: Node.js (LTS) + built-in `node:http`, plain ESM JavaScript, in `server/`. One
  process, one port, `/api` prefix. Zero npm dependencies.
- Database: SQLite with Node's built-in `node:sqlite` (`server/data/7khat.db`).
  - The build machine has no PostgreSQL/PostGIS or Docker. SQLite keeps one file and
    zero setup. Walk transfers are computed at build time (`scripts/build-network.mjs`)
    and stored in the `transfers` table; "stops near me" uses Haversine in JS.
  - Versioned source files under `data/` are the source of truth (`data/network.json`,
    built from metro/BRT/bus/taxi sources). `scripts/import-db.mjs` loads them into the
    database, and the server imports automatically when the network version changes.
    No hand edits in the database.
- Hosting: one domain. Static files and `/api` on the same origin. Secrets live in
  environment variables on the server only.

Why this stack: the project already uses plain JS and has no build step. Node keeps one
language. Built-in http + SQLite means no install step and no native build tools; the
layer is small enough that moving to Fastify + PostGIS later is a contained change
(the API shape and `server/db.js` stay the same).

## Data model

One model for every mode (`metro`, `brt`, `bus`, `taxi`).

| Table | Fields | Notes |
|---|---|---|
| `stops` | `id`, `mode`, `name_fa`, `name_en`, `lat`, `lng` | String id with mode prefix: `brt:1110`, `m:tajrish` |
| `lines` | `id`, `mode`, `name_fa`, `name_en`, `color`, `fare_toman` | `fare_toman` is null when the fare is unknown |
| `line_stops` | `line_id`, `stop_id`, `seq` | Ordered stops along the line |
| `transfers` | `from_stop_id`, `to_stop_id`, `walk_meters`, `walk_minutes`, `source` | Walk link between two stops of different keys |

Rules:
- A stop belongs to one mode. Metro-to-metro transfer is a shared stop id (same key,
  several lines). All other transfers are `transfers` rows (walk edges).
- The routing graph is built from these tables: ride edges = two stops next to each
  other in `line_stops`; walk edges = `transfers`.
- Every line and stop id is stable and never reused.
- Every data file names its source and license in its header. Generated files are not
  edited by hand.

## API

| Method | Path | Use |
|---|---|---|
| GET | `/api/network` | Full snapshot: lines, stops, transfers. The browser caches it and builds the routing graph. |
| GET | `/api/lines` | Line list for the خطوط tab |
| GET | `/api/lines/:id` | One line with its stops in order |
| GET | `/api/stops?q=&lat=&lng=` | Name search and nearest stops |
| GET | `/api/route?from=&to=&mode=fastest\|fewest` | Server-side planner (same result as browser) |
| GET | `/api/geo/search?q=` | Place search via Neshan (server proxy) |
| GET | `/api/geo/walk?from=&to=` | Walking time via Neshan (server proxy, cached) |

- Errors return `{ "error": "code", "message": "..." }` with a proper HTTP status.
- `/api/network` sends `ETag` so the browser only downloads a new copy when data changes.

## Neshan API and the key

Neshan is used for these jobs only:
- Place name to point (Search/Geocoding API) and point to address (Reverse Geocoding).
- Walking time between a stop and a place (Pedestrian Routing API).
- Driving time for taxi legs (Direction API) — Level 3.
- Map tiles (optional; only if the design needs a real map).

How the key stays safe:
1. The key is one server environment variable: `NESHAN_API_KEY`. It is never in HTML,
   JS, CSS, `assets/`, or the repo.
2. The browser never calls `api.neshan.org`. It calls our `/api/geo/*` routes.
3. The server adds the `Api-Key` header, calls Neshan, and sends back only the needed
   fields.
4. The server caches each answer in a `geo_cache` table (search: 24 hours; walk/drive
   pair: 24 hours) and rate-limits per IP.
5. If the key is missing, the quota is used, or Neshan fails, the planner still returns
   trips using straight-line estimates marked "تقریبی".
6. Metropolitan routing (metro, BRT, bus, taxi lines) never needs Neshan. It works
   offline from `/api/network`.

## Routing algorithm (browser)

- Dijkstra over states `(stop, current line)`.
- Ride edge: 1 unit per stop (2 minutes). Walk edge: walk minutes + wait (3 min for
  BRT/bus/taxi, 4 min for metro), in units of 2 minutes.
- Line change adds a penalty: small in "fastest" mode, large in "fewest changes" mode.
- Walk minutes = meters / 80 m per minute, rounded up to 1 minute. These are estimates.
- Same algorithm stays in the browser and in `/api/route`.

## Levels

| Level | Scope | Data store | Backend |
|---|---|---|---|
| 1 (done) | Metro + BRT routing, walk transfers, BRT in خطوط tab | `assets/data/brt-data.js` (generated from CSVs) | none (now served by `/api/network`) |
| 2 (done) | Regular bus routes + backend/DB | SQLite (`server/db.js`), seeded from `data/network.json` | Node `node:http`, `/api/network`, `/api/lines`, `/api/stops`, `/api/route`, `/api/geo/*` |
| 3 (done) | Shared taxi lines with fixed fare; fare totals; place search; 2D map | same tables, `mode = taxi` (`data/taxi-lines.json`) | same + Neshan proxy (search/direction/static map, cached, estimate fallback) |

## File layout

```
app.html, index.html          pages (landing + app)
assets/js/app.js              planner, routing, UI
assets/css/                   styles
assets/data/brt-data.js       generated BRT snapshot (Level 1)
assets/data/brt-*.csv         raw brt-map source files
server/                       API (`index.js`), SQLite layer (`db.js`), `.env.example`
server/data/7khat.db          generated SQLite file (not committed)
data/taxi-lines.json          hand-curated shared taxi places + lines
data/network.json             generated unified snapshot (committed, source of truth)
docs/                         brief, PM list, this doc, Level 2/3 notes
```

## Risks

- **License of brt-map**: the repo has no license file. Ask the author for permission or
  treat it as coordinates only and replace it with OSM/ODbL data later.
- **No timetables**: BRT, bus, and taxi have no schedule data. Wait times are estimates
  and must always say so.
- **Metro↔BRT links are computed**: radius 250 m plus name match plus a small manual
  list in `scripts/build-brt-data.mjs`. Check them in the field.
- **Data goes stale**: one source file per mode, one build/import script, source note in
  the header.
- **Neshan cost and quota**: cache, rate-limit, always keep the estimate fallback.
- **Fares**: metro/BRT fare is not in the data yet. Do not show a fake fare.
- **Metro-only views**: the landing page search and the 3D map still show metro only.
- **The `7Khat/` folder** is an empty nested git repo. Decide its role before adding
  `server/` and `data/`.

## Decisions that cannot change later

1. One stop / line / transfer model for all modes; ids are strings with a mode prefix.
2. The browser builds the routing graph from a data snapshot; the backend is the data
   source and the Neshan proxy.
3. Backend is Node.js + built-in `node:http` + SQLite (`node:sqlite`) in `server/`; no
   secret in frontend. (Changed from Fastify + Postgres/PostGIS because this machine has
   neither installed; update this line if the project moves to Postgres.)
4. Levels go BRT → bus → taxi; each level must keep older modes working.
5. Neshan is reached only through `/api/geo/*`; the key lives only on the server.
6. The frontend stays static HTML/CSS/JS; no framework rewrite.
7. Public URLs and query params stay stable (`app.html?from=&to=&tab=`).
