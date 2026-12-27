// 7-Khat backend: static site + small JSON API + Neshan proxy.
// Zero npm dependencies: Node.js http + node:sqlite.
// Run: node server/index.js  (or: npm start)
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openDb, ensureImported, loadNetworkFromDb, ROOT } from "./db.js";
import {
  buildNetworkGraph, findRoute, buildSegments, routeStats, routeFare,
  haversineMeters, TRANSFER_PENALTY_FASTEST, TRANSFER_PENALTY_FEWEST_CHANGES,
} from "../assets/js/routing.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------- config (.env) ------------------------- */
function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnvFile();

const PORT = +(process.env.PORT || 8787);
const HOST = "127.0.0.1";
const NESHAN_KEY = process.env.NESHAN_API_KEY || "";
const NESHAN_BASE = "https://api.neshan.org";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GEO_RATE_LIMIT = 60; // requests per minute per IP for /api/geo/*

/* ------------------------- database + network ------------------------- */
const db = openDb();
const { network } = ensureImported(db);
const graphObj = buildNetworkGraph(network);
const lineMeta = Object.fromEntries(network.lines.map(l => [l.id, l]));
const lineById = lineMeta;

let snapshotCache = null;
function getSnapshot() {
  if (snapshotCache) return snapshotCache;
  const data = loadNetworkFromDb(db);
  const json = JSON.stringify(data);
  snapshotCache = { json, etag: '"' + createHash("sha1").update(json).digest("hex") + '"' };
  return snapshotCache;
}

/* ------------------------- helpers ------------------------- */
function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders });
  res.end(body);
}
function sendError(res, status, error, message) {
  sendJson(res, status, { error, message });
}
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
};
const STATIC_FILES = new Set(["/index.html", "/app.html", "/favicon.ico"]);
const STATIC_PREFIXES = ["/assets/", "/pages/"];

function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === "/") p = "/index.html";
  const allowed = STATIC_FILES.has(p) || STATIC_PREFIXES.some(pre => p.startsWith(pre));
  if (!allowed || p.includes("..") || p.includes("\\")) return sendError(res, 404, "not_found", "File not found");
  const filePath = path.join(ROOT, p);
  if (!filePath.startsWith(ROOT)) return sendError(res, 404, "not_found", "File not found");
  try {
    const data = readFileSync(filePath);
    const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    const cache = p.startsWith("/assets/data/") ? "no-cache" : "public, max-age=300";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": cache });
    res.end(data);
  } catch {
    sendError(res, 404, "not_found", "File not found");
  }
}

function normName(s) { return String(s || "").replace(/\s+/g, " ").replace(/[()]/g, "").trim().toLowerCase(); }

function findStopByIdOrName(q) {
  if (!q) return { stop: null };
  if (network.stops[q]) return { stop: network.stops[q] };
  const nq = normName(q);
  const matches = Object.values(network.stops).filter(s => normName(s.name_fa) === nq || normName(s.name_en) === nq);
  if (!matches.length) return { stop: null, matches: [] };
  // prefer metro, then BRT, then taxi, then bus when a name repeats
  const order = { metro: 0, brt: 1, taxi: 2, bus: 3 };
  matches.sort((a, b) => (order[a.mode] ?? 9) - (order[b.mode] ?? 9));
  return { stop: matches[0], matches: matches.map(m => m.id) };
}

/* ------------------------- Neshan proxy ------------------------- */
const geoRate = new Map();
function geoRateAllowed(ip) {
  const now = Date.now();
  const slot = geoRate.get(ip);
  if (!slot || now > slot.reset) { geoRate.set(ip, { count: 1, reset: now + 60000 }); return true; }
  if (slot.count >= GEO_RATE_LIMIT) return false;
  slot.count++;
  return true;
}
function cacheGet(key) {
  const row = db.prepare("SELECT content_type, body, is_binary, fetched_at FROM geo_cache WHERE cache_key = ?").get(key);
  if (!row) return null;
  if (Date.now() - row.fetched_at > CACHE_TTL_MS) return null;
  return row;
}
function cachePut(key, contentType, body, isBinary = 0) {
  db.prepare("INSERT OR REPLACE INTO geo_cache (cache_key, content_type, body, is_binary, fetched_at) VALUES (?,?,?,?,?)")
    .run(key, contentType, body, isBinary, Date.now());
}
function estimateRoute(kind, a, b) {
  const meters = Math.round(haversineMeters(a.lat, a.lng, b.lat, b.lng));
  const minutes = kind === "walk" ? Math.max(1, Math.round(meters / 80)) : Math.max(2, Math.round(meters / 250) + 1);
  return { source: "estimate", estimated: true, minutes, meters };
}
async function neshanGet(urlPath) {
  const r = await fetch(NESHAN_BASE + urlPath, { headers: { "Api-Key": NESHAN_KEY, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) { const err = new Error("Neshan HTTP " + r.status); err.status = r.status; throw err; }
  return r.json();
}
function parseLatLng(s) {
  const m = String(s || "").split(",").map(Number);
  if (m.length !== 2 || !isFinite(m[0]) || !isFinite(m[1])) return null;
  return { lat: m[0], lng: m[1] };
}

async function handleGeo(req, res, url) {
  if (!geoRateAllowed(req.socket.remoteAddress || "local")) return sendError(res, 429, "rate_limited", "Too many requests. Try again in a minute.");
  const p = url.pathname;

  if (p === "/api/geo/status") {
    return sendJson(res, 200, { provider: "neshan", available: !!NESHAN_KEY });
  }

  if (p === "/api/geo/search") {
    const q = (url.searchParams.get("q") || "").trim();
    if (q.length < 2) return sendJson(res, 200, { source: "none", items: [] });
    const lat = +(url.searchParams.get("lat") || 35.7007), lng = +(url.searchParams.get("lng") || 51.4167);
    if (!NESHAN_KEY) return sendJson(res, 200, { source: "none", items: [], message: "Neshan key is not set" });
    const key = `search:${q}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
    const hit = cacheGet(key);
    if (hit) return sendJson(res, 200, { source: "neshan", cached: true, items: JSON.parse(hit.body) });
    try {
      const data = await neshanGet(`/v1/search?${new URLSearchParams({ term: q, lat: String(lat), lng: String(lng) })}`);
      const items = (data.items || []).slice(0, 8).map(it => ({
        title: it.title, address: it.address || "", neighbourhood: it.neighbourhood || "",
        lat: +(it.location?.y ?? it.location?.latitude), lng: +(it.location?.x ?? it.location?.longitude),
        type: it.type || "",
      })).filter(it => isFinite(it.lat) && isFinite(it.lng));
      cachePut(key, "application/json", JSON.stringify(items));
      return sendJson(res, 200, { source: "neshan", cached: false, items });
    } catch (e) {
      return sendJson(res, 200, { source: "estimate", items: [], message: "Neshan search is not available right now" });
    }
  }

  if (p === "/api/geo/walk" || p === "/api/geo/drive") {
    const kind = p.endsWith("/walk") ? "walk" : "drive";
    const a = parseLatLng(url.searchParams.get("from")), b = parseLatLng(url.searchParams.get("to"));
    if (!a || !b) return sendError(res, 400, "bad_coordinates", "from and to must be lat,lng");
    const est = estimateRoute(kind, a, b);
    if (!NESHAN_KEY) return sendJson(res, 200, est);
    const ck = `route:${kind}:${a.lat.toFixed(5)},${a.lng.toFixed(5)}|${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
    const hit = cacheGet(ck);
    if (hit) return sendJson(res, 200, { ...JSON.parse(hit.body), cached: true });
    try {
      const type = kind === "walk" ? "pedestrian" : "car";
      const data = await neshanGet(`/v4/direction?${new URLSearchParams({ type, origin: `${a.lat},${a.lng}`, destination: `${b.lat},${b.lng}` })}`);
      const leg = data.routes?.[0]?.legs?.[0];
      if (!leg || !isFinite(leg.duration?.value)) throw new Error("bad route response");
      const out = {
        source: "neshan", estimated: false,
        minutes: Math.max(1, Math.ceil(leg.duration.value / 60)),
        meters: Math.round(leg.distance?.value ?? 0),
        summary: leg.summary || "",
      };
      cachePut(ck, "application/json", JSON.stringify(out));
      return sendJson(res, 200, out);
    } catch {
      return sendJson(res, 200, est); // never break the planner because of Neshan
    }
  }

  if (p === "/api/geo/map") {
    if (!NESHAN_KEY) return sendError(res, 503, "neshan_unavailable", "Map basemap needs a Neshan API key on the server");
    const lat = +(url.searchParams.get("lat") || 35.7007), lng = +(url.searchParams.get("lng") || 51.4167);
    const zoom = Math.min(19, Math.max(5, +(url.searchParams.get("zoom") || 12)));
    const width = Math.min(1000, Math.max(200, +(url.searchParams.get("w") || 600)));
    const height = Math.min(1000, Math.max(200, +(url.searchParams.get("h") || 400)));
    if (!isFinite(lat) || !isFinite(lng)) return sendError(res, 400, "bad_coordinates", "lat and lng are required");
    const ck = `map:${lat.toFixed(4)},${lng.toFixed(4)},${zoom},${width},${height}`;
    const hit = cacheGet(ck);
    if (hit) {
      res.writeHead(200, { "Content-Type": hit.content_type, "Cache-Control": "public, max-age=600", "X-Cache": "hit" });
      return res.end(Buffer.from(hit.body, "base64"));
    }
    try {
      const r = await fetch(`${NESHAN_BASE}/v5/static?${new URLSearchParams({ key: NESHAN_KEY, zoom: String(zoom), latitude: String(lat), longitude: String(lng), width: String(width), height: String(height) })}`, { signal: AbortSignal.timeout(9000) });
      if (!r.ok) throw new Error("Neshan static map HTTP " + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      const ct = r.headers.get("content-type") || "image/png";
      cachePut(ck, ct, buf.toString("base64"), 1);
      res.writeHead(200, { "Content-Type": ct, "Cache-Control": "public, max-age=600", "X-Cache": "miss" });
      return res.end(buf);
    } catch {
      return sendError(res, 503, "neshan_unavailable", "Map image is not available right now");
    }
  }

  return sendError(res, 404, "not_found", "Unknown geo endpoint");
}

/* ------------------------- API routes ------------------------- */
async function handleApi(req, res, url) {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (p === "/api/health") {
    return sendJson(res, 200, { ok: true, version: network.version, counts: network.counts, neshan: !!NESHAN_KEY });
  }
  if (p === "/api/network") {
    const snap = getSnapshot();
    if (req.headers["if-none-match"] === snap.etag) { res.writeHead(304, { ETag: snap.etag }); return res.end(); }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", ETag: snap.etag, "Cache-Control": "no-cache" });
    return res.end(snap.json);
  }
  if (p === "/api/lines") {
    const mode = url.searchParams.get("mode");
    const fleet = url.searchParams.get("fleet");
    const counts = Object.fromEntries(db.prepare("SELECT pid, COUNT(*) AS n FROM line_stops GROUP BY pid").all().map(r => [r.pid, r.n]));
    const list = network.lines.filter(l => (!mode || l.mode === mode) && (!fleet || l.fleet_id === fleet)).map(l => ({
      id: l.id, mode: l.mode, number: l.number, name_fa: l.name_fa, name_en: l.name_en, color: l.color,
      fare_toman: l.fare_toman, fare_source: l.fare_source,
      fleet_id: l.fleet_id || null, fleet_fa: l.fleet_fa || null, night: !!l.night,
      stop_count: Math.max(0, ...l.paths.map(pt => counts[pt.pid] || 0)),
    }));
    return sendJson(res, 200, { count: list.length, lines: list });
  }
  const lineMatch = p.match(/^\/api\/lines\/(.+)$/);
  if (lineMatch) {
    const id = decodeURIComponent(lineMatch[1]);
    const l = lineById[id];
    if (!l) return sendError(res, 404, "line_not_found", "Line not found");
    const paths = l.paths.map(pt => ({
      pid: pt.pid,
      stops: pt.stops.map(sid => {
        const s = network.stops[sid];
        return { id: sid, name_fa: s?.name_fa || sid, name_en: s?.name_en || "", lat: s?.lat ?? null, lng: s?.lng ?? null, mode: s?.mode || l.mode };
      }),
    }));
    return sendJson(res, 200, { id: l.id, mode: l.mode, number: l.number, name_fa: l.name_fa, name_en: l.name_en, color: l.color, fare_toman: l.fare_toman, fare_source: l.fare_source, route_fa: l.route_fa || "", fleet_id: l.fleet_id || null, fleet_fa: l.fleet_fa || null, night: !!l.night, paths });
  }
  if (p === "/api/stops") {
    const q = (url.searchParams.get("q") || "").trim();
    const mode = url.searchParams.get("mode");
    const lat = url.searchParams.get("lat") !== null ? +url.searchParams.get("lat") : null;
    const lng = url.searchParams.get("lng") !== null ? +url.searchParams.get("lng") : null;
    const limit = Math.min(50, Math.max(1, +(url.searchParams.get("limit") || 20)));
    let rows;
    if (q) {
      const like = "%" + q.toLowerCase().replace(/[%_]/g, m => "\\" + m) + "%";
      rows = db.prepare("SELECT id, mode, name_fa, name_en, lat, lng FROM stops WHERE (lower(name_fa) LIKE ? ESCAPE '\\' OR lower(name_en) LIKE ? ESCAPE '\\' OR lower(id) LIKE ? ESCAPE '\\')" + (mode ? " AND mode = ?" : "") + " LIMIT 400")
        .all(...(mode ? [like, like, like, mode] : [like, like, like]));
      // prefers prefix matches, then shorter names
      const ql = q.toLowerCase();
      rows.sort((a, b) => (a.name_fa.startsWith(q) ? 0 : 1) - (b.name_fa.startsWith(q) ? 0 : 1) || a.name_fa.length - b.name_fa.length);
    } else {
      rows = db.prepare("SELECT id, mode, name_fa, name_en, lat, lng FROM stops" + (mode ? " WHERE mode = ?" : "") + (lat !== null && lng !== null ? (mode ? " AND lat IS NOT NULL" : " WHERE lat IS NOT NULL") : "") + " LIMIT 5000")
        .all(...(mode ? [mode] : []));
    }
    let out = rows.map(r => ({ ...r }));
    if (lat !== null && lng !== null && isFinite(lat) && isFinite(lng)) {
      out = out.filter(r => r.lat != null && r.lng != null).map(r => ({ ...r, meters: Math.round(haversineMeters(lat, lng, r.lat, r.lng)) })).sort((a, b) => a.meters - b.meters);
    }
    return sendJson(res, 200, { count: Math.min(out.length, limit), stops: out.slice(0, limit) });
  }
  if (p === "/api/route") {
    const fromQ = url.searchParams.get("from") || "", toQ = url.searchParams.get("to") || "";
    const mode = url.searchParams.get("mode") === "fewest" ? "fewest" : "fastest";
    if (!fromQ || !toQ) return sendError(res, 400, "missing_params", "from and to are required");
    const f = findStopByIdOrName(fromQ), t = findStopByIdOrName(toQ);
    if (!f.stop) return sendError(res, 404, "stop_not_found", `Origin stop not found: ${fromQ}`);
    if (!t.stop) return sendError(res, 404, "stop_not_found", `Destination stop not found: ${toQ}`);
    if (f.stop.id === t.stop.id) return sendError(res, 400, "same_stop", "Origin and destination are the same stop");
    const penalty = mode === "fewest" ? TRANSFER_PENALTY_FEWEST_CHANGES : TRANSFER_PENALTY_FASTEST;
    const pathNodes = findRoute(graphObj.graph, f.stop.id, t.stop.id, penalty, graphObj.lineModes);
    if (!pathNodes) return sendError(res, 404, "no_route", "No route found between these stops");
    const segments = buildSegments(pathNodes, graphObj.pathsById, graphObj.lineModes);
    const stats = routeStats(segments, graphObj.lineModes);
    const fare = routeFare(segments, lineMeta);
    return sendJson(res, 200, {
      from: { id: f.stop.id, name_fa: f.stop.name_fa, mode: f.stop.mode },
      to: { id: t.stop.id, name_fa: t.stop.name_fa, mode: t.stop.mode },
      mode, segments, stats, fare,
    });
  }
  if (p.startsWith("/api/geo/")) return handleGeo(req, res, url);
  return sendError(res, 404, "not_found", "Unknown API route");
}

/* ------------------------- server ------------------------- */
const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") return sendError(res, 405, "method_not_allowed", "Only GET is allowed");
    const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error("[server] error:", e);
    if (!res.headersSent) sendError(res, 500, "internal_error", "Internal server error");
    else res.end();
  }
});
server.listen(PORT, HOST, () => {
  console.log(`7-Khat server: http://${HOST}:${PORT}  (network ${network.version}, ${network.counts.stops} stops, ${network.counts.lines} lines; Neshan ${NESHAN_KEY ? "on" : "off"})`);
});

function shutdown() { try { db.close(); } catch {} server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); }
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
