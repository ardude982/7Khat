# 7-Khat — Analyst Brief (Stage 1)

## Problem
A person who travels in Tehran must find a metro route in one place, a BRT or bus route in
another place, and a taxi in a third place. No free, simple tool plans one trip across all
three modes. 7-Khat already plans metro trips. The goal is one planner that mixes metro,
bus/BRT, and taxi.

## Who
- Tehran residents who use public transport every day (mobile-first, Persian, RTL).
- Visitors and occasional riders who do not know the network.

## What exists today
- Static site: `index.html` (landing), `app.html` (planner), `assets/js/app.js`,
  `assets/css/*`, `assets/data/metro-data.js` (7 metro lines, station names FA/EN).
- No backend, no database, no storage. All data sits in the browser files.
- Design: custom dark UI, Vazirmatn font, SVG icons, three.js map tab.

## What people use now
Google Maps, Neshan, Balad, and Snapp/Tapsi. Each has gaps for Tehran bus/BRT, and none is
free and open for a mixed metro + BRT + taxi route.

## Done looks like
- The user enters an origin and a destination (name, map pin, or GPS) and gets the best
  route across metro, BRT/bus, and taxi, with ride time, wait time, transfer time, and
  approximate fare.
- The route can use more than one mode (for example: bus to a metro station, metro, short
  taxi to the door).
- The project has its own database and API, so new lines and cities can be added later.
- The look is unique to 7-Khat, not a copy of another app.

## Data sources and limits
| Source | What it gives | Limit |
|---|---|---|
| Current `metro-data.js` | Metro lines and stations | No timetables, no coordinates |
| `aliinreallife/metto` | Good model for routing and timetables; Tehran metro data (ODbL) | Code is AGPL-3.0; reference only unless 7-Khat becomes AGPL |
| `Reza-Babakhani/brt-map` | 10 BRT lines: station order, coordinates, walk distance between lines | No license file; no timetable; last updated 2023 |
| `mosayeb-a/tehran-bus-data` | 4,759 stops, 247 routes (BRT, regular, feeder), ODbL | No timetable; large |
| Taxi | Tapsi blog and city lists show shared taxi lines (خطوط تاکسی) | No open dataset; Snapp/Tapsi APIs are closed |

## Main risks
- Bus and taxi have no public timetable. Wait time must be an estimate or user-set.
- Data goes stale. We need a way to correct and re-check stations.
- Scope is large (247 bus routes). Start small and add routes in steps.
- The `7Khat/` folder holds an empty separate git repo. Decide its role.

## Decision needed from you
What should "taxi" mean in version 1: (a) shared taxi lines (خط تاکسی) with fixed routes
and fare, or (b) a link to book a Snapp/Tapsi ride, or (c) only taxi terminals?
