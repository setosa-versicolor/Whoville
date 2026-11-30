// Pure layout logic: turns layout/town.json into terrain rules and house placements.
// No three.js here, so it can run under Node for tests (tools/check_layout.mjs).
//
// World convention (same as the spec): x = east, y = north, z = up, meters.
// The renderer maps this to three.js as (x, z, -y).

const DEG = Math.PI / 180;

export function buildLayout(town) {
  const streets = Object.fromEntries(town.streets.map((s) => [s.id, s]));
  const landmarks = Object.fromEntries(town.landmarks.map((l) => [l.id, l]));
  const half = town.terraces?.band_half_width ?? 20;

  // Terrace levels, outermost first. Each owns a band of radii [inner, outer).
  const levels = town.streets
    .filter((s) => s.type === 'terrace')
    .sort((a, b) => b.radius - a.radius)
    .map((s) => ({ id: s.id, R: s.radius, z: s.z, inner: s.radius - half, outer: s.radius + half, houses: s.houses }));
  const summit = streets.summit;
  levels.push({ id: 'summit', R: summit.radius, z: summit.z, inner: 0, outer: levels.at(-1).inner, houses: summit.houses });
  const levelById = Object.fromEntries(levels.map((l) => [l.id, l]));
  const hillRadius = levels[0].outer;

  // Zig-zag legs run along the outer face of the wall between two levels.
  const ramps = streets.ramp.legs.map((leg) => {
    const lo = levelById[leg.from], hi = levelById[leg.to];
    return { r: lo.inner + 3, width: 6, a0: leg.from_deg * DEG, a1: leg.to_deg * DEG, z0: lo.z, z1: hi.z, lo, hi };
  });

  // ---------- terrace shape ----------
  // Each terrace rises and falls as it goes round the hill. At one bearing per pair of
  // neighbouring terraces the lower street climbs and the upper one dips until they meet,
  // so you can walk straight up (a "merge"). The north face stays flat for the Zig-Zag.
  const shape = town.terrace_shape ?? {};
  const UND = shape.undulation_m ?? 3;
  const [n0, n1] = (shape.flat_sector_deg ?? [40, 140]).map((d) => d * DEG);
  const FADE = 15 * DEG;
  const northFactor = (a) => {
    a = norm(a);
    const d = a < n0 ? n0 - a : a > n1 ? a - n1 : 0;
    const dd = Math.min(d, a < n0 ? a + 2 * Math.PI - n1 : Infinity);
    if (a >= n0 && a <= n1) return 0;
    const t = Math.min(1, Math.min(d, dd) / FADE);
    return t * t * (3 - 2 * t);
  };
  const merges = (shape.merges ?? []).map((m) => {
    const lo = levelById[m.between[0]], hi = levelById[m.between[1]], rb = lo.inner, gap = hi.z - lo.z;
    const dLo = lo.id === 'base' ? 0 : gap / 2;
    return { lo, hi, a: m.bearing_deg * DEG, w: Math.min(0.75, (m.half_arc_m ?? 70) / rb), dLo, dHi: gap - dLo };
  });
  const bumpAt = (m, a) => { const d = angDist(a, m.a); return d >= m.w ? 0 : 0.5 * (1 + Math.cos((Math.PI * d) / m.w)); };
  const phaseRnd = seeded('terraces');
  for (const lv of levels) {
    const wavy = lv.id !== 'base' && lv.id !== 'summit';
    const p1 = phaseRnd() * 6.28, p2 = phaseRnd() * 6.28;
    lv.zAt = (a) => {
      let z = lv.z, keep = northFactor(a);
      for (const m of merges) {
        const b = m.lo === lv || m.hi === lv ? bumpAt(m, a) : 0;
        if (!b) continue;
        if (m.lo === lv) z += m.dLo * b; else z -= m.dHi * b;
        keep *= 1 - b;
      }
      if (wavy) z += UND * (0.6 * Math.sin(2 * a + p1) + 0.4 * Math.sin(3 * a + p2)) * keep;
      return z;
    };
    lv.mergeAt = (a) => Math.max(0, ...merges.filter((m) => m.lo === lv || m.hi === lv).map((m) => bumpAt(m, a)));
  }

  const river = landmarks.river;
  const riverSpec = { r: river.radius, half: river.width / 2, a0: river.from_deg * DEG, a1: river.to_deg * DEG };
  const bridge = landmarks.bridge;
  const bridgeSpec = { x: bridge.pos[0], half: 4.5, y0: riverSpec.r - riverSpec.half - 6, y1: riverSpec.r + riverSpec.half + 6 };

  const square = landmarks.square;
  const overlook = landmarks.overlook;
  const cave = landmarks.crumpit_cave;

  const L = {
    town, streets, landmarks, levels, levelById, hillRadius, ramps, merges, northFactor,
    river: riverSpec, bridge: bridgeSpec, square, overlook, cave,
  };

  // ---------- terrain ----------
  L.angleIn = (a, a0, a1) => {
    const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    a = norm(a);
    for (const k of [-1, 0, 1]) { const b = a + k * 2 * Math.PI; if (b >= lo - 1e-6 && b <= hi + 1e-6) return true; }
    return false;
  };

  // Distance from the river's centre line; the ends are rounded, like little frozen ponds.
  L.riverDist = (x, y) => {
    let a = Math.atan2(y, x);
    const lo = riverSpec.a0, hi = riverSpec.a1;
    if (!L.angleIn(a, lo, hi)) a = angDist(a, lo) < angDist(a, hi) ? lo : hi;
    return Math.hypot(x - riverSpec.r * Math.cos(a), y - riverSpec.r * Math.sin(a));
  };
  L.inRiver = (x, y) => L.riverDist(x, y) < riverSpec.half;
  // The river is frozen: its ice is walkable (and slippery) at ICE_Z.
  L.ICE_Z = -0.7;
  L.onIce = (x, y) => L.inRiver(x, y) && !L.onBridge(x, y);
  // Smooth banks: 0 on dry land, sloping down to -2.5 m at the water's edge.
  // The banks slope down to meet the ice flush at the river's edge (riverbed under the ice).
  L.bankZ = (d) => {
    if (d < riverSpec.half) return -2.5;
    const t = Math.max(0, Math.min(1, (riverSpec.half + 5 - d) / 5));
    return -0.7 * t * t * (3 - 2 * t);
  };
  L.onBridge = (x, y) => Math.abs(x - bridgeSpec.x) < bridgeSpec.half && y > bridgeSpec.y0 && y < bridgeSpec.y1;

  // Smooth land outside the hill: the Overlook mound and Mount Crumpit.
  L.landHeight = (x, y) => {
    let h = 0;
    const d1 = Math.hypot(x - overlook.pos[0], y - overlook.pos[1]);
    h += overlook.pos[2] * bump(d1 / 160);
    const d2 = Math.hypot(x - cave.pos[0], y - cave.pos[1]);
    h += cave.pos[2] * Math.pow(Math.max(0, 1 - d2 / 900), 1.6);
    // Riverbed and its banks (it runs under the bridge too).
    const rd = L.riverDist(x, y);
    if (rd < riverSpec.half + 5) h = Math.min(h, L.bankZ(rd));
    return h;
  };

  // Ground of the terraced hill (flat steps).
  L.levelAt = (r) => {
    for (const lv of levels) if (r >= lv.inner && r < lv.outer) return lv;
    return null;
  };
  L.terrainHeight = (x, y) => {
    const r = Math.hypot(x, y);
    const lv = L.levelAt(r);
    if (lv) return lv.zAt(Math.atan2(y, x));
    return L.landHeight(x, y);
  };

  // Walkable surfaces at a point: terrain, plus any ramp or stair deck.
  L.surfaces = (x, y) => {
    const out = [L.terrainHeight(x, y)];
    const r = Math.hypot(x, y), a = Math.atan2(y, x);
    for (const rp of ramps) {
      if (Math.abs(r - rp.r) < rp.width / 2 && L.angleIn(a, rp.a0, rp.a1)) {
        const t = (norm(a) - norm(rp.a0)) / (norm(rp.a1) - norm(rp.a0));
        out.push(rp.z0 + (rp.z1 - rp.z0) * clamp(t, 0, 1));
      }
    }
    stairHeights(x, y, (z) => out.push(z));
    if (L.onBalcony(x, y)) out.push(balc.z);
    if (L.onIce(x, y)) out.push(L.ICE_Z);
    if (L.onBridge(x, y)) out.push(0.6 + 1.6 * Math.sin(Math.PI * (y - bridgeSpec.y0) / (bridgeSpec.y1 - bridgeSpec.y0)));
    return out;
  };

  // ---------- whimsical staircases ----------
  // Where neighbouring terraces don't meet, stairs link them: "swoop" stairs that curl off the
  // upper edge and wind down along the wall face, and spiral stair towers with a bridge back
  // to the upper street. Each stair is a 3D centreline path with a width; a spiral overlaps
  // itself in plan, so a point can be on several steps at different heights.
  const stairPaths = [];
  const stairRnd = seeded('stairs');
  const nearMerge = (lo, hi, a) => merges.some((m) => (m.lo === lo || m.hi === lo || m.lo === hi || m.hi === hi) && bumpAt(m, a) > 0);
  for (let i = 0; i < levels.length - 1; i++) {
    const lo = levels[i], hi = levels[i + 1], rb = lo.inner;
    const ok = (a) => hi.zAt(a) - lo.zAt(a) > 5 && northFactor(a) >= 1 && !nearMerge(lo, hi, a);
    const valid = [];
    for (let d = -180; d < 180; d += 1) if (ok(d * DEG)) valid.push(d * DEG);
    const count = shape.stairs_per_pair ?? 3;
    // Stairs must keep clear of each other (at similar heights).
    const clash = (pts) => stairPaths.some((st) => st.pts.some((q) => pts.some((p) => Math.abs(p[2] - q[2]) < 5 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 6)));
    pickEven(valid, Math.min(count, valid.length)).forEach((a, k) => {
      const spiral = hi.id === 'summit' || (i + k) % 2 === 1;
      if (spiral) { const st = spiralStair(lo, hi, rb, a, stairRnd); if (!clash(st.pts)) stairPaths.push(st); return; }
      for (const dir of [1, -1]) {
        const st = swoopStair(lo, hi, rb, a, stairRnd, ok, dir);
        if (!clash(st.pts)) { stairPaths.push(st); return; }
      }
      const st = spiralStair(lo, hi, rb, a, stairRnd);      // no room to swoop: corkscrew instead
      if (!clash(st.pts)) stairPaths.push(st);
    });
  }
  for (const st of stairPaths) {
    const xs = st.pts.map((p) => p[0]), ys = st.pts.map((p) => p[1]);
    st.box = [Math.min(...xs) - st.w, Math.min(...ys) - st.w, Math.max(...xs) + st.w, Math.max(...ys) + st.w];
  }
  // Heights of every stair tread under (x, y).
  function stairHeights(x, y, cb) {
    for (const st of stairPaths) {
      const [x0, y0, x1, y1] = st.box;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const P = st.pts, hw = st.w / 2;
      for (let j = 1; j < P.length; j++) {
        const ax = P[j - 1][0], ay = P[j - 1][1], bx = P[j][0], by = P[j][1];
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
        if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < hw) cb(P[j - 1][2] + (P[j][2] - P[j - 1][2]) * t);
      }
    }
  }
  L.stairPaths = stairPaths;
  L.onStair = (x, y) => { let hit = false; stairHeights(x, y, () => { hit = true; }); return hit; };
  L.nearStair = (x, y, d) => stairPaths.some((st) => x > st.box[0] - d && x < st.box[2] + d && y > st.box[1] - d && y < st.box[3] + d
    && st.pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < d + st.w / 2));

  // A viewing balcony jutting out from the summit plaza, so you can look down over the town.
  const balc = { a: (shape.balcony_deg ?? -40) * DEG, r0: levelById.summit.outer - 2, r1: levelById.summit.outer + 10, half: 3, z: levelById.summit.z };
  L.balcony = balc;
  const balcLocal = (x, y) => [x * Math.cos(balc.a) + y * Math.sin(balc.a), -x * Math.sin(balc.a) + y * Math.cos(balc.a)];
  L.onBalcony = (x, y) => { const [u, v] = balcLocal(x, y); return u > balc.r0 && u < balc.r1 && Math.abs(v) < balc.half; };
  L.underBalcony = (x, y, pad) => { const [u, v] = balcLocal(x, y); return u > balc.r0 - pad && u < balc.r1 + pad && Math.abs(v) < balc.half + pad; };

  // Highest walkable surface (no allocation; used per-vertex by the snow layer).
  L.topSurface = (x, y) => {
    let best = L.terrainHeight(x, y);
    const r = Math.hypot(x, y);
    if (r < hillRadius + 2) {
      let a = null;
      for (const rp of ramps) {
        if (Math.abs(r - rp.r) >= rp.width / 2) continue;
        if (a === null) a = Math.atan2(y, x);
        if (!L.angleIn(a, rp.a0, rp.a1)) continue;
        const t = (norm(a) - norm(rp.a0)) / (norm(rp.a1) - norm(rp.a0));
        best = Math.max(best, rp.z0 + (rp.z1 - rp.z0) * clamp(t, 0, 1));
      }
      stairHeights(x, y, (z) => { if (z > best) best = z; });
      if (L.onBalcony(x, y)) best = Math.max(best, balc.z);
    }
    if (L.onBridge(x, y)) best = Math.max(best, 0.6 + 1.6 * Math.sin(Math.PI * (y - bridgeSpec.y0) / (bridgeSpec.y1 - bridgeSpec.y0)));
    else if (L.onIce(x, y)) best = Math.max(best, L.ICE_Z);
    return best;
  };

  // How deep the snow lies (m): deep powder in the open, packed on streets, thin on decks.
  const segs = [];
  for (const s of town.streets) if (s.path) for (let i = 1; i < s.path.length; i++) segs.push([s.path[i - 1], s.path[i], 4.7]);
  for (let i = 1; i < cave.trail.length; i++) segs.push([cave.trail[i - 1], cave.trail[i], 2.8]);
  L.snowDepthAt = (x, y) => {
    if (L.onBridge(x, y)) return 0.07;
    if (L.inRiver(x, y)) return 0;
    if (L.onStair(x, y)) return 0;                                       // stairs carry their own snow
    if (L.topSurface(x, y) > L.terrainHeight(x, y) + 0.05) return 0.07; // ramp deck
    const r = Math.hypot(x, y);
    const lv = L.levelAt(r);
    if (lv) return lv.id === 'summit' ? 0.12 : Math.abs(r - lv.R) < 4.2 ? 0.1 : 0.3;
    if (Math.hypot(x - square.pos[0], y - square.pos[1]) < square.radius) return 0.12;
    for (const [p, q, w] of segs) {
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const t = clamp(((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy), 0, 1);
      if (Math.hypot(x - p[0] - dx * t, y - p[1] - dy * t) < w) return w < 3 ? 0.15 : 0.1;
    }
    return 0.34;
  };

  L.houses = placeHouses(L);
  // The house nearest the spec's Cindy Lou position is hers (the heist's last stop).
  const cl = landmarks.cindy_lou?.pos;
  if (cl) L.cindyLou = L.houses.filter((h) => h.street === (landmarks.cindy_lou.street ?? 't1')).reduce((a, b) => (Math.hypot(a.x - cl[0], a.y - cl[1]) < Math.hypot(b.x - cl[0], b.y - cl[1]) ? a : b));
  return L;
}

// ---------- house placement ----------
function placeHouses(L) {
  const houses = [];
  const add = (street, x, y, z, facing, size) =>
    houses.push({ id: `${street}-${String(houses.filter((h) => h.street === street).length + 1).padStart(2, '0')}`,
      street, x, y, z, facing, size, stolen: false });

  // Terraces: split each level's count over its inner and outer side.
  for (const lv of L.levels) {
    if (lv.id === 'summit') {
      const n = lv.houses, r = 29;
      const valid = (a) => !L.ramps.some((rp) => L.angleIn(a, rp.a1 - 0.25, rp.a1 + 0.25) && rp.hi.id === 'summit')
        && !L.nearStair(r * Math.cos(a), r * Math.sin(a), 6)
        && !(a > Math.PI * 0.66 || a < -Math.PI * 0.66); // colonnade on the west side
      for (const a of spread(valid, n, r)) { add('summit', r * Math.cos(a), r * Math.sin(a), lv.z, a, 7.5); Object.assign(houses.at(-1), { w: 6.6, d: 6 }); }
      continue;
    }
    if (L.town.terraces?.row) continue;     // terraces are row streets: placed below with lots
    const sides = [
      { r: lv.R - (lv.outer - lv.R) * 0.66, n: Math.floor(lv.houses / 2), face: 0 },          // inner side, backs on the upper wall
      { r: lv.R + (lv.outer - lv.R) * 0.66, n: Math.ceil(lv.houses / 2), face: Math.PI },     // outer side, front faces inward
    ];
    for (const side of sides) {
      const valid = (a) => {
        const x = side.r * Math.cos(a), y = side.r * Math.sin(a);
        // Ramps run along the inner wall of this level: keep inner houses clear.
        if (side.face === 0 && L.ramps.some((rp) => rp.lo.id === lv.id && L.angleIn(a, rp.a0 - 0.12, rp.a1 + 0.12))) return false;
        // Ramp arrivals land on the outer edge of the upper level.
        if (side.face === Math.PI && L.ramps.some((rp) => rp.hi.id === lv.id && angDist(a, rp.a1) < 0.16)) return false;
        if (L.nearStair(x, y, 6.5)) return false;
        if (lv.mergeAt(a) > 0.3) return false;      // keep the climb between terraces clear
        if (lv.id === 'base' && side.face === Math.PI) {
          if (angDist(a, Math.PI / 2) < 0.12) return false; // bridge landing
          if (angDist(a, Math.PI) < 0.08) return false;     // Main Street junction
        }
        return !L.inRiver(x, y);
      };
      for (const a of spread(valid, side.n, side.r)) {
        // Facing: the direction the front door points (toward the street centerline).
        add(lv.id, side.r * Math.cos(a), side.r * Math.sin(a), lv.zAt(a), side.face === 0 ? a : a + Math.PI, 8);
      }
    }
  }

  // Flat streets. "Row" streets pack rectangular lots shoulder to shoulder along both sides;
  // the street's homes are spread evenly among them and the rest become shops (L.fillers).
  // Other streets keep a few detached houses spaced along them.
  const avoid = [L.landmarks.who_foods, L.landmarks.bricklebaum].filter(Boolean);
  const trail = L.cave.trail.map((p) => [p[0], p[1]]);
  L.nearTrail = (x, y, d) => {
    for (let i = 1; i < trail.length; i++) {
      const [ax, ay] = trail[i - 1], [bx, by] = trail[i], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < d) return true;
    }
    return false;
  };
  const blocked = (hx, hy, s, pad = 0) =>
    L.nearTrail(hx, hy, 6 + pad) ||
    avoid.some((l) => Math.hypot(hx - l.pos[0], hy - l.pos[1]) < 14 + pad) ||
    Math.hypot(hx - L.square.pos[0], hy - L.square.pos[1]) < L.square.radius + 6 + pad ||
    Math.hypot(hx, hy) < L.hillRadius + 4 + pad ||
    L.inRiver(hx, hy) ||
    (Math.abs(hx - L.bridge.x) < 14 && hy > L.bridge.y0 - 16 && hy < L.bridge.y1 + 16);
  L.fillers = [];
  // Who Foods: one wide, unique shop building facing Main Street (not a prototype instance).
  const wf = L.landmarks.who_foods;
  const bk = L.landmarks.bricklebaum;
  if (bk) L.fillers.push({ id: 'bricklebaum', street: 'oak', kind: 'home', unique: true, landmark: true, x: bk.pos[0], y: bk.pos[1], z: 0, facing: 0, w: 11, d: 9, size: 11 });
  if (wf) L.fillers.push({ id: 'who-foods', street: 'main', kind: 'shop', unique: true, sign: 'WHO FOODS', x: wf.pos[0], y: wf.pos[1], z: 0, facing: Math.PI / 2, w: 14, d: 9, size: 14 });
  for (const s of L.town.streets.filter((s) => s.type === 'street' || s.type === 'cul-de-sac')) {
    const poly = s.path.map((p) => [p[0], p[1]]);
    const total = polyLength(poly);
    if (s.row) {
      const rnd = seeded('lots-' + s.id), lots = [];
      for (const sideSign of [1, -1]) {
        let d = 4;
        while (d < total - 4) {
          const w = 5.5 + rnd() * 4, depth = 6.5 + rnd() * 3, gap = 0.5 + rnd() * 0.9;
          const { x, y, tx, ty } = pointAt(poly, Math.min(total, d + w / 2));
          const nx = -ty * sideSign, ny = tx * sideSign, set = 6 + depth / 2;
          const lot = { x: x + nx * set, y: y + ny * set, facing: Math.atan2(-ny, -nx), w, d: depth };
          const ok = !blocked(lot.x, lot.y, s, Math.max(w, depth) / 2 - 3) && !lots.some((o) => lotsOverlap(o, lot, 0.3));
          if (ok) { lots.push(lot); d += w + gap; } else d += 1.5;
        }
      }
      if (lots.length < s.houses) throw new Error(`${s.id}: only ${lots.length} lots for ${s.houses} houses`);
      const homes = new Set(pickEven(lots.map((_, i) => i), s.houses));
      lots.forEach((lot, i) => {
        if (homes.has(i)) { add(s.id, lot.x, lot.y, 0, lot.facing, Math.max(lot.w, lot.d)); Object.assign(houses.at(-1), { w: lot.w, d: lot.d }); }
        else L.fillers.push({ id: `${s.id}-shop-${String(L.fillers.length + 1).padStart(2, '0')}`, street: s.id, z: 0, kind: 'shop', ...lot, size: Math.max(lot.w, lot.d) });
      });
      continue;
    }
    for (const sideSign of [1, -1]) {
      const n = sideSign === 1 ? Math.ceil(s.houses / 2) : Math.floor(s.houses / 2);
      const cands = [];
      for (let d = 10; d < total - 6; d += 1) {
        const { x, y, tx, ty } = pointAt(poly, d);
        const nx = -ty * sideSign, ny = tx * sideSign;
        const hx = x + nx * 12, hy = y + ny * 12;
        if (blocked(hx, hy, s)) continue;
        cands.push({ x: hx, y: hy, facing: Math.atan2(-ny, -nx) });
      }
      for (const c of pickEven(cands, n)) add(s.id, c.x, c.y, 0, c.facing, 8.5);
    }
  }

  // Terraces as row streets: lots packed round both sides of each terrace street, kept clear
  // of meeting points, staircases, the Zig-Zag, the bridge landing and the Main Street entrance.
  if (L.town.terraces?.row) {
    const placed = [...houses.filter((h) => h.w), ...L.fillers];
    const hits = (lot) => placed.some((o) => Math.abs(o.x - lot.x) < 16 && Math.abs(o.y - lot.y) < 16 && lotsOverlap(o, lot, 0.3));
    for (const lv of L.levels) {
      if (lv.id === 'summit') continue;
      const rnd = seeded('ring-' + lv.id), lots = [];
      for (const side of [-1, 1]) {                       // -1: inner side (backs on the wall), +1: outer side
        let a = -Math.PI + rnd() * 0.05;
        while (a < Math.PI) {
          const w = 5.5 + rnd() * 4, d = 5.2 + rnd() * 1.8, gap = 0.5 + rnd() * 0.9;
          const rc = lv.R + side * (5 + d / 2);
          const mid = a + (w / 2) / rc;
          const lot = { x: rc * Math.cos(mid), y: rc * Math.sin(mid), facing: side < 0 ? mid : mid + Math.PI, w, d, a: mid, side };
          const ok = (() => {
            if (lv.mergeAt(mid) > 0.3) return false;
            if (L.nearStair(lot.x, lot.y, Math.max(w, d) / 2 + 1.5)) return false;
            if (L.underBalcony(lot.x, lot.y, Math.max(w, d) / 2 + 1.5)) return false;
            // Keep the whole Zig-Zag leg clear, plus a margin at both ends (legs run either way round).
            if (side < 0 && L.ramps.some((rp) => rp.lo.id === lv.id && L.angleIn(mid, Math.min(rp.a0, rp.a1) - (w / 2 + 8) / rc, Math.max(rp.a0, rp.a1) + (w / 2 + 8) / rc))) return false;
            if (side > 0 && L.ramps.some((rp) => rp.hi.id === lv.id && angDist(mid, rp.a1) < 10 / rc)) return false;
            if (lv.id === 'base' && side > 0 && (angDist(mid, Math.PI / 2) < 14 / rc || angDist(mid, Math.PI) < 12 / rc)) return false;
            if (L.inRiver(lot.x, lot.y)) return false;
            return !lots.some((o) => lotsOverlap(o, lot, 0.3)) && !hits(lot);
          })();
          if (ok) { lots.push(lot); a += (w + gap) / rc; } else a += 1.5 / rc;
        }
      }
      if (lots.length < lv.houses) throw new Error(`${lv.id}: only ${lots.length} lots for ${lv.houses} houses`);
      lots.sort((p, q) => p.a - q.a);
      const homes = new Set(pickEven(lots.map((_, i) => i), lv.houses));
      lots.forEach((lot, i) => {
        const z = lv.zAt(lot.a), { a, side, ...rest } = lot;
        if (homes.has(i)) { add(lv.id, lot.x, lot.y, z, lot.facing, Math.max(lot.w, lot.d)); Object.assign(houses.at(-1), { w: lot.w, d: lot.d }); }
        else L.fillers.push({ id: `${lv.id}-shop-${String(L.fillers.length + 1).padStart(3, '0')}`, street: lv.id, z, kind: 'shop', ...rest, size: Math.max(lot.w, lot.d) });
      });
    }
  }
  return houses;
}

// ---------- stair builders ----------
const STEP_SLOPE = 0.62;   // rise per metre walked: steep, storybook stairs
function polar(r, a, z) { return [r * Math.cos(a), r * Math.sin(a), z]; }

// Leaves the upper edge, curls out over the wall and winds down along its face in an S-curve.
function swoopStair(lo, hi, rb, a, rnd, ok, preferDir) {
  let dir = preferDir ?? (rnd() < 0.5 ? 1 : -1);
  const rc = rb + 2.3, zTop = hi.zAt(a);
  const spanFor = (d) => { let S = (zTop - lo.zAt(a)) / STEP_SLOPE; for (let k = 0; k < 3; k++) S = (zTop - lo.zAt(a + (d * (S + 2)) / rc)) / STEP_SLOPE; return S; };
  // Wind whichever way stays clear of merges and the flat north face.
  let S = spanFor(dir);
  const clear = (d, S) => { for (let s = 0; s <= S + 3; s += 2) if (!ok(a + (d * s) / rc)) return false; return true; };
  if (preferDir === undefined && !clear(dir, S) && clear(-dir, spanFor(-dir))) { dir = -dir; S = spanFor(dir); }
  const pts = [polar(rb - 1.6, a, zTop), polar(rb + 0.4, a + (dir * 0.6) / rb, zTop)];
  const n = Math.ceil(S / 0.35);
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = 1.6 + t * S, ang = a + (dir * s) / rc;
    const z = Math.max(zTop + (lo.zAt(a + (dir * (1.6 + S)) / rc) - zTop) * t, lo.zAt(ang) + 0.02);
    pts.push(polar(rc + 0.9 * Math.sin(Math.PI * t) * Math.sin(Math.PI * t * 2), ang, z));
  }
  const end = a + (dir * (1.6 + S + 1.4)) / rc;
  pts.push(polar(rc, end, lo.zAt(end)));
  return { kind: 'swoop', pts, w: 2.2, lo: lo.id, hi: hi.id };
}

// A corkscrew of steps round a stone column, with a little bridge back to the upper street.
function spiralStair(lo, hi, rb, a, rnd) {
  const cr = rb + 3.4, cx = cr * Math.cos(a), cy = cr * Math.sin(a);
  const zBot = lo.zAt(a), zTop = hi.zAt(a), rise = zTop - zBot;
  // Exit faces the hill (a + pi); a half-integer number of turns puts the entry on the street side (a).
  const turns = Math.max(0.5, Math.floor(rise / 3.8 - 0.5) + 0.5);
  const dir = rnd() < 0.5 ? 1 : -1, R = 1.7;
  const phiEnd = a + Math.PI, phi0 = phiEnd - dir * turns * Math.PI * 2;
  const n = Math.ceil((turns * Math.PI * 2 * R) / 0.35), pts = [];
  // Step onto the bottom from the street.
  pts.push([cx + Math.cos(phi0) * (R + 1.2), cy + Math.sin(phi0) * (R + 1.2), zBot]);
  for (let i = 0; i <= n; i++) {
    const t = i / n, phi = phi0 + dir * t * turns * Math.PI * 2;
    pts.push([cx + Math.cos(phi) * R, cy + Math.sin(phi) * R, zBot + rise * t]);
  }
  pts.push(polar(rb - 0.2, a, zTop), polar(rb - 1.8, a, zTop));
  return { kind: 'spiral', pts, w: 2.4, col: [cx, cy], R, zBot, zTop, lo: lo.id, hi: hi.id };
}

// Do two rectangular lots overlap (with `pad` metres of clearance)? Separating-axis test.
export function lotsOverlap(a, b, pad = 0) {
  const corners = (l) => {
    const c = Math.cos(l.facing), s = Math.sin(l.facing), hd = l.d / 2 + pad / 2, hw = l.w / 2 + pad / 2;
    return [[hd, hw], [hd, -hw], [-hd, -hw], [-hd, hw]].map(([u, v]) => [l.x + u * c - v * s, l.y + u * s + v * c]);
  };
  const A = corners(a), B = corners(b);
  for (const poly of [A, B]) for (let i = 0; i < 4; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % 4], ax = -(y2 - y1), ay = x2 - x1;
    const pa = A.map(([x, y]) => x * ax + y * ay), pb = B.map(([x, y]) => x * ax + y * ay);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
}
// Is a point inside a lot's rectangle (grown by `pad`)?
export function inLot(l, x, y, pad = 0) {
  const c = Math.cos(l.facing), s = Math.sin(l.facing), dx = x - l.x, dy = y - l.y;
  return Math.abs(dx * c + dy * s) < l.d / 2 + pad && Math.abs(-dx * s + dy * c) < l.w / 2 + pad;
}
function seeded(seed) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Choose n angles spaced evenly over the valid part of a circle.
function spread(valid, n, r) {
  const steps = 3600, ok = [];
  for (let i = 0; i < steps; i++) { const a = (i / steps) * 2 * Math.PI - Math.PI; if (valid(a)) ok.push(a); }
  return pickEven(ok, n);
}
function pickEven(list, n) {
  if (n <= 0) return [];
  if (list.length < n) throw new Error(`not enough room: need ${n}, have ${list.length}`);
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.floor(((i + 0.5) / n) * list.length)]);
  return out;
}

function polyLength(p) { let t = 0; for (let i = 1; i < p.length; i++) t += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return t; }
function pointAt(p, d) {
  for (let i = 1; i < p.length; i++) {
    const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], len = Math.hypot(dx, dy);
    if (d <= len || i === p.length - 1) { const t = Math.min(d / len, 1); return { x: p[i - 1][0] + dx * t, y: p[i - 1][1] + dy * t, tx: dx / len, ty: dy / len }; }
    d -= len;
  }
}
export function norm(a) { while (a <= -Math.PI) a += 2 * Math.PI; while (a > Math.PI) a -= 2 * Math.PI; return a; }
export function angDist(a, b) { return Math.abs(norm(a - b)); }
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function bump(t) { return t >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * t)); }
