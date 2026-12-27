// Imports data/network.json into the SQLite database (server/data/7khat.db).
// Run: node scripts/import-db.mjs
import { openDb, ensureImported, DB_PATH } from "../server/db.js";

const db = openDb();
const { network, imported } = ensureImported(db);
const total = db.prepare("SELECT COUNT(*) AS n FROM stops").get().n;
const lines = db.prepare("SELECT mode, COUNT(*) AS n FROM lines GROUP BY mode").all();
console.log(imported ? "Imported network into" : "Already up to date:", DB_PATH);
console.log(`version ${network.version}, ${total} stops, lines:`, lines.map(l => `${l.mode}=${l.n}`).join(", "));
db.close();
