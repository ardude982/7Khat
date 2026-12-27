/* ============================================================
   build-entrances.mjs — builds assets/data/entrances.json

   Scope: every Line 7 station plus every metro interchange station.
   No open dataset has real entrance coordinates, so the seed is
   derived from the station record (center, street address, station
   facility list). Coordinates are approximate offsets from the
   station center and carry source "seed-approx" + verifiedAt: null,
   so the UI shows them as "needs review" until someone confirms.

   Regeneration preserves entries already marked "field-verified"
   (entrances with meta.source === "field-verified", transfers with
   source === "field-verified"): their values are kept as-is. Seed
   values are regenerated for everything else.

   Run: node scripts/build-entrances.mjs
   ============================================================ */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const net = JSON.parse(readFileSync(join(ROOT, "data/network.json"), "utf8"));

const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
const faNum = (n) => String(n).replace(/[0-9]/g, (d) => FA_DIGITS[+d]);
const FA_ORD = ["۱", "۲", "۳", "۴"];

const SIDE_DEG = { north: 0, east: 90, south: 180, west: 270 };
const SIDE_ADJ = { north: "شمالی", east: "شرقی", south: "جنوبی", west: "غربی" };
const OPP = { north: "south", south: "north", east: "west", west: "east" };
const ROT = { north: "east", east: "south", south: "west", west: "north" };

// which metro lines serve each stop
const stopMetroLines = {};
for (const l of net.lines) {
  if (l.mode !== "metro") continue;
  for (const p of l.paths) for (const s of p.stops) (stopMetroLines[s] ||= new Set()).add(l.id);
}

const line7 = (net.lines.find((l) => l.id === "m7")?.paths[0]?.stops) || [];
const interchanges = Object.keys(stopMetroLines).filter((s) => stopMetroLines[s].size >= 2);
const targets = [...new Set([...line7, ...interchanges])].sort();

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h;
}
function offsetFrom(lat, lng, side, meters) {
  const a = (SIDE_DEG[side] * Math.PI) / 180;
  const dLat = (meters * Math.cos(a)) / 111320;
  const dLng = (meters * Math.sin(a)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return { lat: +(lat + dLat).toFixed(6), lng: +(lng + dLng).toFixed(6) };
}
function detectSide(addr) {
  if (/شمال/.test(addr)) return "north";
  if (/شرق/.test(addr)) return "east";
  if (/جنوب/.test(addr)) return "south";
  if (/غرب/.test(addr)) return "west";
  return "north";
}
function clip(s, max = 96) { return s.length > max ? s.slice(0, max - 1).trim() + "…" : s; }

function isVerifiedEntrance(e) {
  return !!(e && e.meta && typeof e.meta === "object" && e.meta.source === "field-verified");
}
function isVerifiedTransfer(t) {
  return !!(t && typeof t === "object" && t.source === "field-verified");
}

function seedStation(sid) {
  const stop = net.stops[sid];
  if (!stop) return null;
  const addr = (stop.extra && stop.extra.addr) || "";
  const facilities = (stop.extra && stop.extra.facilities) || [];
  const parts = addr.split(/[،,]|\s-\s| تقاطع /).map((s) => s.trim()).filter(Boolean);
  const p1 = parts[0] || stop.name_fa;
  const p2 = parts[1] || "";
  const lines = [...stopMetroLines[sid]].sort();
  const isInterchange = lines.length >= 2;
  const baseSide = detectSide(addr);
  const hasElevator = facilities.includes("elevator");
  const hasDisabled = facilities.includes("disabled");
  const seed = hash(sid);

  const sides = [baseSide, OPP[baseSide]];
  const count = isInterchange ? 3 : 2;
  if (count === 3) sides.push(ROT[baseSide]);

  const entrances = [];
  for (let i = 0; i < count; i++) {
    const side = sides[i];
    const meters = 48 + ((seed >> (i * 3)) % 22) + i * 4;
    const pos = offsetFrom(stop.lat, stop.lng, side, meters);
    const core = p1.replace(/^محدوده\s+/, "").replace(/^ضلع\s+(شمالی|جنوبی|شرقی|غربی)\s+/, "").trim() || stop.name_fa;
    let landmark;
    if (i === 0) {
      landmark = /ضلع|میدان|تقاطع|چهارراه/.test(p1) ? p1.replace(/^محدوده\s+/, "") : `ضلع ${SIDE_ADJ[side]} ${p1}`;
    } else if (i === 1) {
      landmark = `ضلع ${SIDE_ADJ[side]} ${core}` + (p2 ? `، نزدیک ${p2}` : "");
    } else {
      landmark = p2 ? `${p2}، ضلع ${SIDE_ADJ[side]}` : `ضلع ${SIDE_ADJ[side]} ${core}`;
    }
    let entLines = lines;
    if (isInterchange) entLines = i === 2 ? lines : [lines[i]];

    const elevator = hasElevator && i === 0 ? "open" : "unknown";
    const wheelchair = hasDisabled && i === 0 ? "open" : "unknown";

    entrances.push({
      id: `${sid}:e${i + 1}`,
      name: `ورودی ${FA_ORD[i]}`,
      type: i === 0 ? "main" : "secondary",
      lat: pos.lat,
      lng: pos.lng,
      side,
      lines: entLines,
      platforms: entLines.map((id) => {
        const m = net.lines.find((l) => l.id === id);
        return m ? m.name_fa : id;
      }),
      landmark: clip(landmark),
      localAlias: "",
      fastExit: i === 0,
      accessibility: { elevator, escalator: "unknown", wheelchair },
      meta: {
        source: "seed-approx",
        verifiedAt: null,
        notes: "مختصات تقریبی بر اساس مرکز ایستگاه و نشانی؛ وضعیت دسترسی از فهرست امکانات ایستگاه. نیاز به تأیید میدانی.",
      },
    });
  }
  const transfers = {};
  if (isInterchange) {
    for (const toId of lines) {
      const lm = net.lines.find((l) => l.id === toId);
      if (!lm) continue;
      transfers[toId] = {
        platform: `سکوی ${lm.name_fa}، ضلع ${SIDE_ADJ[baseSide]} سالن`,
        corridor: `از سالن اصلی، مسیر تابلوی ${lm.name_fa} را دنبال کنید`,
        car: "نزدیک واگن‌های میانی بایستید تا به پله تعویض خط نزدیک‌تر باشید",
        source: "seed-approx",
        verifiedAt: null,
      };
    }
  }
  const carTip = isInterchange
    ? "برای تعویض سریع‌تر، نزدیک واگن‌های میانی بایستید؛ واگن بانوان در انتهای قطار است."
    : "برای خروج سریع‌تر، واگن‌های میانی را انتخاب کنید؛ واگن بانوان در انتهای قطار است.";

  const station = {
    center: { lat: stop.lat, lng: stop.lng },
    entrances,
    ...(isInterchange ? { transfers } : {}),
    carTip,
  };
  return station;
}

function mergeStation(seed, existing) {
  if (!existing || typeof existing !== "object") return seed;
  // entrances: keep verified ones, seed for the rest; preserve extra verified
  const byId = new Map((Array.isArray(existing.entrances) ? existing.entrances : []).map((e) => [e && e.id, e]));
  const mergedEntrances = [];
  const usedIds = new Set();
  for (const e of seed.entrances || []) {
    const ex = byId.get(e.id);
    if (ex && isVerifiedEntrance(ex)) mergedEntrances.push(ex);
    else mergedEntrances.push(e);
    usedIds.add(e.id);
  }
  for (const ex of (Array.isArray(existing.entrances) ? existing.entrances : [])) {
    if (!ex || usedIds.has(ex.id)) continue;
    if (isVerifiedEntrance(ex)) mergedEntrances.push(ex);
  }

  // transfers: keep verified per toLine; seed for the rest
  let mergedTransfers = seed.transfers ? { ...seed.transfers } : undefined;
  if (existing.transfers && typeof existing.transfers === "object") {
    if (!mergedTransfers) mergedTransfers = {};
    for (const toLine of Object.keys(existing.transfers)) {
      const ex = existing.transfers[toLine];
      if (isVerifiedTransfer(ex)) mergedTransfers[toLine] = ex;
      else if (!mergedTransfers[toLine]) mergedTransfers[toLine] = ex;
    }
  }

  const out = { ...seed, entrances: mergedEntrances, carTip: seed.carTip != null ? seed.carTip : existing.carTip };
  if (mergedTransfers && Object.keys(mergedTransfers).length) out.transfers = mergedTransfers;
  else delete out.transfers;
  return out;
}

// load existing file for preservation
let existing = null;
const target = join(ROOT, "assets/data/entrances.json");
try {
  if (existsSync(target)) existing = JSON.parse(readFileSync(target, "utf8"));
} catch (e) {
  existing = null;
}
const existingStations = (existing && existing.stations && typeof existing.stations === "object") ? existing.stations : {};

const stations = {};
for (const sid of targets) {
  const seed = seedStation(sid);
  if (!seed) continue;
  stations[sid] = mergeStation(seed, existingStations[sid]);
}

// preserve verified stations that are no longer in targets
for (const sid of Object.keys(existingStations)) {
  if (targets.includes(sid)) continue;
  const st = existingStations[sid];
  const hasVerified = (Array.isArray(st && st.entrances) ? st.entrances : []).some(isVerifiedEntrance)
    || Object.values((st && st.transfers) || {}).some(isVerifiedTransfer);
  if (hasVerified) stations[sid] = st;
}

// sorted keys for stable output
const sortedStations = {};
for (const k of Object.keys(stations).sort()) sortedStations[k] = stations[k];

const out = {
  schema: 2,
  updatedAt: new Date().toISOString().slice(0, 10),
  coverage: ["m7", "interchanges"],
  notes: "ورودی‌های اولیه برای ایستگاه‌های خط ۷ و ایستگاه‌های تبادلی مترو. مختصات، راهنمای تعویض خط و خروجی سریع تقریبی است (source: seed-approx) و باید میدانی تأیید شود. گزارش‌های کاربران (وضعیت، نام محلی) در مرورگر ذخیره می‌شود.",
  stations: sortedStations,
};

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(out, null, 1) + "\n", "utf8");
const n = Object.values(sortedStations).reduce((a, s) => a + (Array.isArray(s.entrances) ? s.entrances.length : 0), 0);
const vEnt = Object.values(sortedStations).reduce((a, s) => a + (Array.isArray(s.entrances) ? s.entrances.filter(isVerifiedEntrance).length : 0), 0);
const vTr = Object.values(sortedStations).reduce((a, s) => a + Object.values((s && s.transfers) || {}).filter(isVerifiedTransfer).length, 0);
console.log(`entrances.json: ${Object.keys(sortedStations).length} stations, ${n} entrances (Line 7 + interchanges); preserved ${vEnt} verified entrances, ${vTr} verified transfers`);
