/* ============================================================
   access.js — pure logic for station entrances, accessibility
   states, user reports, exit recommendation and the light
   offline cache. No DOM access here, so it also runs in Node.
   ============================================================ */

export const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
export function faNum(n) { return String(n).replace(/[0-9]/g, (d) => FA_DIGITS[+d]); }

/* ---------------- schema constants ---------------- */

// "none" means the entrance has no such facility; the four states the
// spec asks for are open / broken / closed / unknown.
export const STATUS_VALUES = ["open", "broken", "closed", "unknown", "none"];
export const STATUS_LABELS = { open: "فعال", broken: "خراب", closed: "خارج از سرویس", unknown: "نامشخص", none: "ندارد" };
export const ACCESS_CHANNELS = [
  { key: "elevator", label: "آسانسور" },
  { key: "escalator", label: "پله‌برقی" },
  { key: "wheelchair", label: "ویلچر" },
];
export const SIDE_LABELS = { north: "شمال", east: "شرق", south: "جنوب", west: "غرب" };
export const ENTRANCE_LIMITS = {
  maxPerStation: 8,
  maxFromCenterM: 400,   // a pin farther than this from its station is treated as stray
  minSpacingM: 12,       // two pins closer than this are treated as duplicates
  bbox: { minLat: 35.55, maxLat: 35.90, minLng: 51.20, maxLng: 51.65 }, // greater Tehran
};

export const TRAVEL_MODES = [
  { key: "fast", label: "عجله دارم", hint: "اولویت با کمترین زمان و فاصله واقعی" },
  { key: "carry", label: "بار یا کالسکه", hint: "اولویت با آسانسور فعال و کمترین پله" },
  { key: "steps", label: "کمترین پله", hint: "برای همراه سالمند؛ مسیر بدون پله و هشدار قطعی آسانسور" },
];
export const TRAVEL_MODE_KEYS = TRAVEL_MODES.map((m) => m.key);

export const CACHE_KEYS = {
  entrances: "k7:v1:entrances",
  reports: "k7:v1:reports",
  aliases: "k7:v1:aliases",
  network: "k7:v1:network",
  trip: "k7:v1:trip",
  recent: "k7:v1:recent",
};

/* ---------------- geo ---------------- */

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/* ---------------- validation ---------------- */

function normStatus(v) {
  return STATUS_VALUES.includes(v) ? v : "unknown";
}
function cleanText(v, max) {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/**
 * Validate the raw entrances.json against the station table.
 * Never throws. Bad pins are dropped and listed in `issues`;
 * missing fields are filled with safe defaults so the UI can
 * always render.
 */
export function validateEntrances(raw, stops) {
  const issues = [];
  const stations = {};
  const guides = {};   // stationId -> { toLineId -> { platform, corridor, car, source } }
  const carTips = {};  // stationId -> short platform / car hint
  const seenIds = new Set();
  try {
    const src = (raw && typeof raw === "object" && raw.stations) || {};
    const { maxPerStation, maxFromCenterM, minSpacingM, bbox } = ENTRANCE_LIMITS;
    for (const stationId of Object.keys(src)) {
      const stop = stops && stops[stationId];
      if (!stop || !isFinite(stop.lat) || !isFinite(stop.lng)) {
        issues.push({ stationId, reason: "unknown_station" });
        continue;
      }
      const entry = src[stationId];
      const list = Array.isArray(entry) ? entry : (entry && entry.entrances) || [];
      const kept = [];
      // optional new fields: transfer hop guides + car tip (schema 2, additive)
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        if (entry.transfers && typeof entry.transfers === "object" && !Array.isArray(entry.transfers)) {
          const g = {};
          for (const toLine of Object.keys(entry.transfers)) {
            const t = entry.transfers[toLine];
            if (!t || typeof t !== "object") continue;
            const item = {
              platform: cleanText(t.platform, 140),
              corridor: cleanText(t.corridor, 140),
              car: cleanText(t.car, 140),
              source: cleanText(t.source, 40) || "unknown",
              verifiedAt: typeof t.verifiedAt === "string" && isFinite(Date.parse(t.verifiedAt)) ? t.verifiedAt : null,
            };
            if (item.platform || item.corridor || item.car) g[toLine] = item;
          }
          if (Object.keys(g).length) guides[stationId] = g;
        }
        const tip = cleanText(entry.carTip, 160);
        if (tip) carTips[stationId] = tip;
      }
      for (const e of list) {
        if (!e || typeof e !== "object") { issues.push({ stationId, reason: "bad_item" }); continue; }
        const id = cleanText(e.id, 80);
        const lat = Number(e.lat), lng = Number(e.lng);
        if (!id || seenIds.has(id)) { issues.push({ stationId, id, reason: "duplicate_id" }); continue; }
        if (!isFinite(lat) || !isFinite(lng)) { issues.push({ stationId, id, reason: "bad_coords" }); continue; }
        if (lat < bbox.minLat || lat > bbox.maxLat || lng < bbox.minLng || lng > bbox.maxLng) {
          issues.push({ stationId, id, reason: "out_of_city" }); continue;
        }
        const fromCenter = haversineMeters(stop.lat, stop.lng, lat, lng);
        if (fromCenter > maxFromCenterM) { issues.push({ stationId, id, reason: "out_of_range", meters: Math.round(fromCenter) }); continue; }
        if (kept.some((k) => haversineMeters(k.lat, k.lng, lat, lng) < minSpacingM)) {
          issues.push({ stationId, id, reason: "too_close" }); continue;
        }
        if (kept.length >= maxPerStation) { issues.push({ stationId, id, reason: "too_many" }); continue; }
        const a = (e.accessibility && typeof e.accessibility === "object") ? e.accessibility : {};
        const meta = (e.meta && typeof e.meta === "object") ? e.meta : {};
        const lines = Array.isArray(e.lines) ? e.lines.filter((x) => typeof x === "string").slice(0, 8) : [];
        const platforms = Array.isArray(e.platforms) ? e.platforms.filter((x) => typeof x === "string").slice(0, 8) : [];
        kept.push({
          id,
          stationId,
          name: cleanText(e.name, 60) || `ورودی ${kept.length + 1}`,
          type: e.type === "main" ? "main" : "secondary",
          lat, lng,
          side: SIDE_LABELS[e.side] ? e.side : "",
          lines, platforms,
          landmark: cleanText(e.landmark, 120),
          localAlias: cleanText(e.localAlias, 60),
          fastExit: !!e.fastExit,
          accessibility: {
            elevator: normStatus(a.elevator),
            escalator: normStatus(a.escalator),
            wheelchair: normStatus(a.wheelchair),
          },
          meta: {
            source: cleanText(meta.source, 60) || "unknown",
            verifiedAt: typeof meta.verifiedAt === "string" && isFinite(Date.parse(meta.verifiedAt)) ? meta.verifiedAt : null,
            notes: cleanText(meta.notes, 240),
          },
        });
        seenIds.add(id);
      }
      if (kept.length) stations[stationId] = kept;
    }
  } catch (err) {
    issues.push({ reason: "bad_payload" });
  }
  return { schema: (raw && raw.schema) || 0, updatedAt: (raw && raw.updatedAt) || null, stations, guides, carTips, issues };
}

/* ---------------- reports (local, per browser) ---------------- */

export function sanitizeReports(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const id of Object.keys(raw)) {
    const r = raw[id];
    if (!r || typeof r !== "object") continue;
    const clean = {};
    for (const ch of ["elevator", "escalator", "wheelchair"]) {
      const item = r[ch];
      if (!item || typeof item !== "object") continue;
      if (!["open", "broken", "closed", "unknown"].includes(item.status)) continue;
      const at = Number(item.at);
      if (!isFinite(at) || at <= 0) continue;
      clean[ch] = { status: item.status, at };
    }
    if (Object.keys(clean).length) out[id] = clean;
  }
  return out;
}

export function addReport(reports, entranceId, channel, status, now = Date.now()) {
  if (!entranceId || !["elevator", "escalator", "wheelchair"].includes(channel)) return reports;
  if (!["open", "broken", "closed", "unknown"].includes(status)) return reports;
  const next = { ...reports };
  next[entranceId] = { ...(next[entranceId] || {}), [channel]: { status, at: now } };
  return next;
}

// A local report replaces the seed status for that channel. Reports older
// than 14 days stop overriding, so stale reports do not linger forever.
export const REPORT_TTL_DAYS = 14;
export function mergeReports(entrances, reports, now = Date.now()) {
  if (!entrances || !reports) return entrances || [];
  return entrances.map((e) => {
    const r = reports[e.id];
    if (!r) return e;
    const accessibility = { ...e.accessibility };
    let newest = 0;
    for (const ch of ["elevator", "escalator", "wheelchair"]) {
      const item = r[ch];
      if (!item) continue;
      if (now - item.at > REPORT_TTL_DAYS * 86400000) continue;
      accessibility[ch] = item.status;
      if (item.at > newest) newest = item.at;
    }
    return { ...e, accessibility, reportedAt: newest || null };
  });
}

/* ---------------- local alias + sign correction (per entrance) ---------------- */

// "the name people use in the street" + an optional landmark correction.
// Stored next to the facility reports in localStorage; never part of the seed.
export const ALIAS_TTL_DAYS = 180;
export function sanitizeAliases(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const id of Object.keys(raw)) {
    const r = raw[id];
    if (!r || typeof r !== "object") continue;
    const alias = cleanText(r.alias, 60), signNote = cleanText(r.signNote, 120);
    const at = Number(r.at);
    if (!alias && !signNote) continue;
    if (!isFinite(at) || at <= 0) continue;
    out[id] = { alias, signNote, at };
  }
  return out;
}
export function setAlias(aliases, entranceId, alias, signNote, now = Date.now()) {
  const next = { ...(aliases || {}) };
  if (!entranceId) return next;
  const a = cleanText(alias, 60), s = cleanText(signNote, 120);
  if (!a && !s) delete next[entranceId];
  else next[entranceId] = { alias: a, signNote: s, at: now };
  return next;
}
export function mergeAliases(entrances, aliases, now = Date.now()) {
  if (!Array.isArray(entrances) || !aliases) return entrances || [];
  return entrances.map((e) => {
    const a = aliases[e.id];
    if (!a) return e;
    if (now - a.at > ALIAS_TTL_DAYS * 86400000) return e;
    return { ...e, localAlias: a.alias || e.localAlias || "", signNote: a.signNote || "", aliasAt: a.at };
  });
}

/* ---------------- freshness ---------------- */

export function dayStamp(ms) {
  const d = new Date(ms);
  const h = String(d.getHours()).padStart(2, "0"), m = String(d.getMinutes()).padStart(2, "0");
  return faNum(`${h}:${m}`);
}
export function freshness(at, now = Date.now()) {
  if (!isFinite(at)) return { key: "unverified", label: "نیاز به بررسی", detail: "تأیید نشده" };
  const days = Math.max(0, Math.floor((now - at) / 86400000));
  if (days <= 7) return { key: "week", label: "تأییدشده این هفته", detail: days === 0 ? "امروز" : `${faNum(days)} روز پیش` };
  if (days <= 30) return { key: "month", label: "تأییدشده این ماه", detail: `${faNum(days)} روز پیش` };
  return { key: "stale", label: "نیاز به بررسی", detail: `${faNum(days)} روز پیش` };
}
// newest timestamp from the seed meta and the local report, then classify
export function entranceFreshness(entrance, now = Date.now()) {
  const seed = entrance.meta && entrance.meta.verifiedAt ? Date.parse(entrance.meta.verifiedAt) : NaN;
  const local = entrance.reportedAt || NaN;
  const newest = Math.max(isFinite(seed) ? seed : -1, isFinite(local) ? local : -1);
  const f = freshness(newest >= 0 ? newest : NaN, now);
  if (isFinite(local) && local >= newest) return { ...f, byUser: true, detail: `گزارش شما، ${dayStamp(local)}` };
  return f;
}

/* ---------------- accessibility helpers ---------------- */

export function channelLabel(channel, status) {
  const c = ACCESS_CHANNELS.find((x) => x.key === channel);
  return `${c ? c.label : channel} ${STATUS_LABELS[status] || STATUS_LABELS.unknown}`;
}
export function isStepFree(e) {
  return !!e && (e.accessibility.elevator === "open" || e.accessibility.wheelchair === "open");
}
export function isBroken(channelStatus) {
  return channelStatus === "broken" || channelStatus === "closed";
}

/* ---------------- exit recommendation ---------------- */

const NEARBY_MODE_FA = { taxi: "تاکسی", bus: "اتوبوس", brt: "ایستگاه BRT", metro: "ایستگاه مترو" };
const nearbyPhrase = (n) => `${NEARBY_MODE_FA[n.mode] || "ایستگاه"} «${n.name}»`;

/**
 * Pick the best entrance of a station.
 *   entrances : merged entrance list of the station
 *   nearby    : [{ to, name, mode, meters }] transfer links (taxi / bus / ...)
 *   center    : { lat, lng } station center, optional (for walk comparison)
 *   mode      : travel mode key
 * Returns { entrance, reason, alt } or null when the station has no entrance.
 */
export function chooseExit({ entrances, nearby = [], center = null, mode = "fast", now = Date.now(), preferLine = null, preferLineLabel = "" }) {
  if (!Array.isArray(entrances) || !entrances.length) return null;
  const scored = entrances.map((e) => {
    const nearest = nearestNearby(e, nearby);
    const centerNear = center ? nearestNearby(center, nearby) : null;
    let score = 0;
    const a = e.accessibility;
    if (preferLine && e.lines.includes(preferLine)) score += 90;
    if (mode === "fast" && e.fastExit) score += 45; // stairs straight to the street
    if (a.elevator === "open") score += 60;
    if (a.wheelchair === "open") score += 15;
    if (isBroken(a.elevator)) score -= mode === "fast" ? 25 : 260;
    if (isBroken(a.escalator)) score -= mode === "steps" ? 120 : 25;
    if (a.elevator === "unknown") score -= mode === "fast" ? 2 : 18;
    if (mode !== "fast" && !isStepFree(e)) score -= 70;
    if (nearest) score -= Math.min(nearest.meters, 600) / 6;
    if (e.type === "main") score += 14;
    if (mode === "fast" && nearest && centerNear) {
      score += Math.min(40, Math.max(0, (centerNear.meters - nearest.meters) / 3));
    }
    return { e, nearest, centerNear, score };
  }).sort((x, y) => y.score - x.score);

  const best = scored[0];
  const alt = scored[1] && scored[1].e.id !== best.e.id && scored[1].score > best.score - 120 ? scored[1].e : null;
  const e = best.e;
  const parts = [];
  if (preferLine && e.lines.includes(preferLine)) {
    parts.push(preferLineLabel ? `مناسب تعویض به ${preferLineLabel}` : "مناسب تعویض به خط بعدی");
  } else if (preferLine) {
    parts.push(preferLineLabel ? `نزدیک‌ترین ورودی به ${preferLineLabel}` : "نزدیک‌ترین ورودی به خط بعدی");
  }
  if (best.nearest && best.centerNear) {
    const diffMin = Math.round((best.centerNear.meters - best.nearest.meters) / 80);
    if (diffMin >= 1) {
      parts.push(`${faNum(diffMin)} دقیقه نزدیک‌تر به ${nearbyPhrase(best.nearest)}`);
    }
  }
  if (mode !== "fast" && isStepFree(e)) parts.push("آسانسور فعال دارد و مسیر بدون پله است");
  if (mode === "fast" && e.fastExit) parts.push("خروجی سریع؛ بدون انتظار آسانسور");
  if (!parts.length && best.nearest) {
    const walk = Math.max(1, Math.round(best.nearest.meters / 80));
    parts.push(`حدود ${faNum(walk)} دقیقه پیاده تا ${nearbyPhrase(best.nearest)}`);
  }
  if (!parts.length) parts.push(e.landmark ? `دسترسی از ${e.landmark}` : "نزدیک‌ترین ورودی به مرکز ایستگاه");
  const f = entranceFreshness(e, now);

  return {
    entrance: e,
    alt,
    nearName: best.nearest ? best.nearest.name : "",
    nearMeters: best.nearest ? Math.round(best.nearest.meters) : null,
    reason: parts.join(" · "),
    fresh: f,
  };
}

export function nearestNearby(point, nearby) {
  if (!point || !Array.isArray(nearby) || !nearby.length) return null;
  if (point.lat == null || point.lng == null) return null;
  let best = null;
  for (const n of nearby) {
    if (!n || n.lat == null || n.lng == null) continue;
    const m = haversineMeters(point.lat, point.lng, n.lat, n.lng);
    if (!best || m < best.meters) best = { ...n, meters: m };
  }
  return best;
}

/**
 * Find the nearest station (on the same lines) that has an entrance with a
 * working elevator. Candidates are built by the caller from the network.
 *   candidates: [{ stationId, name, lat, lng, entrances }]
 *   center    : { lat, lng } of the station that has the broken elevator
 * Returns { stationId, name, entrance, meters } or null.
 */
export function findStepFreeFallback({ candidates, center, excludeId = null, maxMeters = 3000 }) {
  if (!Array.isArray(candidates) || !center || center.lat == null || center.lng == null) return null;
  let best = null;
  for (const c of candidates) {
    if (!c || !c.stationId || c.stationId === excludeId) continue;
    if (c.lat == null || c.lng == null) continue;
    const list = Array.isArray(c.entrances) ? c.entrances : [];
    const working = list
      .filter(isStepFree)
      .sort((a, b) => (b.accessibility.elevator === "open") - (a.accessibility.elevator === "open") || (b.type === "main") - (a.type === "main"))[0];
    if (!working) continue;
    const meters = haversineMeters(center.lat, center.lng, c.lat, c.lng);
    if (meters > maxMeters) continue;
    if (!best || meters < best.meters) {
      best = { stationId: c.stationId, name: c.name || c.stationId, entrance: working, meters: Math.round(meters) };
    }
  }
  return best;
}

/**
 * Diagnose one station for a travel mode.
 *   entrances: merged list, role: "origin" | "transfer" | "destination"
 *   fallback : optional result of findStepFreeFallback for this station
 * Returns null (no remark), or { level: "warn"|"info", stationName, text, altEntrance, altStation }.
 * altStation is only set for the destination, because its button changes the destination.
 */
export function diagnoseStationAccess({ stationName, entrances, mode = "fast", role = "destination", fallback = null }) {
  const fb = fallback && fallback.stationId ? fallback : null;
  const altStation = role === "destination" ? fb : null;
  if (!Array.isArray(entrances) || !entrances.length) {
    return mode === "fast" ? null : {
      level: "info", role, stationName,
      text: `ورودی‌های «${stationName}» ثبت نشده است؛ برای مسیر بدون پله از قبل با ایستگاه تماس بگیرید.`,
      altEntrance: null, altStation,
    };
  }
  const stepFree = entrances.filter(isStepFree);
  const broken = entrances.filter((e) => isBroken(e.accessibility.elevator) || (mode === "steps" && isBroken(e.accessibility.escalator)));

  if (mode !== "fast" && !stepFree.length) {
    const altEntrance = entrances.find((e) => e.accessibility.elevator === "unknown") || null;
    const stationHint = fb
      ? ` نزدیک‌ترین ایستگاه جایگزین با آسانسور فعال: «${fb.name}» (${fb.entrance.name}، حدود ${faNum(fb.meters)} متر دورتر).`
      : "";
    if (broken.length) {
      const kinds = [...new Set(broken.map((e) => isBroken(e.accessibility.elevator) ? "آسانسور" : "پله‌برقی"))].join(" و ");
      return {
        level: "warn", role, stationName, altEntrance, altStation,
        text: `${role === "origin" ? "در مبدأ" : role === "transfer" ? "در ایستگاه تعویض" : "در مقصد"} (${stationName}) ${kinds} ${broken.length === 1 ? broken[0].name : "همه ورودی‌ها"} خراب یا خارج از سرویس است.` +
          (altEntrance ? ` ${altEntrance.name} وضعیت نامشخص دارد؛ ${mode === "steps" ? "برای همراه سالمند" : "برای کالسکه"} پیش از حرکت بررسی کنید.` : " ورودی جایگزین در همین ایستگاه با آسانسور فعال ثبت نشده است.") +
          stationHint,
      };
    }
    return {
      level: "info", role, stationName, altEntrance: entrances[0], altStation,
      text: `وضعیت آسانسور در «${stationName}» نامشخص است. برای ورود، «${entrances[0].name}» را انتخاب کنید و پیش از حرکت بررسی کنید.` + stationHint,
    };
  }

  if (mode === "fast" && broken.length && role !== "transfer") {
    const working = entrances.find((e) => isStepFree(e));
    if (working) {
      return {
        level: "info", role, stationName, altEntrance: working,
        text: `آسانسور ${broken[0].name} در «${stationName}» خراب یا خارج از سرویس است. «${working.name}» آسانسور فعال دارد.`,
      };
    }
  }
  return null;
}

/* ---------------- transfer hop guidance + car tip ---------------- */

// guide for changing TO `toLine` at `stopId`; null when the seed has none
export function transferHopFor(guides, stopId, toLine) {
  const g = guides && guides[stopId] && guides[stopId][toLine];
  return g && typeof g === "object" ? g : null;
}

// short, honest platform tips for the "در مسیر" tab. No live crowding data
// exists here, so these are general hints + the transfer car tip when the
// next station is a transfer.
export function carTipFor({ stopId, carTips, guides, nextStopId = null, nextNextLine = null }) {
  const rows = [];
  const g = nextStopId && nextNextLine ? transferHopFor(guides, nextStopId, nextNextLine) : null;
  if (g && g.car) rows.push(`برای تعویض در ایستگاه بعد: ${g.car}`);
  else if (carTips && carTips[stopId]) rows.push(carTips[stopId]);
  else rows.push("نزدیک واگن‌های میانی بایستید تا به پله خروجی نزدیک‌تر باشید.");
  rows.push("واگن بانوان در انتهای قطار است؛ اگر با آن سفر می‌کنید، انتهای سکو بایستید.");
  return rows;
}

/* ---------------- light offline cache ---------------- */

export function readCache(storage, key) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
export function writeCache(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) { return false; }
}
export function removeCache(storage, key) {
  try { storage.removeItem(key); } catch (e) { /* ignore */ }
}
