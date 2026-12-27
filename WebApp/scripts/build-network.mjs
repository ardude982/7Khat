// Builds data/network.json: one stop / line / transfer snapshot for all modes.
// Sources:
//   metro: the project's own metro data (extracted from the constants in assets/js/app.js)
//   BRT:   assets/data/brt-*.csv (Reza-Babakhani/brt-map)
//   bus:   data/sources/tehran-bus/stations.json (mosayeb-a/tehran-bus-data, ODbL-1.0)
//   taxi:  data/taxi-lines.json (hand-curated shared taxi lines)
// Run: node scripts/build-network.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

const faDigits = "۰۱۲۳۴۵۶۷۸۹";
const faNum = n => String(n).replace(/[0-9]/g, d => faDigits[+d]);
const norm = s => String(s).replace(/\s+/g, " ").replace(/[()]/g, "").trim();
function hav(a, b, c, d) {
  const R = 6371000, t = x => x * Math.PI / 180;
  const dLat = t(c - a), dLon = t(d - b);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

const stops = {};       // id -> {id, mode, name_fa, name_en, lat, lng, ...extra}
const lines = [];       // {id, mode, number?, name_fa, name_en, color, fare_toman, fare_source, paths:[{pid, stops}]}
const transfers = [];   // {from, to, meters, source}
const transferKeys = new Set();
function addTransfer(from, to, meters, source) {
  if (!from || !to || from === to || !stops[from] || !stops[to]) return;
  const k = from + "->" + to + "|" + source;
  if (transferKeys.has(k)) return;
  transferKeys.add(k);
  transfers.push({ from, to, meters: Math.round(meters), source });
}

/* ===================== METRO ===================== */
// Metro source snapshot (data/sources/metro/metro-source.json) holds the station
// names, line paths, coordinates and amenity data that used to live in app.js.
const M = JSON.parse(readFileSync("data/sources/metro/metro-source.json", "utf8"));
if (!M.LINE_PATHS || !M.LINE_PATHS.length) throw new Error("Metro source data is missing or invalid");
const metroColors = {};
for (const k in M.LINE_META) metroColors[k] = M.LINE_META[k].hex || M.LINE_META[k].color;
const metroStationKeys = new Set();
M.LINE_PATHS.forEach(lp => lp.path.forEach(k => metroStationKeys.add(k)));
for (const key of metroStationKeys) {
  const id = "m:" + key;
  const [lat, lng] = M.STATION_COORDS[key] || [];
  const info = M.STATION_INFO[key] || {};
  stops[id] = {
    id, mode: "metro", name_fa: M.STATION_FA[key] || key, name_en: key,
    lat: typeof lat === "number" ? lat : null, lng: typeof lng === "number" ? lng : null,
    extra: info.addr || (info.f && info.f.length) ? { addr: info.addr || "", facilities: info.f || [] } : undefined,
  };
}
for (let n = 1; n <= 7; n++) {
  const paths = M.LINE_PATHS.filter(p => p.id === n).map(p => ({ pid: p.pid, stops: p.path.map(k => "m:" + k) }));
  if (!paths.length) continue;
  lines.push({
    id: "m" + n, mode: "metro", number: n,
    name_fa: "خط " + faNum(n), name_en: "Line " + n,
    color: metroColors[n] || "#888888",
    fare_toman: 0, fare_source: "free",
    paths,
  });
}

/* ===================== BRT ===================== */
const brtRows = readFileSync("assets/data/brt-stations.csv", "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
const brtStops = {};
for (const row of brtRows.slice(1)) {
  const parts = row.split(",");
  const id = +parts[0], line = +parts[1];
  const lat = +parts[parts.length - 2], lng = +parts[parts.length - 1];
  const name = parts.slice(2, parts.length - 2).join(",").trim();
  brtStops[id] = { id, line, name, lat, lng };
}
const BRT_COLORS = { 1: "#ff8a00", 2: "#e5484d", 3: "#14b8a6", 4: "#d946ef", 5: "#facc15", 7: "#7c6ff0", 8: "#22c55e", 9: "#38bdf8", 10: "#fb7185" };
const brtLines = [...new Set(Object.values(brtStops).map(s => s.line))].sort((a, b) => a - b);
for (const s of Object.values(brtStops)) {
  const id = "brt:" + s.id;
  stops[id] = { id, mode: "brt", name_fa: s.name, name_en: "BRT " + s.line + " stop " + s.id, lat: s.lat, lng: s.lng };
}
for (const n of brtLines) {
  const seq = Object.values(brtStops).filter(s => s.line === n).sort((a, b) => a.id - b.id).map(s => "brt:" + s.id);
  lines.push({
    id: "b" + n, mode: "brt", number: n,
    name_fa: "BRT " + faNum(n), name_en: "BRT " + n,
    color: BRT_COLORS[n] || "#ff8a00",
    fare_toman: 8000, fare_source: "estimate",
    paths: [{ pid: "b" + n + "-main", stops: seq }],
  });
}
// BRT line-change walk links (changeline.csv)
const trRows = readFileSync("assets/data/brt-transfers.csv", "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/).slice(1);
for (const row of trRows.filter(Boolean)) {
  const [, , , a, b, meters] = row.split(",");
  addTransfer("brt:" + a, "brt:" + b, +meters, "brt-map:changeline");
  addTransfer("brt:" + b, "brt:" + a, +meters, "brt-map:changeline");
}
// BRT <-> metro walk links (distance <= 250 m, or <= 400 m with a name match, plus checked overrides)
const METRO_LINK_OVERRIDES = [
  [1000, "Meydan-e Azadi"], [1270, "Meydan-e Azadi"], [3040, "Meydan-e Azadi"], [2070, "Tajrish"],
];
const linked = new Set();
for (const s of Object.values(brtStops)) {
  let best = null, bd = Infinity;
  for (const key of metroStationKeys) {
    const c = M.STATION_COORDS[key]; if (!c) continue;
    const d = hav(s.lat, s.lng, c[0], c[1]);
    if (d < bd) { bd = d; best = key; }
  }
  const a = norm(s.name), b = norm(M.STATION_FA[best] || "");
  const nameMatch = a === b || a.includes(b) || b.includes(a);
  if (best && (bd <= 250 || (bd <= 400 && nameMatch))) {
    addTransfer("brt:" + s.id, "m:" + best, bd, "distance:brt-metro");
    addTransfer("m:" + best, "brt:" + s.id, bd, "distance:brt-metro");
    linked.add(s.id);
  }
}
for (const [brtId, metroKey] of METRO_LINK_OVERRIDES) {
  if (linked.has(brtId)) continue;
  const s = brtStops[brtId], c = M.STATION_COORDS[metroKey];
  if (!s || !c) continue;
  const d = hav(s.lat, s.lng, c[0], c[1]);
  addTransfer("brt:" + brtId, "m:" + metroKey, d, "manual:brt-metro");
  addTransfer("m:" + metroKey, "brt:" + brtId, d, "manual:brt-metro");
}

/* ===================== BUS ===================== */
const busRaw = JSON.parse(readFileSync("data/sources/tehran-bus/stations.json", "utf8"));
const BUS_PALETTE = ["#2563eb", "#0ea5e9", "#4f46e5", "#0891b2", "#3b82f6", "#6366f1", "#0284c7", "#1d4ed8"];
const busStations = {}; // code -> {lines:{line: {f:[], r:[]}}}
for (const code in busRaw) {
  const raw = busRaw[code];
  const lat = parseFloat(raw.latitude), lng = parseFloat(raw.longitude);
  if (!raw.name || !isFinite(lat) || !isFinite(lng)) continue;
  for (const pos of raw.positions || []) {
    const line = +pos.line;
    if (!isBusLine(line)) continue;
    busStations[code] ||= { name: raw.name, lat, lng, positions: [] };
    busStations[code].positions.push({ line, forward: !!pos.is_forward, position: +pos.position });
  }
}
// Fleet = bus route-number group (owner decision, no outside source).
function busFleet(line) {
  if (line >= 200 && line <= 299) return { id: "bus-200", fa: "خطوط ۲۰۰" };
  if (line >= 300 && line <= 399) return { id: "bus-300", fa: "خطوط ۳۰۰" };
  if (line >= 400 && line <= 499) return { id: "bus-400", fa: "خطوط ۴۰۰ (تغذیه‌ای)" };
  if (line === 701) return { id: "bus-701", fa: "خط ۷۰۱ (سریع)" };
  if (line >= 800 && line <= 899) return { id: "bus-800", fa: "خطوط ۸۰۰ (حومه‌ای)" };
  if (line >= 900 && line <= 999) return { id: "bus-900", fa: "اتوبوس شبانه" };
  return null;
}
function isBusLine(line) {
  // Regular city bus (200-499), express (701), suburban (800s), night (900s).
  // BRT group (1xx) is left out: BRT is covered by brt-map.
  return !!busFleet(line);
}
const busLineMap = new Map(); // line -> {f: [[pos, code]], r: [...]}
for (const code in busStations) {
  for (const p of busStations[code].positions) {
    if (!busLineMap.has(p.line)) busLineMap.set(p.line, { f: [], r: [] });
    busLineMap.get(p.line)[p.forward ? "f" : "r"].push([p.position, code]);
  }
}
let busLineCount = 0, busStopCount = 0;
for (const code in busStations) {
  const s = busStations[code];
  const id = "bus:" + code;
  stops[id] = { id, mode: "bus", name_fa: s.name.replace(/\s+/g, " ").trim(), name_en: "Bus stop " + code, lat: s.lat, lng: s.lng };
  busStopCount++;
}
const busLineNumbers = [...busLineMap.keys()].sort((a, b) => a - b);
for (const n of busLineNumbers) {
  const { f, r } = busLineMap.get(n);
  const clean = arr => arr.sort((a, b) => a[0] - b[0]).map(x => "bus:" + x[1]).filter((v, i, a) => i === 0 || v !== a[i - 1]);
  const fwd = clean(f), rev = clean(r);
  const paths = [];
  if (fwd.length >= 2) paths.push({ pid: "bus:" + n + "-f", stops: fwd });
  const revReverse = rev.length >= 2 ? rev.slice().reverse() : [];
  if (rev.length >= 2 && revReverse.join("|") !== fwd.join("|")) paths.push({ pid: "bus:" + n + "-r", stops: revReverse });
  if (!paths.length) continue;
  const fleet = busFleet(n);
  lines.push({
    id: "bus:" + n, mode: "bus", number: n,
    name_fa: "اتوبوس " + faNum(n), name_en: "Bus " + n,
    color: BUS_PALETTE[busLineCount % BUS_PALETTE.length],
    fare_toman: 8000, fare_source: "estimate",
    fleet_id: fleet.id, fleet_fa: fleet.fa, night: n >= 900,
    paths,
  });
  busLineCount++;
}
// Bus <-> metro / BRT walk links
const railStops = Object.values(stops).filter(s => s.mode === "metro" || s.mode === "brt");
for (const bs of Object.values(stops).filter(s => s.mode === "bus")) {
  let best = null, bd = Infinity;
  for (const rs of railStops) {
    if (rs.lat == null || rs.lng == null) continue;
    const d = hav(bs.lat, bs.lng, rs.lat, rs.lng);
    if (d < bd) { bd = d; best = rs; }
  }
  if (!best) continue;
  const a = norm(bs.name_fa), b = norm(best.name_fa);
  const nameMatch = a === b || (a.length >= 4 && (a.includes(b) || b.includes(a)));
  if (bd <= 100 || (bd <= 180 && nameMatch)) {
    addTransfer(bs.id, best.id, bd, "distance:bus-rail");
    addTransfer(best.id, bs.id, bd, "distance:bus-rail");
  }
}

/* ===================== TAXI (hand-curated) ===================== */
let taxiStopCount = 0, taxiLineCount = 0;
if (existsSync("data/taxi-lines.json")) {
  const taxi = JSON.parse(readFileSync("data/taxi-lines.json", "utf8"));
  for (const p of taxi.places) {
    const id = "taxi:" + p.slug;
    stops[id] = { id, mode: "taxi", name_fa: p.name, name_en: p.name_en || p.slug, lat: p.lat, lng: p.lng };
    taxiStopCount++;
  }
  for (const l of taxi.lines) {
    const seq = l.stops.map(slug => "taxi:" + slug);
    if (seq.length < 2 || seq.some(id => !stops[id])) throw new Error("Bad taxi line: " + l.id);
    lines.push({
      id: l.id, mode: "taxi", number: l.code ? +l.code : undefined,
      name_fa: l.name, name_en: l.name_en || l.id,
      color: "#eab308",
      fare_toman: l.fare_toman, fare_source: "fixed",
      route_fa: l.route || "",
      paths: [{ pid: l.id + "-main", stops: seq }],
    });
    taxiLineCount++;
  }
  // Taxi stops <-> any other stop nearby (walk links <= 200 m)
  const taxiStops = Object.values(stops).filter(s => s.mode === "taxi");
  const others = Object.values(stops).filter(s => s.mode !== "taxi" && s.lat != null);
  for (const ts of taxiStops) {
    const near = [];
    for (const os of others) {
      const d = hav(ts.lat, ts.lng, os.lat, os.lng);
      if (d <= 200) near.push({ id: os.id, d });
    }
    near.sort((a, b) => a.d - b.d);
    for (const n of near.slice(0, 8)) {
      addTransfer(ts.id, n.id, n.d, "distance:taxi");
      addTransfer(n.id, ts.id, n.d, "distance:taxi");
    }
  }
}

/* ===================== write ===================== */
const out = {
  schema: 1,
  sources: [
    { modes: ["metro"], name: "7-Khat metro data", license: "project data (station/facility details from mostafa-kheibary/tehran-metro-data, ODbL-1.0)" },
    { modes: ["brt"], name: "Reza-Babakhani/brt-map", license: "no license file in source repo; treated as reference data" },
    { modes: ["bus"], name: "mosayeb-a/tehran-bus-data", license: "ODbL-1.0", url: "https://github.com/mosayeb-a/tehran-bus-data" },
    ...(taxiLineCount ? [{ modes: ["taxi"], name: "7-Khat curated shared taxi lines (data/taxi-lines.json)", license: "project data (hand-written, fares approximate)" }] : []),
  ],
  fare_defaults: { note: "Metro is free for now (0); BRT and bus fares are estimates; taxi fares are fixed per line from data.", metro: 0, brt: 8000, bus: 8000 },
  counts: { stops: Object.keys(stops).length, lines: lines.length, transfers: transfers.length },
  stops, lines, transfers,
};
const json = JSON.stringify(out);
out.version = createHash("sha1").update(json).digest("hex").slice(0, 12);
writeFileSync("data/network.json", JSON.stringify(out) + "\n");
const byMode = {};
for (const l of lines) byMode[l.mode] = (byMode[l.mode] || 0) + 1;
console.log(`network.json: ${out.counts.stops} stops, ${out.counts.lines} lines (${JSON.stringify(byMode)}), ${out.counts.transfers} transfers, ${(json.length / 1024).toFixed(0)} KB`);
console.log(`bus stops used: ${busStopCount}, taxi stops: ${taxiStopCount}`);
