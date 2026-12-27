/* ============================================================
   routing.js — pure routing helpers shared by the browser app
   (assets/js/app.js) and the backend API (/api/route).
   No DOM access here.
   ============================================================ */

export const TRANSFER_PENALTY_FASTEST = 2;
export const TRANSFER_PENALTY_FEWEST_CHANGES = 12;

// Estimated minutes per stop while riding, and waiting time before boarding.
// None of the open data has timetables, so every number here is an estimate.
export const MODE_RIDE_MIN = { metro: 2, brt: 2, bus: 1.5, taxi: 3.5 };
export const MODE_WAIT_MIN = { metro: 4, brt: 3, bus: 5, taxi: 6 };

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Walking minutes between two stops: about 80 m per minute, rounded up, plus
// the wait for the next vehicle of the mode we are walking to.
export function walkMinutes(meters, mode) {
  return Math.max(1, Math.round(meters / 80)) + (MODE_WAIT_MIN[mode] ?? 4);
}

export function buildNetworkGraph(network) {
  const graph = {};
  const pathsById = {};
  const stationLines = {};
  const lineModes = {};

  function addStation(id) {
    if (!graph[id]) graph[id] = [];
    if (!stationLines[id]) stationLines[id] = new Set();
  }

  for (const line of network.lines) {
    lineModes[line.id] = line.mode;
    for (const p of line.paths) {
      const pid = p.pid;
      pathsById[pid] = { line: line.id, stations: p.stops, mode: line.mode };
      for (let i = 0; i < p.stops.length; i++) {
        const id = p.stops[i];
        addStation(id);
        stationLines[id].add(line.id);
        if (i > 0) {
          const a = p.stops[i - 1], b = id;
          graph[a].push({ to: b, line: line.id, pid, kind: "ride" });
          graph[b].push({ to: a, line: line.id, pid, kind: "ride" });
        }
      }
    }
  }

  // Walk edges: a transfer from stop A to stop B lets the rider walk to B and
  // then board any line that serves B. Keep the shortest walk per pair/line.
  const bestWalk = new Map(); // from|to|line -> edge
  for (const t of network.transfers) {
    if (!graph[t.from] || !graph[t.to]) continue;
    for (const lineId of stationLines[t.to]) {
      const k = t.from + "|" + t.to + "|" + lineId;
      const prev = bestWalk.get(k);
      if (!prev || t.meters < prev.meters) bestWalk.set(k, { to: t.to, line: lineId, kind: "walk", meters: t.meters, source: t.source || "" });
    }
  }
  for (const [k, edge] of bestWalk) {
    const from = k.slice(0, k.indexOf("|"));
    graph[from].push(edge);
  }

  const allStations = Object.keys(graph).sort((a, b) => {
    const na = network.stops[a]?.name_fa || a, nb = network.stops[b]?.name_fa || b;
    return na.localeCompare(nb, "fa");
  });
  return { graph, pathsById, stationLines, lineModes, allStations };
}

function keyOf(station, line) { return station + "␟" + (line === null ? "_" : line); }

function edgeUnits(edge, lineModes) {
  if (edge.kind === "walk") return walkMinutes(edge.meters, lineModes[edge.line] || "metro") / 2; // 1 unit = 2 minutes
  return 1;
}

// Dijkstra over (stop, current line) states. Returns a path of nodes
// {station, line, pid, via} or null when no trip exists.
export function findRoute(graph, start, end, transferPenalty, lineModes) {
  if (transferPenalty === undefined) transferPenalty = TRANSFER_PENALTY_FASTEST;
  if (start === end) return [{ station: start, line: null, pid: null, via: null }];
  if (!graph[start] || !graph[end]) return null;
  const dist = new Map();
  const prev = new Map();
  const stateInfo = new Map();
  const startKey = keyOf(start, null);
  dist.set(startKey, 0);
  stateInfo.set(startKey, { station: start, line: null });
  const pq = [{ k: startKey, station: start, line: null, pid: null, cost: 0 }];
  const visited = new Set();

  while (pq.length) {
    // smallest cost first (linear scan is fine for this graph size)
    let bi = 0;
    for (let i = 1; i < pq.length; i++) if (pq[i].cost < pq[bi].cost) bi = i;
    const cur = pq.splice(bi, 1)[0];
    if (visited.has(cur.k)) continue;
    visited.add(cur.k);

    if (cur.station === end) {
      const path = [];
      let ck = cur.k;
      while (true) {
        const info = stateInfo.get(ck);
        const p = prev.get(ck);
        path.unshift({ station: info.station, line: info.line, pid: p ? (p.edge.pid ?? null) : null, via: p ? p.edge : null });
        if (!p) break;
        ck = p.pk;
      }
      return path;
    }

    for (const edge of (graph[cur.station] || [])) {
      const transfer = (cur.line !== null && cur.line !== edge.line);
      const cost = cur.cost + edgeUnits(edge, lineModes) + (transfer ? transferPenalty : 0);
      const nk = keyOf(edge.to, edge.line);
      if (cost < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, cost);
        stateInfo.set(nk, { station: edge.to, line: edge.line });
        prev.set(nk, { pk: cur.k, edge });
        pq.push({ k: nk, station: edge.to, line: edge.line, pid: edge.pid ?? null, cost });
      }
    }
  }
  return null;
}

// Groups a path into ride segments (same line) and walk segments.
export function buildSegments(path, pathsById, lineModes) {
  const segments = [];
  let cur = null;
  function closeCur() {
    if (!cur) return;
    const lastPid = cur.pids[cur.pids.length - 1];
    const def = pathsById[lastPid];
    const stations = def ? def.stations : cur.stations;
    const n = cur.stations.length;
    const iFrom = stations.indexOf(cur.stations[Math.max(0, n - 2)]);
    const iTo = stations.indexOf(cur.stations[n - 1]);
    cur.direction = (iTo > iFrom) ? stations[stations.length - 1] : stations[0];
    cur.mode = lineModes[cur.line] || "metro";
    segments.push(cur);
    cur = null;
  }
  for (let i = 1; i < path.length; i++) {
    const step = path[i];
    if (step.via && step.via.kind === "walk") {
      closeCur();
      const mode = lineModes[step.line] || "metro";
      segments.push({
        kind: "walk", line: step.line, mode,
        from: path[i - 1].station, to: step.station,
        meters: step.via.meters, minutes: walkMinutes(step.via.meters, mode),
        estimated: true,
      });
      continue;
    }
    if (!cur || cur.line !== step.line) {
      closeCur();
      cur = { kind: "ride", line: step.line, pids: [step.pid], stations: [path[i - 1].station, step.station] };
    } else {
      cur.pids.push(step.pid);
      cur.stations.push(step.station);
    }
  }
  closeCur();
  return segments;
}

// Estimated totals: riding time per stop, wait/walk minutes on walk segments,
// and a fixed change time for same-stop line changes.
export function routeStats(segments, lineModes) {
  let stops = 0, transfers = 0, minutes = 0;
  segments.forEach((seg, i) => {
    if (seg.kind === "walk") {
      const mode = seg.mode || lineModes[seg.line] || "metro";
      minutes += seg.meters != null ? walkMinutes(seg.meters, mode) : seg.minutes;
      return;
    }
    const mode = seg.mode || lineModes[seg.line] || "metro";
    const hops = seg.stations.length - 1;
    stops += hops;
    minutes += hops * (MODE_RIDE_MIN[mode] || 2);
    // first ride: pay the wait of the mode
    if (i === 0) minutes += MODE_WAIT_MIN[mode] ?? 4;
    if (i > 0) {
      transfers++;
      const prev = segments[i - 1];
      // same-stop change: pay the wait of the new mode
      if (prev.kind === "ride") minutes += MODE_WAIT_MIN[mode] ?? 4;
    }
  });
  return { stops, transfers, minutes: Math.round(minutes) };
}

// Fare total in toman. Ride segments are charged once per boarding. Metro is
// free for now (fare 0); BRT and bus fares are estimates (no official fare
// table in the data); taxi fares are fixed per line.
export function routeFare(segments, lineMeta) {
  let total = 0, estimated = false, hasFare = false;
  for (const seg of segments) {
    if (seg.kind !== "ride") continue;
    const meta = lineMeta[seg.line];
    if (!meta) continue;
    const fare = meta.fare_toman;
    if (typeof fare !== "number") { estimated = true; continue; }
    hasFare = true;
    total += fare;
    if (fare > 0 && meta.fare_source !== "fixed") estimated = true;
  }
  return { total_toman: total, estimated, hasFare };
}
