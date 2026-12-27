// Headless check for the Level 2/3 app: runs the real assets/js/app.js with a
// small DOM stub and a fetch stub that serves data/network.json, then tests
// routing over metro + BRT + bus + taxi, the lines tab, search and the 2D map.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as routing from "../assets/js/routing.js";

const network = JSON.parse(readFileSync("data/network.json", "utf8"));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function makeEl(id) {
  const handlers = {};
  const el = {
    id, value: "", textContent: "", innerHTML: "", hidden: false, dataset: {}, style: {},
    disabled: false, complete: true, naturalWidth: 0, naturalHeight: 0, clientWidth: 100, clientHeight: 100,
    children: [],
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, force) { const on = force === undefined ? !this._s.has(c) : !!force; on ? this._s.add(c) : this._s.delete(c); return on; },
      contains(c) { return this._s.has(c); },
    },
    addEventListener(type, fn) { (handlers[type] ||= []).push(fn); },
    dispatchEvent() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild(ch) { this.children.push(ch); return ch; },
    remove() {}, focus() {}, setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] ?? null; },
    setPointerCapture() {}, getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
    fire(type, ev = {}) { (handlers[type] || []).forEach(fn => fn(ev)); },
  };
  el.parentElement = { querySelector() { return null; } };
  return el;
}
const els = {};
const document = {
  getElementById(id) { return (els[id] ||= makeEl(id)); },
  querySelectorAll() { return []; },
  querySelector() { return null; },
  createElement() { return makeEl("tmp"); },
  createElementNS() { return makeEl("ns"); },
  body: { appendChild() {} },
  documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, setAttribute() {}, getAttribute() { return "dark"; } },
};
const window = { location: { search: "" }, addEventListener() {} };
const fetchCalls = [];
async function fetchStub(url) {
  fetchCalls.push(String(url));
  if (url === "/api/network") return { ok: true, json: async () => network };
  if (String(url).startsWith("/api/geo/search")) {
    return { ok: true, json: async () => ({ source: "estimate", items: [{ title: "میدان آزادی", address: "تهران", lat: 35.7009, lng: 51.336 }] }) };
  }
  if (String(url).startsWith("/api/geo/status")) return { ok: true, json: async () => ({ provider: "neshan", available: false }) };
  return { ok: false, status: 404, json: async () => ({}) };
}
const ctx = vm.createContext({
  window, document, console, fetch: fetchStub, setTimeout, clearTimeout,
  requestAnimationFrame: fn => fn(), navigator: {}, URLSearchParams, atob, Uint8Array, TextDecoder,
  Map, Set, Date, Math, JSON, parseInt, parseFloat, isFinite, String, Number, Promise, Error, Image: class {},
});
for (const [k, v] of Object.entries(routing)) if (typeof v === "function" || typeof v === "number") ctx[k] = v;
ctx.findPath = routing.findRoute; ctx.buildSegmentsRaw = routing.buildSegments; ctx.computeStats = routing.routeStats;
window.window = window; window.document = document;

let src = readFileSync("assets/js/app.js", "utf8");
src = src.replace(/import\s*\{[\s\S]*?\}\s*from\s*"\.\/routing\.js";\s*/, "");
const appApi = await vm.runInContext("(async()=>{\n" + src + "\n;return { ensureMap2dLoaded, setLinesView };\n})()", ctx, { filename: "app.js" });

const fromInput = els.fromInput, toInput = els.toInput, findBtn = els.findBtn;
function plan(fromKey, toKey) {
  fromInput.value = fromKey ? "x" : ""; fromInput.dataset.key = fromKey;
  toInput.value = toKey ? "y" : ""; toInput.dataset.key = toKey;
  document.getElementById("resultBox").innerHTML = ""; document.getElementById("errorBox").innerHTML = "";
  findBtn.fire("click");
  return { html: document.getElementById("resultBox").innerHTML, error: document.getElementById("errorBox").innerHTML };
}
let failed = 0;
function assert(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; process.exitCode = 1; } else console.log("ok:", msg);
}

// 1. BRT-only trip on line 1
let r = plan("brt:1260", "brt:1000");
assert(!r.error && r.html.includes("BRT ۱") && r.html.includes("اتوبوس تندرو"), "BRT-only: shows BRT 1 banner");
assert(!r.html.includes("walk-seg"), "BRT-only: no walk segment");

// 2. Mixed metro + BRT
r = plan("m:Meydan-e Azadi", "brt:2070");
assert(!r.error && r.html.includes("walk-seg") && (r.html.match(/seg-banner/g) || []).length >= 2, "mixed trip: walk + 2+ ride segments");

// 3. BRT line change
r = plan("brt:1240", "brt:1720");
assert(!r.error && r.html.includes("walk-seg"), "BRT-BRT transfer: has walk segment");

// 4. Metro-only
r = plan("m:Meydan-e Azadi", "m:Meydan-e Enghelab-e Eslami");
assert(!r.error && r.html.includes("خط ۴"), "metro-only: existing route works");
assert(r.html.includes("رایگان") && !r.html.includes("۱۵۰۰۰"), "metro: fare stat shows free (رایگان)");

// 5. Regular bus route: first bus line in the network
const busLine = network.lines.find(l => l.mode === "bus" && l.paths[0].stops.length > 2);
const busStops = busLine.paths[0].stops;
r = plan(busStops[0], busStops[Math.min(6, busStops.length - 1)]);
assert(!r.error && r.html.includes("اتوبوس"), "bus: route uses a bus line (" + busLine.id + ")");

// 6. Taxi line route with fixed fare
r = plan("taxi:tajrish", "taxi:gholhak");
assert(!r.error && r.html.includes("تاکسی خطی") && r.html.includes("۲۵۰۰۰") && r.html.includes("تومان"), "taxi: ride + fixed fare shown");
r = plan("taxi:gholhak", "taxi:vank");
assert(!r.error && r.html.includes("تاکسی خطی") && r.html.includes("تعویض به"), "taxi: two taxi lines with a change at a shared square");

// 7. Same stop error
r = plan("brt:1000", "brt:1000");
assert(r.error.includes("همین الان"), "same stop: error shown");
r = plan("", "");
r = (fromInput.value = "", toInput.value = "", plan("", ""));
assert(r.error.includes("وارد کنید"), "empty input: error shown");

// 8. Lines tab: mode dropdown + fleet groups + blue badge cards
assert(els.linesModeSelect && els.linesModeSelect.value === "metro", "lines tab: mode dropdown defaults to metro");
let linesHtml = els.linesBrowser.innerHTML;
assert(linesHtml.includes("خطوط مترو") && !linesHtml.includes("خطوط اتوبوس شهری"), "lines tab: only the chosen mode is listed");
appApi.setLinesView("bus");
linesHtml = els.linesBrowser.innerHTML;
assert(linesHtml.includes("خطوط ۲۰۰") && linesHtml.includes("اتوبوس شبانه") && linesHtml.includes("data-fleet=\"bus-900\""), "lines tab: bus grouped by fleet");
assert(linesHtml.includes("line-card-bus") && linesHtml.includes("lc-badge") && linesHtml.includes("← →"), "lines tab: blue badge bus card with start/end subtitle");
assert(linesHtml.includes("شبانه") && linesHtml.includes("یک‌جهته"), "lines tab: night + one-way badges");
assert(els.linesFleetChips.innerHTML.includes("fleet-chip") && els.linesFleetChips.innerHTML.includes("data-fleet=\"bus-300\""), "lines tab: fleet filter chips");
appApi.setLinesView("bus", "bus-900");
linesHtml = els.linesBrowser.innerHTML;
assert(linesHtml.includes("اتوبوس شبانه") && !linesHtml.includes("data-fleet=\"bus-200\""), "lines tab: fleet chip filters the list");
appApi.setLinesView("brt");
linesHtml = els.linesBrowser.innerHTML;
assert(linesHtml.includes("اتوبوس تندرو (BRT)"), "lines tab: BRT via dropdown");
appApi.setLinesView("taxi");
linesHtml = els.linesBrowser.innerHTML;
assert(linesHtml.includes("خطوط تاکسی خطی") && linesHtml.includes("تاکسی تجریش"), "lines tab: taxi via dropdown");
appApi.setLinesView("metro");

// 9. Autocomplete shows BRT pill
fromInput.dataset.key = ""; fromInput.value = "پایانه آزادی"; fromInput.fire("input");
assert(els.fromSuggest.innerHTML.includes("pill-brt"), "autocomplete: BRT pill shown");

// 10. Place search adds a "مکان" row
fromInput.dataset.key = ""; fromInput.value = "میدان آزادی"; fromInput.fire("input");
await sleep(450);
assert(fetchCalls.some(u => u.startsWith("/api/geo/search")), "place search: /api/geo/search called");
assert(els.fromSuggest.innerHTML.includes("pill-place") && els.fromSuggest.innerHTML.includes("میدان آزادی"), "place search: place row shown");

// 11. 2D map draws lines for default layers (metro, brt, taxi) and skips bus
appApi.ensureMap2dLoaded();
const svg = els.map2dSvg;
const drawn = svg.children[0]?.innerHTML || "";
assert(svg.viewBox && drawn.includes('data-line="m1"') && drawn.includes('data-line="b1"'), "map2d: metro + BRT paths drawn");
assert(drawn.includes('data-line="taxi:') && !drawn.includes('data-line="bus:'), "map2d: taxi on, bus off by default");
assert(typeof svg.viewBox === "string" && svg.viewBox.split(" ").length === 4 && !/NaN/.test(svg.viewBox), "map2d: viewBox set in projected coords");
const drawnStops = svg.children[1]?.innerHTML || "";
const radii = [...drawnStops.matchAll(/ r="([0-9.]+)"/g)].map(m => +m[1]);
assert(radii.length > 0 && Math.min(...radii) >= 0.00021, "map2d: metro/BRT/taxi stop circles widened (" + (radii[0] ?? "none") + ")");

// 12. Merged map tab + controls in app.html
const appHtml = readFileSync("app.html", "utf8");
assert(!appHtml.includes('data-tab="map2d"') && appHtml.includes('data-tab="map3d"'), "tabs: نقشه and نقشه خطوط merged into one map tab");
assert(appHtml.includes('id="mapView2dBtn"') && appHtml.includes('id="mapView3dBtn"'), "map: 2D/3D switch is inside the merged map tab");
assert(appHtml.includes('id="linesModeSelect"'), "controls: lines dropdown exists in app.html");
assert(!appHtml.includes('busWaitInput') && !appHtml.includes('bus-wait-row'), "controls: bus wait time is fixed (no user input in app.html)");

if (!failed) console.log("all checks passed");
process.exit(failed ? 1 : 0);
