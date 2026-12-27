// Bus level tests (stories B1, B3, B4, B5, B8):
// data audit, same-stop bus change, bus wait option, API fleet filter, transfer CSV.
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import * as routing from "../assets/js/routing.js";

const network = JSON.parse(readFileSync("data/network.json", "utf8"));
const stops = network.stops || {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
function assert(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; process.exitCode = 1; }
  else console.log("ok:", msg);
}

/* ---------- B1: bus data audit ---------- */
const FLEETS = ["bus-200", "bus-300", "bus-400", "bus-701", "bus-800", "bus-900"];
const EXPECTED = { "bus-200": 71, "bus-300": 84, "bus-400": 34, "bus-701": 1, "bus-800": 20, "bus-900": 9 };
const inRange = n => (n >= 200 && n <= 499) || n === 701 || (n >= 800 && n <= 999);
const bus = network.lines.filter(l => l.mode === "bus");

assert(bus.length === 219, "audit: 219 bus lines (" + bus.length + ")");
assert(new Set(bus.map(l => l.id)).size === bus.length, "audit: bus line ids are unique");
assert(new Set(bus.map(l => l.number)).size === bus.length, "audit: bus line numbers are unique");

const bad = { id: [], range: [], path: [], stop: [], fleet: [], night: [] };
for (const l of bus) {
  if (l.id !== "bus:" + l.number) bad.id.push(l.id);
  if (!inRange(l.number)) bad.range.push(l.id);
  if (!l.paths.length || l.paths.some(p => p.stops.length < 2)) bad.path.push(l.id);
  if (l.paths.some(p => p.stops.some(s => !stops[s]))) bad.stop.push(l.id);
  if (!FLEETS.includes(l.fleet_id) || !l.fleet_fa) bad.fleet.push(l.id);
  if (l.night !== (l.number >= 900)) bad.night.push(l.id);
}
assert(!bad.id.length, "audit: every bus id is bus:<number>" + (bad.id.length ? " (" + bad.id.join(",") + ")" : ""));
assert(!bad.range.length, "audit: numbers are in 200-499 / 701 / 800-999" + (bad.range.length ? " (" + bad.range.join(",") + ")" : ""));
assert(!bad.path.length, "audit: every line has a path with 2+ stops" + (bad.path.length ? " (" + bad.path.join(",") + ")" : ""));
assert(!bad.stop.length, "audit: every bus path stop exists" + (bad.stop.length ? " (" + bad.stop.join(",") + ")" : ""));
assert(!bad.fleet.length, "audit: every bus line has fleet_id + fleet_fa" + (bad.fleet.length ? " (" + bad.fleet.join(",") + ")" : ""));
assert(!bad.night.length, "audit: 9xx lines have night:true, others false" + (bad.night.length ? " (" + bad.night.join(",") + ")" : ""));

const fleetCounts = {};
for (const l of bus) fleetCounts[l.fleet_id] = (fleetCounts[l.fleet_id] || 0) + 1;
console.log("bus fleet counts:", JSON.stringify(fleetCounts));
assert(FLEETS.every(f => fleetCounts[f] === EXPECTED[f]), "audit: fleet counts match the plan (200:71, 300:84, 400:34, 701:1, 800:20, 900:9)");

const isBusId = id => stops[id]?.mode === "bus";
const isRailId = id => stops[id]?.mode === "metro" || stops[id]?.mode === "brt";
const busRailEdges = (network.transfers || []).filter(t => isBusId(t.from) && isRailId(t.to) && String(t.source || "").includes("bus"));
assert(busRailEdges.length > 0, "audit: bus<->rail transfer edges exist (" + busRailEdges.length + ")");

/* ---------- B3: same-stop bus change (no walk) ---------- */
const G = routing.buildNetworkGraph(network);
const lm = G.lineModes;
const stopBusLines = {};
for (const l of bus) for (const p of l.paths) for (const s of p.stops) (stopBusLines[s] ||= new Set()).add(l.id);
let change = null;
for (const [s, set] of Object.entries(stopBusLines)) {
  if (set.size < 2) continue;
  const ids = [...set];
  for (let i = 0; i < ids.length && !change; i++) for (let j = i + 1; j < ids.length && !change; j++) {
    const la = bus.find(l => l.id === ids[i]), lb = bus.find(l => l.id === ids[j]);
    const pa = la.paths.find(p => p.stops.includes(s)), pb = lb.paths.find(p => p.stops.includes(s));
    const ea = pa.stops[0] === s ? pa.stops[pa.stops.length - 1] : pa.stops[0];
    const eb = pb.stops[0] === s ? pb.stops[pb.stops.length - 1] : pb.stops[0];
    const p = routing.findRoute(G.graph, ea, eb, routing.TRANSFER_PENALTY_FASTEST, lm, {});
    if (!p) continue;
    const seg = routing.buildSegments(p, G.pathsById, lm, {});
    if (seg.length === 2 && seg.every(x => x.kind === "ride" && lm[x.line] === "bus")) {
      change = { s, ea, eb, seg, stats: routing.routeStats(seg, lm, {}) };
    }
  }
  if (change) break;
}
assert(!!change, "change: found a bus->bus change at a shared stop");
if (change) {
  assert(change.seg.length === 2 && change.seg.every(s => s.kind === "ride"), "change: 2 ride segments");
  assert(change.stats.transfers === 1, "change: 1 transfer");
  assert(!change.seg.some(s => s.kind === "walk"), "change: no walk segment");
  console.log("  change example:", change.ea, "->", change.s, "->", change.eb, change.seg.map(s => s.line).join(", "));
}

/* ---------- B4: fixed bus wait ---------- */
assert(routing.MODE_WAIT_MIN.bus === 5, "wait: bus wait is fixed at 5 minutes");
assert(!("busWaitValue" in routing), "wait: no user-set bus wait function is exported");
const waitLine = bus.find(l => l.paths[0].stops.length >= 5);
const waitFrom = waitLine.paths[0].stops[0], waitTo = waitLine.paths[0].stops[4];
const waitSeg = [{ kind: "ride", line: waitLine.id, mode: "bus", stations: waitLine.paths[0].stops.slice(0, 5) }];
const waitMin = routing.routeStats(waitSeg, lm).minutes;
assert(waitMin === Math.round(4 * 1.5 + 5), "wait: 4 bus stops + 5 minute wait = " + waitMin + " minutes");
function statsWithWait() {
  const p = routing.findRoute(G.graph, waitFrom, waitTo, routing.TRANSFER_PENALTY_FASTEST, lm, { busWaitMin: 30 });
  const seg = routing.buildSegments(p, G.pathsById, lm, { busWaitMin: 30 });
  return routing.routeStats(seg, lm, { busWaitMin: 30 }).minutes;
}
const mDefault = routing.routeStats(routing.buildSegments(routing.findRoute(G.graph, waitFrom, waitTo, routing.TRANSFER_PENALTY_FASTEST, lm), G.pathsById, lm), lm).minutes;
assert(statsWithWait() === mDefault, "wait: extra wait option is ignored (wait is fixed)");

/* ---------- B8: transfer review CSV ---------- */
execFileSync(process.execPath, ["scripts/export-bus-transfers.mjs"], { stdio: "pipe" });
const csvRaw = readFileSync("data/qa/bus-transfers.csv", "utf8");
const csvLines = csvRaw.trim().split(/\r?\n/);
assert(csvLines[0] === "from,to,meters,source", "csv: header is from,to,meters,source");
assert(csvLines.length - 1 === busRailEdges.length, "csv: row count equals bus<->rail edges (" + (csvLines.length - 1) + " vs " + busRailEdges.length + ")");

/* ---------- B5: API fleet filter + busWait ---------- */
const tmpDir = mkdtempSync(path.join(os.tmpdir(), "7khat-test-"));
const port = 18000 + Math.floor(Math.random() * 1000);
const child = spawn(process.execPath, ["server/index.js"], {
  env: { ...process.env, PORT: String(port), SEVENKHAT_DB: path.join(tmpDir, "test.db") },
  stdio: "ignore",
});
try {
  let health = null;
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) { health = await r.json(); break; }
    } catch {}
    await sleep(150);
  }
  assert(!!health && health.ok, "api: server starts on a temp DB");
  if (health) {
    const base = `http://127.0.0.1:${port}`;
    const jget = async p => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };
    const allBus = await jget("/api/lines?mode=bus");
    assert(allBus.body.count === 219, "api: /api/lines?mode=bus returns 219 lines");
    const f300 = await jget("/api/lines?mode=bus&fleet=bus-300");
    assert(f300.body.count === 84 && f300.body.lines.every(l => l.fleet_id === "bus-300"), "api: fleet=bus-300 returns 84 lines");
    const f900 = await jget("/api/lines?mode=bus&fleet=bus-900");
    assert(f900.body.count === 9 && f900.body.lines.every(l => l.night === true), "api: fleet=bus-900 returns 9 night lines");
    const sample300 = f300.body.lines[0].id;
    const det = await jget("/api/lines/" + encodeURIComponent(sample300));
    assert(det.body.fleet_id === "bus-300" && det.body.fleet_fa && det.body.night === false, "api: /api/lines/:id returns fleet fields (" + sample300 + ")");
    const detN = await jget("/api/lines/bus%3A901");
    assert(detN.body.night === true && detN.body.fleet_id === "bus-900", "api: night line detail has night:true");
    const rDef = await jget(`/api/route?from=${encodeURIComponent(waitFrom)}&to=${encodeURIComponent(waitTo)}`);
    const r99 = await jget(`/api/route?from=${encodeURIComponent(waitFrom)}&to=${encodeURIComponent(waitTo)}&busWait=99`);
    const r2 = await jget(`/api/route?from=${encodeURIComponent(waitFrom)}&to=${encodeURIComponent(waitTo)}&busWait=2`);
    assert(rDef.status === 200 && rDef.body.stats.minutes === 11, "api: /api/route bus trip is 4 stops + 5 min wait = 11 min (" + rDef.body.stats.minutes + ")");
    assert(r99.body.stats.minutes === rDef.body.stats.minutes && r2.body.stats.minutes === rDef.body.stats.minutes, "api: busWait query param is ignored");
    assert(!("busWaitMin" in rDef.body), "api: response has no busWaitMin field");
    const metro = await jget("/api/route?from=" + encodeURIComponent("m:Meydan-e Azadi") + "&to=" + encodeURIComponent("m:Meydan-e Enghelab-e Eslami"));
    assert(metro.status === 200 && metro.body.fare.hasFare && metro.body.fare.total_toman === 0 && !metro.body.fare.estimated, "api: metro-only route fare is free (0)");
  }
} finally {
  try { child.kill(); } catch {}
  await sleep(250);
  try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}

if (!failed) console.log("all bus checks passed");
process.exit(failed ? 1 : 0);
