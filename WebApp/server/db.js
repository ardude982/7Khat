// SQLite storage for the 7-Khat network snapshot.
// Node's built-in node:sqlite is used, so the backend has no npm dependencies.
// data/network.json stays the source of truth; scripts/import-db.mjs (or server
// startup when the version changes) loads it into the tables below.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");
export const DB_PATH = process.env.SEVENKHAT_DB || path.join(__dirname, "data", "7khat.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS stops (
  id TEXT PRIMARY KEY, mode TEXT NOT NULL, name_fa TEXT NOT NULL, name_en TEXT,
  lat REAL, lng REAL, extra TEXT
);
CREATE INDEX IF NOT EXISTS idx_stops_mode ON stops(mode);
CREATE TABLE IF NOT EXISTS lines (
  id TEXT PRIMARY KEY, mode TEXT NOT NULL, number INTEGER, name_fa TEXT NOT NULL, name_en TEXT,
  color TEXT, fare_toman INTEGER, fare_source TEXT, route_fa TEXT, sort INTEGER,
  fleet_id TEXT, fleet_fa TEXT, night INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lines_mode ON lines(mode);
CREATE TABLE IF NOT EXISTS line_paths (pid TEXT PRIMARY KEY, line_id TEXT NOT NULL, ord INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS line_stops (pid TEXT NOT NULL, seq INTEGER NOT NULL, stop_id TEXT NOT NULL, PRIMARY KEY (pid, seq));
CREATE TABLE IF NOT EXISTS transfers (
  from_id TEXT NOT NULL, to_id TEXT NOT NULL, meters INTEGER NOT NULL, source TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id, source)
);
CREATE TABLE IF NOT EXISTS geo_cache (
  cache_key TEXT PRIMARY KEY, content_type TEXT NOT NULL, body TEXT NOT NULL, is_binary INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER NOT NULL
);
`;

export function openDb(dbPath = DB_PATH) {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  // migrate older DB files: add bus-level columns when missing
  const cols = new Set(db.prepare("PRAGMA table_info(lines)").all().map(c => c.name));
  for (const [name, def] of [["fleet_id", "TEXT"], ["fleet_fa", "TEXT"], ["night", "INTEGER DEFAULT 0"]]) {
    if (!cols.has(name)) db.exec(`ALTER TABLE lines ADD COLUMN ${name} ${def}`);
  }
  return db;
}

export function importNetwork(db, network) {
  const insStop = db.prepare("INSERT INTO stops (id, mode, name_fa, name_en, lat, lng, extra) VALUES (?,?,?,?,?,?,?)");
  const insLine = db.prepare("INSERT INTO lines (id, mode, number, name_fa, name_en, color, fare_toman, fare_source, route_fa, sort, fleet_id, fleet_fa, night) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const insPath = db.prepare("INSERT INTO line_paths (pid, line_id, ord) VALUES (?,?,?)");
  const insLineStop = db.prepare("INSERT INTO line_stops (pid, seq, stop_id) VALUES (?,?,?)");
  const insTr = db.prepare("INSERT OR IGNORE INTO transfers (from_id, to_id, meters, source) VALUES (?,?,?,?)");
  const insMeta = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?,?)");

  db.exec("BEGIN");
  try {
    for (const t of ["stops", "lines", "line_paths", "line_stops", "transfers"]) db.exec(`DELETE FROM ${t}`);
    for (const s of Object.values(network.stops)) {
      insStop.run(s.id, s.mode, s.name_fa, s.name_en || "", s.lat ?? null, s.lng ?? null, s.extra ? JSON.stringify(s.extra) : null);
    }
    let sort = 0;
    for (const l of network.lines) {
      insLine.run(l.id, l.mode, l.number ?? null, l.name_fa, l.name_en || "", l.color || null, l.fare_toman ?? null, l.fare_source || null, l.route_fa || null, sort++, l.fleet_id || null, l.fleet_fa || null, l.night ? 1 : 0);
      l.paths.forEach((p, ord) => {
        insPath.run(p.pid, l.id, ord);
        p.stops.forEach((stopId, seq) => insLineStop.run(p.pid, seq, stopId));
      });
    }
    for (const t of network.transfers) insTr.run(t.from, t.to, t.meters, t.source || "");
    insMeta.run("version", network.version || "");
    insMeta.run("schema", String(network.schema || 1));
    insMeta.run("sources", JSON.stringify(network.sources || []));
    insMeta.run("fare_defaults", JSON.stringify(network.fare_defaults || {}));
    insMeta.run("counts", JSON.stringify({
      stops: Object.keys(network.stops).length,
      lines: network.lines.length,
      transfers: network.transfers.length,
    }));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// Loads data/network.json into the DB when the DB is empty or has an older version.
export function ensureImported(db, networkPath = path.join(ROOT, "data", "network.json")) {
  if (!existsSync(networkPath)) throw new Error(`Network data not found: ${networkPath} (run scripts/build-network.mjs)`);
  const network = JSON.parse(readFileSync(networkPath, "utf8"));
  const row = db.prepare("SELECT value FROM meta WHERE key = 'version'").get();
  const count = db.prepare("SELECT COUNT(*) AS n FROM stops").get().n;
  if (row && row.value === network.version && count > 0) return { network, imported: false };
  importNetwork(db, network);
  return { network, imported: true };
}

// Rebuilds the network snapshot shape from the database tables.
export function loadNetworkFromDb(db) {
  const meta = Object.fromEntries(db.prepare("SELECT key, value FROM meta").all().map(r => [r.key, r.value]));
  const stops = {};
  for (const r of db.prepare("SELECT id, mode, name_fa, name_en, lat, lng, extra FROM stops").all()) {
    const s = { id: r.id, mode: r.mode, name_fa: r.name_fa, name_en: r.name_en, lat: r.lat, lng: r.lng };
    if (r.extra) { try { s.extra = JSON.parse(r.extra); } catch {} }
    stops[r.id] = s;
  }
  const lines = db.prepare("SELECT id, mode, number, name_fa, name_en, color, fare_toman, fare_source, route_fa, fleet_id, fleet_fa, night FROM lines ORDER BY sort").all()
    .map(r => {
      const l = { id: r.id, mode: r.mode, number: r.number, name_fa: r.name_fa, name_en: r.name_en, color: r.color,
        fare_toman: r.fare_toman, fare_source: r.fare_source, route_fa: r.route_fa, paths: [] };
      if (r.fleet_id) { l.fleet_id = r.fleet_id; l.fleet_fa = r.fleet_fa || ""; l.night = !!r.night; }
      return l;
    });
  const lineById = Object.fromEntries(lines.map(l => [l.id, l]));
  const pathByPid = {};
  for (const r of db.prepare("SELECT pid, line_id FROM line_paths ORDER BY line_id, ord").all()) {
    const p = { pid: r.pid, stops: [] };
    pathByPid[r.pid] = p;
    lineById[r.line_id]?.paths.push(p);
  }
  for (const r of db.prepare("SELECT pid, stop_id FROM line_stops ORDER BY pid, seq").all()) {
    pathByPid[r.pid]?.stops.push(r.stop_id);
  }
  const transfers = db.prepare("SELECT from_id, to_id, meters, source FROM transfers").all()
    .map(r => ({ from: r.from_id, to: r.to_id, meters: r.meters, source: r.source }));
  return {
    schema: +(meta.schema || 1),
    version: meta.version || "",
    sources: JSON.parse(meta.sources || "[]"),
    fare_defaults: JSON.parse(meta.fare_defaults || "{}"),
    counts: JSON.parse(meta.counts || "{}"),
    stops, lines, transfers,
  };
}
