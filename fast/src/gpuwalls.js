// Wall materials for the WebGPU renderer, with real surface depth.
//
//   BAKE    at load, each wall material (timber framing, plaster, brick, stone, clapboard...) is
//           painted once by the GPU into tileable textures: colour (unpainted, and with white
//           paint, so one bake serves every paint colour), height and roughness. Everything in
//           a bake repeats exactly across its tile.
//   DRAW    walls sample those textures. Near the camera each pixel marches through the
//           height map along the line of sight (parallax occlusion mapping): mortar sinks
//           behind the stones, timbers stand proud of the plaster, boards overlap, and it all
//           shifts as you move. Ledges cast short shadows downward, crevices darken, and the
//           lighting follows the relief. Weathering that depends on where a wall stands
//           (grime and frost at its foot, rain streaks, lamplight at night) is added live.
//
// Each surface has named variants (wallvariants.js); materials.html lays them side by side.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, Break, vec2, vec3, vec4, float, uv, attribute, vertexColor, positionGeometry, normalGeometry, positionView, normalView, positionWorld,
  reference, texture, mix, smoothstep, floor, fract, sin, abs, min, max, clamp, step, length, normalize, sqrt, mod, pow, dot, cross,
  dFdx, dFdy, log2, exp2, mat3, int, cos,
} from 'three/tsl';
import { hash2, noise2, nightLight, copyBasics } from './gpumats.js';
import { BUILDING_U, SURF, interleaveAttributes, SWING_AMP } from './buildmat.js';
import { SNOW_UNIFORMS } from './snow/look.js';
import { wallPicks, WALL_VARIANTS } from './wallvariants.js';

const GAIN = 1.6;          // relief exaggeration (storybook, not survey-grade)
const POM_FAR = 18;        // metres: parallax marching nearer than this
const TAU = Math.PI * 2;

// ---------- periodic noise and cells (so every bake tiles seamlessly) ----------
function pnoise(p, per) {
  const i = floor(p), f = fract(p), u = f.mul(f).mul(f.mul(-2).add(3));
  const P = vec2(per[0], per[1]), big = vec2(per[0] * 8, per[1] * 8);
  const H = (ox, oy) => hash2(mod(i.add(vec2(ox, oy)).add(big), P));
  return mix(mix(H(0, 0), H(1, 0), u.x), mix(H(0, 1), H(1, 1), u.x), u.y);
}
function periodic(T) {
  const P = (k) => { const kk = Array.isArray(k) ? k : [k, k]; return [Math.max(1, Math.round(T[0] * kk[0])), Math.max(1, Math.round(T[1] * kk[1]))]; };
  const n = (q, k, off = 0) => { const p = P(k); return pnoise(q.mul(vec2(p[0] / T[0], p[1] / T[1])).add(off), p); };
  const fbm = (q, k, off = 0) => {
    const kk = Array.isArray(k) ? k : [k, k], m = (f) => kk.map((x) => x * f);
    return n(q, kk, off).mul(0.5).add(n(q, m(2), float(off).add(3.1)).mul(0.3)).add(n(q, m(4), float(off).add(7.7)).mul(0.2));
  };
  // A hash per cell, the cells repeating every p.
  const h = (cell, p, salt = 0) => hash2(mod(cell.add(vec2(p[0] * 8, p[1] * 8)), vec2(p[0], p[1])).add(salt));
  // Cells (stones, cracks): nearest and second-nearest point distances, and the cell's id.
  const vor = (q, k, off = 0) => {
    const p = P(k), pp = q.mul(vec2(p[0] / T[0], p[1] / T[1])).add(off);
    const i = floor(pp), f = fract(pp);
    const f1 = float(8).toVar(), f2 = float(8).toVar(), id = float(0).toVar();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const g = vec2(dx, dy), cell = i.add(g);
      const o = vec2(h(cell, p), h(cell, p, 17.3)).mul(0.75).add(0.125);
      const d = length(g.add(o).sub(f));
      If(d.lessThan(f1), () => { f2.assign(f1); f1.assign(d); id.assign(h(cell, p, 5.1)); })
        .ElseIf(d.lessThan(f2), () => { f2.assign(d); });
    }
    return { f1, f2, id, edge: f2.sub(f1) };
  };
  return { T, n, fbm, h, vor };
}

// Running-bond bricks, nx across and ny up the tile (ny even).
function brickFace(q, c, X, nx, ny, { mortarC = vec3(0.6, 0.57, 0.53), mixed = 0, snow = 0 } = {}) {
  const bx = X.T[0] / nx, by = X.T[1] / ny;
  const row = floor(q.y.div(by));
  const g = vec2(q.x.div(bx).add(mod(row, 2).mul(0.5)), q.y.div(by));
  const f = fract(g), id = floor(g), hb = X.h(id, [nx, ny]);
  const e = min(min(f.x, f.x.oneMinus()).mul(bx), min(f.y, f.y.oneMinus()).mul(by));
  const mortar = float(1).sub(smoothstep(0.006, 0.014, e));
  const chip = smoothstep(0.6, 0.8, X.n(q, 13, hb.mul(31))).mul(float(1).sub(smoothstep(0.015, 0.045, e)));
  let col = c.mul(hb.mul(0.34).add(0.78)).mul(X.n(q, 11).mul(0.16).add(0.91));
  if (mixed) col = mix(col, mix(vec3(0.2, 0.12, 0.11), vec3(0.34, 0.2, 0.15), X.h(id, [nx, ny], 4.4)), step(0.55, hb).mul(mixed));
  col = mix(col, col.mul(0.7), step(0.92, hb));
  col = mix(col, col.mul(0.82).add(vec3(0.05)), chip.mul(0.7));
  col = mix(col, mortarC.mul(X.n(q, 25).mul(0.14).add(0.86)), mortar);
  const lodged = mortar.mul(step(0.5, f.y)).mul(smoothstep(0.45, 0.6, X.n(q, [2.2, 9]))).mul(snow);
  col = mix(col, vec3(0.93, 0.95, 1.0), lodged);
  // Each brick a soft pillow, rounded at its edges; chips bite into the corners.
  const h = sqrt(smoothstep(0.002, 0.03, e)).mul(0.014).add(X.n(q, 40, hb.mul(7)).mul(0.0025)).add(X.n(q, 9).mul(0.002)).sub(mortar.mul(0.008)).sub(chip.mul(0.01)).add(lodged.mul(0.01));
  return { col, h, mortar, id, f, hb, lodged };
}

// ---------- the surfaces (each returns colour, relief in metres, roughness) ----------
const WOOD = { storybook: vec3(0.33, 0.2, 0.12), close: vec3(0.17, 0.11, 0.075), cross: vec3(0.43, 0.41, 0.38) };

function timber(q, c, v, X) {
  const ST = X.T[1], bay = v === 'close' ? 0.62 : 1.5, nb = Math.round(X.T[0] / bay), top = ST - 0.09;
  const sv = fract(q.y.div(ST)).mul(ST), u = fract(q.x.div(bay)).mul(bay), bayI = floor(q.x.div(bay));   // (wraps: tiles are baked with a margin)
  const wr = 0.1, wp = v === 'close' ? 0.07 : 0.09, wb = 0.075;
  let dRail = min(abs(sv.sub(0.09)), abs(sv.sub(top)));
  if (v === 'close') dRail = min(dRail, abs(sv.sub(1.15)));
  const nRail = dRail.div(wr), nPost = min(u, float(bay).sub(u)).div(wp);
  let nBrace = float(9);
  const pick = X.h(vec2(bayI, 0), [nb, 1], 3);
  if (v === 'storybook') {
    const R = 0.75, cy = top - R;
    const kneeL = abs(length(vec2(u.sub(R), sv.sub(cy))).sub(R)).div(wb).add(step(R, u).mul(9)).add(step(sv, cy).mul(9));
    const kneeR = abs(length(vec2(u.sub(bay - R), sv.sub(cy))).sub(R)).div(wb).add(step(u, bay - R).mul(9)).add(step(sv, cy).mul(9));
    const RS = 1.35, flip = step(0.5, X.h(vec2(bayI, 0), [nb, 1], 9));
    const ux = mix(u, float(bay).sub(u), flip);
    const sweep = abs(length(vec2(ux.sub(bay + 0.05), sv.sub(0.09))).sub(RS)).div(wb).add(step(ux, bay - RS).mul(9)).add(step(0.62, pick).mul(9));
    nBrace = min(min(kneeL, kneeR), sweep);
  } else if (v === 'cross') {
    const H = top - 0.09, L = Math.hypot(H, bay);
    const d1 = abs(u.mul(H).sub(sv.sub(0.09).mul(bay))).div(L), d2 = abs(float(bay).sub(u).mul(H).sub(sv.sub(0.09).mul(bay))).div(L);
    nBrace = min(d1, d2).div(wb).add(step(0.55, pick).mul(9)).add(step(sv, 0.09).mul(9)).add(step(top, sv).mul(9));
  }
  const n = min(min(nRail, nPost), nBrace);
  const wood = float(1).sub(smoothstep(0.95, 1.03, n));
  const horiz = step(nRail, min(nPost, nBrace));
  const grain = mix(X.n(q, [30, 0.9]), X.n(q, [0.9, 30]), horiz);
  const check = smoothstep(0.92, 0.99, mix(X.n(q, [60, 1.3], 2), X.n(q, [1.3, 60], 2), horiz));
  const piece = mix(X.h(vec2(bayI, 0), [nb, 1], 5.5), X.h(vec2(0, 0), [1, 1], 7), horiz);
  let wc = WOOD[v].mul(grain.mul(0.4).add(0.76)).mul(piece.mul(0.22).add(0.88));
  wc = wc.mul(float(1).sub(check.mul(0.55)));
  // Snow dusting the top faces of the rails.
  const railC = sv.lessThan(1.3).select(float(0.09), float(top));
  const dust = wood.mul(horiz).mul(step(railC, sv)).mul(smoothstep(0.35, 0.8, nRail)).mul(smoothstep(0.4, 0.65, X.n(q, [3, 20])));
  wc = mix(wc, vec3(0.92, 0.94, 0.99), dust);
  // Lime plaster infill, lumpy, sunk well back from the timbers.
  const lumps = X.fbm(q, 2.6);
  let pc = c.mul(lumps.mul(0.14).add(0.88)).mul(X.n(q, 17).mul(0.06).add(0.97));
  let ph = lumps.mul(0.008).sub(0.012);
  if (v !== 'close') {
    const amt = v === 'storybook' ? 0.66 : 0.72;
    const patchN = X.fbm(q, 0.9, 11);
    const away = smoothstep(1.6, 2.2, n);
    const patch = smoothstep(amt, amt + 0.012, patchN).mul(away), rim = smoothstep(amt - 0.03, amt, patchN).sub(smoothstep(amt, amt + 0.012, patchN)).mul(away);
    const br = brickFace(q, vec3(0.6, 0.31, 0.22), X, 12, 30);
    pc = mix(pc.mul(float(1).add(rim.mul(0.08))), br.col.mul(0.85), patch);
    ph = mix(ph.add(rim.mul(0.005)), br.h.sub(0.03), patch);
  }
  // Timbers: rounded across their width, split along the grain.
  const beamH = sqrt(clamp(float(1).sub(n.mul(n)), 0, 1)).mul(0.03).add(0.022).sub(check.mul(0.008)).add(dust.mul(0.005)).add(grain.mul(0.002));
  return { col: mix(pc, wc, wood), h: mix(ph, beamH, wood), r: mix(float(0.95), mix(0.7, 0.9, dust), wood) };
}

function stucco(q, c, v, X) {
  if (v === 'chipped') {
    const st = c.mul(X.n(q, 18).mul(0.06).add(X.n(q, 2.3).mul(0.08)).add(0.91));
    const pn = X.fbm(q, 0.75, 4);
    const patch = smoothstep(0.69, 0.702, pn), rim = smoothstep(0.65, 0.69, pn).sub(patch);
    const br = brickFace(q, vec3(0.62, 0.32, 0.23), X, 12, 34);
    return { col: mix(st.mul(float(1).add(rim.mul(0.1))), br.col.mul(0.85), patch), h: mix(X.n(q, 3).mul(0.006).add(rim.mul(0.005)), br.h.sub(0.03), patch), r: mix(float(0.93), 0.88, patch) };
  }
  if (v === 'rough') {
    const sw = sin(length(fract(q.mul(vec2(1, 5 / 3))).sub(0.5)).mul(26).add(X.n(q, 2).mul(6)));
    const lumps = X.fbm(q, 3.3);
    return { col: c.mul(lumps.mul(0.12).add(0.91)).mul(sw.mul(0.025).add(1)), h: sw.mul(0.003).add(lumps.mul(0.016)).add(X.n(q, 30).mul(0.002)), r: float(0.97) };
  }
  const vc = X.vor(q, [1.3, 1.0], 2.3);
  const crack = float(1).sub(smoothstep(0.0, 0.022, vc.edge)).mul(smoothstep(0.45, 0.6, X.n(q, 1.7)));
  return { col: c.mul(X.n(q, 1.4).mul(0.08).add(0.94)).mul(float(1).sub(crack.mul(0.5))), h: X.n(q, 6).mul(0.003).sub(crack.mul(0.005)), r: float(0.8) };
}

function brick(q, c, v, X) {
  if (v === 'whitewash') {
    const br = brickFace(q, c, X, 8, 24);
    const wear = smoothstep(0.45, 0.62, X.fbm(q, 1.4)).mul(smoothstep(0.004, 0.012, br.h)).add(smoothstep(0.66, 0.74, X.fbm(q, 0.7, 9)).mul(0.6)).min(1);
    const paintC = vec3(0.9, 0.89, 0.85).mul(X.n(q, 9).mul(0.06).add(0.94));
    return { col: mix(paintC, br.col, wear.mul(0.85)), h: br.h.mul(0.85), r: mix(float(0.86), 0.9, wear) };
  }
  const br = brickFace(q, c, X, 8, 24, v === 'clinker' ? { mixed: 1, mortarC: vec3(0.45, 0.43, 0.4) } : { snow: 1 });
  let r = mix(float(0.88), 0.95, br.mortar);
  if (v === 'clinker') r = mix(r, 0.3, step(0.82, X.h(br.id, [8, 24], 9.1)).mul(br.mortar.oneMinus()));
  return { col: br.col, h: br.h, r };
}

function stone(q, c, v, X) {
  if (v === 'ashlar') {
    const CH = X.T[1] / 9, row = floor(q.y.div(CH));
    const k = floor(X.h(vec2(0, row), [1, 9], 7).mul(3)).add(4), len = float(X.T[0]).div(k);
    const g = vec2(q.x.div(len).add(X.h(vec2(0, row), [1, 9], 2)), q.y.div(CH)), f = fract(g);
    const hb = hash2(vec2(mod(floor(g.x), k), row).add(0.37));
    const e = min(min(f.x, f.x.oneMinus()).mul(len), min(f.y, f.y.oneMinus()).mul(CH));
    const joint = float(1).sub(smoothstep(0.005, 0.013, e));
    const chisel = sin(q.x.mul(TAU * 33 / X.T[0]).add(q.y.mul(TAU * 22 / X.T[1])).add(X.n(q, 8).mul(5))).mul(0.5).add(0.5);
    const col = mix(c.mul(hb.mul(0.25).add(0.82)).mul(chisel.mul(0.08).add(0.95)).mul(X.n(q, 6).mul(0.1).add(0.93)), c.mul(0.45), joint);
    return { col, h: smoothstep(0.0, 0.05, e).mul(0.014).add(chisel.mul(0.002)).sub(joint.mul(0.008)), r: float(0.9) };
  }
  const vc = X.vor(q, [2, 3], 0.7);
  const mortar = float(1).sub(smoothstep(0.05, 0.15, vc.edge));
  const dome = smoothstep(0.04, 0.5, vc.edge);
  const tint = mix(vec3(1.06, 1.0, 0.92), vec3(0.92, 0.96, 1.04), hash2(vec2(vc.id, 3)));
  let col = c.mul(tint).mul(vc.id.mul(0.45).add(0.7)).mul(X.n(q, 9).mul(0.18).add(0.89)).mul(dome.mul(0.18).add(0.86));
  col = mix(col, vec3(0.34, 0.33, 0.31).mul(X.n(q, 30).mul(0.2).add(0.8)), mortar);
  // Stones bulge out of mortar raked well back; a little snow sits on their tops.
  let h = pow(dome, 0.45).mul(0.042).add(X.fbm(q, 3.5, vc.id.mul(13)).mul(0.018)).add(X.n(q, 24).mul(0.003)).sub(mortar.mul(0.012));
  const lodged = mortar.mul(smoothstep(0.62, 0.72, X.n(q, [2, 7], 1.3))).mul(0.6);
  col = mix(col, vec3(0.92, 0.94, 0.99), lodged);
  h = h.add(lodged.mul(0.01));
  let r = mix(float(0.88), 0.97, mortar);
  if (v === 'mossy') {
    const moss = smoothstep(0.52, 0.7, X.n(q, 2.4)).mul(mortar.add(dome.oneMinus().mul(0.5)).min(1)).mul(0.75);
    col = mix(col, vec3(0.2, 0.27, 0.14).mul(X.n(q, 20).mul(0.3).add(0.8)), moss);
    const frost = smoothstep(0.58, 0.78, X.n(q, 16)).mul(dome);
    col = mix(col, vec3(0.86, 0.9, 0.98), frost.mul(0.45));
    r = mix(r, 0.55, frost);
  }
  return { col, h, r };
}

function clapboard(q, c, v, X) {
  const BH = X.T[1] / 12, f = fract(q.y.div(BH)), row = floor(q.y.div(BH));
  const grain = X.n(q, [0.8, 26]);
  const woodC = vec3(0.52, 0.4, 0.28).mul(grain.mul(0.3).add(0.8));
  // Each board wedge-shaped: thick at its foot where it laps over the one below.
  const h = float(1).sub(f).mul(0.024).add(smoothstep(0.0, 0.04, f).mul(0.004));
  const lap = mix(0.7, 1.0, smoothstep(0.0, 0.1, f));
  if (v === 'fresh') return { col: c.mul(lap).mul(grain.mul(0.04).add(0.98)), h, r: float(0.5) };
  if (v === 'worn') {
    const edge = max(float(1).sub(smoothstep(0.03, 0.14, f)), smoothstep(0.88, 0.98, f));
    const wear = smoothstep(0.62, 0.82, X.fbm(q, [1.1, 1.4]).add(edge.mul(0.12))).mul(edge.mul(0.7).add(0.3));
    return { col: mix(c.mul(grain.mul(0.05).add(0.96)), woodC, wear.mul(0.9)).mul(lap), h: h.sub(wear.mul(0.0015)), r: mix(float(0.62), 0.85, wear) };
  }
  const grey = vec3(0.56, 0.54, 0.5).mul(grain.mul(0.3).add(0.8));
  const cover = X.fbm(q, [2.2, 5], row.mul(0.37));
  const paintM = smoothstep(0.33, 0.35, cover), lift = smoothstep(0.33, 0.35, cover).sub(smoothstep(0.35, 0.4, cover));
  return { col: mix(grey, c.mul(0.95).mul(float(1).add(lift.mul(0.15))), paintM).mul(lap), h: h.add(paintM.mul(0.002)).add(lift.mul(0.003)), r: mix(float(0.88), 0.6, paintM) };
}

function planks(q, c, v, X) {
  const PH = X.T[1] / 12, PL = X.T[0] / 2, row = floor(q.y.div(PH)), f = fract(q.y.div(PH));
  const off = X.h(vec2(0, row), [1, 12], 3);
  const pr = floor(q.x.div(PL).add(off)), piece = mod(pr, 2), hb = X.h(vec2(piece, row), [2, 12]);
  const seam = smoothstep(0, 0.07, f).mul(smoothstep(1, 0.93, f));
  const butt = smoothstep(0, 0.008, float(0.5).sub(abs(fract(q.x.div(PL).add(off)).sub(0.5))));
  const kc = vec2(pr.sub(off).add(X.h(vec2(piece, row), [2, 12], 1).mul(0.6).add(0.2)).mul(PL), row.add(0.5).mul(PH));
  const knot = float(1).sub(smoothstep(0.012, 0.03, length(q.sub(kc).mul(vec2(1, 1.6))))).mul(step(0.55, hb));
  const grain = X.n(q, [1.3, 45], knot.mul(3));
  const base = v === 'aged' ? mix(vec3(0.5, 0.48, 0.45), c, 0.25) : c;
  let col = base.mul(hb.mul(0.3).add(0.82)).mul(grain.mul(0.24).add(0.83));
  col = mix(col, col.mul(0.45), knot.mul(0.8)).mul(mix(0.55, 1.0, seam)).mul(mix(0.6, 1, butt));
  let h = seam.mul(0.012).add(grain.mul(0.002)).mul(butt.mul(0.5).add(0.5));
  let r = float(0.78);
  if (v === 'aged') {
    const split = smoothstep(0.95, 0.99, X.n(q, [0.9, 80]));
    col = col.mul(float(1).sub(split.mul(0.5))); h = h.sub(split.mul(0.005)); r = float(0.92);
  }
  return { col, h, r };
}

function shingles(q, c, v, X) {
  const RH = X.T[1] / 10, SW = X.T[0] / 8, row = floor(q.y.div(RH));
  const jitter = v === 'mossy' ? X.h(vec2(floor(q.x.div(SW)), row), [8, 10]).mul(0.05) : float(0);
  const g = vec2(q.x.div(SW).add(mod(row, 2).mul(0.5)), q.y.add(jitter).div(RH));
  const f = fract(g).sub(vec2(0.5, 0)), d = length(vec2(f.x.mul(1.25), f.y)), hb = X.h(floor(g), [8, 10]);
  const edgeS = smoothstep(0.42, 0.5, d).mul(float(1).sub(smoothstep(0.5, 0.6, d)));
  let col = c.mul(hb.mul(0.22).add(0.86)).mul(float(1).sub(edgeS.mul(0.4))).mul(mix(0.75, 1.0, f.y));
  if (v === 'mossy') col = col.mul(0.85).mul(X.n(q, 4).mul(0.2).add(0.9));
  // Scales thicken toward their rounded bottom edge, lapping the row below.
  return { col, h: float(1).sub(f.y).mul(0.016).mul(float(1).sub(smoothstep(0.45, 0.55, d))).add(0.002), r: float(v === 'mossy' ? 0.92 : 0.7) };
}

function batten(q, c, v, X) {
  const f = fract(q.x.div(X.T[0] / 6)), bat = smoothstep(0.8, 0.84, f).mul(float(1).sub(smoothstep(0.96, 0.99, f)));
  const grain = X.n(q, [0.7, 22]);
  return { col: c.mul(bat.mul(0.08).add(0.93)).mul(grain.mul(0.07).add(0.95)), h: bat.mul(0.02).add(grain.mul(0.002)), r: float(0.75) };
}
function logs(q, c, v, X) {
  const LH = X.T[1] / 8, f = fract(q.y.div(LH)), rnd = sin(f.mul(Math.PI));
  const hh = X.h(vec2(0, floor(q.y.div(LH))), [1, 8], 1), grain = X.n(q, [0.7, 22]);
  return { col: c.mul(pow(rnd, 0.6).mul(0.5).add(0.5)).mul(hh.mul(0.2).add(0.88)).mul(grain.mul(0.14).add(0.9)), h: pow(rnd, 0.5).mul(0.06).add(grain.mul(0.003)), r: float(0.85) };
}
// Painted plaster (the hand-painted marquee walls: stripes, checks, bands): hand-troweled
// lumps under satin paint with soft brush strokes and the odd hairline crack.
function plain(q, c, v, X) {
  const lumps = X.fbm(q, 2.2), trowel = X.n(q, [3.5, 1.8], 2), brush = X.n(q, [2, 30], 4);
  const vc = X.vor(q, [1.6, 1.3], 0.9), crack = float(1).sub(smoothstep(0.0, 0.02, vc.edge)).mul(smoothstep(0.6, 0.75, X.n(q, 1.2, 6)));
  const col = c.mul(lumps.mul(0.1).add(0.93)).mul(brush.mul(0.05).add(0.975)).mul(float(1).sub(crack.mul(0.35)));
  return { col, h: lumps.mul(0.012).add(trowel.mul(0.004)).add(brush.mul(0.0012)).sub(crack.mul(0.004)), r: float(0.55) };
}

// ---------- joinery: window frames, doors, shutters ----------
const IRON = vec3(0.075, 0.07, 0.068);

function trim(q, c, v, X) {
  const grain = X.n(q, [38, 3]), brush = X.n(q, [22, 4], 5);   // running up the uprights
  if (v === 'weathered') {
    const vc = X.vor(q, [9, 7], 1.7);
    const craze = float(1).sub(smoothstep(0.0, 0.035, vc.edge));
    const bare = smoothstep(0.58, 0.66, X.fbm(q, 2.2, vc.id.mul(3))).max(craze.mul(smoothstep(0.45, 0.6, X.n(q, 3))));
    const wood = vec3(0.5, 0.47, 0.43).mul(grain.mul(0.35).add(0.75));
    const col = mix(c.mul(brush.mul(0.08).add(0.92)), wood, bare).mul(float(1).sub(craze.mul(0.4)));
    return { col, h: bare.mul(-0.0025).sub(craze.mul(0.0015)).add(grain.mul(0.001)), r: mix(float(0.6), 0.85, bare) };
  }
  // Thick enamel: brush strokes running along the wood, the grain just showing through.
  const col = c.mul(brush.mul(0.05).add(0.96)).mul(grain.mul(0.06).add(0.95));
  return { col, h: brush.mul(0.0012).add(grain.mul(0.0008)), r: float(0.38) };
}

function door(q, c, v, X) {
  if (v === 'panelled') {
    // Two columns by three rows of raised, bevelled panels in a frame of stiles and rails.
    const cx = fract(q.x.div(0.6)), rows = [0.15, 0.75, 1.3, 1.85];
    const y = fract(q.y.div(X.T[1])).mul(X.T[1]);
    const ry = y.lessThan(0.75).select(y.sub(0.15).div(0.6), y.lessThan(1.3).select(y.sub(0.75).div(0.55), y.sub(1.3).div(0.55)));
    const inY = step(0.15, y).mul(step(y, 1.85));
    const ex = min(cx.sub(0.12), float(0.88).sub(cx)).mul(0.6), ey = min(ry.sub(0.09), float(0.91).sub(ry)).mul(0.58);
    const e = min(ex, ey).mul(inY).sub(inY.oneMinus());          // distance into the panel (m), <0 on the frame
    const bevel = smoothstep(0.0, 0.05, e), groove = smoothstep(-0.006, 0.0, e).mul(float(1).sub(smoothstep(0.0, 0.006, e)));
    const h = mix(float(0.004), bevel.mul(0.012).add(0.0), step(0, e)).sub(groove.mul(0.006));
    const col = c.mul(X.n(q, [6, 26]).mul(0.06).add(0.95)).mul(float(1).sub(groove.mul(0.4))).mul(mix(1.0, 0.9, step(0, e).mul(bevel.oneMinus())));
    return { col, h, r: float(0.42) };
  }
  // Planks with V-joints, on two ledges held with iron straps and nails.
  const PW = X.T[0] / 8, f = fract(q.x.div(PW)), plank = floor(q.x.div(PW));
  const vj = smoothstep(0.0, 0.07, f).mul(smoothstep(1.0, 0.93, f));
  const hp = X.h(vec2(plank, 0), [8, 1]);
  const grain = X.n(q, [22, 1.4], hp.mul(9));
  const y = fract(q.y.div(X.T[1])).mul(X.T[1]);
  const ledge = (y0) => smoothstep(y0, y0 + 0.012, y).mul(float(1).sub(smoothstep(y0 + 0.13, y0 + 0.142, y)));
  const L = max(ledge(0.42), ledge(1.38));
  const strap = max(ledge(0.445).mul(step(y, 0.53)), ledge(1.405).mul(step(y, 1.49))).mul(step(fract(q.x.div(X.T[0])), 0.62));
  const nailC = vec2(plank.add(0.5).mul(PW), y.lessThan(1).select(float(0.49), float(1.45)));
  const nail = float(1).sub(smoothstep(0.008, 0.013, length(vec2(fract(q.x.div(PW)).sub(0.5).mul(PW), y.sub(nailC.y))))).mul(L);
  const wear = smoothstep(0.55, 0.8, X.fbm(q, 2.5)).mul(float(1).sub(smoothstep(0.1, 0.55, y)).add(smoothstep(0.7, 0.9, X.n(q, 3, 4)).mul(0.6)).min(1));
  let col = c.mul(hp.mul(0.18).add(0.86)).mul(grain.mul(0.16).add(0.9)).mul(mix(0.55, 1.0, vj));
  col = mix(col, vec3(0.42, 0.3, 0.2).mul(grain.mul(0.3).add(0.8)), wear.mul(0.8));
  col = mix(col, col.mul(0.9), L.mul(0.5));
  col = mix(col, IRON.mul(X.n(q, 30).mul(0.4).add(0.8)), max(strap, nail));
  const h = vj.mul(0.006).add(grain.mul(0.0015)).add(L.mul(0.014)).add(strap.mul(0.004)).add(nail.mul(0.006));
  return { col, h, r: mix(mix(float(0.55), 0.8, wear), 0.45, max(strap, nail)) };
}

function shutter(q, c, v, X) {
  if (v === 'boarded') {
    const BW = X.T[0] / 5, f = fract(q.x.div(BW)), seam = smoothstep(0.0, 0.06, f).mul(smoothstep(1.0, 0.94, f));
    const y = fract(q.y.div(X.T[1])).mul(X.T[1]);
    const bat = max(smoothstep(0.08, 0.09, y).mul(step(y, 0.2)), smoothstep(X.T[1] - 0.2, X.T[1] - 0.19, y).mul(step(y, X.T[1] - 0.09)));
    const dx = fract(q.x.div(X.T[0])).mul(X.T[0]);
    const diag = float(1).sub(smoothstep(0.05, 0.06, abs(y.sub(0.2).sub(dx.mul((X.T[1] - 0.4) / X.T[0]))))).mul(step(0.2, y)).mul(step(y, X.T[1] - 0.2));
    const brace = max(bat, diag), grain = X.n(q, [20, 1.2]);
    const col = c.mul(grain.mul(0.12).add(0.92)).mul(mix(0.6, 1.0, seam)).mul(mix(1.0, 0.92, brace));
    return { col, h: seam.mul(0.004).add(brace.mul(0.012)).add(grain.mul(0.001)), r: float(0.6) };
  }
  // Louvres: each slat leans out at its foot, a deep shadowed gap under it.
  const SL = X.T[1] / 10, f = fract(q.y.div(SL));
  const slat = float(1).sub(f).mul(0.013).mul(smoothstep(0.0, 0.1, f));
  const gap = float(1).sub(smoothstep(0.0, 0.12, f));
  const col = c.mul(X.n(q, [6, 30]).mul(0.06).add(0.95)).mul(mix(1.0, 0.3, gap)).mul(mix(0.82, 1.05, f));
  return { col, h: slat, r: float(0.5) };
}

// Fir boughs: three layers of needles crossing every which way, dark in the gaps between,
// lighter toward each needle's tip; frosted ones catch snow on the topmost tips.
function garland(q, c, v, X) {
  const col = c.mul(0.16).toVar(), h = float(-0.012).toVar();
  [[12, 0.0, 0.0], [18, 0.37, 0.006], [24, 0.71, 0.012]].forEach(([k, off, lift], li) => {
    const P = [Math.round(X.T[0] * k), Math.round(X.T[1] * k)];
    const p = q.mul(vec2(P[0] / X.T[0], P[1] / X.T[1])).add(off), cell = floor(p), f = fract(p).sub(0.5);
    for (const [ox, oy] of [[0, 0], [0.5, 0.25]]) {
      const cc = cell.add(vec2(ox * 7, oy * 13)), a = X.h(cc, P, 3 + li).mul(TAU), dir = vec2(sin(a), sin(a.add(1.5708)));
      const fo = f.add(vec2(ox, oy)).sub(floor(f.add(vec2(ox, oy)).add(0.5)));
      const t = clamp(dot(fo, dir), -0.46, 0.46), dseg = length(fo.sub(dir.mul(t)));
      const needle = float(1).sub(smoothstep(0.05, 0.1, dseg));
      const nh = float(lift).add(t.add(0.46).mul(0.006)).add(float(1).sub(dseg.div(0.1)).mul(0.002));
      const tip = smoothstep(0.1, 0.46, t);
      const nc = c.mul(mix(0.55, 1.15, tip)).mul(X.h(cc, P, 9 + li).mul(0.3).add(0.8));
      const on = needle.mul(step(h, nh));
      col.assign(mix(col, nc, on)); h.assign(mix(h, nh, on));
      if (v === 'frosted' && li === 2) {
        const frost = on.mul(tip).mul(step(0.55, X.h(cc, P, 17)));
        col.assign(mix(col, vec3(0.9, 0.93, 0.98), frost));
      }
    }
  });
  return { col, h, r: float(0.75) };
}

// Ice: frozen meltwater running down in ridges, with trapped bubbles; clear blue-white.
function ice(q, c, v, X) {
  const run = X.n(q, [26, 1.5]), fine = X.n(q, [70, 4], 3);
  const vc = X.vor(q, [16, 16], 4.1), bubble = float(1).sub(smoothstep(0.0, 0.1, vc.f1)).mul(step(0.8, vc.id));
  const col = mix(vec3(0.62, 0.78, 0.95), c, run.mul(0.5).add(0.3)).mul(fine.mul(0.1).add(0.92)).add(bubble.mul(0.15));
  return { col, h: run.mul(0.004).add(fine.mul(0.001)), r: float(0.06) };
}

// Tile size (m), relief range (m) and drawing function of each surface.
const SURFACES = {
  timber: { fn: timber, tile: (v) => [v === 'close' ? 3.1 : 3.0, 2.6], lo: -0.06, hi: 0.06 },
  stucco: { fn: stucco, tile: () => [3, 3], lo: -0.06, hi: 0.024 },
  brick: { fn: brick, tile: () => [2.4, 2.52], lo: -0.02, hi: 0.028 },
  stone: { fn: stone, tile: (v) => (v === 'ashlar' ? [3, 3.06] : [3, 3]), lo: -0.02, hi: 0.065 },
  clapboard: { fn: clapboard, tile: () => [2.4, 2.4], lo: -0.003, hi: 0.03 },
  wood: { fn: planks, tile: () => [4.6, 2.28], lo: -0.008, hi: 0.016 },
  shingles: { fn: shingles, tile: () => [2.4, 2.4], lo: 0, hi: 0.02 },
  batten: { fn: batten, tile: () => [2.52, 2.52], lo: 0, hi: 0.025 },
  logs: { fn: logs, tile: () => [2.72, 2.72], lo: 0, hi: 0.07 },
  plain: { fn: plain, tile: () => [3, 3], lo: -0.006, hi: 0.02 },
  trim: { fn: trim, tile: () => [1.2, 1.2], lo: -0.004, hi: 0.004 },
  door: { fn: door, tile: () => [1.2, 2.0], lo: -0.008, hi: 0.022 },
  ice: { fn: ice, tile: () => [0.6, 0.6], lo: 0, hi: 0.006 },
  garland: { fn: garland, tile: () => [0.6, 0.6], lo: -0.012, hi: 0.022 },
  shutter: { fn: shutter, tile: (v) => (v === 'boarded' ? [0.6, 1.4] : [0.6, 0.6]), lo: 0, hi: 0.016 },
};
const variantsOf = (fam) => Object.keys(WALL_VARIANTS[fam]?.variants ?? { std: 1 });

// ---------- baking ----------
// Bake the given [surface, variant] pairs into one atlas (two textures): t0 = colour with no
// paint (rgb) and relief (a, 0..1 over the surface's range); t1 = colour with white paint (rgb)
// and roughness (a). A wall's colour is then mix(t0, t1, paint): exact for these patterns,
// which are all linear in the paint colour. One atlas means one code path in the wall shader,
// whatever the surface: small enough for phone GPUs. Each tile is baked with a gutter of its
// own repeat around it, so sampling (and the first few mip levels) never bleeds into the next.
export async function bakeWalls(renderer, pairs, { res = 512, gutter = 32 } = {}) {
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)); quad.frustumCulled = false; scene.add(quad);
  const prev = { rt: renderer.getRenderTarget(), tone: renderer.toneMapping, space: renderer.outputColorSpace, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // store raw values, not display-encoded ones
  const flipped = await sampledFlipped(renderer, scene, cam, quad), rowsFlipped = await copyRowsFlipped(renderer, scene, cam, quad);
  const list = pairs.filter(([fam]) => SURFACES[fam]);
  const P = res + 2 * gutter, cols = Math.ceil(Math.sqrt(list.length)), rows = Math.ceil(list.length / cols), AW = cols * P, AH = rows * P;
  const mk = (w, h, type, mips) => {
    const rt = new THREE.RenderTarget(w, h, { type, depthBuffer: false, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter });
    rt.texture.colorSpace = THREE.NoColorSpace;
    return rt;
  };
  const atlas = [mk(AW, AH, THREE.HalfFloatType, true), mk(AW, AH, THREE.UnsignedByteType, true)];
  const tile = [mk(P, P, THREE.HalfFloatType, false), mk(P, P, THREE.UnsignedByteType, false)];
  renderer.setClearColor(0x000000, 0);
  for (const rt of atlas) { renderer.setRenderTarget(rt); renderer.clear(); }
  const entries = new Map();
  for (const [i, [fam, v]] of list.entries()) {
    const S = SURFACES[fam], T = S.tile(v), X = periodic(T);
    const col = i % cols, row = Math.floor(i / cols);
    for (const k of [0, 1]) {
      const mat = new THREE.MeshBasicNodeMaterial();
      mat.outputNode = Fn(() => {
        // Tile coordinates, gutter included; shifted a whole repeat so they're never negative.
        const t = (flipped ? vec2(uv().x, uv().y.oneMinus()) : uv()).mul(P).sub(gutter).div(res);
        const q = t.add(1).mul(vec2(T[0], T[1]));
        const s = S.fn(q, vec3(k), v, X);
        return vec4(clamp(s.col, 0, 1), k === 0 ? clamp(s.h.sub(S.lo).div(S.hi - S.lo), 0, 1) : clamp(s.r, 0.05, 1));
      })();
      quad.material = mat;
      renderer.setRenderTarget(tile[k]);
      renderer.render(scene, cam);
      renderer.copyTextureToTexture(tile[k].texture, atlas[k].texture, null, new THREE.Vector2(col * P, row * P));
      mat.dispose();
    }
    entries.set(`${fam}:${v}`, { col, row: rowsFlipped ? rows - 1 - row : row, T, lo: S.lo, hi: S.hi });
    await new Promise((r) => setTimeout(r, 0));
  }
  for (const rt of atlas) renderer.backend.generateMipmaps(rt.texture);
  tile.forEach((t) => t.dispose());
  renderer.setRenderTarget(prev.rt);
  renderer.toneMapping = prev.tone;
  renderer.outputColorSpace = prev.space;
  renderer.setClearColor(prev.clear, prev.alpha);
  quad.geometry.dispose();
  return { t0: atlas[0].texture, t1: atlas[1].texture, rt0: atlas[0], rt1: atlas[1], entries, res, gutter, P, AW, AH, maxL: Math.log2(gutter) };
}

// Whether copying a tile into the atlas counts rows from the other edge than sampling does:
// copy a white tile into the first row of a two-row target and see which half it shows up in.
async function copyRowsFlipped(renderer, scene, cam, quad) {
  const t = new THREE.RenderTarget(4, 4, { depthBuffer: false }), a = new THREE.RenderTarget(4, 8, { depthBuffer: false }), B = new THREE.RenderTarget(1, 1, { depthBuffer: false });
  a.texture.minFilter = a.texture.magFilter = THREE.NearestFilter;
  renderer.setClearColor(0x000000, 1); renderer.setRenderTarget(a); renderer.clear();
  const m1 = new THREE.MeshBasicNodeMaterial(); m1.outputNode = vec4(1, 1, 1, 1);
  quad.material = m1; renderer.setRenderTarget(t); renderer.render(scene, cam);
  renderer.copyTextureToTexture(t.texture, a.texture, null, new THREE.Vector2(0, 0));
  const m2 = new THREE.MeshBasicNodeMaterial(); m2.outputNode = vec4(texture(a.texture, vec2(0.5, 0.25)).rgb, 1);
  quad.material = m2; renderer.setRenderTarget(B); renderer.render(scene, cam);
  const px = await renderer.readRenderTargetPixelsAsync(B, 0, 0, 1, 1);
  m1.dispose(); m2.dispose(); t.dispose(); a.dispose(); B.dispose();
  return px[0] < 128;
}

// Whether a texture rendered here comes back upside down when sampled (backends differ): render
// a tiny target white in its top half, sample it near the top, and look.
async function sampledFlipped(renderer, scene, cam, quad) {
  const A = new THREE.RenderTarget(4, 4, { depthBuffer: false }), B = new THREE.RenderTarget(1, 1, { depthBuffer: false });
  A.texture.minFilter = A.texture.magFilter = THREE.NearestFilter;
  const m1 = new THREE.MeshBasicNodeMaterial(); m1.outputNode = vec4(vec3(step(0.5, uv().y)), 1);
  quad.material = m1; renderer.setRenderTarget(A); renderer.render(scene, cam);
  const m2 = new THREE.MeshBasicNodeMaterial(); m2.outputNode = vec4(texture(A.texture, vec2(0.5, 0.875)).rgb, 1);
  quad.material = m2; renderer.setRenderTarget(B); renderer.render(scene, cam);
  const px = await renderer.readRenderTargetPixelsAsync(B, 0, 0, 1, 1);
  m1.dispose(); m2.dispose(); A.dispose(); B.dispose();
  return px[0] < 128;
}

// The pairs the town needs for these picks, and every pair (for the material board).
export const pairsFor = (picks) => Object.keys(SURFACES).map((fam) => [fam, picks[fam] ?? variantsOf(fam)[0]]);
export const allPairs = () => Object.keys(SURFACES).flatMap((fam) => variantsOf(fam).map((v) => [fam, v]));

// ---------- drawing ----------
const WEATHER = {
  storybook: 0.8, close: 0.5, cross: 1, chipped: 0.8, rough: 0.5, cracked: 1, oldred: 0.8, clinker: 0.6, whitewash: 0.9,
  fieldstone: 0.6, ashlar: 0.4, mossy: 1, worn: 0.7, fresh: 0.25, peeling: 1, honey: 0.5, aged: 0.9, plain: 0.4, std: 0.5,
  fir: 0, frosted: 0, clear: 0, painted: 0.3, weathered: 0.8, planked: 0.6, panelled: 0.4, louvred: 0.4, boarded: 0.6,
};
const SURF_ORDER = ['timber', 'stucco', 'brick', 'stone', 'clapboard', 'wood', 'shingles', 'batten', 'logs', 'trim', 'door', 'shutter', 'garland', 'ice'];
const famOf = (id) => SURF_ORDER.find((k) => SURF[k] === id) ?? 'plain';

// baked: from bakeWalls. force: { surf, band } draws one surface everywhere (the board's panels).
export function wallNodeMaterial(src, { baked, picks = wallPicks(), force = null } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  m.vertexColors = false;   // the paint is read below; left on, the node system would multiply it in again
  const p = positionGeometry, ng = normalize(normalGeometry);
  const band = force ? float(force.band ? 1 : 0).greaterThan(0.5) : attribute('aBand', 'float').greaterThan(0.5);
  const sId = force ? float(force.surf) : band.select(float(SURF.stone), floor(attribute('aSurf', 'float').add(0.5)));
  const paint = force?.paint ? vec3(force.paint.r, force.paint.g, force.paint.b) : band.select(vec3(0.42, 0.4, 0.37), vertexColor().rgb);
  const arc = force ? float(-1) : attribute('aAlong', 'float');
  const A = baked;
  const pickOf = (fam) => picks[fam] ?? variantsOf(fam)[0];
  const entry = (fam) => A.entries.get(`${fam}:${pickOf(fam)}`) ?? [...A.entries.entries()].find(([k]) => k.startsWith(fam + ':'))?.[1] ?? A.entries.values().next().value;
  // Each surface's tile size, relief range, place in the atlas and weathering, picked by its id
  // (selects, not branches: the shader has one path for every surface).
  const param = (get) => {
    if (force) { const fam = force.band ? 'stone' : famOf(force.surf); return float(get(entry(fam), fam)); }
    let v = float(get(entry('plain'), 'plain'));
    for (const fam of SURF_ORDER) v = sId.equal(SURF[fam]).select(float(get(entry(fam), fam)), v);
    return v;
  };
  const Tx = param((E) => E.T[0]), Ty = param((E) => E.T[1]), lo = param((E) => E.lo), hi = param((E) => E.hi);
  const cellX = param((E) => E.col * A.P + A.gutter), cellY = param((E) => E.row * A.P + A.gutter), wthr = param((E, fam) => WEATHER[pickOf(fam)] ?? 0.5);

  const result = Fn(() => {
    const along = arc.greaterThanEqual(0).select(arc, abs(ng.x).greaterThan(abs(ng.z)).select(p.z.mul(ng.x.sign()), p.x.negate().mul(ng.z.sign())));
    // Level faces (a bridge deck, ledges, steps) are patterned in the ground plane; the wall
    // coordinates collapse to a point on them.
    const q = abs(ng.y).greaterThan(0.7).select(vec2(p.x, p.z), vec2(along, p.y));
    // The surface frame, from screen derivatives, computed up front (.toVar() pins them here:
    // WebGPU refuses derivatives inside branches, and the node system would otherwise write
    // them where they're first used).
    const pv = positionView, N = normalize(normalView);
    const dq1 = dFdx(q).toVar(), dq2 = dFdy(q).toVar(), dp1 = dFdx(pv).toVar(), dp2 = dFdy(pv).toVar();
    const dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
    const Tv = normalize(dp2perp.mul(dq1.x).add(dp1perp.mul(dq2.x))).toVar();
    const Bv = normalize(dp2perp.mul(dq1.y).add(dp1perp.mul(dq2.y))).toVar();
    const rho = max(length(dq1), length(dq2)).max(1e-5).toVar();    // metres per pixel
    const V = normalize(pv.negate()).toVar(), dist = length(pv).toVar();
    const Vt = vec3(dot(V, Tv), dot(V, Bv), dot(V, N).max(0.2)).toVar();

    const T = vec2(Tx, Ty), range = hi.sub(lo).mul(GAIN);
    const cell = vec2(cellX, cellY), size = vec2(A.AW, A.AH);
    const at = (u) => fract(u).mul(A.res).add(cell).div(size);          // tile coords -> atlas
    const lod = clamp(log2(rho.mul(A.res).div(min(Tx, Ty))), 0, A.maxL).toVar();
    const H = (u, l = lod) => texture(A.t0, at(u)).level(l).a;
    const uvP = q.div(T).toVar();
    // Parallax: march down the line of sight until it passes under the relief.
    If(dist.lessThan(POM_FAR), () => {
      const fade = float(1).sub(smoothstep(POM_FAR * 0.6, POM_FAR, dist));
      const STEPS = 14, R = fade.mul(range);
      const delta = Vt.xy.div(Vt.z).mul(R).div(T).div(STEPS).negate(), dz = R.div(STEPS);
      const cur = float(0).toVar(), prevUV = uvP.toVar(), prevDiff = float(0).toVar();
      Loop(STEPS, () => {
        const diff = float(1).sub(H(uvP)).mul(R).sub(cur);
        If(diff.lessThanEqual(0), () => {
          const w = diff.div(diff.sub(prevDiff).min(-1e-6));
          uvP.assign(mix(uvP, prevUV, w));
          Break();
        });
        prevUV.assign(uvP); prevDiff.assign(diff);
        uvP.addAssign(delta); cur.addAssign(dz);
      });
    });
    const h0 = H(uvP);
    // Lighting follows the relief (slopes from neighbouring texels, wider when far).
    const e = exp2(lod).div(A.res);
    const hx = H(uvP.add(vec2(e, 0))).sub(h0).mul(range).div(e.mul(Tx));
    const hy = H(uvP.add(vec2(0, e))).sub(h0).mul(range).div(e.mul(Ty));
    const nrm = normalize(N.sub(Tv.mul(hx)).sub(Bv.mul(hy)));
    // Crevices darker than their surroundings; ledges shadow what's just below them.
    const blur = H(uvP, min(lod.add(3), A.maxL));
    const cav = clamp(h0.sub(blur).mul(2.4).add(1), 0.55, 1.12);
    const above = H(uvP.add(vec2(0, float(0.035).div(Ty))));
    const shadow = clamp(above.sub(h0).mul(range).div(0.01), 0, 1);
    const c0 = texture(A.t0, at(uvP)).level(lod), c1 = texture(A.t1, at(uvP)).level(lod);
    const col = mix(c0.rgb, c1.rgb, paint).mul(cav).mul(float(1).sub(shadow.mul(0.42))).toVar();
    const rough = c1.a.toVar();
    // Weathering by where the wall stands: grime and damp at its foot, rain streaks, frost.
    const foot = float(1).sub(smoothstep(0.0, 1.3, p.y));
    const grime = foot.mul(wthr).mul(noise2(q.mul(vec2(1.2, 2))).mul(0.5).add(0.5));
    col.mulAssign(mix(vec3(1), vec3(0.7, 0.66, 0.62), grime));
    rough.assign(mix(rough, rough.mul(0.8), grime));
    const streak = smoothstep(0.6, 0.85, noise2(vec2(q.x.mul(2.6), p.y.mul(0.12)))).mul(noise2(vec2(q.x.mul(9), p.y.mul(0.5))).mul(0.6).add(0.4));
    col.mulAssign(float(1).sub(streak.mul(wthr).mul(0.16)));
    const frost = float(1).sub(smoothstep(0.0, 0.45, p.y)).mul(smoothstep(0.62, 0.8, noise2(q.mul(14)))).mul(wthr).mul(smoothstep(0.3, 0.7, h0));
    col.assign(mix(col, vec3(0.88, 0.92, 1.0), frost.mul(0.6)));
    return mat3(col, nrm, vec3(rough, h0, 0));
  })();
  // Hanging signs rock about their brackets: a slow swing with a quicker shiver on top.
  // Swinging signs move the wall's vertices, which some phones' WebGPU can't take (the walls
  // vanish), so it's opt-in for now: ?swing=1.
  if (!force && new URLSearchParams(location.search).get('swing') === '1') {
    // The hinge is packed into aAlong on sign vertices (see setSwing); everything else is left alone.
    const al = attribute('aAlong', 'float'), isSign = al.lessThan(-5);
    const code = al.negate().sub(10).max(0), y0 = floor(code.div(4096)).div(100), z0 = mod(code, 4096).sub(2048).div(100);
    const t = reference('value', 'float', BUILDING_U.uTime), ph = z0.mul(2.3).add(y0.mul(1.7));
    const ang = float(SWING_AMP).mul(sin(t.mul(1.3).add(ph)).mul(0.65).add(sin(t.mul(3.1).add(ph.mul(1.9))).mul(0.2)));
    const p0 = positionGeometry, vy = p0.y.sub(y0), vz = p0.z.sub(z0), c = cos(ang), s2 = sin(ang);
    const rotated = vec3(p0.x, y0.add(vy.mul(c)).sub(vz.mul(s2)), z0.add(vy.mul(s2)).add(vz.mul(c)));
    m.positionNode = isSign.select(rotated, p0);
  }
  const colN = result.element(int(0)), nrmN = result.element(int(1)), extra = result.element(int(2));
  m.colorNode = colN;
  m.normalNode = nrmN;
  const isIce = sId.equal(SURF.ice ?? 14).select(float(1), float(0));
  m.roughnessNode = mix(extra.x, float(0.04), isIce);
  // At night: lift each building by its own colour, and warm the walls near the street lamps.
  let emit = colN.mul(reference('value', 'float', BUILDING_U.nightLift));
  if (SNOW_UNIFORMS.uLightMap?.value) emit = emit.add(colN.mul(nightLight(positionWorld)).mul(float(1).sub(smoothstep(0.5, 6, p.y))).mul(0.9));
  // Ice catches the light: a cold rim at a glance, glints, and a strong glow where lamps and
  // lit windows reach it (light carried down through the icicle).
  const rim = pow(float(1).sub(max(dot(normalize(positionView.negate()), normalize(normalView)), 0)), 3);
  const nlI = SNOW_UNIFORMS.uLightMap?.value ? nightLight(positionWorld) : vec3(0);
  const glint = step(0.985, hash2(floor(positionWorld.xz.mul(40)).add(floor(positionWorld.y.mul(40))))).mul(1.5);
  emit = emit.add(vec3(0.75, 0.88, 1.0).mul(rim.mul(0.35).add(glint)).add(nlI.mul(2.2)).mul(isIce));
  m.emissiveNode = emit;
  return m;
}

// Compile a material on a tiny wall-like mesh and report whether the GPU accepted it (shader
// errors only show up as validation errors on the device, not as exceptions).
export async function compilesHere(renderer, material) {
  const dev = renderer.backend?.device;
  const g = new THREE.BoxGeometry(1, 1, 1), n = g.attributes.position.count;
  const fill = (k, v) => new THREE.BufferAttribute(new Float32Array(n * k).fill(v), k);
  g.setAttribute('color', fill(3, 0.8)); g.setAttribute('aSurf', fill(1, 9)); g.setAttribute('aBand', fill(1, 0)); g.setAttribute('aAlong', fill(1, 1));
  interleaveAttributes(g);
  // Test what the lot buildings actually use: instances with a tint, which take vertex buffers too.
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
  const im = new THREE.InstancedMesh(g, material, 2);
  for (let i = 0; i < 2; i++) { im.setMatrixAt(i, new THREE.Matrix4()); im.setColorAt(i, new THREE.Color(1, 1, 1)); }
  cam.position.set(0, 0, 3); scene.add(im);
  let ok = true, msg = '';
  // three.js creates pipelines asynchronously and reports a failure (e.g. too many vertex
  // buffers) through console.error rather than the error scope, so listen there too.
  const logged = [], origError = console.error;
  console.error = (...args) => { logged.push(args.map(String).join(' ')); origError.apply(console, args); };
  if (dev) dev.pushErrorScope('validation');
  try { await renderer.compileAsync(scene, cam); } catch (e) { msg = String(e?.message ?? e); ok = false; } finally { console.error = origError; }
  if (dev) { const err = await dev.popErrorScope(); if (err) { msg = err.message; ok = false; } }
  const failed = logged.find((m) => /pipeline/i.test(m));
  if (failed) { msg = failed; ok = false; }
  g.dispose();
  return { ok, msg };
}
