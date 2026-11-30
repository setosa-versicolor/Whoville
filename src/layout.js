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

  // Stairs cut straight through each wall at the listed bearings.
  const stairs = [];
  for (let i = 0; i < levels.length - 1; i++) {
    for (const b of streets.stairs.bearings_deg) {
      stairs.push({ a: b * DEG, rIn: levels[i].inner - 0.01, rOut: levels[i].inner + 15, zTop: levels[i + 1].z, zBot: levels[i].z, width: 5 });
    }
  }

  const river = landmarks.river;
  const riverSpec = { r: river.radius, half: river.width / 2, a0: river.from_deg * DEG, a1: river.to_deg * DEG };
  const bridge = landmarks.bridge;
  const bridgeSpec = { x: bridge.pos[0], half: 4.5, y0: riverSpec.r - riverSpec.half - 6, y1: riverSpec.r + riverSpec.half + 6 };

  const square = landmarks.square;
  const overlook = landmarks.overlook;
  const cave = landmarks.crumpit_cave;

  const L = {
    town, streets, landmarks, levels, levelById, hillRadius, ramps, stairs,
    river: riverSpec, bridge: bridgeSpec, square, overlook, cave,
  };

  // ---------- terrain ----------
  L.angleIn = (a, a0, a1) => {
    const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    a = norm(a);
    for (const k of [-1, 0, 1]) { const b = a + k * 2 * Math.PI; if (b >= lo - 1e-6 && b <= hi + 1e-6) return true; }
    return false;
  };

  L.inRiver = (x, y) => {
    const r = Math.hypot(x, y), a = Math.atan2(y, x);
    if (Math.abs(r - riverSpec.r) > riverSpec.half) return false;
    return L.angleIn(a, riverSpec.a0, riverSpec.a1);
  };
  L.onBridge = (x, y) => Math.abs(x - bridgeSpec.x) < bridgeSpec.half && y > bridgeSpec.y0 && y < bridgeSpec.y1;

  // Smooth land outside the hill: the Overlook mound and Mount Crumpit.
  L.landHeight = (x, y) => {
    let h = 0;
    const d1 = Math.hypot(x - overlook.pos[0], y - overlook.pos[1]);
    h += overlook.pos[2] * bump(d1 / 160);
    const d2 = Math.hypot(x - cave.pos[0], y - cave.pos[1]);
    h += cave.pos[2] * Math.pow(Math.max(0, 1 - d2 / 900), 1.6);
    // Riverbed
    if (L.inRiver(x, y) && !L.onBridge(x, y)) h = -2.5;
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
    if (lv) return lv.z;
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
    for (const s of stairs) {
      const along = x * Math.cos(s.a) + y * Math.sin(s.a);
      const across = -x * Math.sin(s.a) + y * Math.cos(s.a);
      if (Math.abs(across) < s.width / 2 && along > s.rIn && along < s.rOut) {
        const t = (along - s.rIn) / (s.rOut - s.rIn);
        out.push(s.zTop + (s.zBot - s.zTop) * t);
      }
    }
    if (L.onBridge(x, y)) out.push(0.6 + 1.6 * Math.sin(Math.PI * (y - bridgeSpec.y0) / (bridgeSpec.y1 - bridgeSpec.y0)));
    return out;
  };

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
      for (const s of stairs) {
        const along = x * Math.cos(s.a) + y * Math.sin(s.a);
        if (along <= s.rIn || along >= s.rOut) continue;
        if (Math.abs(-x * Math.sin(s.a) + y * Math.cos(s.a)) >= s.width / 2) continue;
        best = Math.max(best, s.zTop + (s.zBot - s.zTop) * ((along - s.rIn) / (s.rOut - s.rIn)));
      }
    }
    if (L.onBridge(x, y)) best = Math.max(best, 0.6 + 1.6 * Math.sin(Math.PI * (y - bridgeSpec.y0) / (bridgeSpec.y1 - bridgeSpec.y0)));
    return best;
  };

  // How deep the snow lies (m): deep powder in the open, packed on streets, thin on decks.
  const segs = [];
  for (const s of town.streets) if (s.path) for (let i = 1; i < s.path.length; i++) segs.push([s.path[i - 1], s.path[i], 4.7]);
  for (let i = 1; i < cave.trail.length; i++) segs.push([cave.trail[i - 1], cave.trail[i], 2.8]);
  L.snowDepthAt = (x, y) => {
    if (L.onBridge(x, y)) return 0.07;
    if (L.inRiver(x, y)) return 0;
    if (L.topSurface(x, y) > L.terrainHeight(x, y) + 0.05) return 0.07; // ramp or stair deck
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
  if (cl) L.cindyLou = L.houses.filter((h) => h.z === cl[2]).reduce((a, b) => (Math.hypot(a.x - cl[0], a.y - cl[1]) < Math.hypot(b.x - cl[0], b.y - cl[1]) ? a : b));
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
        && !L.stairs.some((s) => angDist(a, s.a) < 0.3)
        && !(a > Math.PI * 0.66 || a < -Math.PI * 0.66); // colonnade on the west side
      for (const a of spread(valid, n, r)) add('summit', r * Math.cos(a), r * Math.sin(a), lv.z, a, 7.5);
      continue;
    }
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
        if (L.stairs.some((s) => angDist(a, s.a) < 12 / side.r)) return false;
        if (lv.id === 'base' && side.face === Math.PI) {
          if (angDist(a, Math.PI / 2) < 0.12) return false; // bridge landing
          if (angDist(a, Math.PI) < 0.08) return false;     // Main Street junction
        }
        return !L.inRiver(x, y);
      };
      for (const a of spread(valid, side.n, side.r)) {
        // Facing: the direction the front door points (toward the street centerline).
        add(lv.id, side.r * Math.cos(a), side.r * Math.sin(a), lv.z, side.face === 0 ? a : a + Math.PI, 8);
      }
    }
  }

  // Flat streets. "Row" streets pack rectangular lots shoulder to shoulder along both sides;
  // the street's homes are spread evenly among them and the rest become shops (L.fillers).
  // Other streets keep a few detached houses spaced along them.
  const avoid = [L.landmarks.who_foods, L.landmarks.bricklebaum].filter(Boolean);
  const blocked = (hx, hy, s, pad = 0) =>
    avoid.some((l) => Math.hypot(hx - l.pos[0], hy - l.pos[1]) < 14 + pad) ||
    Math.hypot(hx - L.square.pos[0], hy - L.square.pos[1]) < L.square.radius + 6 + pad ||
    (Math.hypot(hx, hy) < L.hillRadius + 4 + pad && s.id !== 'main') ||
    L.inRiver(hx, hy) ||
    (Math.abs(hx - L.bridge.x) < 14 && hy > L.bridge.y0 - 16 && hy < L.bridge.y1 + 16);
  L.fillers = [];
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
  return houses;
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
