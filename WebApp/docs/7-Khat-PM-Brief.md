# 7-Khat — Product Manager Brief (Stage 2)

Goal: the smallest product that lets one person plan a Tehran trip that uses metro, BRT,
and shared taxi lines (خط تاکسی) together. Decision from the owner: version 1 taxi means
shared taxi lines with fixed route and fare.

## Features in priority order

### P0 — needed for version 1

**F1. One data store for three modes.**
Metro lines (7), BRT lines (10), and a curated set of shared taxi lines live in one
database. Each line has an ordered list of stops, each stop has a name (FA/EN) and map
location. Shared taxi lines also have a fixed fare. Transfer points between modes are
explicit links with a walking time.
- Given a line, I see its stops in order and its mode.
- Given a taxi line, I see its start, end, and fare in toman.
- A metro-to-BRT stop link has a walking time in minutes.
- The data loads from the database through the API, not from a file in the page.

**F2. One route planner for mixed trips.**
The planner takes an origin and a destination and returns the best trip across metro,
BRT, and taxi. A trip can mix modes (for example: taxi line → metro → BRT → walk).
Each trip shows: steps in order, modes used, number of transfers, total time, and total
fare.
- When I plan Azadi to Tajrish, I get a trip with steps, modes, transfer count, total
  time, and fare.
- A trip with a transfer names the transfer stop and the walk time.
- Time adds ride time, wait time (estimate), and transfer walk time.
- Fare shows metro + BRT + taxi fare in toman, and says "estimate" when any part is an
  estimate.
- If no trip exists, I see a clear message, not a blank screen.

**F3. Shared taxi lines work in the planner and on their own.**
Taxi lines act as normal legs in the planner. They also have a simple list view: line
number, start, end, fare.
- I can search for a taxi line by start or end name.
- When a trip uses a taxi line, the step shows the line number, start, end, and fare.
- The taxi list shows the same fare that the planner uses.

**F4. Backend API with one public entry for routes.**
A small backend serves stops, lines, and the planner result, and keeps secrets (database
password, Neshan key) off the browser.
- `GET` lines and stops return the needed data as JSON.
- `GET` route with from/to returns the same result the page shows.
- The Neshan key and database password are not in browser files.
- The site works for the existing metro-only case during the change.

### P1 — after P0 works

**F5. Place search and map with all modes.**
Search a place name (not only a station name) and pick a point on a map. The map shows
metro, BRT, and taxi layers with a toggle.
- Typing "آزادی" or "تجریش" offers place matches and stop matches.
- A chosen place becomes the nearest stop or a walk leg to the trip.
- The map hides and shows each mode with one toggle.

**F6. Walking and driving time via Neshan API.**
Use the Neshan API (optional, behind our backend) for address search (geocoding) and
walking or driving time for short legs between stops. Cache results. If Neshan is down
or has no key, the planner still works with straight-line estimates marked as
"estimate".
- Without a Neshan key, the planner still returns trips.
- A walking leg that came from Neshan is not marked "estimate"; a straight-line leg is.
- The same Neshan request is not sent again for the same two points within a day.

## Out of scope for version 1
All 247 regular bus routes, live vehicle tracking, user accounts, trip history, offline
mode, payments, ride-hailing (Snapp/Tapsi) booking, cities other than Tehran.

## Decision needed from you
Do you accept this feature list for version 1, and do you want regular bus routes (not
only BRT) in version 1 or later?
