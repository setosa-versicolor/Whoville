// Snow for the WebGPU renderer, redesigned around the GPU:
//
//   SNOW MAP     baked once at load: for every metre of town, the surface height, how deep the
//                snow lies, how far across a street you are (for wheel tracks), and steepness.
//   SNOW COVER   one camera-following mesh (fine near the player, coarse far away) whose vertex
//                shader lifts it to ground + snow depth, pressed down by footprints from the
//                trail map. It covers streets and open snow alike out to ~90 m, so the snow
//                looks the same near and far, and nothing is rebuilt on the CPU as you walk.
//   SNOWFALL     tens of thousands of flakes simulated by a compute shader: carried by the wind,
//                tossed by swirling turbulence and gusts, each with its own fall speed; they land
//                on the snow surface and are reborn above. (Where compute isn't available the
//                sprite flakes from gpufx.js stay.)
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, vec4, float, int, ivec2, uniform, reference, attribute, texture, textureLoad, positionGeometry, modelWorldMatrix, positionWorld, cameraPosition,
  mix, smoothstep, floor, fract, clamp, max, min, abs, exp, length, normalize, step, dot, cross, dFdx, dFdy, varying, If, Discard,
  transformNormalToView, instancedArray, instanceIndex, hash, time, mx_noise_vec3, uv, sin, select,
} from 'three/tsl';
import { snowAO, nightLight, sparkle, prints, slush, noise2, hash2 } from './gpumats.js';
import { SNOW_UNIFORMS } from './snow/look.js';
import { settleSnow } from './snow/settle.js';
import { mod, textureLevel, uniformArray, Loop, pow } from 'three/tsl';

// ---------- the snow map ----------
// Two maps: a fine one (1 m) over the town, and a coarse one (2 m) over everything you can walk
// to beyond it (the trail up Mt. Crumpit, the Overlook, the cave), so the cover is everywhere.
const OUTER = { x0: -760, x1: 400, y0: -460, y1: 1720, s: 2 };
function bake(L, x0, y0, s, nx, ny, streets, data, row0, W) {
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * s, y = y0 + j * s, k = ((row0 + j) * W + i) * 4;
    data[k] = L.groundSurface(x, y);
    data[k + 1] = L.snowDepthAt(x, y);
    const ns = streets ? L.nearestStreet(x, y, 14) : null;
    data[k + 2] = ns ? Math.min(3, ns.d / ns.s.halfW) : 3;
    data[k + 3] = L.slopeAt(x, y);
  }
  return { x0, y0, s, nx, ny, row0 };
}
// The drifts heaped against buildings and the ploughed banks along the streets, recorded as
// shapes by the builders (BUILD.bakeDrifts): baked in as snow depth, so they're real snow that
// Chuck wades through and leaves prints in, rather than solid-looking meshes he passes
// through. Kept off streets and plazas, and only on the level they were made on.
function addShapedSnow(L, data, W, G) {
  const at = (x, y) => { const i = Math.round((x - G.x0) / G.s), j = Math.round((y - G.y0) / G.s); return i < 0 || j < 0 || i >= G.nx || j >= G.ny ? -1 : (j * W + i) * 4; };
  const raise = (k, groundZ, d) => {
    if (k < 0 || data[k + 2] < 1.0 || Math.abs(data[k] - groundZ) > 0.6) return;   // street, or another level
    data[k + 1] = Math.max(data[k + 1], d);
  };
  // House and marquee drifts: half-ellipsoid heaps.
  for (const dr of L.extraDrifts ?? []) {
    const c = Math.cos(dr.rot), s = Math.sin(dr.rot), R = Math.max(dr.rx, dr.ry) + 1;
    for (let y = dr.y - R; y <= dr.y + R; y += G.s) for (let x = dr.x - R; x <= dr.x + R; x += G.s) {
      const u = (x - dr.x) * c + (y - dr.y) * s, v = -(x - dr.x) * s + (y - dr.y) * c;
      const q = (u / dr.rx) ** 2 + (v / dr.ry) ** 2;
      if (q < 1) raise(at(x, y), dr.z, 0.25 + dr.h * Math.sqrt(1 - q));
    }
  }
  // Street banks: each run is rows of four points across the bank ([x, y, z], z its top).
  for (const rows of L.bankRows ?? []) {
    for (let r = 0; r < rows.length; r++) {
      const A = rows[r], B = rows[Math.min(rows.length - 1, r + 1)];
      for (const t of [0, 0.5]) {
        const row = A.map((p, i) => p.map((v, j) => v + (B[i][j] - v) * t));
        const base = row[0][2] + 0.05;
        for (let seg = 0; seg < 3; seg++) for (let f = 0; f <= 1; f += 0.25) {
          const p = row[seg].map((v, j) => v + (row[seg + 1][j] - v) * f), hh = p[2] - base;
          if (hh > 0.02) raise(at(p[0], p[1]), base, 0.38 + hh * 1.6);   // a ploughed bank, up to ~0.9 m
        }
      }
    }
  }
}

// Steps in the walkable surface (a retaining wall, the drop between two legs of a hairpin
// street) are cliffs: across one map cell the snow would otherwise blend the two levels into a
// sloping white bank that isn't there. Mark them as steep, so the cover gives way along them.
function markSteps(data, W, nx, ny) {
  const top = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) top[j * nx + i] = data[(j * W + i) * 4];
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const c = top[j * nx + i];
    const step = Math.max(Math.abs(top[j * nx + i - 1] - c), Math.abs(top[j * nx + i + 1] - c), Math.abs(top[(j - 1) * nx + i] - c), Math.abs(top[(j + 1) * nx + i] - c));
    if (step > 0.7) { const k = (j * W + i) * 4; data[k + 3] = Math.max(data[k + 3], 2.5); }
  }
}

// Snow ends at a wall instead of stretching down it. A map cell whose corners differ by more
// than CLIFF has a wall in it. It's two triangles, the same two the ground is drawn with (see
// L.terrainHeight): one that's nearly level (within LEDGE) is ground beside the wall, with snow on
// it; else it's wall, and there the snow slips inside the hill just past the top edge and stays
// inside down to the level of the snow at the foot, which runs on into the wall (see mapSampler).
// Along the top it thins to a few centimetres, so it ends in a soft edge there, not a sheet hanging
// over; and on ground steep all over, a wall above and below, there's none.
// A drop of less than BANK in all is no wall but a bank, and the snow lies over it unbroken.
const CLIFF = 1.0, LEDGE = 0.6, BANK = 2.2;
function endAtWalls(data, W, nx, ny) {
  const upper = new Uint8Array(nx * ny), foot = new Uint8Array(nx * ny), tall = new Uint8Array(nx * ny);
  const kind = new Uint8Array(nx * ny * 2);   // each triangle: 0 ground, 1 wall, 2 level in a cell with a wall in it
  // How much the ground falls within 2 m: the lowest and highest along each row, then down the columns.
  const lows = new Float32Array(nx * ny), highs = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let lo = Infinity, hi = -Infinity;
    for (let t = Math.max(0, i - 2); t <= Math.min(nx - 1, i + 2); t++) { const z = data[(j * W + t) * 4]; if (z < lo) lo = z; if (z > hi) hi = z; }
    lows[j * nx + i] = lo; highs[j * nx + i] = hi;
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let lo = Infinity, hi = -Infinity;
    for (let t = Math.max(0, j - 2); t <= Math.min(ny - 1, j + 2); t++) { lo = Math.min(lo, lows[t * nx + i]); hi = Math.max(hi, highs[t * nx + i]); }
    if (hi - lo > BANK) tall[j * nx + i] = 1;
  }
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const tri = [0, 1].map((far) => { const c = [[i + far, j + far], [i + 1, j], [i, j + 1]], z = c.map(([a, b]) => data[(b * W + a) * 4]), lo = Math.min(...z); return { c, z, lo, range: Math.max(...z) - lo }; });
    const n = j * nx + i;
    if (Math.max(tri[0].range, tri[1].range) <= CLIFF || !(tall[n] || tall[n + 1] || tall[n + nx] || tall[n + nx + 1])) continue;
    for (const [f, { c, z, lo, range }] of tri.entries()) {
      kind[n * 2 + f] = range > LEDGE ? 1 : 2;
      if (range <= LEDGE) continue;
      c.forEach(([a, b], k) => { (z[k] - lo > 0.3 ? upper : foot)[b * nx + a] = 1; });
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const n = j * nx + i, k = (j * W + i) * 4;
    if (upper[n]) data[k + 1] = foot[n] ? -0.3 : Math.min(data[k + 1], 0.07);
    data[k + 3] = tall[n] ? -2 : -1;   // (this map's walls are dealt with here, not by steepness: see mapSampler and colorNode)
  }
  clearShelves(kind, data, W, nx, ny);
}
// A wall that crosses the grid at a slant leaves the odd level triangle partway up it, on its own or
// a few together, and the snow on each stood out as a white tooth on the bare rock. Too small to
// hold snow: there it sinks out of sight, unless a corner also belongs to proper ground.
const SHELF = 6;   // (triangles: 3 m²)
function clearShelves(kind, data, W, nx, ny) {
  const tri = (i, j, f) => (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1 ? -1 : (j * nx + i) * 2 + f);
  const beside = (t) => { const n = t >> 1, i = n % nx, j = (n / nx) | 0; return t & 1 ? [t - 1, tri(i + 1, j, 0), tri(i, j + 1, 0)] : [t + 1, tri(i - 1, j, 1), tri(i, j - 1, 1)]; };
  const seen = new Uint8Array(kind.length), shelf = [];
  for (let t = 0; t < kind.length; t++) {
    if (kind[t] !== 2 || seen[t]) continue;
    // (As far as it takes to tell: a shelf is walled in all round within a few triangles.)
    const group = [t], own = new Set(group); let open = false;
    for (let k = 0; k < group.length && !open; k++) for (const v of beside(group[k])) {
      if (v < 0 || kind[v] === 1 || own.has(v)) continue;
      if (kind[v] === 0 || group.length >= SHELF) { open = true; break; }
      own.add(v); group.push(v);
    }
    for (const v of group) seen[v] = 1;   // (part of something bigger: the rest of it finds that out for itself)
    if (!open) shelf.push(...group);
  }
  const mine = new Set(shelf);
  for (const t of shelf) {
    const n = t >> 1, i = n % nx, j = (n / nx) | 0, f = t & 1;
    for (const [a, b] of [[i + f, j + f], [i + 1, j], [i, j + 1]]) {
      // The six triangles that meet at this corner.
      const round = [tri(a, b, 0), tri(a - 1, b, 0), tri(a - 1, b, 1), tri(a, b - 1, 0), tri(a, b - 1, 1), tri(a - 1, b - 1, 1)];
      const ground = round.some((v) => v >= 0 && kind[v] !== 1 && !mine.has(v)), k = (b * W + a) * 4;
      data[k + 1] = Math.min(data[k + 1], ground ? 0.03 : -0.3);
    }
  }
}

// Snow smooths what's under it: soften the small landings and kinks of the streets' surface
// (they would show as creases along the map's grid), but never across a wall or a step.
function smoothStreets(data, W, nx, ny) {
  const wts = [1, 2, 3, 2, 1];
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const h = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = data[(j * W + i) * 4];
    for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) {
      const k = (j * W + i) * 4;
      if (data[k + 2] > 1.4) continue;
      const c = h[j * nx + i];
      let sum = 0, wsum = 0;
      for (let t = -2; t <= 2; t++) { const v = h[(j + t * dy) * nx + i + t * dx]; if (Math.abs(v - c) < 0.5) { sum += v * wts[t + 2]; wsum += wts[t + 2]; } }
      data[k] = sum / wsum;
    }
  }
}
// Both maps share one texture (the fine one in the top rows, the coarse one below it).
export function bakeSnowMap(L) {
  const G = L.grid, O = OUTER;
  const cnx = Math.round((O.x1 - O.x0) / O.s) + 1, cny = Math.round((O.y1 - O.y0) / O.s) + 1;
  // (And a finer patch still over the ski jump on Mount Crumpit, so its lip stays sharp.)
  const R = L.skiRun, [lx, ly] = R.at(R.lip), SK = { x0: Math.round(lx) - 16, y0: Math.round(ly) - 16, s: 0.5, n: 77 };
  const W = Math.max(G.nx, cnx, SK.n), H = G.ny + cny + SK.n, data = new Float32Array(W * H * 4);
  const fine = bake(L, G.x0, G.y0, G.s, G.nx, G.ny, true, data, 0, W);
  const coarse = bake(L, O.x0, O.y0, O.s, cnx, cny, false, data, G.ny, W);
  const ski = bake(L, SK.x0, SK.y0, SK.s, SK.n, SK.n, false, data, G.ny + cny, W);
  addShapedSnow(L, data, W, G);
  // Swept clear round the solids (stoops, steps): no drifts heaped over them.
  for (const b of L.solids ?? []) {
    if (b.wall) continue;
    const R = b.r + 1;
    for (let y = b.y - R; y <= b.y + R; y += G.s) for (let x = b.x - R; x <= b.x + R; x += G.s) {
      const i = Math.round((x - G.x0) / G.s), j = Math.round((y - G.y0) / G.s);
      if (i < 0 || j < 0 || i >= G.nx || j >= G.ny || !L.solidsAt(x, y, 0.6)?.some((q) => !q.wall)) continue;
      const k = (j * W + i) * 4; data[k + 1] = Math.min(data[k + 1], 0.07);
    }
  }
  // Then the snow settles: drifts on the wind, sliding off the steep places, ploughed streets
  // (settle.js). (?settle=0: the depths as the rules give them, for comparison.)
  if (!/[?&]settle=0/.test(globalThis.location?.search ?? '')) {
    const lots = L.lots ?? [...L.houses, ...(L.fillers ?? [])];
    const a = settleSnow(data, W, fine, { lots }), b = settleSnow(data, W, coarse, { lots }); settleSnow(data, W, ski, { lots });
    console.log(`snow settled: ${a.ms + b.ms} ms (ploughed ${a.ploughed} m³, ${a.paths} paths dug, ${a.lines} lines and ${a.walks} walks trodden (${a.trodden} cells), ${a.iters} rounds)`);
  }
  markSteps(data, W, G.nx, G.ny);
  smoothStreets(data, W, G.nx, G.ny);
  endAtWalls(data, W, G.nx, G.ny);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return { tex, fine, coarse, ski };
}

// Bilinear sample of the map at three.js (x, z) (world y = -z), by hand (float textures need
// not be filterable everywhere): the fine part inside its bounds, the coarse part beyond.
// (walls: with the snow ending at walls, for the cover: 'mesh' for its vertices, 'pixel' for its pixels.)
function mapSampler({ tex, fine: F, coarse: C, ski: K }, walls = false) {
  const fx1 = F.x0 + (F.nx - 2) * F.s, fy1 = F.y0 + (F.ny - 2) * F.s;
  const kx1 = K.x0 + (K.nx - 2) * K.s, ky1 = K.y0 + (K.ny - 2) * K.s;
  return (xz) => {
    const wx = xz.x, wy = xz.y.negate();
    const inF = step(F.x0 + F.s, wx).mul(step(wx, fx1)).mul(step(F.y0 + F.s, wy)).mul(step(wy, fy1)).greaterThan(0.5);
    const inK = step(K.x0 + K.s, wx).mul(step(wx, kx1)).mul(step(K.y0 + K.s, wy)).mul(step(wy, ky1)).greaterThan(0.5);
    const pick = (f, k, c) => select(inF, f, select(inK, k, c));
    const x0 = pick(float(F.x0), float(K.x0), float(C.x0)), y0 = pick(float(F.y0), float(K.y0), float(C.y0)), s = pick(float(F.s), float(K.s), float(C.s));
    const nx = pick(float(F.nx), float(K.nx), float(C.nx)), ny = pick(float(F.ny), float(K.ny), float(C.ny)), r0 = pick(int(F.row0), int(K.row0), int(C.row0));
    const fx = clamp(wx.sub(x0).div(s), 0, nx.sub(1.001)), fy = clamp(wy.sub(y0).div(s), 0, ny.sub(1.001));
    const i = floor(fx), j = floor(fy), u = fx.sub(i), v = fy.sub(j);
    const at = (di, dj) => textureLoad(tex, ivec2(int(i).add(di), int(j).add(dj).add(r0)));
    const a = at(0, 0), b = at(1, 0), c = at(0, 1), e = at(1, 1), m = mix(mix(a, b, u), mix(c, e, u), v);
    if (!walls) return m;
    // In a cell with a wall in it (the fine map's), the triangle this is in: as it is, or if it's the
    // wall, just inside it, but never below the snow at its foot. (It meets the snow above and below
    // without a jump, so its edges don't depend on where the mesh's vertices fall.)
    const near = u.add(v).lessThan(1), o = select(near, a, e), wb = select(near, u, v.oneMinus()), wc = select(near, v, u.oneMinus());
    const flat = o.xy.mul(float(1).sub(wb).sub(wc)).add(b.xy.mul(wb)).add(c.xy.mul(wc));
    const lo = min(o.x, min(b.x, c.x)), w = vec3(step(o.x, lo.add(0.3)), step(b.x, lo.add(0.3)), step(c.x, lo.add(0.3)));
    const range = (p, q, r) => max(p, max(q, r)).sub(min(p, min(q, r)));
    const split = inF.and(max(range(a.x, b.x, c.x), range(e.x, b.x, c.x)).greaterThan(CLIFF)).and(min(min(a.w, b.w), min(c.w, e.w)).lessThan(-1.5));
    const dFoot = dot(w, vec3(o.y, b.y, c.y)).div(dot(w, vec3(1))), wt = vec3(float(1).sub(wb).sub(wc), wb, wc);
    const inside = flat.x.add(dot(wt, mix(vec3(o.y, b.y, c.y), vec3(-0.5), w)));
    // (For the pixels, just the snow at the foot, and w = -2: see colorNode.)
    const foot = vec2(walls === 'pixel' ? lo : max(lo, inside.sub(dFoot)), dFoot), wall = split.and(range(o.x, b.x, c.x).greaterThan(LEDGE));
    return vec4(select(split, select(wall, foot, flat), m.xy), m.z, select(inF, select(wall, float(-2), float(-1)), m.w));
  };
}

// Snow heaped up in the trail map's G (×0.22 m): rims and clumps up to 1.5, more where sliding snow
// piles up (and below 0, snow that slid away).
const GMAX = 6;

// ---------- loose snow, live ----------
// Round Chuck, disturbed snow keeps moving after it's disturbed: wherever the snow surface (the
// settled snow, pressed down by prints and heaped up by rims, as the cover draws it) stands
// steeper than snow can hold, loose snow slides from the higher cell to the lower. The walls of
// a trench he ploughs slump into it, tall rims and flung clumps crumble, a dropped clump spreads,
// and snow knocked loose on a slope runs downhill.
//
// How much it holds depends on its age (the trail map's B: 1 where anything was just pressed or
// heaped, fading over half a minute, see makeRefill). Old snow has set: it's sticky and holds a
// steep wall. Freshly stirred-up snow is loose powder that barely sticks and slumps to about 36°.
// And snow that is already moving (A) keeps going down to a shallower slope (~27°) than it would
// start from: so a slide that starts on a slope runs on down it, carrying its freshness along,
// instead of stopping at the first cell. Steepness is judged on the surface smoothed over a few
// cells, so the small lumps in a rim survive and only real slopes give way.
//
// It works on the trail map itself, a pass that reads it and writes a copy, which is then copied
// back (so everything reading the trail map keeps reading the same texture). Each pass moves snow
// between each cell and its eight neighbours, in amounts worked out the same way from both sides,
// so none is made or lost. Snow that arrives in a pressed cell fills the print first, then heaps
// up; snow that leaves lowers the surface (G below 0), and what's left there can slide on. Only
// in a square ~26 m across round him, and only for a
// few seconds after something disturbed the snow.
function makeSlump(sample, trail, player) {
  const { size, res } = trail, texel = size / res;
  const PASSES = 2, RATE = 0.04, HALF = 13, R0 = 10, R1 = 12.5;   // (RATE: slow enough to see it slide, over a second or so)
  const rt = new THREE.RenderTarget(res, res, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  // (The trail map is drawn with v up and read top-down: a cell drawn at q is read at flip(q).
  // The pass draws a square round him, so a cell's own spot comes from where it's drawn.)
  const flip = (q) => vec2(q.x, float(1).sub(q.y));
  const q = positionWorld.xy, inv = 1 / res;
  const read = (t, di, dj) => textureLevel(t, flip(q.add(vec2(di * inv, dj * inv))), 0);
  // Where this cell is in the world: the copy of it (the map repeats every `size` m) nearest him.
  const near = (w, c) => w.add(floor(c.sub(w).div(size).add(0.5)).mul(size));
  const xz = vec2(near(q.x.mul(size), player.x), near(q.y.mul(size), player.y));
  const m = sample(xz), d = max(m.y, 0.05);
  // The settled snow's own slope, so it leans the right way on a hillside.
  const e = 0.5, base = (o) => { const s2 = sample(xz.add(o)); return s2.x.add(s2.y); };
  const gx = base(vec2(e, 0)).sub(base(vec2(-e, 0))).div(2 * e), gz = base(vec2(0, e)).sub(base(vec2(0, -e))).div(2 * e);
  // A cell's surface (relative to here), and how much of its snow is loose (heaped-up snow, and
  // unpressed snow above a thin clinging coat; pressed snow stays put).
  // (G below 0 is snow that slid away from here: dug out, not pressed, so what's left is as loose
  // as before. It refills like a print.)
  const gLo = d.div(-0.22);
  const surf = (t, di, dj) => gx.mul(di * texel).add(gz.mul(dj * texel)).sub(d.mul(clamp(t.x, 0, 1)).mul(0.85)).add(clamp(t.y, gLo, GMAX).mul(0.22));
  // (The settled snow under the surface only where something stirred it up itself, B near 1:
  // snow sliding through, which arrives less fresh, see `carried`, runs over it without digging
  // it out, or a slide would gouge a channel all the way down a slope.)
  const loose = (t) => clamp(t.y, 0, GMAX).mul(0.22).add(max(d.mul(float(1).sub(clamp(t.x, 0, 1).mul(0.85))).add(min(t.y, 0).mul(0.22)).mul(smoothstep(0.2, 0.03, t.x)).sub(0.05), 0).mul(smoothstep(0.7, 0.9, t.z)));
  // The 5×5 cells round this one, and the surface smoothed over 3×3 at each of the middle nine.
  const T = {}, H = {};
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { T[`${i},${j}`] = read(trail.texture, i, j); H[`${i},${j}`] = surf(T[`${i},${j}`], i, j); }
  const sm = (i, j) => { let sum = float(0); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum = sum.add(H[`${i + a},${j + b}`]); return sum.div(9); };
  const c = T['0,0'], hc = sm(0, 0), lc = loose(c).mul(0.125);
  let gain = float(0), moved = float(0), carried = c.z;
  for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const n = T[`${di},${dj}`], hn = sm(di, dj);
    // What holds between the two: the fresher, and the more on the move, of the two decides (so
    // both cells agree on it).
    const fr = smoothstep(0, 0.6, max(c.z, n.z)), mv = max(c.w, n.w).mul(fr);
    const repose = mix(mix(float(0.95), float(0.72), fr), float(0.5), mv), cohesion = mix(float(0.07), float(0.006), fr);
    const lim = repose.mul(texel * Math.hypot(di, dj)).add(cohesion);
    // (Downhill on the surface itself, and on the smoothed surface too, so a lump doesn't count as
    // a slope; never on the smoothed surface alone, which can lean the other way: snow then ran
    // uphill into a cell that only looked lower, and grew spikes.)
    const hr = H['0,0'], hrn = H[`${di},${dj}`];
    const out = min(min(max(hr.sub(hrn).sub(lim), 0), max(hc.sub(hn).sub(lim), 0)).mul(RATE), lc);             // from here to there
    const inn = min(min(max(hrn.sub(hr).sub(lim), 0), max(hn.sub(hc).sub(lim), 0)).mul(RATE), loose(n).mul(0.125));   // from there to here
    gain = gain.add(inn).sub(out); moved = moved.add(inn).add(out);
    carried = max(carried, select(inn.greaterThan(1e-4), min(n.z, 0.6), float(0)));   // (arriving snow is loose too)
  }
  const fade = float(1).sub(smoothstep(R0, R1, length(xz.sub(player))));
  gain = gain.mul(fade);
  // Into the books: arriving snow fills the print first, then heaps up; leaving snow lowers it.
  const R = clamp(c.x, 0, 1), G = clamp(c.y, gLo, GMAX), up = max(gain, 0), down = max(gain.negate(), 0);
  const fill = min(up, R.mul(d).mul(0.85));
  const R2 = R.sub(fill.div(d.mul(0.85))), G2 = clamp(G.add(up.sub(fill).sub(down).div(0.22)), gLo, GMAX);
  // Moving: kept up while snow passes through, else it comes to rest in a fraction of a second.
  const W2 = max(c.w.mul(0.985), smoothstep(0.0002, 0.0016, moved.mul(fade)));
  // A square round him, drawn once for each copy of it the repeating map needs.
  const span = (2 * HALF) / size;
  const pass = (colorNode) => {
    const mat = new THREE.MeshBasicNodeMaterial({ blending: THREE.NoBlending, depthTest: false, depthWrite: false });
    mat.outputNode = colorNode;   // (written as is: as a colour, the dug-out snow's G below 0 came out as 0)
    const scene = new THREE.Scene(), geo = new THREE.PlaneGeometry(1, 1);
    for (let k = 0; k < 4; k++) { const quad = new THREE.Mesh(geo, mat); quad.scale.set(span, span, 1); quad.frustumCulled = false; scene.add(quad); }
    return scene;
  };
  const relax = pass(vec4(R2, G2, max(carried, c.z), W2));
  const back = pass(textureLevel(rt.texture, flip(q), 0));
  const cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const place = (scene, u, v) => {
    // (One copy where he is; others across whichever edges of the map the square crosses.)
    const us = [u, u < span / 2 ? u + 1 : u > 1 - span / 2 ? u - 1 : null], vs = [v, v < span / 2 ? v + 1 : v > 1 - span / 2 ? v - 1 : null];
    let k = 0;
    for (const a of us) for (const b of vs) { const quad = scene.children[k++]; quad.visible = a !== null && b !== null; if (quad.visible) quad.position.set(a, b, 0); }
  };
  return (renderer) => {
    const u = ((player.value.x / size) % 1 + 1) % 1, v = ((player.value.y / size) % 1 + 1) % 1;
    place(relax, u, v); place(back, u, v);
    const prev = renderer.getRenderTarget();
    for (let i = 0; i < PASSES; i++) {
      renderer.setRenderTarget(rt); renderer.render(relax, cam);
      renderer.setRenderTarget(trail.rt); renderer.render(back, cam);
    }
    renderer.setRenderTarget(prev);
  };
}

// ---------- snow refilling prints ----------
// Fresh snow slowly fills every print and trench back in, and the wind wears heaps down. Not
// evenly: where it's sheltered (the deep drifts in the lee of houses and walls, see settle.js)
// snow piles in faster and the wind barely touches the heaps; out in the open, on the windswept
// spots with only a thin layer, prints fill slowly and heaps blow away. And it all fills faster
// while it snows hard. Stirred-up snow sets over about half a minute (B), and stops moving (A).
function makeRefill(sample, trail, player) {
  const { size } = trail;
  const q = positionWorld.xy, uDT = uniform(0), uFall = uniform(0.5);
  const near = (w, c) => w.add(floor(c.sub(w).div(size).add(0.5)).mul(size));
  const xz = vec2(near(q.x.mul(size), player.x), near(q.y.mul(size), player.y));
  const shelter = smoothstep(0.35, 0.8, sample(xz).y);
  const k = (rate) => float(1).sub(exp(uDT.mul(rate).negate()));
  const mat = trail.decayMat;
  mat.colorNode = vec4(k(mix(float(0.5), float(2.2), shelter).mul(uFall.mul(1.2).add(0.4))), k(mix(float(2.5), float(0.7), shelter)), k(6), k(400));
  mat.uniforms.uDT = uDT; mat.uniforms.uFall = uFall;
  mat.needsUpdate = true;
}

// ---------- the snow cover ----------
// lamps: the uniforms holding the lamps nearest the camera (uLamps, uLampCount), for reflections.
export function makeSnowCover(map, trail, { lite = false, lamps = null } = {}) {
  // Square grids nested round the player, each twice as coarse as the one inside it: 6 cm apart
  // round him, 2 m at the rim. Each moves with him in steps of two of its own cells, so every
  // vertex stands on a fixed spot in the world (on the snow map's own corners, from 1 m down), and
  // the shape they make holds still as he moves. (One warped grid that slid along with him changed
  // its shape where the ground is steep: the snow's edge along every wall flickered.)
  const H = lite ? 40 : 56, FINE = 1 / 16, LEVELS = 6, RIM = 92;   // (H: cells from the middle to the edge of each, a multiple of 4)
  const levels = [];
  for (let l = 0; l < LEVELS; l++) {
    const s = FINE * 2 ** l, h = l === LEVELS - 1 ? RIM / s : H, n = 2 * h + 1;
    const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3), spacing = new Float32Array(n * n).fill(s);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { const k = (b * n + a) * 3; pos[k] = (a - h) * s; pos[k + 2] = (b - h) * s; nor[k + 1] = 1; }
    // On the outer edge only every other vertex is used, those the next grid out has too, so there
    // are no cracks between them.
    const id = (a, b) => { if (a === 0 || a === 2 * h) b -= b % 2; if (b === 0 || b === 2 * h) a -= a % 2; return b * n + a; };
    // The hole where the finer grid lies: that can be one cell over either way, so there's a list of
    // triangles for each of the four cases, one after another. (Split along the same diagonal as
    // the ground: see L.terrainHeight.)
    const idx = [], starts = [];
    for (const [ox, oz] of l ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]) {
      starts.push(idx.length);
      const x0 = h - H / 2 + ox, z0 = h - H / 2 + oz;
      for (let b = 0; b < 2 * h; b++) for (let a = 0; a < 2 * h; a++) {
        if (l && a >= x0 && a < x0 + H && b >= z0 && b < z0 + H) continue;
        const A = id(a, b), B = id(a + 1, b), C = id(a, b + 1), D = id(a + 1, b + 1);
        if (A !== C && C !== D && A !== D) idx.push(A, C, D);
        if (A !== D && D !== B && A !== B) idx.push(A, D, B);
      }
    }
    starts.push(idx.length);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    // How far apart the vertices are (m): the trail map is averaged over that much for the mesh's
    // shape (see trailSoft), else a print's edge running across the coarser grids is snapped to
    // them, a staircase of steps.
    g.setAttribute('aSpacing', new THREE.BufferAttribute(spacing, 1));
    g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    levels.push({ s, g, starts });
  }
  const player = uniform(new THREE.Vector2());
  const plain = mapSampler(map), sample = mapSampler(map, 'mesh'), sampleSnow = mapSampler(map, 'pixel');
  const size = trail.size, tex = trail.texture;
  if (!/[?&]slump=0/.test(location.search)) trail.slump = makeSlump(plain, trail, player);
  makeRefill(plain, trail, player);
  const trailAt = (xz) => textureLevel(tex, vec2(xz.x.div(size), float(1).sub(xz.y.div(size))), 0);
  // The shape the mesh takes: the trail softened over a few centimetres, as loose snow slumps.
  // The walls of a print then lean a little, so the mesh follows them smoothly, without the
  // sawtooth a sheer cliff leaves between its vertices.
  // Where the vertices are farther apart than that, it's averaged over the gap between them (a
  // 3×3 tent), so an edge becomes a smooth ramp between vertices instead of steps along the grid.
  // (The pixels still shade every print's edge crisply, from the trail map itself.)
  // (Eased toward the next grid's spacing near each grid's edge, so they meet without a seam.)
  const xz = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xz, own = attribute('aSpacing', 'float');
  const away = abs(xz.sub(player)), reach = own.mul(H);
  const gap = own.mul(clamp(max(away.x, away.y).sub(reach.mul(0.7)).div(reach.mul(0.3).sub(own.mul(2))), 0, 1).add(1));
  const sr = max(float(0.07), gap.mul(0.5));
  const trailSoft = (xz) => {
    let sum = trailAt(xz).mul(4);
    for (const [a, b, w] of [[1, 0, 2], [-1, 0, 2], [0, 1, 2], [0, -1, 2], [1, 1, 1], [1, -1, 1], [-1, 1, 1], [-1, -1, 1]]) sum = sum.add(trailAt(xz.add(vec2(sr.mul(a), sr.mul(b)))).mul(w));
    return sum.div(16);
  };
  const fadeFar = (xz) => smoothstep(60, 90, length(xz.sub(player)));
  const fadeTrail = (xz) => float(1).sub(smoothstep(22, 30, length(xz.sub(player))));
  // The smooth shape of the snow, for the vertex normal: taken a map cell apart, so the slope
  // eases across cells instead of jumping at their edges (that drew the grid as creases).
  // Footprints add their own slope per pixel, below.
  const base = (m, q) => m.x.add(m.y).sub(fadeFar(q).mul(m.y.add(0.35)));   // far away it tucks under the ground's own snow
  // (Taken farther apart out where the vertices are, so it's as smooth as the shape they make.)
  const e = max(float(1.0), gap);
  const [[mL, hL], [mR, hR], [mD, hD], [mU, hU]] = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([a, b]) => { const q = xz.add(vec2(e.mul(a), e.mul(b))), m = sample(q); return [m, base(m, q)]; });
  const objN = normalize(vec3(hL.sub(hR), e.mul(2), hD.sub(hU)));
  const m0 = sample(xz), ft0 = fadeTrail(xz), t0 = trailSoft(xz);
  const d0 = m0.y;
  // Beside a wall (1) or not (0): there the pixels check that what they draw really lies on the snow.
  const levelsBy = [m0, mL, mR, mD, mU].map((m) => m.x), besideWall = smoothstep(0.6, 0.9, levelsBy.reduce((a, b) => max(a, b)).sub(levelsBy.reduce((a, b) => min(a, b))).div(e));
  // The surface before anything pressed into it: walls and steps are judged on this, never on the
  // prints, so the sides of a deep print or trench stay solid snow instead of opening into holes.
  const hBase = m0.x.add(d0).sub(fadeFar(xz).mul(d0.add(0.35)));
  // Pressed down by prints (to 15% of the depth at most), pushed up by rims and mounds.
  // (G below 0: snow that slid away, see makeSlump.)
  const hC = hBase.sub(d0.max(0).mul(clamp(t0.r, 0, 1)).mul(0.85).mul(ft0)).add(clamp(t0.g, d0.max(0).div(-0.22), GMAX).mul(0.22).mul(ft0));
  // Packed into one varying: GPUs allow only ~16 values between the vertex and pixel stages, and
  // with the shadow lookups five separate ones overflowed it (the cover then silently didn't draw).
  // (Each value gets its own slot: packing two into one number broke where the GPU blended it
  // between vertices, drawing thin false lines along every step in the packed value.)
  const vPack = varying(vec4(t0.r.mul(ft0), t0.g.mul(ft0), m0.y.max(0), m0.z));
  // (The normal travels as x and z only, y rebuilt below, to make room for the base height.)
  // (w: the ground itself, under the snow, for where the cover gives way: see colorNode.)
  // (z: the steepness; in the town's fine map, where that's -1, -1 - besideWall.)
  const vNS = varying(vec4(objN.x, objN.z, select(m0.w.lessThan(-0.5), besideWall.negate().sub(1), m0.w), m0.x));
  const vPress = vPack.x, vRim = vPack.y, vDepth = vPack.z, vStreet = vPack.w, vSlope = vNS.z, vGround = vNS.w;

  const mat = new THREE.MeshStandardNodeMaterial({ color: '#f7faff', roughness: 0.9 });
  mat.positionNode = vec3(positionGeometry.x, hC, positionGeometry.z);
  // Footprints shade per pixel: the trail's slope read straight from the map, added to the
  // smooth terrain normal from the vertices (crisp prints, whatever the mesh density).
  // Read smoothly (a cubic B-spline, from four filtered taps): plain filtering is flat within each
  // map texel, so its slope jumps at their edges, and a print's wall crossing the texels at a slant
  // lit up as a sawtooth of facets along it.
  const res = trail.res;
  const bspline = (p) => {
    const st = p.mul(res).sub(0.5), i = floor(st), f = st.sub(i), f2 = f.mul(f), f3 = f2.mul(f);
    const w0 = float(1).sub(f).pow(3).div(6), w1 = f3.mul(3).sub(f2.mul(6)).add(4).div(6);
    const w2 = f3.mul(-3).add(f2.mul(3)).add(f.mul(3)).add(1).div(6), w3 = f3.div(6);
    const g0 = w0.add(w1), g1 = w2.add(w3);
    const h0 = i.sub(0.5).add(w1.div(g0)).div(res), h1 = i.add(1.5).add(w3.div(g1)).div(res);
    const T = (x, y) => textureLevel(tex, vec2(x, y), 0);
    return T(h0.x, h0.y).mul(g0.x).add(T(h1.x, h0.y).mul(g1.x)).mul(g0.y).add(T(h0.x, h1.y).mul(g0.x).add(T(h1.x, h1.y).mul(g1.x)).mul(g1.y));
  };
  const pxH = (q) => { const t = bspline(vec2(q.x.div(size), float(1).sub(q.y.div(size)))); return clamp(t.g, vPack.z.div(-0.22), GMAX).mul(0.22).sub(clamp(t.r, 0, 1).mul(0.85).mul(vPack.z)); };
  const pe = 0.05, wq = positionWorld.xz, ftp = fadeTrail(wq);
  const gx = pxH(wq.add(vec2(pe, 0))).sub(pxH(wq.sub(vec2(pe, 0)))).div(2 * pe).mul(ftp);
  const gz = pxH(wq.add(vec2(0, pe))).sub(pxH(wq.sub(vec2(0, pe)))).div(2 * pe).mul(ftp);
  const vN = vec3(vNS.x, float(1).sub(vNS.x.mul(vNS.x)).sub(vNS.y.mul(vNS.y)).max(0.04).sqrt(), vNS.y);
  mat.normalNode = transformNormalToView(normalize(vN.div(vN.y.max(0.2)).sub(vec3(gx, 0, gz))));
  // The cut sides of prints and trenches: snow seen side-on, a little bluer and dimmer than the top.
  const cut = smoothstep(0.8, 3.0, length(vec2(gx, gz)));
  const wp = positionWorld;
  const pr = clamp(vPress, 0, 1);
  // Streets: trampled, with wheel tracks and the odd cobble peeking through; slush at the edges.
  const onStreet = float(1).sub(smoothstep(0.9, 1.05, vStreet));
  const track = max(exp(vStreet.sub(0.45).div(0.2).pow(2).negate()), exp(vStreet.div(0.25).pow(2).negate()).mul(0.6)).mul(onStreet);
  const trampled = max(onStreet, float(1).sub(smoothstep(0.22, 0.3, vDepth)));
  const wet = slush(wp.xz, smoothstep(0.6, 0.95, vStreet).mul(onStreet)).mul(trampled);
  // Ice glazing the wheel ruts in long patches, and the slush: both shine like wet glass.
  const ice = track.mul(smoothstep(0.5, 0.68, noise2(wp.xz.mul(vec2(0.22, 0.5)).add(9)))).mul(trampled).mul(float(1).sub(pr));
  const shine = max(wet, ice.mul(0.9));
  const pp = max(prints(wp.xz, 0), prints(wp.xz.add(0.23), 11).mul(0.8)).mul(trampled);
  let col = vec3(0.97, 0.98, 1.0).mul(mix(0.55, 1.0, snowAO(wp)));
  col = col.mul(mix(vec3(1), vec3(0.86, 0.88, 0.94), trampled.mul(0.6)));
  col = col.mul(mix(vec3(1), vec3(0.88, 0.91, 0.97), pp.mul(0.7)));
  const cobble = mix(vec3(0.5, 0.45, 0.42), vec3(0.6, 0.55, 0.5), hash2(floor(wp.xz.mul(vec2(2.4, 2.8)))));
  const bare = track.mul(smoothstep(0.55, 0.8, noise2(wp.xz.mul(0.8)))).mul(0.75);
  col = mix(col, cobble, bare);
  col = mix(col, col.mul(vec3(0.5, 0.5, 0.53)), wet);
  col = mix(col, col.mul(vec3(0.62, 0.68, 0.78)), ice);
  col = mix(col, vec3(0.52, 0.62, 0.86), pr.mul(0.85)).mul(float(1).sub(pr.mul(0.25))).mul(clamp(vRim, 0, 1).mul(0.06).add(1));
  col = mix(col, col.mul(vec3(0.84, 0.89, 0.98)), cut.mul(0.7));
  // Prints and lumps in the light; snow cut away where it would hang down a wall.
  mat.colorNode = Fn(() => {
    // Where the ground is too steep to hold snow (a wall, a step between two legs of a hairpin; the
    // bake marks those), the cover gives way. (Judged on the ground, not the snow on it: a tall
    // drift banked steeply against a house is snow, and was cut away in triangles, showing what
    // was under it.)
    const bp = vec3(positionWorld.x, vGround, positionWorld.z);
    const fN = normalize(cross(dFdx(bp), dFdy(bp)));
    If(vSlope.greaterThan(-0.5).and(abs(fN.y).lessThan(0.45).or(vSlope.greaterThan(1.6))), () => { Discard(); });
    // In town, the snow itself ends at the walls (endAtWalls). What's left to cut away is any of the
    // mesh showing on a wall above the snow at its foot, and any sheet of it hanging between two far
    // apart vertices, one above a wall and one below: where it's well above the snow there.
    If(vSlope.lessThan(-1.01), () => {
      const s = sampleSnow(positionWorld.xz);
      const over = positionWorld.y.sub(s.x.add(s.y)).sub(max(vRim, 0).mul(0.22));
      If(over.greaterThan(select(s.w.lessThan(-1.5), float(0.12), float(0.3))), () => { Discard(); });
    });
    return col;
  })();
  mat.roughnessNode = mix(float(0.9), 0.1, shine);
  if (new URLSearchParams(location.search).has('snowdbg')) { mat.colorNode = vec3(vPress, vRim, varying(fadeTrail(xz))); mat.emissiveNode = mat.colorNode; }
  const nl = nightLight(wp);
  const uNight = reference('value', 'float', SNOW_UNIFORMS.uNight);
  // Reflections in the wet and icy patches: the sky, the warm light of the windows and lamps
  // beyond, and each nearby lamp as a long wavering streak of light, as on a wet street at night.
  const reflect = Fn(() => {
    const Vc = normalize(cameraPosition.sub(wp)), d = Vc.negate();
    const R = vec3(d.x, Vc.y, d.z);                                    // mirrored in the level surface
    const ripple = noise2(wp.xz.mul(3.1)).sub(0.5).mul(0.014).add(noise2(wp.xz.mul(11)).sub(0.5).mul(0.006));
    const skyN = mix(vec3(0.05, 0.07, 0.15), vec3(0.01, 0.015, 0.05), R.y.max(0).pow(0.5));
    const skyD = mix(vec3(0.7, 0.8, 0.94), vec3(0.32, 0.52, 0.84), R.y.max(0).pow(0.6));
    const sum = mix(skyD, skyN, uNight).toVar();
    // Light from the windows and lamps a few metres beyond, along the reflected ray.
    sum.addAssign(nightLight(wp.add(vec3(R.x, 0, R.z).normalize().mul(3.5))).mul(1.4));
    if (lamps) {
      const L = uniformArray(lamps.uLamps.value, 'vec3'), count = reference('value', 'float', lamps.uLampCount);
      const side = normalize(cross(d, vec3(0, 1, 0)));
      // Only where it can show (wet or icy patches, at night): elsewhere the loop over the lamps
      // ran for every pixel of snow on screen and was multiplied by nothing. (Just arithmetic in
      // the branch, no texture reads, so it's allowed to differ from pixel to pixel.)
      If(shine.mul(uNight).greaterThan(0.001), () => { Loop(lamps.uLamps.value.length, ({ i }) => {
        const lp = L.element(i);
        const m = vec3(lp.x, wp.y.mul(2).sub(lp.y), lp.z);            // the lamp's mirror image
        const dm = normalize(m.sub(cameraPosition)).sub(d);
        const ah = dot(dm, side).add(ripple), av = dm.y;
        const fall = float(1).div(length(lp.sub(wp)).mul(length(lp.sub(wp))).mul(0.004).add(1));
        const streak = exp(ah.div(0.01).pow(2).add(av.div(0.09).pow(2)).negate()).mul(3.2).add(exp(ah.div(0.03).pow(2).add(av.div(0.2).pow(2)).negate()).mul(0.5));
        sum.addAssign(vec3(1.0, 0.72, 0.42).mul(streak).mul(fall).mul(step(float(i), count.sub(0.5))).mul(uNight));
      }); });
    }
    // Water and ice reflect little straight down and nearly everything at a glance.
    const F = float(0.03).add(pow(float(1).sub(Vc.y.max(0)), 5).mul(0.97));
    return sum.mul(F.mul(0.85).add(0.15)).mul(shine);
  })();
  mat.emissiveNode = sparkle(wp, pr.oneMinus().mul(shine.oneMinus()).mul(mix(float(1), dot(nl, vec3(0.33)).mul(3).add(0.25), uNight))).add(col.mul(nl).mul(1.15)).add(reflect);
  mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -2;

  const group = new THREE.Group();
  for (const l of levels) {
    l.mesh = new THREE.Mesh(l.g, mat); l.mesh.frustumCulled = false; l.mesh.receiveShadow = true;
    group.add(l.mesh);
  }
  const update = (px, pz) => {
    // Centred on the player (not the camera: swinging the camera round him would change the snow).
    player.value.set(px, pz);
    levels.forEach(({ s, g, starts, mesh }, l) => {
      const at = (v, step) => Math.floor(v / step) * step, x = at(px, 2 * s), z = at(pz, 2 * s);
      mesh.position.set(x, 0, z);
      // Which way over the finer grid is, so its hole goes there.
      const v = l ? Math.round((at(px, s) - x) / s) + 2 * Math.round((at(pz, s) - z) / s) : 0;
      g.setDrawRange(starts[v], starts[v + 1] - starts[v]);
    });
  };
  update(0, 0);
  return { mesh: group, update };
}

// ---------- snowfall on the GPU ----------
// U: the uniforms of the game's main flake set (time, wind, gust, camera, box, how much is falling).
export function makeComputeSnow(map, U, { count = 60000 } = {}) {
  const pos = instancedArray(count, 'vec3'), vel = instancedArray(count, 'vec3');
  const uTime = reference('value', 'float', U.uTime), uGust = reference('value', 'float', U.uGust), uFall = reference('value', 'float', U.uFall);
  const uCam = reference('value', 'vec3', U.uCam), uWind = reference('value', 'vec3', U.uWind), uVel = reference('value', 'vec3', U.uVel);   // (how far the wind has blown; how fast it blows now)
  const box = vec3(80, 46, 80), dt = uniform(0.016);
  const sample = mapSampler(map);
  const idx = float(instanceIndex);
  const rnd = (k) => hash(idx.mul(1.37).add(k));
  const init = Fn(() => {
    pos.element(instanceIndex).assign(uCam.add(vec3(rnd(1), rnd(2), rnd(3)).sub(0.5).mul(box)));
    vel.element(instanceIndex).assign(vec3(0));
  })().compute(count);
  const update = Fn(() => {
    const p = pos.element(instanceIndex), v = vel.element(instanceIndex);
    const h0 = rnd(0), fall = h0.mul(0.9).add(0.55);
    // Swirling turbulence that drifts with the wind, stronger in gusts.
    const turb = mx_noise_vec3(p.mul(0.09).add(vec3(uTime.mul(0.15), uTime.mul(0.05), 0)).sub(uWind.mul(0.06))).mul(uGust.mul(2.2).add(0.7));
    const target = uVel.mul(rnd(7).mul(0.35).add(0.7)).add(turb).add(vec3(0, fall.negate(), 0));
    v.assign(v.add(target.sub(v).mul(float(1).sub(exp(dt.mul(-2.5))))));
    p.assign(p.add(v.mul(dt)));
    // Keep each flake within the box round the camera (wrap sideways).
    const rel = p.sub(uCam);
    p.x.assign(uCam.x.add(mod(rel.x.add(box.x.mul(0.5)), box.x).sub(box.x.mul(0.5))));
    p.z.assign(uCam.z.add(mod(rel.z.add(box.z.mul(0.5)), box.z).sub(box.z.mul(0.5))));
    // Landed on the snow (or fell out of the box): born again up top.
    const m = sample(p.xz), ground = m.x.add(m.y);
    If(p.y.lessThan(ground).or(p.y.lessThan(uCam.y.sub(box.y.mul(0.5)))), () => {
      p.assign(vec3(uCam.x.add(rnd(fract(uTime.mul(0.37)).mul(977).add(11)).sub(0.5).mul(box.x)), uCam.y.add(box.y.mul(0.5)), uCam.z.add(rnd(fract(uTime.mul(0.29)).mul(911).add(23)).sub(0.5).mul(box.z))));
      v.assign(vec3(0));
    });
  })().compute(count);

  const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  mat.positionNode = pos.toAttribute();
  const k = hash(float(instanceIndex).add(31));
  mat.scaleNode = float(0.03).add(k.mul(0.035)).add(k.pow(10).mul(0.05));
  const d = length(uv().sub(0.5));
  const shown = step(hash(float(instanceIndex).add(53)), uFall);
  const depthCam = length(positionWorld.sub(cameraPosition));
  mat.colorNode = vec3(1);
  mat.opacityNode = smoothstep(0.5, 0.12, d).mul(shown).mul(0.75).mul(smoothstep(0.3, 1.5, depthCam));
  const sprite = new THREE.Sprite(mat);
  sprite.count = count; sprite.frustumCulled = false;
  let inited = false;
  return {
    mesh: sprite,
    update(renderer, delta) {
      if (!inited) { renderer.compute(init); inited = true; }
      dt.value = Math.min(delta, 0.05);
      renderer.compute(update);
    },
  };
}
