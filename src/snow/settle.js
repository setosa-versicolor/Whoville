// Snow that settles the way snow does: simulated once, at load, on the snow map (gpusnow.js),
// instead of each patch of ground getting a depth by rule (which drew the rules' edges, cell by
// cell, as square steps and terraces in the snow).
//
//   1. SNOWFALL ON THE WIND  every patch of open ground gets a fall of snow, less where it's
//      exposed and more downwind of whatever shelters it (houses, walls, the lie of the hill),
//      so drifts build in the lee of things, with a gentle unevenness over it all.
//   2. SLIDING  snow can't stand steeper than its angle of repose (~35°): wherever the surface is
//      steeper than that, the loose snow slides to the lower neighbours, over and over until it
//      all comes to rest. It slides off walls and steep banks and heaps up at their feet, and
//      every crest and edge rounds over. A thin coat clings where it fell.
//   1b. PEOPLE    the town moves its snow about: the ploughs push what falls on the streets and
//      plazas out to their edges, in banks; everyone shovels a path from the front door out to
//      the street, tossing the snow either side; and the roofs shed theirs off the back eaves.
//   3. PLOUGHED  streets and plazas keep their packed layer; snow that slides onto them is cleared
//      away. The edge between packed and deep snow is softened, not a step along the map's cells.
//
// Stairs, decks, bridges, the river and the swept ground round steps keep their depths; they
// neither shed snow nor take it. Buildings stand in the way of the wind and of the sliding snow.
//
// data: the snow map (RGBA floats per cell: surface height, snow depth, distance across a street
// in half-widths, steepness), W its row length; sec: the section to settle ({ x0, y0, s, nx, ny,
// row0 }); lots: the buildings on it.
const SHELTER_REACH = 30;       // how far upwind (m) something can shelter a spot
const FALL = 0.4;               // the snowfall on open, level ground (m)
const COAT = 0.06;              // what clings even to the steepest bank
const PACKED = 0.2;             // a street's or plaza's packed layer

// A smooth hash noise, 0..1, at world (x, y).
const h2 = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return (h2(i, j) * (1 - a) + h2(i + 1, j) * a) * (1 - b) + (h2(i, j + 1) * (1 - a) + h2(i + 1, j + 1) * a) * b;
}
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

export function settleSnow(data, W, sec, { lots = [], wind = 200, repose = 0.7, iters = 3000 } = {}) {
  const { x0, y0, s, nx, ny, row0 = 0 } = sec, N = nx * ny;
  const t0 = performance.now();
  const at = (i, j) => ((row0 + j) * W + i) * 4;
  const g = new Float32Array(N), d = new Float32Array(N), kind = new Uint8Array(N);   // 0 open, 1 packed, 2 fixed, 3 a building
  const OPEN = 0, PACK = 1, FIXED = 2, BLDG = 3;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, q = at(i, j);
    g[k] = data[q]; d[k] = data[q + 1];
    kind[k] = d[k] <= 0.1 ? FIXED : Math.abs(d[k] - PACKED) < 1e-4 ? PACK : OPEN;
  }
  // Buildings: where they stand, and how tall they are to the wind.
  const top = new Float32Array(g);
  for (const l of lots) {
    const hw = (l.w ?? l.size ?? 8) / 2, hd = (l.d ?? l.size ?? 8) / 2, R = Math.hypot(hw, hd);
    const c = Math.cos(l.facing ?? 0), sn = Math.sin(l.facing ?? 0), tall = l.unique ? 10 : 6;
    const i0 = Math.max(0, Math.floor((l.x - R - x0) / s)), i1 = Math.min(nx - 1, Math.ceil((l.x + R - x0) / s));
    const j0 = Math.max(0, Math.floor((l.y - R - y0) / s)), j1 = Math.min(ny - 1, Math.ceil((l.y + R - y0) / s));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = x0 + i * s - l.x, dy = y0 + j * s - l.y, u = dx * c + dy * sn, v = -dx * sn + dy * c;
      if (Math.abs(u) > hd - 0.3 || Math.abs(v) > hw - 0.3) continue;
      const k = j * nx + i;
      if (kind[k] === OPEN || kind[k] === PACK) kind[k] = BLDG;
      top[k] = Math.max(top[k], (l.z ?? g[k]) + tall);
    }
  }

  // 1. Snowfall on the wind. Shelter: the steepest rise of anything upwind, as seen from here.
  const wa = (wind * Math.PI) / 180, ux = -Math.cos(wa), uy = -Math.sin(wa);   // (upwind)
  const steps = Math.ceil(SHELTER_REACH / s);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (kind[k] !== OPEN) continue;
    // (Measured against the hillside's own slope here, so a smooth slope facing away from the
    // wind isn't a lee: only what stands up out of it, a wall, a ridge, a house, makes a drift.)
    const gi = Math.round(i + ux), gj = Math.round(j + uy);
    let grade = gi >= 0 && gj >= 0 && gi < nx && gj < ny ? (g[gj * nx + gi] - g[k]) / s : 0;
    if (Math.abs(grade) * s > 0.5) grade = 0;   // (a step, not a slope)
    let a = 0;
    for (let n = 1; n <= steps; n++) {
      const r = n * s, ii = Math.round(i + (ux * r) / s), jj = Math.round(j + (uy * r) / s);
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) break;
      const rise = (top[jj * nx + ii] - g[k] - grade * r - 0.3) / r;
      if (rise > a) a = rise;
    }
    // Exposed: a little less than the fall. In the lee of something: up to ~2.5×, most just behind it.
    const lee = 0.85 + 1.6 * smooth(0.35, 2.0, a);
    const x = x0 + i * s, y = y0 + j * s;
    const wob = 0.9 + 0.13 * noise(x / 9, y / 9) + 0.07 * noise(x / 3.5 + 17, y / 3.5);
    d[k] = Math.max(FALL * lee * wob, d[k]);   // (a builder's drift or ploughed bank, if it's deeper)
  }
  // The way to every front door stays clear of drifts (just the ordinary fall there).
  for (const l of lots) {
    const f = l.facing ?? 0, out = (l.d ?? l.size ?? 8) / 2 + 1.2, dx = l.x + Math.cos(f) * out, dy = l.y + Math.sin(f) * out, R = 2.6;
    for (let j = Math.max(0, Math.floor((dy - R - y0) / s)); j <= Math.min(ny - 1, Math.ceil((dy + R - y0) / s)); j++)
      for (let i = Math.max(0, Math.floor((dx - R - x0) / s)); i <= Math.min(nx - 1, Math.ceil((dx + R - x0) / s)); i++) {
        const k = j * nx + i, r = Math.hypot(x0 + i * s - dx, y0 + j * s - dy);
        if (kind[k] === OPEN && r < R) d[k] = Math.min(d[k], FALL + (d[k] - FALL) * smooth(R - 1.2, R, r));
      }
  }

  // People move snow too (before it slides, so the heaps they make slump into natural banks).
  const people = shovel({ d, g, kind, lots, nx, ny, x0, y0, s, PACK, OPEN });

  // 2. Sliding, to rest. Loose snow (all but the coat) moves from each cell to its lower
  // neighbours wherever the surface between them is steeper than repose, in proportion to how
  // much steeper; streets take what comes (and are ploughed clear again).
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([di, dj]) => ({ o: dj * nx + di, di, dj, lim: repose * s * Math.hypot(di, dj) }));
  const delta = new Float32Array(N), ex = new Float32Array(8);
  // (Only the cells still on the move, and their neighbours, are looked at each round.)
  for (let i = 0; i < nx; i++) { kind[i] = kind[N - nx + i] = FIXED; }   // (the map's edge stays put)
  for (let j = 0; j < ny; j++) { kind[j * nx] = kind[j * nx + nx - 1] = FIXED; }
  let list = new Int32Array(N), len = 0;
  for (let k = 0; k < N; k++) if (kind[k] === OPEN) list[len++] = k;
  const stamp = new Int32Array(N).fill(-1), touched = new Int32Array(N);
  let moved = 0, it = 0;
  for (; it < iters && len; it++) {
    let nt = 0;
    for (let q = 0; q < len; q++) {
      const k = list[q];
      if (kind[k] !== OPEN) continue;
      const loose = d[k] - COAT; if (loose <= 1e-4) continue;
      const hk = g[k] + d[k];
      let sum = 0, most = 0;
      for (let n = 0; n < 8; n++) {
        const m = k + NB[n].o, km = kind[m];
        if (km === FIXED || km === BLDG) { ex[n] = 0; continue; }
        const e = hk - (g[m] + d[m]) - NB[n].lim;
        ex[n] = e > 0 ? e : 0; sum += ex[n]; if (ex[n] > most) most = ex[n];
      }
      if (most < 0.004) continue;   // (near enough at rest)
      const take = Math.min(loose, most * 0.5);
      delta[k] -= take; if (stamp[k] !== it) { stamp[k] = it; touched[nt++] = k; }
      for (let n = 0; n < 8; n++) if (ex[n] > 0) { const m = k + NB[n].o; delta[m] += (take * ex[n]) / sum; if (stamp[m] !== it) { stamp[m] = it; touched[nt++] = m; } }
      moved += take * s * s;
    }
    // Apply the round's moves; wake whatever changed and its neighbours (their slopes changed too).
    len = 0; const mark = -2 - it;
    for (let q = 0; q < nt; q++) {
      const k = touched[q];
      d[k] = kind[k] === PACK ? PACKED : d[k] + delta[k]; delta[k] = 0;
      for (let n = -1; n < 8; n++) { const m = n < 0 ? k : k + NB[n].o; if (kind[m] === OPEN && stamp[m] !== mark) { stamp[m] = mark; list[len++] = m; } }
    }
  }

  // 3. The edges of the ploughed ground, softened: across the boundary between packed and open
  // snow (only), the depth is blended over a couple of metres, never across a wall or step.
  const P = new Float32Array(N);
  for (let k = 0; k < N; k++) P[k] = kind[k] === PACK ? 1 : 0;
  const blur = (src, ok) => {
    const R = Math.max(1, Math.round(1.5 / s));
    let from = src, out = null;
    for (const [di, dj] of [[1, 0], [0, 1]]) {
      out = new Float32Array(N);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i; if (!ok(k)) { out[k] = from[k]; continue; }
        let sum = 0, wsum = 0;
        for (let t = -R; t <= R; t++) {
          const ii = i + t * di, jj = j + t * dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const m = jj * nx + ii; if (!ok(m) || Math.abs(g[m] - g[k]) > 0.5) continue;
          const w = R + 1 - Math.abs(t); sum += from[m] * w; wsum += w;
        }
        out[k] = sum / wsum;
      }
      from = out;
    }
    return out;
  };
  const snowy = (k) => kind[k] === OPEN || kind[k] === PACK;
  const Pb = blur(P, snowy), Db = blur(d, snowy);
  for (let k = 0; k < N; k++) {
    if (!snowy(k)) continue;
    const w = 4 * Pb[k] * (1 - Pb[k]);
    if (w > 0.01) d[k] = Math.max(kind[k] === PACK ? PACKED : COAT, d[k] + (Db[k] - d[k]) * w);
  }

  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (kind[k] !== FIXED) data[at(i, j) + 1] = d[k]; }
  return { ms: Math.round(performance.now() - t0), iters: it, moved: Math.round(moved), ...people };
}

// The town's own snow-moving. d: depths (changed in place), kind: what each cell is (paths are
// made PACK: trodden, and kept clear like the streets).
function shovel({ d, g, kind, lots, nx, ny, x0, y0, s, PACK, OPEN }) {
  const N = nx * ny, cell = (x, y) => { const i = Math.round((x - x0) / s), j = Math.round((y - y0) / s); return i < 1 || j < 1 || i >= nx - 1 || j >= ny - 1 ? -1 : j * nx + i; };
  const path = new Uint8Array(N);
  // Paths: from each front door straight out to the street (if one is within ~15 m), ~1.6 m wide.
  const paths = [];
  for (const l of lots) {
    if (l.unique) continue;
    const f = l.facing ?? 0, c = Math.cos(f), sn = Math.sin(f), hd = (l.d ?? l.size ?? 8) / 2;
    const cells = [];
    let reached = false;
    for (let t = hd + 0.4; t < hd + 15; t += s * 0.5) {
      const cx = l.x + c * t, cy = l.y + sn * t, k0 = cell(cx, cy);
      if (k0 < 0) break;
      if (kind[k0] === PACK) { reached = true; break; }
      if (kind[k0] !== OPEN) break;
      for (let w = -0.8; w <= 0.8; w += s * 0.5) { const k = cell(cx - sn * w, cy + c * w); if (k >= 0 && kind[k] === OPEN) cells.push([k, w < 0 ? -1 : 1, cx, cy]); }
    }
    if (reached) { paths.push({ cells, c, sn }); for (const [k] of cells) path[k] = 1; }
    // (Nothing gets dumped on the doorstep either.)
    const ox = l.x + c * (hd + 1.2), oy = l.y + sn * (hd + 1.2);
    for (let y = oy - 2.2; y <= oy + 2.2; y += s * 0.5) for (let x = ox - 2.2; x <= ox + 2.2; x += s * 0.5) { const k = cell(x, y); if (k >= 0 && Math.hypot(x - ox, y - oy) < 2.2) path[k] = path[k] || 2; }
  }
  // Ploughing: each street or plaza cell's fall goes to the nearest open ground beside it (not a
  // path), found by spreading out from the edges. Snow pushed more than ~25 m is carted away.
  const src = new Int32Array(N).fill(-1), dist = new Float32Array(N);
  let q = [];
  for (let k = 0; k < N; k++) {
    if (kind[k] !== OPEN || path[k]) continue;
    const i = k % nx, j = (k - i) / nx;
    if (i < 1 || j < 1 || i >= nx - 1 || j >= ny - 1) continue;
    if (kind[k + 1] === PACK || kind[k - 1] === PACK || kind[k + nx] === PACK || kind[k - nx] === PACK) { src[k] = k; q.push(k); }
  }
  while (q.length) {
    const nq = [];
    for (const k of q) for (const o of [1, -1, nx, -nx]) {
      const m = k + o;
      if (m < 0 || m >= N || kind[m] !== PACK || src[m] >= 0) continue;
      src[m] = src[k]; dist[m] = dist[k] + s; if (dist[m] < 25) nq.push(m);
    }
    q = nq;
  }
  // (The banks build up all winter: the ploughs have cleared a few storms' worth, the roofs too.)
  const fall = 0.4, packed = 0.2, SEASON = 2.5, ROOF_SEASON = 1.5;
  // (Pushed on a little past the edge, up onto the bank, so it isn't all sliding back into the road.)
  let ploughed = 0;
  for (let k = 0; k < N; k++) {
    if (kind[k] !== PACK || src[k] < 0 || dist[k] >= 25) continue;
    const t = src[k], ti = t % nx, tj = (t - ti) / nx, ki = k % nx, kj = (k - ki) / nx, dl = Math.hypot(ti - ki, tj - kj) || 1;
    const push = Math.round(1.5 / s), ii = Math.round(ti + ((ti - ki) / dl) * push), jj = Math.round(tj + ((tj - kj) / dl) * push), m = jj * nx + ii;
    const to = ii > 0 && jj > 0 && ii < nx - 1 && jj < ny - 1 && kind[m] === OPEN && !path[m] ? m : t;
    d[to] += (fall - packed) * SEASON * 0.85;   // (a little packs down as it's pushed)
    ploughed += (fall - packed) * SEASON * 0.85 * s * s;
  }
  // Shovelling: the path down to its trodden layer, the snow tossed a step to either side.
  for (const { cells, c, sn } of paths) for (const [k, side, cx, cy] of cells) {
    if (kind[k] !== OPEN || path[k] !== 1) continue;
    const spare = d[k] - packed;
    kind[k] = PACK; d[k] = packed;
    if (spare <= 0) continue;
    const t = cell(cx - sn * side * 1.9, cy + c * side * 1.9);
    if (t >= 0 && kind[t] === OPEN && !path[t]) d[t] += spare;
  }
  // Roofs: the snow on the back half slides off the eave in a heap along the back wall.
  for (const l of lots) {
    const f = l.facing ?? 0, c = Math.cos(f), sn = Math.sin(f), hd = (l.d ?? l.size ?? 8) / 2, hw = (l.w ?? l.size ?? 8) / 2;
    const per = (hd * fall * ROOF_SEASON * 0.8) / s;   // (per cell of eave)
    for (let v = -hw + 0.3; v <= hw - 0.3; v += s) {
      const k = cell(l.x - c * (hd + 0.6) - sn * v, l.y - sn * (hd + 0.6) + c * v);
      if (k >= 0 && kind[k] === OPEN && !path[k]) d[k] += per;
    }
  }
  return { ploughed: Math.round(ploughed), paths: paths.length };
}
