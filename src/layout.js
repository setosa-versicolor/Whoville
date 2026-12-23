// Pure layout logic: turns layout/town.json into a town plan, terrain and building lots.
// No three.js here, so it runs under Node too (tools/check_layout.mjs, tools/render_plan.mjs).
//
// World convention: x = east, y = north, z = up, metres. The renderer maps to three.js (x, z, -y).
//
// THE PLAN
// Hooville grows up a steep, irregular hill. Its streets don't ring the hill like layers of a
// cake; they wind up it:
//   - Corkscrew Way spirals twice round the hill from the Hill Gate to the summit plaza
//   - the Zig-Zag switchbacks up the north face from the bridge, crossing Corkscrew Way at squares
//   - lanes branch off along the contours and end in little courts
//   - long stairs climb (straight or slanting) between the loops; spiral stair towers drop from
//     ledge lanes; squares and courts are ringed by buildings facing in
//   - Hem Lane skirts the river side of the hill from the Hill Gate to the bridge
// Streets set their own grade-limited levels and cut narrow ledges into the hillside: a deep
// shelf on the uphill side in places (a row at street level), a verge downhill. Behind the front
// rows more houses step up and down the natural slope on tall stone foundations, and fir clumps
// fill what's left, so the hill reads as a town grown over it rather than a stack of terraces.
// Below the hill, Main Street meanders west to the Town Square, from which crooked streets wander
// out into the countryside, the houses thinning as they go.

const DEG = Math.PI / 180;

// Where the hand-designed marquee buildings (src/marquee.js) stand, with their footprints
// (w along the street, d deep). plaza + angle (degrees, where to start looking round its edge),
// or street + at (fraction along it) + side.
export const MARQUEE_SITES = [
  { id: 'toy-emporium', kind: 'shop', w: 16, d: 12, plaza: 'townsquare', angle: 20 },
  { id: 'music-hall', kind: 'shop', w: 14, d: 11, plaza: 'townsquare', angle: 140 },
  { id: 'cake-bakery', kind: 'shop', w: 11, d: 10, plaza: 'townsquare', angle: 250 },
  { id: 'wobbly-inn', kind: 'shop', w: 16, d: 10, street: 'main', at: 0.35, side: 1 },
  { id: 'clockworks', kind: 'shop', w: 10, d: 9, street: 'main', at: 0.75, side: -1 },
  { id: 'bell-house', kind: 'home', w: 10, d: 10, plaza: 'gate', angle: 120 },
  { id: 'bauble-shop', kind: 'shop', w: 10, d: 10, plaza: 'square0', angle: 80 },
  { id: 'teetering-tower', kind: 'home', w: 8, d: 8, plaza: 'square0', angle: 150 },
  { id: 'lighthouse-home', kind: 'home', w: 10, d: 9, plaza: 'square1', angle: 70 },
  { id: 'hat-stack', kind: 'home', w: 10, d: 9, street: 'zigzag', at: 0.2, side: 1, free: true },
  { id: 'fir-hollow', kind: 'home', w: 11, d: 11, street: 'hem', at: 0.75, side: 1, free: true },
  { id: 'gumdrop-manor', kind: 'home', w: 12, d: 12, plaza: 'summit', angle: 90 },
];
export const SUMMIT_Z = 68;
const HILL_R0 = 34, HILL_R1 = 176;

export function buildLayout(town) {
  const landmarks = Object.fromEntries(town.landmarks.map((l) => [l.id, l]));
  const river = landmarks.river;
  const riverSpec = { r: river.radius, half: river.width / 2, a0: river.from_deg * DEG, a1: river.to_deg * DEG };
  const bridge = landmarks.bridge;
  const bridgeSpec = { x: bridge.pos[0], half: 4.5, y0: riverSpec.r - riverSpec.half - 6, y1: riverSpec.r + riverSpec.half + 6 };
  const square = landmarks.square, overlook = landmarks.overlook, cave = landmarks.crumpit_cave;
  const L = { town, landmarks, river: riverSpec, bridge: bridgeSpec, square, overlook, cave, summit: { x: 0, y: 0, z: SUMMIT_Z, r: HILL_R0 + 2 } };
  L.hillRadius = HILL_R1;

  // ---------- river, bridge, land ----------
  L.angleIn = (a, a0, a1) => {
    const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    a = norm(a);
    for (const k of [-1, 0, 1]) { const b = a + k * 2 * Math.PI; if (b >= lo - 1e-6 && b <= hi + 1e-6) return true; }
    return false;
  };
  // Distance from the river's centre line; the ends are rounded, like little frozen ponds.
  L.riverDist = (x, y) => {
    let a = Math.atan2(y, x);
    if (!L.angleIn(a, riverSpec.a0, riverSpec.a1)) a = angDist(a, riverSpec.a0) < angDist(a, riverSpec.a1) ? riverSpec.a0 : riverSpec.a1;
    return Math.hypot(x - riverSpec.r * Math.cos(a), y - riverSpec.r * Math.sin(a));
  };
  L.inRiver = (x, y) => Math.abs(Math.hypot(x, y) - riverSpec.r) < riverSpec.half + 0.1 && L.riverDist(x, y) < riverSpec.half;
  L.ICE_Z = -0.7;                       // the river is frozen: walkable, slippery ice
  L.onBridge = (x, y) => Math.abs(x - bridgeSpec.x) < bridgeSpec.half && y > bridgeSpec.y0 && y < bridgeSpec.y1;
  L.onIce = (x, y) => L.inRiver(x, y) && !L.onBridge(x, y);
  // Banks slope down to meet the ice flush at the river's edge (riverbed under the ice).
  L.bankZ = (d) => {
    if (d < riverSpec.half) return -2.5;
    const t = Math.max(0, Math.min(1, (riverSpec.half + 5 - d) / 5));
    return -0.7 * t * t * (3 - 2 * t);
  };
  // Land outside the hill: the Overlook mound, Mount Crumpit, and the river.
  // Chuck's lair at the top of Mount Crumpit: a hollow of rock on a level shelf cut into the
  // summit, its doorway facing down the trail (south). Interior radius r, outer R, ceiling hc.
  const lair = L.lair = { x: cave.pos[0], y: cave.pos[1] + 6, z: cave.pos[2] - 6, r: 6.0, R: 7.4, hc: 4.4, door: 1.45, doorH: 3.0 };
  L.inLair = (x, y) => Math.hypot(x - lair.x, y - lair.y) < lair.r;
  // Is (x, y, z) inside the rock shell (for the camera)? The doorway is open.
  L.lairRock = (x, y, z) => {
    const dx = x - lair.x, dy = y - lair.y, d = Math.hypot(dx, dy), zz = z - lair.z;
    if (d > lair.R + 0.2 || zz < -0.5) return false;
    const outer = (d / lair.R) ** 2 + (zz / (lair.hc + 1.1)) ** 2 < 1, inner = (d / (lair.r + 0.2)) ** 2 + (zz / lair.hc) ** 2 < 1;
    if (!outer || inner) return false;
    return !(dy < 0 && Math.abs(dx) < lair.door && zz < lair.doorH);    // the doorway
  };
  const landRaw = (x, y) => {
    let h = 0;
    h += overlook.pos[2] * bump(Math.hypot(x - overlook.pos[0], y - overlook.pos[1]) / 160);
    h += cave.pos[2] * Math.pow(Math.max(0, 1 - Math.hypot(x - cave.pos[0], y - cave.pos[1]) / 900), 1.6);
    { const d = Math.hypot(x - lair.x, y - lair.y); if (d < 20) { const t = Math.max(0, Math.min(1, (d - 9) / 11)), u = t * t * (3 - 2 * t); h = lair.z * (1 - u) + h * u; } }   // the shelf
    const rd = L.riverDist(x, y);
    if (rd < riverSpec.half + 5) h = Math.min(h, L.bankZ(rd));
    return h;
  };
  // The ski run down Mount Crumpit's south face, straight down the fall line along the trail
  // (which the forest keeps clear): s is metres down the run from the summit, w metres across it
  // (+ to the skier's left). Its jump is a kicker shaped into the slope: an 11 m ramp curving up
  // from the slope to a level lip 2.6 m above it, wide enough to aim for, with a steep back face.
  // You fly off the lip and come down on the open slope below (a soft landing if it matches your fall).
  const skiRun = L.skiRun = (() => {
    const [ax, ay] = cave.trail[0], [bx, by] = cave.trail[1], len = Math.hypot(bx - ax, by - ay);
    const dx = (bx - ax) / len, dy = (by - ay) / len;
    const R = { ax, ay, dx, dy, len, top: 230, lip: 450, ramp: 11, back: 6, half: 3.2, edge: 2.5, lipSlope: -0.02 };
    R.frame = (x, y) => ({ s: (x - ax) * dx + (y - ay) * dy, w: -(x - ax) * dy + (y - ay) * dx });
    R.at = (s, w = 0) => [ax + dx * s - dy * w, ay + dy * s + dx * w];
    R.heading = Math.atan2(dy, dx);   // (downhill, in layout terms)
    // The slope's own fall at the lip (rise per metre down the run, negative), and how far the
    // ramp has to curve up from it to leave the lip level.
    const [lx, ly] = R.at(R.lip), nat = (landRaw(lx + dx, ly + dy) - landRaw(lx - dx, ly - dy)) / 2;
    R.K = R.lipSlope - nat; R.H = (R.K * R.ramp) / 2;
    R.bump = (x, y) => {
      const { s, w } = R.frame(x, y), u = s - R.lip;
      if (u < -R.ramp || u > R.back || Math.abs(w) > R.half + R.edge) return 0;
      const t = Math.max(0, Math.min(1, (Math.abs(w) - R.half) / R.edge)), across = 1 - t * t * (3 - 2 * t);
      const along = u <= 0 ? (R.K * (u + R.ramp) ** 2) / (2 * R.ramp) : R.H * (1 - u / R.back) ** 2;
      return along * across;
    };
    // Deep powder down the face (DEEP m of it), fading out above the start, far below the jump and
    // off to the sides; but the run-in to the kicker is groomed, back to ordinary snow, so the ramp
    // rises out of the snow cleanly and throws you instead of tripping you at its foot.
    const ss = (a, b, v) => { const k = Math.max(0, Math.min(1, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
    R.DEEP = 0.95;
    R.powder = (x, y) => {
      const { s, w } = R.frame(x, y);
      if (s < 120 || s > 900 || Math.abs(w) > 100) return 0;
      const deep = ss(120, 160, s) * (1 - ss(780, 900, s)) * (1 - ss(70, 100, Math.abs(w)));
      const groomed = ss(R.lip - 65, R.lip - 35, s) * (1 - ss(R.lip + R.back + 2, R.lip + R.back + 12, s)) * (1 - ss(R.half + 3, R.half + 8, Math.abs(w)));
      return deep * (1 - groomed);
    };
    return R;
  })();
  L.landHeight = (x, y) => landRaw(x, y) + skiRun.bump(x, y);

  // ---------- the hill ----------
  // An irregular dome: a rounded summit, steep flanks and a gentle foot, a footprint that bulges
  // and dents, and a few lumps. Plazas flatten "benches" into it (added below).
  const hillRaw = (x, y) => {
    const r = Math.hypot(x, y), a = Math.atan2(y, x);
    const re = r * (1 + 0.07 * Math.sin(2 * a + 0.7) + 0.04 * Math.sin(5 * a + 2.1));
    const u = clamp((re - HILL_R0) / (HILL_R1 - HILL_R0), 0, 1);
    const g = 0.74 * (1 - u) + 0.26 * 0.5 * (1 + Math.cos(Math.PI * u));
    return SUMMIT_Z * g + 2.2 * Math.sin(a * 3 + r * 0.05) * u * (1 - u) * 4;
  };
  const benches = [];
  const hillBase = (x, y) => {
    let z = hillRaw(x, y);
    for (const b of benches) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d < b.r + b.fall) z += (b.z - z) * (1 - smooth(b.r + 1, b.r + b.fall, d));
    }
    return z;
  };
  // The natural ground everywhere (hill + land).
  // The hill eases down to the riverbank instead of dropping straight into the water.
  L.baseHeight = (x, y) => (Math.hypot(x, y) < HILL_R1 + 8 ? Math.max(hillBase(x, y), 0) * smooth(riverSpec.half + 1, riverSpec.half + 30, L.riverDist(x, y)) : 0) + L.landHeight(x, y);

  // ---------- the street network ----------
  const rnd = seeded('whoville-plan');
  const streets = [], plazas = [], stairs = [];
  const NAMES = ['Gumdrop Lane', 'Wobble Way', 'Tinsel Turn', 'Pickle Path', 'Snickerdoodle Lane', 'Hush Lane', 'Twiddle Row', 'Bauble Bend',
    'Crumpet Close', 'Jingle Steps', 'Mitten Mews', 'Noodle Nook', 'Flummox Lane', 'Puddle Row', 'Whistle Walk', 'Bramble Bend', 'Toffee Turn',
    'Muddle Mews', 'Gizmo Lane', 'Tumble Row', 'Frosty Fork', 'Plum Pudding Lane', 'Candlewick Close', 'Hoot Lane', 'Sprocket Street'];
  let nameI = 0;
  const nextName = () => NAMES[nameI++ % NAMES.length];
  const courtName = (n) => n.replace(/ (Lane|Way|Turn|Path|Row|Bend|Steps|Mews|Walk|Fork|Street|Close|Nook)$/, '') + ' Court';
  const addStreet = (s) => { s.id ??= `s${streets.length}`; s.width ??= 7; s.platform ??= 12; streets.push(s); return s; };

  // Corkscrew Way: two-and-a-bit turns, counter-clockwise, from the Hill Gate to the summit.
  const T = 2.15, a0 = Math.PI + 0.04;
  // It wanders in and out as it goes (bulging round knolls, ducking into hollows), so from
  // above it reads as a road finding its way up, not a ring.
  const spiralAt = (t) => {
    const th = a0 + 2 * Math.PI * T * t, r0 = HILL_R1 - 4 - (HILL_R1 - 4 - (HILL_R0 + 2)) * t;
    const w = (9 * Math.sin(th * 2.3 + 1.1) + 4.5 * Math.sin(th * 5.2 + 0.4)) * smooth(0, 0.06, t) * (1 - smooth(0.85, 1, t));
    const r = r0 + w;
    return [r * Math.cos(th), r * Math.sin(th), th, r];
  };
  const spiralPts = [];
  for (let t = 0; t <= 1.0001; t += 0.0012) { const [x, y] = spiralAt(t); spiralPts.push([x, y]); }
  const corkscrew = addStreet({ id: 'corkscrew', name: 'Corkscrew Way', kind: 'avenue', pts: spiralPts, width: 7.5 });
  // Radii of every loop of the spiral at a given bearing (outermost first).
  const spiralRadiiAt = (b) => {
    const out = [], base = ((b - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    for (let k = 0; k < 4; k++) { const t = (base + 2 * Math.PI * k) / (2 * Math.PI * T); if (t <= 1) out.push(spiralAt(t)[3]); }
    return out;
  };

  // The Zig-Zag: switchbacks up the north face from the bridge foot to the summit.
  const zzR = [168, 140, 113, 86, 61, HILL_R0 + 3], zzB = [90, 124, 57, 122, 60, 92];
  const zz = [];
  for (let k = 0; k < zzR.length - 1; k++) {
    const n = 40;
    for (let i = 0; i <= n; i++) {
      if (k > 0 && i === 0) continue;
      const u = i / n, b = (zzB[k] + (zzB[k + 1] - zzB[k]) * u) * DEG, r = zzR[k] + (zzR[k + 1] - zzR[k]) * u;
      zz.push([r * Math.cos(b), r * Math.sin(b)]);
    }
  }
  const zigzag = addStreet({ id: 'zigzag', name: 'The Zig-Zag', kind: 'avenue', pts: chaikin(zz, 2), width: 7 });

  // Hem Lane: along the river side of the hill foot, from the Hill Gate north-east to the bridge
  // (Corkscrew Way sets off the other way, south).
  const hem = [];
  for (let b = 176; b >= 98; b -= 2) { const bb = b * DEG, r = 172 + 5 * Math.sin(bb * 5 + 0.6) - (b < 112 ? (112 - b) * 0.35 : 0); hem.push([r * Math.cos(bb), r * Math.sin(bb)]); }
  hem.unshift([-176, 5]);
  hem.push([3, 166]);
  addStreet({ id: 'hem', name: 'Hem Lane', kind: 'lane', pts: hem, width: 6, platform: 10 });

  // Squares where the Zig-Zag crosses Corkscrew Way, the summit, and the Hill Gate.
  const crossings = intersections(corkscrew.pts, zigzag.pts, 25);
  const SQUARE_NAMES = ['Crossroads Square', 'Lantern Square', 'Tick-Tock Square', 'Pocket Square'];
  crossings.forEach((c, i) => plazas.push({ id: `square${i}`, name: SQUARE_NAMES[i] ?? 'Little Square', x: c[0], y: c[1], r: 15, kind: 'square', market: true }));
  plazas.push({ id: 'summit', name: 'Summit Plaza', x: 0, y: 0, r: HILL_R0 + 2, kind: 'summit', z: SUMMIT_Z });
  plazas.push({ id: 'gate', name: 'Hill Gate', x: -177, y: -2, r: 13, kind: 'square', z: 0 });
  // Bridgefoot: a little square at the south end of the bridge, dug down to the bridge's level,
  // where the Zig-Zag and Hem Lane set off.
  plazas.push({ id: 'bridgefoot', name: 'Bridgefoot', x: bridgeSpec.x, y: bridgeSpec.y0 - 9, r: 9, kind: 'square', z: 0.7 });

  // Contour lanes between the loops of Corkscrew Way, each ending in a court. Most sit midway
  // (reached by long straight stairs); "ledge lanes" sit just above a loop (spiral stair towers).
  const laneBearings = [];
  for (let bd = 146; bd < 146 + 360; bd += 21) laneBearings.push(bd % 360);
  laneBearings.forEach((bd, i) => {
    const b = bd * DEG, radii = spiralRadiiAt(b);
    for (let k = 0; k < radii.length - 1; k++) {
      const rOut = radii[k], rIn = radii[k + 1];
      if (rOut - rIn < 40) continue;
      const ledge = (i + k) % 3 === 1;
      const r = ledge ? rOut - 17 : (rOut + rIn) / 2 + (rnd() - 0.5) * 6;
      const spanD = 24 + rnd() * 16;
      const lanePts = (sg) => {
        const out = [];
        // Keep the same place between the loops as they wander, plus a wobble of its own.
      const f = (r - rIn) / (rOut - rIn);
      for (let s = 0; s <= 1.0001; s += 0.025) {
        const db = spanD * DEG * sg * s, bb = b + db;
        // The same two loops, followed continuously round (even across the spiral's start).
        const tk = (q) => clamp((((b - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) + db + 2 * Math.PI * q) / (2 * Math.PI * T), 0, 1);
        const ro = spiralAt(tk(k))[3], ri = spiralAt(tk(k + 1))[3];
        const o = ri + (ro - ri) * f;
        const rr = (ledge ? Math.min(o, ro - 17) : o) + 2.5 * Math.sin(s * 7 + i);
        out.push([rr * Math.cos(bb), rr * Math.sin(bb)]);
      }
        return out;
      };
      // Curl either way round the hill, keeping well clear of the Zig-Zag.
      const faceOK = (p) => !p.some(([x, y]) => zigzag.pts.some((q) => Math.abs(q[0] - x) < 24 && Math.abs(q[1] - y) < 24 && Math.hypot(q[0] - x, q[1] - y) < 24));
      let pts = lanePts(i % 2 ? 1 : -1);
      if (!faceOK(pts)) pts = lanePts(i % 2 ? -1 : 1);
      if (!faceOK(pts)) continue;
      if (streets.some((o) => o.hillLane && o.pts.some(([x, y]) => pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 19)))) continue;
      const lane = addStreet({ name: nextName(), kind: 'lane', pts, width: 5.5, platform: 10, ledge, hillLane: true });
      // The court at its end keeps clear of Corkscrew Way's shelf (nudged uphill if need be).
      const end = pts.at(-1), er = Math.hypot(end[0], end[1]);
      const clear = Math.min(...corkscrew.pts.filter(([x, y]) => Math.hypot(x, y) > er).map(([x, y]) => Math.hypot(x - end[0], y - end[1])));
      const sh = Math.max(0, 18 - clear), cr = (er - sh) / er;
      plazas.push({ id: `court-${lane.id}`, name: courtName(lane.name), x: end[0] * cr, y: end[1] * cr, r: 9, kind: 'court' });
    }
  });

  // ---------- the Wobble Way terraces (the west face, above the Hill Gate) ----------
  // Planned rather than grown: Wobble Way runs along the contour the whole way from Tinsel Turn to
  // Wobble Court, a through street with a row of houses facing it on either side; Wobble Steps
  // climb to it from Hem Lane; and where the hill rises sheer behind it, Wobble Hollow is carved
  // into the rock: a little yard of houses under an overhang. Nothing else is scattered over the
  // slope (see placeLots), so every door here opens onto a street, a yard or a stair.
  {
    const wob = streets.find((t) => t.name === 'Wobble Way'), tin = streets.find((t) => t.name === 'Tinsel Turn');
    if (wob && tin && Math.hypot(wob.pts[0][0] - tin.pts[0][0], wob.pts[0][1] - tin.pts[0][1]) < 70) {
      // Round the hill on the contour from Tinsel Turn's start to Wobble Way's.
      const [ax, ay] = tin.pts[0], [bx, by] = wob.pts[0];
      const ra = Math.hypot(ax, ay), rb = Math.hypot(bx, by), ba = Math.atan2(ay, ax), bb = ba + norm(Math.atan2(by, bx) - ba), link = [];
      for (let t = 0; t < 1; t += 0.05) { const e = t * t * (3 - 2 * t), r = ra + (rb - ra) * e + 3 * Math.sin(Math.PI * t), b = ba + (bb - ba) * t; link.push([r * Math.cos(b), r * Math.sin(b)]); }
      wob.pts = [...link, ...wob.pts];
      wob.joins = tin.id;
      L.wobble = { street: wob.id, district: (x, y) => { const r = Math.hypot(x, y), b = norm(Math.atan2(y, x) - Math.PI); return r > 104 && r < 166 && b > -0.55 && b < 0.62; } };
      // Wobble Hollow: a pocket in the sheer bank between Wobble Way and Corkscrew Way above.
      L.grotto = { name: 'Wobble Hollow', x0: -126, x1: -113, y0: 19, y1: 43 };
    }
  }

  // The summit and the Hill Gate flatten benches into the hill; other squares and courts sit at
  // the natural level, and the streets ease into them (below).
  for (const p of plazas) {
    if (p.kind === 'summit' || p.id === 'gate' || p.id === 'bridgefoot') benches.push({ x: p.x, y: p.y, z: p.z, r: p.r, fall: p.kind === 'summit' ? 10 : p.id === 'bridgefoot' ? 34 : 24 });
  }
  for (const p of plazas) p.z ??= Math.max(0, hillBase(p.x, p.y));

  // ---------- the lower town ----------
  const SQ = { x: square.pos[0], y: square.pos[1], r: square.radius };
  plazas.push({ id: 'townsquare', name: 'Town Square', x: SQ.x, y: SQ.y, r: SQ.r, kind: 'townsquare', z: 0 });
  const main = [];
  for (let x = -177 - 12; x >= SQ.x + SQ.r - 1; x -= 2) { const u = (x + 189) / (SQ.x + SQ.r + 189); main.push([x, 8 * Math.sin(u * Math.PI * 1.6) * Math.sin(u * Math.PI)]); }
  addStreet({ id: 'main', name: 'Main Street', kind: 'main', pts: main, width: 8, platform: 11 });
  // Crooked streets wander out from the square, branching as they go.
  const okLower = (x, y) => x < -200 && x > -640 && Math.abs(y) < 335 && Math.hypot(x, y) > HILL_R1 + 30;
  const near = (pts, x, y, d) => pts.some((p) => Math.abs(p[0] - x) < d && Math.abs(p[1] - y) < d && Math.hypot(p[0] - x, p[1] - y) < d);
  const lower = [];
  const blocked = (self, x, y, skip = []) => Math.hypot(x - SQ.x, y - SQ.y) < SQ.r - 1 || (!skip.includes('main') && near(main, x, y, 26)) ||
    lower.some((s) => s !== self && !skip.includes(s) && near(s.pts, x, y, 30));
  const wander = (self, x, y, dir, len, seedK, skip) => {
    const r2 = seeded('wander-' + seedK), pts = [[x, y]];
    let curl = (r2() - 0.5) * 0.03;
    for (let s = 0; s < len; s += 3) {
      curl += (r2() - 0.5) * 0.02; curl = clamp(curl, -0.03, 0.03);
      dir += curl * 3;
      const nx = pts.at(-1)[0] + Math.cos(dir) * 3, ny = pts.at(-1)[1] + Math.sin(dir) * 3;
      if (!okLower(nx, ny) || (s > 12 && blocked(self, nx, ny, skip))) break;
      pts.push([nx, ny]);
    }
    return pts;
  };
  [58, 112, 165, 212, 258, 302].forEach((bd, i) => {
    const b = bd * DEG, sx = SQ.x + (SQ.r - 2) * Math.cos(b), sy = SQ.y + (SQ.r - 2) * Math.sin(b);
    const st = { name: nextName(), kind: 'street', width: 6.5, platform: 11, pts: [] };
    st.pts = wander(st, sx, sy, b, 160 + rnd() * 110, 'r' + i, []);
    if (st.pts.length < 10) return;
    lower.push(st); addStreet(st);
    for (const frac of [0.45, 0.8]) {
      if (st.pts.length < 25 || rnd() < 0.3) continue;
      const k = Math.floor(st.pts.length * frac), [px, py] = st.pts[k], [qx, qy] = st.pts[k - 1];
      const dir = Math.atan2(py - qy, px - qx) + (rnd() < 0.5 ? 1 : -1) * (1.0 + rnd() * 0.4);
      const br = { name: nextName(), kind: 'lane', width: 5.5, platform: 10, pts: [] };
      br.pts = wander(br, px, py, dir, 60 + rnd() * 80, 'b' + i + frac, [st]);
      if (br.pts.length < 12) continue;
      lower.push(br); addStreet(br);
      const e = br.pts.at(-1), [fx, fy] = br.pts.at(-2), ux = (e[0] - fx) / 3, uy = (e[1] - fy) / 3;
      plazas.push({ id: `court-${br.id}`, name: courtName(br.name), x: e[0] + ux * 6, y: e[1] + uy * 6, r: 9, kind: 'court', z: 0 });
    }
  });
  // Two streets leave Main Street, north and south.
  [[0.35, 1], [0.6, -1]].forEach(([frac, side], i) => {
    const k = Math.floor(main.length * frac), [px, py] = main[k];
    const st = { name: nextName(), kind: 'street', width: 6.5, platform: 11, pts: [] };
    st.pts = wander(st, px, py + side * 5, side * Math.PI / 2 + (rnd() - 0.5) * 0.4, 110 + rnd() * 80, 'm' + i, ['main']);
    // Past its first stretch it must keep away from Main Street like any other.
    const cut = st.pts.findIndex((p, q) => q > 12 && near(main, p[0], p[1], 22));
    if (cut > 0) st.pts = st.pts.slice(0, cut);
    st.pts.unshift([px, py]);
    if (st.pts.length > 12) { lower.push(st); addStreet(st); }
  });
  // Cross streets: join neighbouring wandering streets where they run near each other, with a
  // gentle bow, so the lower town forms blocks and loops instead of dead-end spokes.
  const outer = lower.filter((s) => s.kind === 'street');
  for (let a = 0; a < outer.length; a++) for (let b = a + 1; b < outer.length; b++) {
    const A = outer[a], B = outer[b];
    let best = null;
    for (let i = 10; i < A.pts.length; i += 3) for (let j = 10; j < B.pts.length; j += 3) {
      const d = Math.hypot(A.pts[i][0] - B.pts[j][0], A.pts[i][1] - B.pts[j][1]);
      const fromSq = Math.hypot(A.pts[i][0] - SQ.x, A.pts[i][1] - SQ.y);
      if (d > 50 && d < 110 && fromSq > 95 && (!best || d < best.d)) best = { d, i, j };
    }
    if (!best) continue;
    const p0 = A.pts[best.i], p1 = B.pts[best.j], mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    const ox = mx - SQ.x, oy = my - SQ.y, ol = Math.hypot(ox, oy), bow = 10 + rnd() * 12;
    const c = [mx + (ox / ol) * bow, my + (oy / ol) * bow], pts = [];
    for (let t = 0; t <= 1.0001; t += 0.04) pts.push([(1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]]);
    const self = { pts };
    if (pts.slice(3, -3).some(([x, y]) => !okLower(x, y) || blocked(self, x, y, [A, B]))) continue;
    const st = { name: nextName(), kind: 'lane', width: 5.5, platform: 10, pts };
    lower.push(st); addStreet(st);
  }
  // Oak Street on the north bank, by the bridge (canon).
  const oak = town.streets.find((s) => s.id === 'oak');
  if (oak) addStreet({ id: 'oak', name: 'Oak Street', kind: 'street', pts: oak.path.map((p) => [p[0], p[1]]), width: 6.5, platform: 10 });

  // Two lanes back to the hill, so the lower town joins up in loops instead of funnelling all of its
  // comings and goings through Main Street: Marmalade Lane from Toffee Court to Corkscrew Way, and
  // Thistle Lane from Bauble Court to Hem Lane. Each bows gently and ends on the street it meets
  // (`meets`: it takes that street's level there).
  for (const [id, name, from, to, bow] of [['marmalade', 'Marmalade Lane', 'Toffee Court', corkscrew, -9], ['thistle', 'Thistle Lane', 'Bauble Court', streets.find((q) => q.id === 'hem'), 12]]) {
    const c = plazas.find((q) => q.name === from); if (!c) continue;
    const e = to.pts.reduce((b, q) => (Math.hypot(q[0] - c.x, q[1] - c.y) < Math.hypot(b[0] - c.x, b[1] - c.y) ? q : b));
    const l = Math.hypot(e[0] - c.x, e[1] - c.y), ux = (e[0] - c.x) / l, uy = (e[1] - c.y) / l, mx = (c.x + e[0]) / 2 - uy * bow * 2, my = (c.y + e[1]) / 2 + ux * bow * 2;
    const p0 = [c.x + ux * (c.r - 2), c.y + uy * (c.r - 2)], pts = [];
    for (let t = 0; t <= 1.0001; t += 0.03) pts.push([(1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * mx + t * t * e[0], (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * my + t * t * e[1]]);
    addStreet({ id, name, kind: 'lane', width: 5.5, platform: 10, pts, meets: to });
  }

  // No street just stops in the snow: an end that meets no other street or square opens into a
  // little court (benches, a snowman and a lit fir: world.js), if there's room for one.
  {
    const segD = (pts, x, y) => { let d = 1e9; for (let i = 1; i < pts.length; i++) { const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1e-6), 0, 1); d = Math.min(d, Math.hypot(x - ax - dx * t, y - ay - dy * t)); } return d; };
    const R = 9;
    for (const st of [...streets]) {
      if (st === corkscrew || st === zigzag || st.hillLane) continue;
      for (const atStart of [true, false]) {
        const P = st.pts, e = atStart ? P[0] : P.at(-1);
        // (the neighbour at least a few metres back, for its heading)
        let q = atStart ? 1 : P.length - 2; while (q > 0 && q < P.length - 1 && Math.hypot(P[q][0] - e[0], P[q][1] - e[1]) < 3) q += atStart ? 1 : -1;
        const ul = Math.hypot(e[0] - P[q][0], e[1] - P[q][1]) || 1, ux = (e[0] - P[q][0]) / ul, uy = (e[1] - P[q][1]) / ul;
        if (streets.some((o) => o !== st && segD(o.pts, e[0], e[1]) < (o.width ?? 7) / 2 + 4)) continue;
        if (plazas.some((p) => Math.hypot(p.x - e[0], p.y - e[1]) < p.r + 4)) continue;
        if (L.inRiver(e[0], e[1]) || L.onBridge(e[0], e[1])) continue;
        // The court just beyond the end (or round it, if that's crowded).
        for (const off of [6, 3, 0]) {
          const cx = e[0] + ux * off, cy = e[1] + uy * off;
          let ok = true;
          for (let k = 0; k < 12 && ok; k++) { const a = (k / 12) * Math.PI * 2; if (L.inRiver(cx + Math.cos(a) * (R + 2), cy + Math.sin(a) * (R + 2))) ok = false; }
          if (ok && streets.some((o) => o !== st && segD(o.pts, cx, cy) < R + (o.width ?? 7) / 2 + 3)) ok = false;
          if (ok && plazas.some((p) => Math.hypot(p.x - cx, p.y - cy) < p.r + R + 3)) ok = false;
          if (!ok) continue;
          plazas.push({ id: `court-${st.id}${atStart ? '-start' : ''}`, name: courtName(st.name), x: cx, y: cy, r: R, kind: 'court', street: st, atStart });
          break;
        }
      }
    }
  }

  // ---------- heights along streets ----------
  // Streets set their own levels and the ground is carved to them. Each follows the lie of the
  // land, but its grade is capped so it stays walkable: Corkscrew Way climbs steadily all the
  // way, the Zig-Zag climbs between the squares it shares with Corkscrew Way, lanes keep close
  // to their contour.
  const smoothArr = (raw, k) => raw.map((_, i) => { let a = 0, n = 0; for (let q = -k; q <= k; q++) { const j = i + q; if (j >= 0 && j < raw.length) { a += raw[j]; n++; } } return a / n; });
  // Cap the change per metre at g (both directions; or only upward, for climbing avenues).
  const gradeLimit = (z, g, up = false) => {
    for (let i = 1; i < z.length; i++) z[i] = up ? clamp(z[i], z[i - 1], z[i - 1] + g) : clamp(z[i], z[i - 1] - g, z[i - 1] + g);
    for (let i = z.length - 2; i >= 0; i--) z[i] = up ? clamp(z[i], z[i + 1] - g, z[i + 1]) : clamp(z[i], z[i + 1] - g, z[i + 1] + g);
    return z;
  };
  for (const s of streets) { s.pts = densify(s.pts, 1); s.len = s.pts.length - 1; s.halfW = s.width / 2; }
  // Corkscrew Way: from the Hill Gate at 0 to the summit, climbing all the way.
  {
    const raw = smoothArr(corkscrew.pts.map(([x, y]) => L.baseHeight(x, y)), 12);
    raw[0] = 0; raw[raw.length - 1] = SUMMIT_Z;
    // Blend the land's lie with an even climb, then cap the grade.
    const n = raw.length - 1;
    corkscrew.z = smoothArr(gradeLimit(raw.map((r, i) => 0.5 * r + 0.5 * SUMMIT_Z * (i / n)), 0.115, true), 6);
    corkscrew.z[0] = 0; corkscrew.z[n] = SUMMIT_Z;
  }
  // The squares where it crosses the Zig-Zag take its level; so does the Zig-Zag there.
  const nearestIdx = (s, x, y) => { let best = 1e9, bi = 0; for (let i = 0; i < s.pts.length; i++) { const d = Math.hypot(s.pts[i][0] - x, s.pts[i][1] - y); if (d < best) { best = d; bi = i; } } return bi; };
  for (const p of plazas.filter((q) => q.id.startsWith('square'))) p.z = corkscrew.z[nearestIdx(corkscrew, p.x, p.y)];
  {
    const anchors = [[0, Math.max(0, L.baseHeight(...zigzag.pts[0]))]];
    for (const p of plazas.filter((q) => q.id.startsWith('square'))) anchors.push([nearestIdx(zigzag, p.x, p.y), p.z]);
    anchors.push([zigzag.len, SUMMIT_Z]);
    anchors.sort((a, b) => a[0] - b[0]);
    // Follow the lie of the land, bent (linearly between anchors) to meet each square level,
    // then cap the grade; repeat so the anchors still hold.
    const pin = (z) => {
      const res = anchors.map(([i, za]) => za - z[i]);
      return z.map((zz, i) => {
        let k = 0; while (k < anchors.length - 2 && anchors[k + 1][0] < i) k++;
        const [i0] = anchors[k], [i1] = anchors[k + 1], t = clamp((i - i0) / Math.max(1, i1 - i0), 0, 1);
        return zz + res[k] + (res[k + 1] - res[k]) * t;
      });
    };
    let zz = pin(smoothArr(zigzag.pts.map(([x, y]) => Math.max(0, L.baseHeight(x, y))), 10));
    for (let pass = 0; pass < 3; pass++) zz = pin(gradeLimit(zz, 0.13));
    zigzag.z = zz;
    zigzag.squareIdx = anchors.slice(1, -1).map((a) => a[0]);
    // Past the last square it would run alongside Corkscrew Way's last loop; it ends there instead.
    const last = Math.max(...zigzag.squareIdx), sq = plazas.find((q) => q.id.startsWith('square') && nearestIdx(zigzag, q.x, q.y) === last);
    const end = Math.min(zigzag.len, last + Math.round(sq.r) + 2);
    zigzag.pts = zigzag.pts.slice(0, end + 1); zigzag.z = zigzag.z.slice(0, end + 1); zigzag.len = end;
    for (let i = 0; i <= end; i++) if (i > last) zigzag.z[i] = sq.z;
  }
  // Corkscrew Way and the Zig-Zag run level across each square they share, easing in and out
  // over 40 m either side (the square is flat; a street climbing through it made a hump).
  for (const av of [corkscrew, zigzag]) for (const p of plazas.filter((q) => q.id.startsWith('square'))) {
    // Measured along the street from where it crosses the square (its other loops are left alone).
    // (The Zig-Zag climbs hard between its squares, so it levels only across the square's middle.)
    const i0 = nearestIdx(av, p.x, p.y), flat = av === zigzag ? p.r - 8 : p.r + 1, z0 = av.z.slice();
    const dzAt = (k) => Math.abs(z0[Math.max(0, Math.min(av.len, i0 + k))] - p.z);
    let run = av === zigzag ? 26 : 14;
    while (av !== zigzag && run < 160 && Math.max(dzAt(flat + run), dzAt(-flat - run)) / run > 0.1) run += 4;
    av.z = z0.map((zz, i) => zz + (p.z - zz) * (1 - smooth(flat, flat + run, Math.abs(i - i0))));
  }
  for (const s of streets) {
    if (s === corkscrew || s === zigzag) continue;
    let z = smoothArr(s.pts.map(([x, y]) => L.baseHeight(x, y)), 8);
    // Start on whatever it leaves from, level (the Hill Gate, a square, or another street).
    z = gradeLimit(z, s.hillLane ? 0.07 : 0.1);
    // (A lane that ends on another street eases to that street's level over its last stretch.)
    if (s.meets) { const e = s.pts.at(-1), zm = s.meets.z[nearestIdx(s.meets, e[0], e[1])] - z.at(-1), run = Math.max(20, Math.abs(zm) / 0.07); z = z.map((q, i) => q + zm * smooth(0, 1, 1 - (s.len - i) / run)); }
    s.z = z;
  }
  // Courts and other plazas sit level with the street that ends in them; streets ease into
  // plazas they pass.
  for (const p of plazas) if (p.kind === 'court') { const st = p.street ?? streets.find((s) => s.id === p.id.slice(6)); if (st) p.z = p.atStart ? st.z[0] : st.z.at(-1); }
  for (const p of plazas) p.z ??= Math.max(0, L.baseHeight(p.x, p.y));
  for (const s of streets) {
    if (s === corkscrew || s === zigzag) continue;
    for (const p of plazas) {
      if (p.kind === 'summit' && s !== zigzag) continue;
      if (!s.pts.some(([x, y]) => Math.hypot(x - p.x, y - p.y) < p.r + s.halfW)) continue;   // only plazas it reaches
      // Ease in over a run long enough to keep the grade gentle.
      let dzMax = 0;
      s.pts.forEach(([x, y], i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < p.r + 60) dzMax = Math.max(dzMax, Math.abs(s.z[i] - p.z) - Math.max(0, d - p.r) * 0.1); });
      const run = Math.max(26, dzMax / 0.1);
      s.z = s.z.map((zz, i) => { const d = Math.hypot(s.pts[i][0] - p.x, s.pts[i][1] - p.y); return d > p.r + run ? zz : zz + (p.z - zz) * (1 - smooth(p.r, p.r + run, d)); });
    }
  }

  // ---------- stairs ----------
  // Long straight stairs climb between the loops of Corkscrew Way and up to the lanes; spiral
  // towers drop from ledge lanes to the loop below. Straight stairs are carved into the hillside.
  const STEP_SLOPE = 0.66;
  const nearestOn = (s, x, y) => { let best = 1e9, bi = 0; for (let i = 0; i < s.pts.length; i++) { const d = Math.hypot(s.pts[i][0] - x, s.pts[i][1] - y); if (d < best) { best = d; bi = i; } } return { d: best, i: bi, x: s.pts[bi][0], y: s.pts[bi][1], z: s.z[bi], s }; };
  const addStraight = (lo, hi, name, landing = 25, opts = {}) => {
    const dx = hi.x - lo.x, dy = hi.y - lo.y, l2 = Math.hypot(dx, dy), ux = dx / l2, uy = dy / l2;
    const p0 = [lo.x + ux * (lo.s.halfW - 0.3), lo.y + uy * (lo.s.halfW - 0.3)], p1 = [hi.x - ux * (hi.s.halfW - 0.3), hi.y - uy * (hi.s.halfW - 0.3)];
    const h = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), rise = hi.z - lo.z;
    if (rise < 4 || rise / h > STEP_SLOPE) return null;
    // Long flights snake up the hill in lazy S-bends (straight where they meet the streets); if a
    // bendy one won't fit, it goes straight.
    for (const wavy of h > 42 && !opts.straight ? [true, false] : [false]) {
      const st = tryFlight(lo, hi, p0, p1, h, rise, name, landing, opts, wavy);
      if (st) return st;
    }
    return null;
  };
  const tryFlight = (lo, hi, p0, p1, h, rise, name, landing, { endMargin = 12, angMax = 0.8 }, wavy) => {
    const ux = (p1[0] - p0[0]) / h, uy = (p1[1] - p0[1]) / h;
    const waves = Math.max(1, Math.round(h / 26)), amp = Math.min(4.5, h * 0.08);
    const flat = [], N0 = Math.ceil(h / 0.25);
    for (let i = 0; i <= N0; i++) {
      const t = i / N0, o = wavy ? amp * Math.sin(Math.PI * t) ** 1.5 * Math.sin(2 * Math.PI * waves * t) : 0;
      flat.push([p0[0] + (p1[0] - p0[0]) * t - uy * o, p0[1] + (p1[1] - p0[1]) * t + ux * o]);
    }
    // Steps every half metre along the path, climbing evenly.
    const cum = [0]; for (let i = 1; i < flat.length; i++) cum.push(cum[i - 1] + Math.hypot(flat[i][0] - flat[i - 1][0], flat[i][1] - flat[i - 1][1]));
    const total = cum.at(-1), pts = [], n = Math.ceil(total / 0.5);
    for (let i = 0, k = 0; i <= n; i++) {
      const d = (i / n) * total; while (k < flat.length - 2 && cum[k + 1] < d) k++;
      const f = (d - cum[k]) / (cum[k + 1] - cum[k] || 1);
      pts.push([flat[k][0] + (flat[k + 1][0] - flat[k][0]) * f, flat[k][1] + (flat[k + 1][1] - flat[k][1]) * f, lo.z + rise * (i / n)]);
    }
    // Keep well apart from other stairs: no shared landings, and never crossing one on the way.
    if (stairs.some((o) => [o.pts[0], o.pts.at(-1)].some((e) => [pts[0], pts[n]].some((q) => Math.hypot(q[0] - e[0], q[1] - e[1]) < landing)))) return null;
    // Crossing another stair is allowed (and fun) only as a clean leap over it: a real angle,
    // well clear of both stairs' ends, with headroom of 3.4 m or more where they cross.
    for (const o of stairs) {
      let best = null;
      o.pts.forEach((e, k) => { if (Math.abs(e[0] - pts[0][0]) > 200) return; pts.forEach((q, j) => { if (Math.abs(q[0] - e[0]) > 6 || Math.abs(q[1] - e[1]) > 6) return; const d = Math.hypot(q[0] - e[0], q[1] - e[1]); if (d < 6 && (!best || d < best.d)) best = { d, j, k, dz: Math.abs(q[2] - e[2]) }; }); });
      if (!best) continue;
      if (o.kind !== 'straight') return null;
      const m = o.pts.length - 1, ang = Math.abs(Math.cos(Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) - Math.atan2(o.pts[m][1] - o.pts[0][1], o.pts[m][0] - o.pts[0][0])));
      if (best.dz < 3.4 || ang > angMax || best.j < endMargin || best.j > n - endMargin || best.k < endMargin || best.k > m - endMargin) return null;
    }
    // Never cut across another street, square or court on the way.
    const mid = pts.filter((_, i) => i > 16 && i < n - 16);
    // Nor come anywhere near a street it doesn't serve (a stair's cutting would block the road).
    if (streets.some((o) => o !== lo.s && o !== hi.s && o.pts.some(([x, y]) => pts.some((q) => Math.abs(q[0] - x) < o.halfW + 2.5 && Math.abs(q[1] - y) < o.halfW + 2.5 && Math.hypot(q[0] - x, q[1] - y) < o.halfW + 2.5)))) return null;
    if (streets.some((o) => o.pts.some(([x, y]) => mid.some((q) => Math.abs(q[0] - x) < o.halfW + 3 && Math.abs(q[1] - y) < o.halfW + 3 && Math.hypot(q[0] - x, q[1] - y) < o.halfW + 3)))) return null;
    if (plazas.some((pl) => mid.some((q) => Math.hypot(q[0] - pl.x, q[1] - pl.y) < pl.r + 4))) return null;
    const st = { kind: 'straight', pts: pts.reverse(), w: 2.8, name, hiName: hi.s.name, loName: lo.s.name, zTop: hi.z, zBot: lo.z, wavy };
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    st.box0 = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    stairs.push(st); return st;
  };
  // The loop of Corkscrew Way just outward (downhill) of a point, along its bearing.
  const loopBelow = (x, y) => {
    const r0 = Math.hypot(x, y), b = Math.atan2(y, x);
    let best = null;
    for (let i = 0; i < corkscrew.pts.length; i++) {
      const p = corkscrew.pts[i], r1 = Math.hypot(p[0], p[1]);
      if (r1 <= r0 + 8 || angDist(Math.atan2(p[1], p[0]), b) > 0.05) continue;
      if (!best || r1 - r0 < best.gap) best = { gap: r1 - r0, x: p[0], y: p[1], z: corkscrew.z[i], s: corkscrew };
    }
    return best;
  };
  // Between loops of Corkscrew Way, at a few bearings away from the lanes and the Zig-Zag.
  // Scan round the hill; on each pair of loops, a stair wherever one fits, at least 45° apart.
  const lastAt = [];
  const bearings = [];
  for (let bd = 150; bd < 150 + 360; bd += 4) bearings.push(bd);
  for (const bd of bearings) {
    const b = bd * DEG, radii = spiralRadiiAt(b);
    for (let k = 0; k < radii.length - 1; k++) {
      if ((lastAt[k] ?? []).some((u) => angDist(u * DEG, b) < 45 * DEG)) continue;
      // Straight up the slope where it's gentle enough, else slanting across it.
      const lo = nearestOn(corkscrew, radii[k] * Math.cos(b), radii[k] * Math.sin(b));
      for (const dd of [0, 10, -10, 20, -20, 30, -30]) {
        const bb = b + dd * DEG, hi = nearestOn(corkscrew, radii[k + 1] * Math.cos(bb), radii[k + 1] * Math.sin(bb));
        if (hi.d < 6 && lo.d < 6 && addStraight(lo, hi, 'Corkscrew Way')) { (lastAt[k] ??= []).push(bd); break; }
      }
    }
  }
  // Each hill lane: a stair (or a spiral tower, for ledge lanes) from its start down to the loop below.
  for (const s of streets.filter((t) => t.hillLane)) {
    const a = s.pts[0], top = { x: a[0], y: a[1], z: s.z[0], s };
    const below = loopBelow(a[0], a[1]);
    if (!below) continue;
    if (s.ledge && below.gap < 26) {
      const ux = (top.x - below.x) / below.gap, uy = (top.y - below.y) / below.gap;
      const cx = below.x + ux * (corkscrew.halfW + 2.6), cy = below.y + uy * (corkscrew.halfW + 2.6);
      const tw = spiralTower(cx, cy, Math.atan2(uy, ux), below.z, top.z, rnd);
      Object.assign(tw, { hiName: s.name, loName: corkscrew.name });
      stairs.push(tw);
    } else {
      const rb = Math.hypot(below.x, below.y), b0 = Math.atan2(below.y, below.x);
      for (const dd of [0, 10, -10, 20, -20, 30, -30, 40, -40, 50, -50]) {
        const lo = nearestOn(corkscrew, rb * Math.cos(b0 + dd * DEG), rb * Math.sin(b0 + dd * DEG));
        if (lo.d < 8 && addStraight(lo, top, s.name)) break;
      }
    }
  }

  // Wobble Steps: from Hem Lane up to Wobble Way, straight up the slope.
  if (L.wobble) {
    // (and a stair down from its southern bend to Corkscrew Way, where Tinsel Turn's used to be)
    const wb = streets.find((t) => t.id === L.wobble.street);
    for (let i = 8; i < 50 && !L.wobble.down; i += 3) {
      const [x, y] = wb.pts[i], below = loopBelow(x, y);
      if (!below) continue;
      const top = { x, y, z: wb.z[i], s: wb }, rb = Math.hypot(below.x, below.y), b0 = Math.atan2(below.y, below.x);
      for (const dd of [0, 8, -8, 16, -16]) {
        const lo = nearestOn(corkscrew, rb * Math.cos(b0 + dd * DEG), rb * Math.sin(b0 + dd * DEG));
        if (lo.d < 8 && (L.wobble.down = addStraight(lo, top, wb.name, 14))) break;
      }
    }
    const wob = L.streetById?.[L.wobble.street] ?? streets.find((t) => t.id === L.wobble.street), hem = streets.find((t) => t.id === 'hem');
    for (const yy of [12, 6, 18, 0, 24]) {
      const hi = nearestOn(wob, -138, yy), lo = nearestOn(hem, -171, yy);
      const st = addStraight(lo, hi, 'Wobble Steps', 12);
      if (st) { st.name = 'Wobble Steps'; L.wobble.steps = st; break; }
    }
  }
  if (!stairs.some((q) => q.kind === 'straight' && q.pts.some((p, i) => stairs.some((o) => o !== q && o.kind === 'straight' && o.pts.some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) < 2 && Math.abs(e[2] - p[2]) > 3.4)))))   // An over-and-under: a Corkscrew Way stair that leaps over a lane's stair on an arch. Search
  // for loop-to-loop flights whose line crosses a lane stair, and keep the first one the rules
  // accept (headroom, angle, clear of both stairs' ends).
{
    const seg = (a, b, c, d) => { const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]); if (Math.abs(den) < 1e-9) return false; const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den; return t > 0.2 && t < 0.8 && u > 0.12 && u < 0.85; };
    let done = false;
    for (const ls of stairs.filter((q) => q.kind === 'straight')) {
      if (done) break;
      const A = ls.pts[0], Bp = ls.pts.at(-1), mb = Math.atan2((A[1] + Bp[1]) / 2, (A[0] + Bp[0]) / 2), mr = Math.hypot((A[0] + Bp[0]) / 2, (A[1] + Bp[1]) / 2);
      const near = corkscrew.pts.map((p, i) => i).filter((i) => i % 2 === 0 && angDist(Math.atan2(corkscrew.pts[i][1], corkscrew.pts[i][0]), mb) < 1.1);
      const outer = near.filter((i) => Math.hypot(...corkscrew.pts[i]) > mr + 5), inner = near.filter((i) => Math.hypot(...corkscrew.pts[i]) < mr - 5);
      for (const io of outer) { if (done) break; for (const ii of inner) {
        const lo = { x: corkscrew.pts[io][0], y: corkscrew.pts[io][1], z: corkscrew.z[io], s: corkscrew }, hi = { x: corkscrew.pts[ii][0], y: corkscrew.pts[ii][1], z: corkscrew.z[ii], s: corkscrew };
        if (hi.z - lo.z < 15 || hi.z - lo.z > 45 || Math.hypot(hi.x - lo.x, hi.y - lo.y) > 90 || !seg([lo.x, lo.y], [hi.x, hi.y], A, Bp)) continue;
        const st = addStraight(lo, hi, 'Corkscrew Way', 12, { endMargin: 8, angMax: 0.87, straight: true });
        if (st) { st.flyover = true; done = true; break; }
      } }
    }
  }
  // ---------- terrain: carve shelves, plazas and stairs into the ground ----------
  // A 1 m grid over the whole town. Each cell takes the level of the nearest street (or plaza,
  // or stair) out to that street's shelf width, then blends back to the natural ground over a
  // bank. Between two shelves at different levels the blend is short: a steep bank or wall.
  const G = { x0: -660, y0: -360, x1: 270, y1: 360, s: 1 };
  G.nx = Math.round((G.x1 - G.x0) / G.s) + 1; G.ny = Math.round((G.y1 - G.y0) / G.s) + 1;
  const N = G.nx * G.ny;
  const H = new Float32Array(N), base = new Float32Array(N), type = new Uint8Array(N);
  const s1 = new Float32Array(N).fill(1e9), z1 = new Float32Array(N), w1 = new Float32Array(N), id1 = new Int32Array(N).fill(-1);
  const s2 = new Float32Array(N).fill(1e9), z2 = new Float32Array(N);
  for (let j = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++) base[j * G.nx + i] = L.baseHeight(G.x0 + i * G.s, G.y0 + j * G.s);
  const offer = (cx, cy, reach, id, scoreOf, zOf, plat) => {
    const i0 = Math.max(0, Math.floor((cx - reach - G.x0) / G.s)), i1 = Math.min(G.nx - 1, Math.ceil((cx + reach - G.x0) / G.s));
    const j0 = Math.max(0, Math.floor((cy - reach - G.y0) / G.s)), j1 = Math.min(G.ny - 1, Math.ceil((cy + reach - G.y0) / G.s));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = G.x0 + i * G.s, y = G.y0 + j * G.s, d = Math.hypot(x - cx, y - cy);
      if (d > reach) continue;
      const k = j * G.nx + i, sc = scoreOf(d), pl = typeof plat === 'function' ? plat(x, y) : plat;
      if (id1[k] === id) { if (sc < s1[k]) { s1[k] = sc; z1[k] = zOf; w1[k] = pl; } continue; }
      if (sc < s1[k]) { if (id1[k] !== -1) { s2[k] = s1[k]; z2[k] = z1[k]; } s1[k] = sc; z1[k] = zOf; w1[k] = pl; id1[k] = id; }
      else if (sc < s2[k]) { s2[k] = sc; z2[k] = zOf; }
    }
  };
  const BANK = 6, HILL_UP = 9, HILL_DOWN = 1.6;
  // Which side of each street point is uphill (+1 left, -1 right, 0 for level ground).
  for (const s of streets) {
    s.nrm = []; s.upSide = [];
    for (let i = 0; i < s.pts.length; i++) {
      const a = s.pts[Math.max(0, i - 1)], b = s.pts[Math.min(s.len, i + 1)], tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / tl, ny = (b[0] - a[0]) / tl;
      s.nrm.push([nx, ny]);
      const dz = L.baseHeight(s.pts[i][0] + nx * 10, s.pts[i][1] + ny * 10) - L.baseHeight(s.pts[i][0] - nx * 10, s.pts[i][1] - ny * 10);
      s.upSide.push(Math.abs(dz) > 2.5 ? Math.sign(dz) : 0);
    }
    // Smooth out flip-flops: a side keeps its call over short runs.
    for (let i = 1; i < s.upSide.length - 1; i++) if (s.upSide[i] !== s.upSide[i - 1] && s.upSide[i - 1] === s.upSide[i + 1]) s.upSide[i] = s.upSide[i - 1];
    // The uphill shelf comes and goes: deep for a row of houses at street level in places,
    // elsewhere just a verge with houses perched on the bank above (no endless walls).
    const ph = (s.id.length * 1.7) % 6.28;
    s.upW = s.pts.map((_, i) => { const v = Math.sin(i * 0.045 + ph) + 0.6 * Math.sin(i * 0.11 + ph * 2); return v > 0.35 ? HILL_UP : v > 0 ? 2.5 + (HILL_UP - 2.5) * (v / 0.35) : 2.5; });
  }
  streets.forEach((s, si) => {
    for (let i = 0; i < s.pts.length; i++) {
      const [x, y] = s.pts[i], up = s.upSide[i];
      if (!up) { offer(x, y, s.halfW + s.platform + BANK, si, (d) => d - s.halfW, s.z[i], s.platform); continue; }
      // On a hillside: a deep shelf on the uphill side for a row of houses, and only a narrow
      // verge on the downhill side, where houses stand on tall foundations as the slope drops.
      const [nx, ny] = s.nrm[i], upW = s.upW[i];
      offer(x, y, s.halfW + upW + BANK, si, (d) => d - s.halfW, s.z[i], (qx, qy) => ((qx - x) * nx + (qy - y) * ny) * up > 0 ? upW : HILL_DOWN);
    }
  });
  plazas.forEach((p, pi) => {
    p.z ??= L.baseHeight(p.x, p.y);
    for (let rr = 0; rr <= p.r; rr += 1.5) {
      const n = Math.max(1, Math.ceil((2 * Math.PI * rr) / 1.5));
      const plat = p.market ? 13 : 7;   // market squares get a wide shelf for their ring of shops
      for (let q = 0; q < n; q++) { const a = (q / n) * Math.PI * 2; offer(p.x + rr * Math.cos(a), p.y + rr * Math.sin(a), plat + 1 + BANK, 10000 + pi, (d) => d - 4, p.z, plat); }
    }
  });
  // Wobble Hollow: a flat-floored pocket dug back into the bank at Wobble Way's level.
  if (L.grotto) {
    const g = L.grotto, wob = streets.find((t) => t.id === L.wobble.street);
    g.z = nearestOn(wob, (g.x0 + g.x1) / 2 - 14, (g.y0 + g.y1) / 2).z;
    for (let y = g.y0; y <= g.y1; y += 1) for (let x = g.x0 - 10; x <= g.x1; x += 1) offer(x, y, 1.2 + 2.5, 30000, (d) => d, g.z, 1.2);
  }
  // Where one stair leaps over another, its steps there fly (a deck on a little stone arch)
  // instead of being carved into the ground.
  const straights = stairs.filter((st) => st.kind === 'straight');
  for (const st of straights) {
    st.fly = st.pts.map(([x, y, z]) => straights.some((o) => o !== st && x > o.box0[0] - 6 && x < o.box0[2] + 6 && y > o.box0[1] - 6 && y < o.box0[3] + 6 &&
      o.pts.some((e) => e[2] < z - 2.5 && Math.hypot(e[0] - x, e[1] - y) < o.w / 2 + st.w / 2 + 2.2)));
    // Pad the flying stretch by a step either side.
    st.fly = st.fly.map((f, i) => f || st.fly[i - 1] || st.fly[i + 1] || st.fly[i - 2] || st.fly[i + 2]);
  }
  straights.forEach((st, ti) => {
    for (let i = 0; i < st.pts.length; i++) if (!st.fly[i]) offer(st.pts[i][0], st.pts[i][1], st.w / 2 + 0.8, 20000 + ti, (d) => d - 50, st.pts[i][2], 0);
  });
  for (let k = 0; k < N; k++) {
    const b = base[k];
    if (id1[k] === -1) { H[k] = b; continue; }
    const x = G.x0 + (k % G.nx) * G.s, y = G.y0 + Math.floor(k / G.nx) * G.s;
    if (L.riverDist(x, y) < riverSpec.half + 4) { H[k] = b; continue; }
    let zp = z1[k];
    // Soft boundary between two shelves: a steep 2 m bank centred on the dividing line.
    if (id1[k] < 20000 && s2[k] < 1e8 && s2[k] - s1[k] < 2) zp = z1[k] + (z2[k] - z1[k]) * 0.5 * (1 - (s2[k] - s1[k]) / 2);
    const sc = s1[k], plat = w1[k];
    if (sc <= plat) H[k] = zp;
    else if (sc <= plat + BANK) H[k] = zp + (b - zp) * smooth(plat, plat + BANK, sc);
    else H[k] = b;
    // A street's downhill side never rises into a ridge above the street.
    if (plat === HILL_DOWN && sc > plat && sc <= plat + BANK) H[k] = Math.min(H[k], zp + 0.15);
    const id = id1[k];
    type[k] = id >= 20000 ? 3 : id >= 10000 ? (sc <= 0 ? 2 : 0) : sc <= 0 ? 1 : 0;
  }
  // Steepness (rise per metre) for shading walls and banks.
  const slope = new Float32Array(N);
  for (let j = 1; j < G.ny - 1; j++) for (let i = 1; i < G.nx - 1; i++) {
    const k = j * G.nx + i;
    slope[k] = Math.hypot(H[k + 1] - H[k - 1], H[k + G.nx] - H[k - G.nx]) / (2 * G.s);
  }
  const sample = (arr, x, y) => {
    const fx = (x - G.x0) / G.s, fy = (y - G.y0) / G.s;
    if (!(fx >= 0 && fy >= 0 && fx < G.nx - 1 && fy < G.ny - 1)) return null;
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * G.nx + i;
    return (arr[k] * (1 - u) + arr[k + 1] * u) * (1 - v) + (arr[k + G.nx] * (1 - u) + arr[k + G.nx + 1] * u) * v;
  };
  const cellType = (x, y) => { const i = Math.round((x - G.x0) / G.s), j = Math.round((y - G.y0) / G.s); return i < 0 || j < 0 || i >= G.nx || j >= G.ny ? 0 : type[j * G.nx + i]; };
  // How far the ground was cut or built up from its natural lie (m): retaining walls are where
  // it's steep AND carved; steep natural ground stays a snowy slope.
  const cut = new Float32Array(N);
  for (let k = 0; k < N; k++) cut[k] = Math.abs(H[k] - base[k]);
  L.grid = { ...G, H, slope, type, cut, base };
  L.cutAt = (x, y) => sample(cut, x, y) ?? 0;
  // Heights use the same two triangles per cell as the rendered hill mesh (split along the
  // diagonal from (i+1, j) to (i, j+1), or the other one where G.flip says so: see alignWalls), so what you stand on is exactly what you see; on a
  // wall that drops many metres inside one cell, bilinear blending would disagree by metres.
  let flip = null;
  const sampleTri = (x, y) => {
    const fx = (x - G.x0) / G.s, fy = (y - G.y0) / G.s;
    if (!(fx >= 0 && fy >= 0 && fx < G.nx - 1 && fy < G.ny - 1)) return null;
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * G.nx + i;
    const h00 = H[k], h10 = H[k + 1], h01 = H[k + G.nx], h11 = H[k + G.nx + 1];
    if (flip?.[k]) return u >= v ? h00 + (h10 - h00) * u + (h11 - h10) * v : h00 + (h01 - h00) * v + (h11 - h01) * u;
    return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  };
  L.terrainHeight = (x, y) => sampleTri(x, y) ?? L.landHeight(x, y);
  // A wall running along a cell's diagonal is a clean edge; one running across it came out as a saw,
  // a tooth to every cell, at its top and its foot. So steep cells are split along whichever diagonal
  // is nearer level: the way the wall runs. (Done last, once the town is laid out: the houses and
  // stairs were placed by the heights as they were, and are best left where they are.)
  L.alignWalls = () => {
    flip = L.grid.flip = new Uint8Array(G.nx * G.ny);
    for (let j = 0; j < G.ny - 1; j++) for (let i = 0; i < G.nx - 1; i++) {
      const k = j * G.nx + i, a = H[k], b = H[k + 1], c = H[k + G.nx], e = H[k + G.nx + 1];
      if (Math.max(a, b, c, e) - Math.min(a, b, c, e) > 0.8 && Math.abs(a - e) < Math.abs(b - c) - 0.05) flip[k] = 1;
    }
  };
  L.slopeAt = (x, y) => sample(slope, x, y) ?? 0;
  L.cellType = cellType;
  L.streets = streets; L.plazas = plazas;
  L.streetById = Object.fromEntries(streets.map((s) => [s.id, s]));

  // ---------- spatial index of street centre lines ----------
  const CELL = 8, hash = new Map();
  const cellKey = (a, b) => (a + 4096) * 8192 + b + 4096, key = (x, y) => cellKey(Math.floor(x / CELL), Math.floor(y / CELL));   // (numbers: this is looked up millions of times)
  streets.forEach((s, si) => s.pts.forEach((p, i) => { const k = key(p[0], p[1]); if (!hash.has(k)) hash.set(k, []); hash.get(k).push([si, i]); }));
  // Nearest street sample within `maxD`: { s, i, d } or null.
  L.nearestStreet = (x, y, maxD = 20) => {
    let best = null;
    const r = Math.ceil(maxD / CELL), cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      const list = hash.get(cellKey(cx + a, cy + b)); if (!list) continue;
      for (const [si, i] of list) {
        const p = streets[si].pts[i], d = Math.hypot(p[0] - x, p[1] - y);
        if (d < maxD && (!best || d < best.d)) best = { s: streets[si], i, d };
      }
    }
    return best;
  };
  L.plazaAt = (x, y, pad = 0) => plazas.find((p) => Math.abs(x - p.x) < p.r + pad && Math.abs(y - p.y) < p.r + pad && Math.hypot(x - p.x, y - p.y) < p.r + pad) ?? null;

  // ---------- stairs: lookups; spiral towers are separate walkable surfaces ----------
  for (const st of stairs) {
    const xs = st.pts.map((p) => p[0]), ys = st.pts.map((p) => p[1]);
    st.box = [Math.min(...xs) - st.w, Math.min(...ys) - st.w, Math.max(...xs) + st.w, Math.max(...ys) + st.w];
  }
  const towers = stairs.filter((s) => s.kind === 'spiral');
  for (const st of stairs) {
    if (!st.fly?.some(Boolean)) continue;
    const i0 = st.fly.indexOf(true), i1 = st.fly.lastIndexOf(true), P = st.pts.slice(Math.max(0, i0 - 1), i1 + 2);
    const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
    towers.push({ pts: P, w: st.w, box: [Math.min(...xs) - st.w, Math.min(...ys) - st.w, Math.max(...xs) + st.w, Math.max(...ys) + st.w], deck: true });
  }
  function towerHeights(x, y, cb) {
    for (const st of towers) {
      const [x0, y0, x1, y1] = st.box;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const P = st.pts, hw = st.w / 2;
      for (let j = 1; j < P.length; j++) {
        const ax = P[j - 1][0], ay = P[j - 1][1], bx = P[j][0], by = P[j][1];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < hw) cb(P[j - 1][2] + (P[j][2] - P[j - 1][2]) * t);
      }
    }
  }
  L.stairPaths = stairs;
  L.onStair = (x, y) => {
    if (cellType(x, y) === 3) return true;
    let hit = false; towerHeights(x, y, () => { hit = true; }); return hit;
  };
  L.nearStair = (x, y, d) => stairs.some((st) => x > st.box[0] - d && x < st.box[2] + d && y > st.box[1] - d && y < st.box[3] + d
    && st.pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < d + st.w / 2));

  // ---------- summit balcony ----------
  const balc = { a: (town.plan?.balcony_deg ?? -122) * DEG, r0: L.summit.r - 2, r1: L.summit.r + 10, half: 3, z: SUMMIT_Z };
  L.balcony = balc;
  const balcLocal = (x, y) => [x * Math.cos(balc.a) + y * Math.sin(balc.a), -x * Math.sin(balc.a) + y * Math.cos(balc.a)];
  L.onBalcony = (x, y) => { const [u, v] = balcLocal(x, y); return u > balc.r0 && u < balc.r1 && Math.abs(v) < balc.half; };
  L.underBalcony = (x, y, pad) => { const [u, v] = balcLocal(x, y); return u > balc.r0 - pad && u < balc.r1 + pad && Math.abs(v) < balc.half + pad; };

  // ---------- solids: boxes you stand on and can't walk through (stoops, door steps, props) ----------
  // Each is an oriented box: centre (x, y), `facing` (its local u axis), half-sizes hu (along
  // facing) and hv (across), top and low (its bottom, usually below the ground). Standing in one's
  // footprint you're on its top (or, below its bottom, under it); nothing in between.
  const SCELL = 4, sHash = new Map();
  L.solids = [];
  L.addSolid = (b) => {
    b.c = Math.cos(b.facing ?? 0); b.s = Math.sin(b.facing ?? 0); b.low ??= -1e9; b.r = Math.hypot(b.hu, b.hv);
    L.solids.push(b);
    for (let i = Math.floor((b.x - b.r) / SCELL); i <= Math.floor((b.x + b.r) / SCELL); i++)
      for (let j = Math.floor((b.y - b.r) / SCELL); j <= Math.floor((b.y + b.r) / SCELL); j++) {
        const k = cellKey(i, j); if (!sHash.has(k)) sHash.set(k, []); sHash.get(k).push(b);
      }
    return b;
  };
  L.solidsAt = (x, y, pad = 0) => {
    const list = sHash.get(cellKey(Math.floor(x / SCELL), Math.floor(y / SCELL)));
    if (!list) return null;
    let out = null;
    for (const b of list) {
      const dx = x - b.x, dy = y - b.y;
      const p = Math.min(pad, b.sweep ?? pad);
      if (Math.abs(dx * b.c + dy * b.s) < b.hu + p && Math.abs(-dx * b.s + dy * b.c) < b.hv + p) (out ??= []).push(b);
    }
    return out;
  };

  // ---------- walkable surfaces ----------
  // The ground underfoot: the terrain, but never below the bank's own curve beside the river. The
  // terrain is a mesh of triangles, and the ones straddling the river's edge slope down from the
  // bank to the riverbed under the ice, a ditch up to ~1.6 m deep just outside the ice that he
  // dropped into (and out of sight under the snow) stepping off it.
  const land = (x, y) => {
    const h = L.terrainHeight(x, y);
    if (Math.abs(Math.hypot(x, y) - riverSpec.r) > riverSpec.half + 5.1) return h;   // (nowhere near the river: it's an arc of a circle)
    const d = L.riverDist(x, y);
    return d >= riverSpec.half && d < riverSpec.half + 5 ? Math.max(h, L.bankZ(d)) : h;
  };
  const bridgeZ = (y) => 0.6 + 1.6 * Math.sin(Math.PI * (y - bridgeSpec.y0) / (bridgeSpec.y1 - bridgeSpec.y0));
  L.surfaces = (x, y) => {
    const out = [land(x, y)];
    towerHeights(x, y, (z) => out.push(z));
    if (L.onBalcony(x, y)) out.push(balc.z);
    if (L.onIce(x, y)) out.push(L.ICE_Z);
    if (L.onBridge(x, y)) out.push(bridgeZ(y));
    const sb = L.solidsAt(x, y);
    // (A wall, a fence, a post: nothing to stand on, from its foot to well over its top.)
    if (sb) { let o = out; for (const b of sb) { if (b.wall) o = o.filter((h) => h >= b.top + 0.6); else { o = o.filter((h) => h >= b.top - 0.01 || h < b.low); o.push(b.top); } } return o; }
    return out;
  };
  // The ground and the fixed walkways only (no solids): what the snow blanket lies on.
  L.groundSurface = (x, y) => {
    let best = land(x, y);
    towerHeights(x, y, (z) => { if (z > best) best = z; });
    if (L.onBalcony(x, y)) best = Math.max(best, balc.z);
    if (L.onBridge(x, y)) best = Math.max(best, bridgeZ(y));
    else if (L.onIce(x, y)) best = Math.max(best, L.ICE_Z);
    return best;
  };
  L.topSurface = (x, y) => {
    let best = land(x, y);
    towerHeights(x, y, (z) => { if (z > best) best = z; });
    if (L.onBalcony(x, y)) best = Math.max(best, balc.z);
    if (L.onBridge(x, y)) best = Math.max(best, bridgeZ(y));
    else if (L.onIce(x, y)) best = Math.max(best, L.ICE_Z);
    const sb = L.solidsAt(x, y);
    if (sb) for (const b of sb) if (!b.wall && !b.overhead) best = Math.max(best, b.top);   // (a rock roof overhead: the floor under it)
    return best;
  };
  // How deep the snow lies (m): packed on streets, plazas and stairs, thin on decks and walls,
  // none on the ice, deep powder everywhere else.
  L.snowDepthAt = (x, y) => {
    if (Math.hypot(x - lair.x, y - lair.y) < lair.R + 0.4) return 0;   // indoors (and under the lair's walls)
    { const b = L.skiRun.bump(x, y); if (b > 0) { const t = Math.min(1, b / 0.6), k = t * t * (3 - 2 * t); return 0.4 - 0.3 * k; } }   // the ski jump: packed hard (its shape crisp), easing out into the powder
    if (L.onBridge(x, y)) return 0.07;
    if (L.inRiver(x, y)) return 0;
    if (L.solidsAt(x, y, 0.6)?.some((b) => !b.wall)) return 0.07;   // swept steps and a cleared path round them
    const t = cellType(x, y);
    if (t === 1) return 0.2;    // streets: trampled snow you sink into a little
    if (t === 2) return 0.2;
    if (t === 3) return 0.07;
    let tw = false; towerHeights(x, y, () => { tw = true; }); if (tw) return 0.07;
    if (L.slopeAt(x, y) > 1.3) return 0.12;
    { const p = L.skiRun.powder(x, y); if (p > 0) return 0.4 + (L.skiRun.DEEP - 0.4) * p; }   // Crumpit's south face
    return 0.4;
  };

  // ---------- the Crumpit trail ----------
  const trail = cave.trail.map((p) => [p[0], p[1]]);
  L.nearTrail = (x, y, d) => {
    for (let i = 1; i < trail.length; i++) {
      const [ax, ay] = trail[i - 1], [bx, by] = trail[i], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < d) return true;
    }
    return false;
  };

  // ---------- building lots ----------
  placeLots(L);
  const cl = landmarks.cindy_lou?.pos;
  if (cl) L.cindyLou = L.houses.reduce((a, b) => (Math.hypot(a.x - cl[0], a.y - cl[1]) < Math.hypot(b.x - cl[0], b.y - cl[1]) ? a : b));
  L.alignWalls();
  return L;
}

// A spiral stair tower: steps corkscrew round a column at (cx, cy) from zBot to zTop, then a
// short bridge leads off toward `face` (the upper street).
function spiralTower(cx, cy, face, zBot, zTop, rnd) {
  const rise = zTop - zBot, turns = Math.max(0.5, Math.floor(rise / 3.8 - 0.5) + 0.5);
  const dir = rnd() < 0.5 ? 1 : -1, R = 1.7;
  const phi0 = face - dir * turns * Math.PI * 2;
  const n = Math.ceil((turns * Math.PI * 2 * R) / 0.35), pts = [];
  pts.push([cx + Math.cos(phi0) * (R + 1.2), cy + Math.sin(phi0) * (R + 1.2), zBot]);
  for (let i = 0; i <= n; i++) { const t = i / n, phi = phi0 + dir * t * turns * Math.PI * 2; pts.push([cx + Math.cos(phi) * R, cy + Math.sin(phi) * R, zBot + rise * t]); }
  pts.push([cx + Math.cos(face) * (R + 2.2), cy + Math.sin(face) * (R + 2.2), zTop], [cx + Math.cos(face) * (R + 4.5), cy + Math.sin(face) * (R + 4.5), zTop]);
  return { kind: 'spiral', pts, w: 2.4, col: [cx, cy], R, zBot, zTop };
}

// ---------- lots along every street ----------
// Lots are packed along both sides of each street, on that street's shelf. A lot is kept only
// if the ground under it is level at the street's height, and it's clear of every street,
// plaza, stair, the river, the trail and other lots. Houses thin out in the countryside.
function placeLots(L) {
  const all = [];
  const LCELL = 16, lotHash = new Map();
  const hk = (x, y) => `${Math.floor(x / LCELL)},${Math.floor(y / LCELL)}`;
  const addLotHash = (lot) => { const k = hk(lot.x, lot.y); if (!lotHash.has(k)) lotHash.set(k, []); lotHash.get(k).push(lot); };
  const overlaps = (lot) => {
    const cx = Math.floor(lot.x / LCELL), cy = Math.floor(lot.y / LCELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of lotHash.get(`${cx + a},${cy + b}`) ?? []) if (Math.abs(o.z - lot.z) < 14 && lotsOverlap(o, lot, 0.4)) return true;
    return false;
  };
  const sq = L.square, sled = L.landmarks.sled?.pos ?? [-20.5, 251];
  const checkPoints = (lot) => {
    const c = Math.cos(lot.facing), s = Math.sin(lot.facing), pts = [];
    for (const u of [-0.5, 0, 0.5]) for (const v of [-0.5, 0, 0.5]) pts.push([lot.x + u * lot.d * c - v * lot.w * s, lot.y + u * lot.d * s + v * lot.w * c]);
    return pts;
  };
  const valid = (lot, own, free = false, keep = !free) => {
    // The floor sits at the highest ground under the lot; the foundation (up to ~11 m of stone
    // courses) takes up any fall. A back-row lot (free) floors wherever its ground is.
    const hs = checkPoints(lot).map(([x, y]) => L.terrainHeight(x, y));
    const top = Math.max(...hs), low = Math.min(...hs);
    if ((!free && top - lot.z > 0.7) || top - low > (lot.market ? 14 : 10)) return false;
    lot.z = top;
    // The front door must meet the ground: if the ground drops away too far in front of it,
    // turn the house round to face uphill; a smaller drop gets a stoop of steps.
    const frontDrop = (f) => lot.z - L.terrainHeight(lot.x + Math.cos(f) * (lot.d / 2 + 0.8), lot.y + Math.sin(f) * (lot.d / 2 + 0.8));
    // A house in a street's row always faces its street (a long flight of steps down to it,
    // if the ground falls away; too far, and it isn't built). Only a back-row house can turn.
    if (!lot.marquee && !keep && frontDrop(lot.facing) > 2.8 && frontDrop(lot.facing + Math.PI) < frontDrop(lot.facing)) lot.facing += Math.PI;
    if (!lot.marquee && !free && frontDrop(lot.facing) > 5.4) return false;
    lot.stoop = Math.max(0, frontDrop(lot.facing));
    if (overlaps(lot)) return false;
    for (const [x, y] of checkPoints(lot)) {
      if (L.riverDist(x, y) < L.river.half + 3 || L.onBridge(x, y)) return false;
      if (L.nearTrail(x, y, 5)) return false;
      if (L.plazaAt(x, y, 1)) return false;
      if (L.nearStair(x, y, 1.6)) return false;
      if (L.underBalcony(x, y, 1)) return false;
      if (Math.hypot(x - sled[0], y - sled[1]) < 7) return false;
      const ns = L.nearestStreet(x, y, 14);
      if (ns && ns.d < ns.s.halfW + 0.8) return false;                            // not on any street
      if (ns && ns.s !== own && ns.d < ns.s.halfW + 3) return false;
    }
    return true;
  };
  const place = (lot, street, kind) => { lot.street = street.id; lot.kind = kind; lot.size = Math.max(lot.w, lot.d); all.push(lot); addLotHash(lot); return lot; };

  // Landmark lots first: Hoo Foods on Main Street, Bricklebaum's by the bridge.
  const main = L.streetById.main;
  if (main) {
    const i = Math.floor(main.pts.length * 0.62), [x, y] = main.pts[i], [px, py] = main.pts[i - 1];
    const tx = x - px, ty = y - py, tl = Math.hypot(tx, ty), nx = ty / tl, ny = -tx / tl;
    const lot = { id: 'hoo-foods', x: x + nx * (main.halfW + 1.2 + 4.5), y: y + ny * (main.halfW + 1.2 + 4.5), z: 0, facing: Math.atan2(-ny, -nx), w: 14, d: 9, unique: true, sign: 'HOO FOODS' };
    place(lot, main, 'shop'); L.hooFoods = lot;
    L.landmarks.hoo_foods.pos = [lot.x, lot.y, 0];
  }
  const bk = L.landmarks.bricklebaum;
  if (bk) place({ id: 'bricklebaum', x: bk.pos[0], y: bk.pos[1], z: 0, facing: 0, w: 11, d: 9, unique: true, landmark: true }, L.streetById.oak ?? main, 'home');

  // Marquee buildings: hand-designed showpieces (src/marquee.js) at the key places: round the
  // squares, on Main Street, at the Hill Gate, and on the north face seen from the Overlook.
  // Each site scans for the first spot where its big footprint fits.
  L.marquees = [];
  const MQ = Object.fromEntries(MARQUEE_SITES.map((m) => [m.id, m]));
  for (const site of MARQUEE_SITES) {
    const tryLot = (lot, street) => {
      Object.assign(lot, { w: site.w, d: site.d, id: `marquee-${site.id}`, marquee: site.id });
      if (!valid(lot, street, site.free)) return false;
      place(lot, street, site.kind); lot.forced = site.kind; L.marquees.push(lot); return true;
    };
    if (site.plaza) {
      const p = L.plazas.find((q) => q.id === site.plaza || q.name === site.plaza);
      if (!p) continue;
      const rr = p.r + 1.4 + site.d / 2;
      for (let k = 0; k < 72; k++) {
        const a = (site.angle ?? 0) * Math.PI / 180 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 36);
        const x = p.x + Math.cos(a) * rr, y = p.y + Math.sin(a) * rr, ns = L.nearestStreet(x, y, 40);
        if (ns && tryLot({ x, y, z: p.z, facing: a + Math.PI }, ns.s)) break;
      }
    } else if (site.street) {
      const s = L.streetById[site.street];
      if (!s) continue;
      let done = false;
      for (let k = 0; k < 120 && !done; k++) {
        const i = Math.round(clamp(site.at * s.len + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 3, 4, s.len - 4));
        for (const side of [site.side ?? 1, -(site.side ?? 1)]) {
          const [x, y] = s.pts[i], [nx0, ny0] = s.nrm ? s.nrm[i] : [0, 1], nx = nx0 * side, ny = ny0 * side;
          const set = s.halfW + 1.3 + site.d / 2;
          if (tryLot({ x: x + nx * set, y: y + ny * set, z: s.z[i], facing: Math.atan2(-ny, -nx) }, s)) { done = true; break; }
        }
      }
    }
  }

  // Wobble Hollow's houses: two along the back of the pocket and one either side, all facing
  // into the little yard (and out to Wobble Way, which it opens onto).
  const G = L.grotto, inMouth = (lot) => G && lot.x > G.x0 - 10 && lot.x < G.x1 + 2 && lot.y > G.y0 - 4 && lot.y < G.y1 + 4;
  if (G) {
    const wob = L.streetById[L.wobble.street], my = (G.y0 + G.y1) / 2;
    G.lots = [];
    for (const lot of [
      { x: G.x1 - 1.2 - 2.75, y: my - 5, facing: Math.PI, w: 7, d: 5.5, id: 'grotto-back-s' },
      { x: G.x1 - 1.2 - 2.75, y: my + 5, facing: Math.PI, w: 7, d: 5.5, id: 'grotto-back-n' },
      { x: G.x0 + 0.4, y: G.y1 - 1.3 - 2.5, facing: -Math.PI / 2, w: 5.5, d: 5, id: 'grotto-side-n' },
      { x: G.x0 + 0.4, y: G.y0 + 1.3 + 2.5, facing: Math.PI / 2, w: 5.5, d: 5, id: 'grotto-side-s' },
    ]) { lot.z = G.z; lot.grotto = true; if (valid(lot, wob)) G.lots.push(place(lot, wob, 'lot')); }
    G.sled = [G.x0 - 4, my, Math.PI / 2];
  }
  // Squares and courts first: buildings ring them, shoulder to shoulder, facing in, leaving
  // gaps where streets and stairs come in.
  for (const p of L.plazas) {
    if (p.kind === 'summit') continue;
    const r = seeded('ring-' + p.id), big = p.kind === 'townsquare';
    let a = r() * Math.PI * 2;
    const end = a + Math.PI * 2;
    while (a < end) {
      const w = (big ? 7 : 5.5) + r() * 3.5, depth = 5.2 + r() * 1.6, rr = p.r + 1.4 + depth / 2;
      const x = p.x + Math.cos(a) * rr, y = p.y + Math.sin(a) * rr;
      const ns = L.nearestStreet(x, y, 30);
      const lot = { x, y, z: p.z, facing: a + Math.PI, w, d: depth, id: `${p.id}-ring${Math.round(a * 100)}`, market: p.market };
      const own = ns?.s;
      // Market shops may perch a little above the square (a stoop up to the door) or stand on
      // deep foundations where the ground drops away behind them.
      const perch = () => { if (!p.market) return false; const q = { ...lot, z: -99 }; if (!valid(q, own, true) || q.z - p.z > 2.2 || q.z < p.z - 0.05) return false; Object.assign(lot, q); return true; };
      if (own && !inMouth(lot) && (valid(lot, own) || perch())) { place(lot, own, 'lot'); a += (w + 0.6 + r() * 0.8) / rr; } else a += 1.5 / rr;
    }
  }
  for (const s of L.streets) {
    const r = seeded('lots-' + s.id);
    const onHill = s.z.some((z) => z > 3);
    for (const side of [1, -1]) {
      let d = 6;
      while (d < s.len - 4) {
        const i = Math.min(s.len, Math.round(d));
        const [x, y] = s.pts[i], [px, py] = s.pts[Math.max(0, i - 1)], [qx, qy] = s.pts[Math.min(s.len, i + 1)];
        const tx = qx - px, ty = qy - py, tl = Math.hypot(tx, ty) || 1, nx = (-ty / tl) * side, ny = (tx / tl) * side;
        // Outskirts: fewer, more spread-out houses, set further back.
        const far = onHill ? 0 : Math.max(0, Math.min(1, (Math.hypot(x - sq.pos[0], y - sq.pos[1]) - 110) / 130));
        const w = 5.5 + r() * 4, depth = onHill ? 5.2 + r() * 1.4 : 5.2 + r() * 2.2, gap = 0.5 + r() * 0.9 + far * (3 + r() * 9);
        const set = s.halfW + 1.3 + far * r() * 4 + depth / 2;
        const lot = { x: x + nx * set, y: y + ny * set, z: s.z[i], facing: Math.atan2(-ny, -nx), w, d: depth };
        lot.id = `${s.id}-${side > 0 ? 'a' : 'b'}${i}`; lot.front = true;   // (a street's own row: faces it, always)
        const perched = () => { const p = { ...lot, z: -99 }; if (!valid(p, s, true, true) || p.z - s.z[i] > 9 || p.z < s.z[i]) return null; Object.assign(lot, p); return lot; };
        if (inMouth(lot)) { d += 1.5; continue; }   // (Wobble Hollow opens onto the street here)
        if (valid(lot, s) || (s.upSide?.[i] === side && perched())) {
          place(lot, s, 'lot'); d += w + gap;
          // Downhill of a hill street, more houses step down the slope behind the front row
          // (staggered, facing the view), until the next street's shelf.
          // Uphill, they climb above it on their own foundations, facing down toward the street.
          if (s.upSide[i] && !L.wobble?.district(x, y)) {
            const down = s.upSide[i] === -side;
            let back = set + depth / 2;
            for (let row = 1; row <= (down ? 4 : 3); row++) {
              const d2 = 5 + r() * 1.6, w2 = 5.5 + r() * 3.5, off = (r() - 0.5) * 3;
              back += 1.6 + r() * 1.4 + d2 / 2;
              const tx2 = -ny * side, ty2 = nx * side;
              const b2 = { x: x + nx * back + tx2 * off, y: y + ny * back + ty2 * off, z: -99, facing: down ? Math.atan2(ny, nx) : Math.atan2(-ny, -nx), w: w2, d: d2, id: `${lot.id}r${row}` };
              if (!valid(b2, s, true)) break;
              place(b2, s, 'lot');
              back += d2 / 2;
            }
          }
        } else d += 1.5;
      }
    }
  }
  // Infill: houses on the open hillside between the streets, each on its own foundation and
  // facing downhill (out toward the view), so the hill reads as buildings at every height,
  // not banks and walls. Reached on foot over the snow.
  {
    const r = seeded('infill');
    const R = L.hillRadius;
    for (let gy = -R; gy <= R; gy += 7.2) for (let gx = -R; gx <= R; gx += 7.2) {
      const x = gx + (r() - 0.5) * 3, y = gy + (r() - 0.5) * 3, rad = Math.hypot(x, y);
      if (rad > R - 2 || rad < L.summit.r + 6) continue;
      if (L.terrainHeight(x, y) < 2) continue;
      if (L.wobble?.district(x, y)) continue;   // (the Wobble Way terraces are planned)
      // Downhill direction from the natural ground's slope.
      const gxz = L.baseHeight(x + 2, y) - L.baseHeight(x - 2, y), gyz = L.baseHeight(x, y + 2) - L.baseHeight(x, y - 2);
      if (Math.hypot(gxz, gyz) < 0.2) continue;
      const facing = Math.atan2(-gyz, -gxz) + (r() - 0.5) * 0.6;
      const lot = { x, y, z: -99, facing, w: 5.5 + r() * 3, d: 5 + r() * 1.6, id: `infill-${Math.round(x)}-${Math.round(y)}` };
      const ns = L.nearestStreet(x, y, 40);
      if (!ns || ns.d < ns.s.halfW + 4.5) continue;
      if (valid(lot, null, true)) place(lot, ns.s, 'lot');
    }
  }
  // Every front door needs somewhere to open onto: not the back wall of the house in front (unless
  // this one stands high enough to look out over its roof), and not an earth bank. A house whose
  // door would be blocked turns round if its back is open (and the ground meets it there);
  // otherwise it isn't built.
  {
    const frontZone = (lot, f) => ({ x: lot.x + Math.cos(f) * (lot.d / 2 + 2.7), y: lot.y + Math.sin(f) * (lot.d / 2 + 2.7), facing: f, d: 4.6, w: lot.w * 0.8 });
    const near = (lot) => { const out = [], cx = Math.floor(lot.x / LCELL), cy = Math.floor(lot.y / LCELL); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of lotHash.get(`${cx + a},${cy + b}`) ?? []) if (o !== lot && !o.gone) out.push(o); return out; };
    const openTo = (lot, f) => {
      const z = frontZone(lot, f);
      if (near(lot).some((o) => o.z + 5.5 > lot.z && lotsOverlap(z, o, 0))) return false;
      for (const dd of [1.5, 3.5]) for (const v of [-0.3, 0, 0.3]) {
        const x = lot.x + Math.cos(f) * (lot.d / 2 + dd) - Math.sin(f) * v * lot.w, y = lot.y + Math.sin(f) * (lot.d / 2 + dd) + Math.cos(f) * v * lot.w;
        const t = L.terrainHeight(x, y);
        if (t > lot.z + 2.2 + dd * 0.15) return false;                         // a bank or wall in its face
        if (dd === 1.5 && v === 0 && lot.z - t > 6) return false;              // or a sheer drop from the doorstep
      }
      return true;
    };
    for (const lot of all) {
      if (lot.unique || lot.marquee || lot.market || lot.grotto || lot.front || /-ring/.test(lot.id) || openTo(lot, lot.facing)) continue;
      if (openTo(lot, lot.facing + Math.PI)) { lot.facing += Math.PI; lot.stoop = Math.max(0, lot.z - L.terrainHeight(lot.x + Math.cos(lot.facing) * (lot.d / 2 + 0.8), lot.y + Math.sin(lot.facing) * (lot.d / 2 + 0.8))); lot.turned = true; }
      else lot.gone = true;
    }
    const kept = all.filter((l) => !l.gone);
    L.lotStats = { dropped: all.length - kept.length, turned: kept.filter((l) => l.turned).length };
    all.length = 0; all.push(...kept);
  }
  // Footpaths: every house without a street at its door gets a path to the nearest one.
  buildFootpaths(L, all);
  // 223 homes, spread evenly through the town (in street order); the rest are shops.
  // Marquee lots keep their own kind; the rest of the 223 are picked evenly from the others.
  for (const l of all) if (l.market) { l.forced = 'shop'; }
  const plain = all.filter((l) => !l.unique && !l.marquee && !l.market);
  const total = (L.town.total_houses ?? 223) - all.filter((l) => l.marquee && l.forced === 'home').length;
  const homes = new Set(pickEven(plain.map((_, i) => i), total));
  plain.forEach((lot, i) => { lot.kind = homes.has(i) ? 'home' : 'shop'; });
  for (const l of all) if (l.marquee || l.market) l.kind = l.forced;
  L.houses = all.filter((l) => l.kind === 'home' && !l.landmark).map((l) => Object.assign(l, { stolen: false }));
  L.fillers = all.filter((l) => !(l.kind === 'home' && !l.landmark));
  L.lots = all;
}

// ---------- footpaths ----------
// A house set back from the streets (a back row up or down the slope, or one standing on its own
// on the hillside) gets a footpath: a narrow swept walk from its door to the nearest street, square,
// stair or another path, so the paths join up into little networks. Each is found on the terrain
// grid (shortest, shunning steep ground and keeping clear of houses), then carved into the hillside
// at a walkable grade (a notch through a bank, with stone faces either side where it cuts deep).
// Where it's steep, world.js lays stone steps on it.
function buildFootpaths(L, lots) {
  const G = L.grid, NX = G.nx, NY = G.ny, H = G.H, N = NX * NY;
  const ix = (x) => Math.round(x - G.x0), iy = (y) => Math.round(y - G.y0), cx = (i) => G.x0 + i, cy = (j) => G.y0 + j;
  const blocked = new Uint8Array(N), near = new Uint8Array(N), goal = new Uint8Array(N), path = new Uint8Array(N);
  const stairCell = (k) => G.type[k] === 3;
  // Houses (with room for their front steps) are in the way; so are the river and the ice.
  for (const l of lots) {
    const c = Math.cos(l.facing), s = Math.sin(l.facing), r = Math.hypot(l.w, l.d) / 2 + 3.5;
    for (let y = Math.floor(l.y - r); y <= l.y + r; y++) for (let x = Math.floor(l.x - r); x <= l.x + r; x++) {
      const i = ix(x), j = iy(y); if (i < 0 || j < 0 || i >= NX || j >= NY) continue;
      const u = (x - l.x) * c + (y - l.y) * s, v = -(x - l.x) * s + (y - l.y) * c, k = j * NX + i;
      if (Math.abs(u) < l.d / 2 + 0.75 && Math.abs(v) < l.w / 2 + 0.75) blocked[k] = 1;   // (room to pass a wall)
      else if (l.stoop > 0.4 && u > 0 && u < l.d / 2 + 1.5 && Math.abs(v) < 1.4 + Math.ceil(l.stoop / 0.24) * 0.34) blocked[k] = 1;   // (its front steps, which run along the front)
      if (Math.abs(u) < l.d / 2 + 0.1 && Math.abs(v) < l.w / 2 + 0.1) near[k] = 1;        // (never re-grade under a house)
    }
  }
  // Where a path can end: on a street, in a square, on a stair (or on another path).
  for (const st of L.streets) for (let i = 1; i < st.pts.length; i++) {
    const [ax, ay] = st.pts[i - 1], [bx, by] = st.pts[i], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-6, hw = st.halfW - 0.3;
    for (let y = Math.floor(Math.min(ay, by) - hw); y <= Math.max(ay, by) + hw; y++) for (let x = Math.floor(Math.min(ax, bx) - hw); x <= Math.max(ax, bx) + hw; x++) {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
      if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < hw) { const i2 = ix(x), j2 = iy(y); if (i2 >= 0 && j2 >= 0 && i2 < NX && j2 < NY) goal[j2 * NX + i2] = 1; }
    }
  }
  for (const pz of L.plazas) for (let y = Math.floor(pz.y - pz.r); y <= pz.y + pz.r; y++) for (let x = Math.floor(pz.x - pz.r); x <= pz.x + pz.r; x++) if (Math.hypot(x - pz.x, y - pz.y) < pz.r - 0.5) { const i2 = ix(x), j2 = iy(y); if (i2 >= 0 && j2 >= 0 && i2 < NX && j2 < NY) goal[j2 * NX + i2] = 1; }
  // (Only swept cells you can step on and off: not a ledge's rim, with a drop beside it.)
  for (let k = NX + 1; k < N - NX - 1; k++) if (stairCell(k)) {
    const h = H[k]; let ok = true;
    for (const o of [1, -1, NX, -NX]) if (stairCell(k + o) && Math.abs(H[k + o] - h) > 0.95) { ok = false; break; }
    if (ok) goal[k] = 1;
  }
  const isGoal = (k) => goal[k] === 1 || path[k] === 1;
  // Does this house already open onto a street (or square) at about its doorstep's level?
  const served = (l, fx, fy) => {
    const c = Math.cos(l.facing), s = Math.sin(l.facing), g0 = L.terrainHeight(fx, fy);
    for (let t = 0; t <= 6; t += 0.5) {
      const x = fx + c * t, y = fy + s * t, k = iy(y) * NX + ix(x), ns = L.nearestStreet(x, y, 10);
      const hit = (ns && ns.d < ns.s.halfW + 0.3) || L.plazaAt(x, y, 0) || path[k] || stairCell(k);
      if (hit) return Math.abs(L.terrainHeight(x, y) - g0) < 1.6;
    }
    return false;
  };
  const todo = []; let failed = 0;
  for (const l of lots) {
    if (l.gone || l.unique || l.marquee || l.market || l.grotto || /-ring/.test(l.id)) continue;
    const c = Math.cos(l.facing), s = Math.sin(l.facing), dd = l.d / 2 + 2.2;
    let fx = l.x + c * dd, fy = l.y + s * dd;
    if (served(l, l.x + c * (l.d / 2 + 0.8), l.y + s * (l.d / 2 + 0.8))) continue;
    // A door up a stoop: its steps run along the front to one side (world.js stoops), so the path
    // starts at their foot. (u out from the front, v along it, as there.)
    if (l.stoop > 0.4) {
      const Wp = (u, v) => [l.x + c * u + s * v, l.y + s * u - c * v], gAt = (u, v) => L.terrainHeight(...Wp(u, v));
      const side = l.stoopSide = gAt(l.d / 2 + 0.7, l.w / 2) < gAt(l.d / 2 + 0.7, -l.w / 2) ? 1 : -1;
      const n = Math.ceil(l.stoop / 0.24), rise = l.stoop / n; let k = 1;
      for (; k <= 34; k++) if (-0.02 - k * rise - (gAt(l.d / 2 + 0.65, side * (0.75 + (k - 0.5) * 0.34)) - l.z) < 0.04 && k > n) break;
      if (k > 34) { l.gone = true; failed++; continue; }   // (the ground falls away faster than steps can follow)
      [fx, fy] = Wp(l.d / 2 + 0.65, side * (0.75 + (k - 0.5) * 0.34 + 0.9));
    }
    // Off the street, its door must look out over open ground, not into a bank.
    const gx = l.x + c * (l.d / 2 + 1), gy = l.y + s * (l.d / 2 + 1), g0 = L.terrainHeight(gx, gy);
    let rise = 0; for (let t = 0.5; t <= 4; t += 0.5) rise = Math.max(rise, L.terrainHeight(gx + c * t, gy + s * t) - g0);
    if (rise > 2.3) { l.gone = true; failed++; continue; }
    todo.push({ l, fx, fy, d: L.nearestStreet(fx, fy, 80)?.d ?? 80 });
  }
  todo.sort((a, b) => a.d - b.d);   // nearest first, so the others can join their paths
  // Dijkstra over the grid (8 neighbours), within a box round the door.
  const dist = new Float32Array(N), from = new Int32Array(N), seen = new Uint32Array(N); let stamp = 0;
  // (A binary heap of cells by distance, in typed arrays.)
  let hk = new Int32Array(1 << 16), hd = new Float32Array(1 << 16), hn = 0;
  const push = (k, d) => {
    if (hn === hk.length) { const k2 = new Int32Array(hn * 2), d2 = new Float32Array(hn * 2); k2.set(hk); d2.set(hd); hk = k2; hd = d2; }
    let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hk[i] = hk[p]; hd[i] = hd[p]; i = p; } hk[i] = k; hd[i] = d;
  };
  let popD = 0;
  const pop = () => {
    const top = hk[0]; popD = hd[0]; const k = hk[--hn], d = hd[hn]; let i = 0;
    for (;;) { const a = 2 * i + 1, b = a + 1; let m = -1, md = d; if (a < hn && hd[a] < md) { m = a; md = hd[a]; } if (b < hn && hd[b] < md) { m = b; md = hd[b]; } if (m < 0) break; hk[i] = hk[m]; hd[i] = hd[m]; i = m; }
    hk[i] = k; hd[i] = d; return top;
  };
  const STEPS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  L.footpaths = [];
  for (const { l, fx, fy } of todo) {
    let k0 = iy(fy) * NX + ix(fx);
    // (A neighbour's doorstep strip may cover this door's own: allow the first few metres anyway.)
    stamp++; hn = 0; dist[k0] = 0; from[k0] = -1; seen[k0] = stamp; push(k0, 0);
    const i0 = k0 % NX, j0 = (k0 / NX) | 0, R = 70;
    let end = -1, n = 0;
    while (hn && n++ < 60000) {
      const k = pop(), d = popD; if (d > dist[k]) continue;
      if (k !== k0 && isGoal(k)) { end = k; break; }
      const i = k % NX, j = (k / NX) | 0;
      for (const [di, dj, len] of STEPS) {
        const ii = i + di, jj = j + dj; if (Math.abs(ii - i0) > R || Math.abs(jj - j0) > R || ii < 1 || jj < 1 || ii >= NX - 1 || jj >= NY - 1) continue;
        const kk = jj * NX + ii; if (blocked[kk] && !isGoal(kk) && (near[kk] || (ii - i0) ** 2 + (jj - j0) ** 2 > 9)) continue;
        const dh = Math.abs(H[kk] - H[k]), g = dh / len;
        const nd = d + len * (1 + 1.5 * g + (g > 0.85 ? 12 * (g - 0.85) : 0));
        if (seen[kk] === stamp && nd >= dist[kk]) continue;
        seen[kk] = stamp; dist[kk] = nd; from[kk] = k; push(kk, nd);
      }
    }
    if (end < 0) { failed++; l.gone = true; continue; }   // (no way to it at all: not built)
    // The cells back to the door, as a smoothed line.
    const cells = []; for (let k = end; k >= 0; k = from[k]) cells.push(k); cells.reverse();
    let pts = cells.map((k) => [cx(k % NX), cy((k / NX) | 0)]);
    for (let pass = 0; pass < 2; pass++) pts = pts.map((p, i) => i === 0 || i === pts.length - 1 ? p : [(pts[i - 1][0] + 2 * p[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4]);
    // The walk's level along it: the ground's, eased to a walkable grade, ends fixed.
    const sd = [0]; for (let i = 1; i < pts.length; i++) sd.push(sd[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const z = pts.map(([x, y]) => L.terrainHeight(x, y)), zA = z[0], zB = H[end], S = sd.at(-1) || 1;
    const m = Math.max(0.8, Math.abs(zB - zA) / S * 1.05);
    z[0] = zA; z[z.length - 1] = zB;
    for (let it = 0; it < 3; it++) {
      for (let i = 1; i < z.length; i++) z[i] = Math.min(z[i - 1] + m * (sd[i] - sd[i - 1]), Math.max(z[i - 1] - m * (sd[i] - sd[i - 1]), z[i]));
      z[z.length - 1] = zB;
      for (let i = z.length - 2; i >= 0; i--) z[i] = Math.min(z[i + 1] + m * (sd[i + 1] - sd[i]), Math.max(z[i + 1] - m * (sd[i + 1] - sd[i]), z[i]));
      z[0] = zA;
    }
    for (let pass = 0; pass < 2; pass++) for (let i = 1; i < z.length - 1; i++) z[i] = (z[i - 1] + 2 * z[i] + z[i + 1]) / 4;
    // Carve: the walk itself (1.7 m wide) to that level, blending back to the slope over a shoulder.
    const best = new Map();
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-6;
      for (let y = Math.floor(Math.min(ay, by) - 2); y <= Math.max(ay, by) + 2; y++) for (let x = Math.floor(Math.min(ax, bx) - 2); x <= Math.max(ax, bx) + 2; x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
        if (d > 2) continue;
        const k = iy(y) * NX + ix(x), zt = z[i - 1] + (z[i] - z[i - 1]) * t, b = best.get(k);
        if (!b || d < b.d) best.set(k, { d, zt });
      }
    }
    for (const [k, { d, zt }] of best) {
      if (near[k] || goal[k] === 1 || path[k]) continue;   // (streets, squares, stairs and earlier paths keep their level)
      if (d <= 0.85) { H[k] = zt; G.type[k] = 3; path[k] = 1; }
      else { const w = (d - 0.85) / 1.15; H[k] = zt + (H[k] - zt) * w * w * (3 - 2 * w); }
    }
    L.footpaths.push({ lot: l.id, pts: pts.map(([x, y], i) => [x, y, z[i]]) });
    l.path = L.footpaths.length - 1;
  }
  // The re-graded ground: how far it's cut, and how steep, for the walls and the snow.
  for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
    const k = j * NX + i; if (!path[k] && !path[k - 1] && !path[k + 1] && !path[k - NX] && !path[k + NX]) continue;
    for (const kk of [k, k - 1, k + 1, k - NX, k + NX]) { G.cut[kk] = Math.abs(H[kk] - G.base[kk]); }
  }
  for (let j = 2; j < NY - 2; j++) for (let i = 2; i < NX - 2; i++) {
    const k = j * NX + i; let any = false; for (let a = -2; a <= 2 && !any; a++) for (let b = -2; b <= 2 && !any; b++) if (path[k + a * NX + b]) any = true;
    if (any) G.slope[k] = Math.hypot(H[k + 1] - H[k - 1], H[k + NX] - H[k - NX]) / 2;
  }
  // Doorsteps meet the re-graded ground.
  for (const l of lots) if (l.stoop != null) l.stoop = Math.max(0, l.z - L.terrainHeight(l.x + Math.cos(l.facing) * (l.d / 2 + 0.8), l.y + Math.sin(l.facing) * (l.d / 2 + 0.8)));
  // A street-row house perched so high above its street that its steps would spill out across the road: leave it out.
  for (const l of lots) if (!l.marquee && !l.unique && l.stoop > (l.front ? 5.4 : 6.5)) l.gone = true;   // (and one set back too high for any)
  L.nearPath = (x, y, d) => { const r = Math.ceil(d); for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const i = ix(x) + a, j = iy(y) + b; if (i >= 0 && j >= 0 && i < NX && j < NY && path[j * NX + i] && a * a + b * b <= d * d) return true; } return false; };
  L.pathStats = { paths: L.footpaths.length, failed, cells: path.reduce((a, b) => a + b, 0) };
  const kept = lots.filter((l) => !l.gone); lots.length = 0; lots.push(...kept);
}

// ---------- geometry helpers ----------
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
function pickEven(list, n) {
  if (n <= 0) return [];
  if (list.length < n) throw new Error(`not enough room: need ${n}, have ${list.length}`);
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.floor(((i + 0.5) / n) * list.length)]);
  return out;
}
// Resample a polyline to points `step` metres apart.
function densify(pts, step) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay);
    let d = step - carry;
    while (d <= len) { out.push([ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len]); d += step; }
    carry = len - (d - step);
  }
  if (Math.hypot(out.at(-1)[0] - pts.at(-1)[0], out.at(-1)[1] - pts.at(-1)[1]) > step * 0.3) out.push(pts.at(-1));
  return out;
}
// Chaikin corner cutting (rounds off the Zig-Zag's hairpins).
function chaikin(pts, iters) {
  for (let k = 0; k < iters; k++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    out.push(pts.at(-1)); pts = out;
  }
  return pts;
}
// Crossing points of two polylines (merging hits closer than `minGap`).
function intersections(A, B, minGap) {
  const hits = [];
  for (let i = 1; i < A.length; i++) for (let j = 1; j < B.length; j++) {
    const [x1, y1] = A[i - 1], [x2, y2] = A[i], [x3, y3] = B[j - 1], [x4, y4] = B[j];
    const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(den) < 1e-9) continue;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den, u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    const p = [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
    if (!hits.some((h) => Math.hypot(h[0] - p[0], h[1] - p[1]) < minGap)) hits.push(p);
  }
  return hits;
}
export function norm(a) { while (a <= -Math.PI) a += 2 * Math.PI; while (a > Math.PI) a -= 2 * Math.PI; return a; }
export function angDist(a, b) { return Math.abs(norm(a - b)); }
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
function bump(t) { return t >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * t)); }
