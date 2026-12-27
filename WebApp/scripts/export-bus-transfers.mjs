// Exports bus <-> metro/BRT walk-transfer edges for QA review.
// Writes data/qa/bus-transfers.csv (from, to, meters, source).
// Run: node scripts/export-bus-transfers.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const network = JSON.parse(readFileSync("data/network.json", "utf8"));
const stops = network.stops || {};
const isBus = id => stops[id]?.mode === "bus";
const isRail = id => stops[id]?.mode === "metro" || stops[id]?.mode === "brt";

const rows = (network.transfers || []).filter(t => isBus(t.from) && isRail(t.to) && String(t.source || "").includes("bus"));
rows.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

const esc = v => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = ["from,to,meters,source"]
  .concat(rows.map(t => [t.from, t.to, t.meters, t.source].map(esc).join(",")))
  .join("\n") + "\n";

mkdirSync("data/qa", { recursive: true });
const outPath = path.join("data", "qa", "bus-transfers.csv");
writeFileSync(outPath, csv);
console.log(`bus-transfers.csv: ${rows.length} rows -> ${outPath}`);
