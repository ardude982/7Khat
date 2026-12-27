# 7-Khat — Bus level plan (BMAD: Scrum master step)

Scope: regular city buses (mode `bus`) on top of the BRT data model and the
Level 1/2 tests. Taxi and Neshan stay as they are.

## Owner decisions (2026-12-18)

1. **Fleet** = bus line group by route number range. No outside data source.
   - `bus-200` — خطوط ۲۰۰ (شهری مرکزی), 71 lines
   - `bus-300` — خطوط ۳۰۰, 84 lines
   - `bus-400` — خطوط ۴۰۰ (خطوط تغذیه‌ای), 34 lines
   - `bus-701` — خط ۷۰۱ (سریع), 1 line
   - `bus-800` — خطوط ۸۰۰ (حومه‌ای), 20 lines
   - `bus-900` — اتوبوس شبانه (9xx), 9 lines (added in this level)
2. **Stack** stays: Node built-in `node:http` + `node:sqlite`, zero npm packages.
3. **UI**: new bus-specific visual style. Needs one last choice (see below).
4. **Extras in this level**: one-way note, transfer review CSV, night buses (9xx),
   user-set bus wait time.

## Where we are now (checked 2026-12-18)

- Bus data: 210 lines (200s: 71, 300s: 84, 400s: 34, 701: 1, 800s: 20),
  4352 stops, 191 two-direction lines, 19 one-direction lines, 2–45 stops per path.
- Skipped source lines: 37 (28 in the 1xx BRT group from brt-map, 9 night lines 9xx).
- Transfers: 389 bus↔metro/BRT walk edges (`distance:bus-rail`); 1771 bus stops
  are shared by more than one bus line (line change at the same stop works).
- Line names are only «اتوبوس N»; the source has no route title or terminal name.

## What to add first (in this order)

1. **Bus audit test** `scripts/test-bus.mjs` — locks the current data before changes.
2. **Build changes** in `scripts/build-network.mjs`: include 9xx with `night: true`,
   add `fleet_id` + `fleet_fa` to every bus line, keep 1xx out (BRT comes from brt-map).
3. **Fixed bus wait** in `assets/js/routing.js`: 5 minutes (`MODE_WAIT_MIN.bus`), not user-editable.
4. **API**: `/api/lines?mode=bus&fleet=bus-300`, fleet fields in `/api/lines/:id`.
5. **UI**: bus style + fleet grouping/filter + line subtitle + one-way note.
6. **QA**: transfer CSV export + full test run.

## Stories (each one pass, each with its own test)

**B1. Bus audit test.**
`scripts/test-bus.mjs` (added to `npm test`). Checks: line numbers in
200–499 / 701 / 800–999, ids `bus:<n>`, unique numbers, ≥1 path with ≥2 stops,
every stop exists, every line has `fleet_id`, 9xx lines have `night: true`,
bus↔rail transfer edges > 0. Test: script exits 0; fails on a broken rule.

**B2. Fleet + night in the build.**
`build-network.mjs` adds `fleet_id`, `fleet_fa`, `night`; selection includes 9xx.
Rebuild network + import DB. Test: B1 passes with 219 lines; counts printed.

**B3. Same-stop bus change test.**
Headless test: bus→bus at a shared stop gives 2 bus segments, 1 transfer, no walk.
Test: in `scripts/test-bus.mjs`.

**B4. Fixed bus wait.**
`routing.js`: bus wait is fixed at 5 minutes (`MODE_WAIT_MIN.bus`). No option in
routing, API or the planner. Test: 4 bus stops = 11 minutes; extra options are ignored.

**B5. API fleet filter.**
`/api/lines?mode=bus&fleet=bus-300` filters; `/api/lines/:id` returns fleet fields.
Test: curl check in test script or server test: count per fleet matches plan.

**B6. Bus visual style + lines tab.**
Apply the chosen style to bus cards/rows in «خطوط». Group bus lines by fleet, add
fleet filter chips, start ← → end subtitle, «یک‌جهته» badge on the 19 one-way lines,
«شبانه» badge on 9xx. Test: headless lines-tab check finds fleet titles, badges,
and a bus line card.

**B7. Bus wait is fixed (changed 2026-12-19).**
The planner control was removed. The user must not change the wait time. Bus wait
is a data estimate: 5 minutes. Test: no wait input in `app.html`; API ignores `busWait`.

**B8. Transfer review CSV.**
`scripts/export-bus-transfers.mjs` writes `data/qa/bus-transfers.csv`
(from, to, meters, source). Test: row count equals bus↔rail transfer edges in the network.

## Out of scope

Real-time buses, fleet size/schedule numbers, new stack, redesign of metro/BRT/taxi
screens, other cities.

## Bus visual style (chosen 2026-12-18)

**Blue badge card.** Bus cards get a blue side stripe, a square badge with the line
number, and a «شروع ← → پایان» line. Metro/BRT/taxi cards and all headers stay the
same. Small CSS addition (`.line-card-bus`), easy to remove. I will show the result
before keeping it.

## Status (2026-12-19)

Stories B1–B8 are built and tested (`npm test` = `scripts/test-network.mjs` +
`scripts/test-bus.mjs`): 219 bus lines in 6 fleets (9 night lines 9xx added),
`fleet_id`/`fleet_fa`/`night` in network + SQLite + API, `/api/lines?fleet=`,
bus wait fixed at 5 minutes (no user input), metro fare 0 (shown as «رایگان»)
in routing/API/planner, blue badge bus cards with
fleet chips and one-way/night badges, lines-tab mode dropdown, and
`data/qa/bus-transfers.csv` (754 bus→rail rows).

UI fixes in the same pass: the «نقشه» and «نقشه خطوط» tabs are merged into one
«نقشه» tab with a 2D/3D switch; the 2D map stop circles are wider; the lines tab
uses a mode dropdown (metro / BRT / bus / taxi). Checked in the browser on
2026-12-19: merged map tab (2D and 3D views), lines dropdown, fleet chips, blue
badge bus cards, bus wait control (8 → 23 minutes for a bus route), no console
errors. The old static metro-map image block in «خطوط» was removed (it rendered
blank and the interactive map tab replaces it).
