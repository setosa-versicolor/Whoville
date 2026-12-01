// Wall materials for the WebGPU renderer: every surface the building kit uses (timber framing,
// plaster, brick, stone, clapboard, planks, shingles...), painted procedurally from the
// building's own coordinates, now with real material behaviour:
//   - relief: proud timbers with rounded edges, bevelled and chipped bricks, domed stones in
//     sunken mortar, lapped boards, all bent into the lighting (and darkened in the crevices);
//   - roughness: glazed bricks and fresh paint catch the light, plaster and stone stay matte;
//   - weathering: grime and damp at the foot of the wall, rain streaks, frost, snow caught on
//     ledges and in joints, plaster knocked away to show the brick behind;
//   - lamplight: walls near the street lamps are warmed by them at night.
// Each surface has a few named variants (wallvariants.js); the material board (materials.html)
// shows them side by side, and the town uses the picked one for each.
import * as THREE from 'three/webgpu';
import {
  Fn, If, vec2, vec3, vec4, float, attribute, vertexColor, positionGeometry, normalGeometry, positionWorld, cameraPosition, reference,
  mix, smoothstep, floor, fract, sin, dot, abs, min, max, clamp, step, length, normalize, sqrt, mod, pow, bumpMap,
} from 'three/tsl';
import { hash2, noise2, nightLight, copyBasics } from './gpumats.js';
import { BUILDING_U, SURF } from './buildmat.js';
import { SNOW_UNIFORMS } from './snow/look.js';
import { wallPicks } from './wallvariants.js';

// ---------- helpers ----------
const fbm = (p) => noise2(p).mul(0.5).add(noise2(p.mul(2.07).add(3.1)).mul(0.3)).add(noise2(p.mul(4.31).add(7.7)).mul(0.2));
const FAR = 60;   // metres: beyond this, walls draw their average look (farSurface)
const lum = (c) => dot(c, vec3(0.299, 0.587, 0.114));
// Colour, relief (m) and roughness travel together in one vec4: rgb, and roughness in the whole
// part of alpha with relief in the fraction (exact, as it never crosses a vertex boundary).
const pack = (col, h, r) => vec4(col, floor(clamp(r, 0.05, 1).mul(20).add(0.5)).add(clamp(h, -0.2, 0.2).add(0.25)));

// Cells for stones and cracks: distances to the nearest and second-nearest point, and an id.
function voronoi(p) {
  const i = floor(p), f = fract(p);
  const f1 = float(8).toVar(), f2 = float(8).toVar(), id = float(0).toVar();
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const g = vec2(dx, dy), cell = i.add(g);
    const o = vec2(hash2(cell), hash2(cell.add(17.3))).mul(0.75).add(0.125);
    const d = length(g.add(o).sub(f));
    If(d.lessThan(f1), () => { f2.assign(f1); f1.assign(d); id.assign(hash2(cell.add(5.1))); })
      .ElseIf(d.lessThan(f2), () => { f2.assign(d); });
  }
  return { f1, f2, id, edge: f2.sub(f1) };
}

// A running-bond brick grid: per-brick id, position within it, and distance to its edge (m).
function brickGrid(q, bx, by) {
  const row = floor(q.y.div(by));
  const g = vec2(q.x.div(bx).add(mod(row, 2).mul(0.5)), q.y.div(by));
  const f = fract(g), id = floor(g), h = hash2(id);
  const e = min(min(f.x, f.x.oneMinus()).mul(bx), min(f.y, f.y.oneMinus()).mul(by));
  return { f, id, h, e };
}

// Brick for plaster to fall away from (and for whole brick walls).
function brickFace(q, c, { bx = 0.3, by = 0.105, mortarC = vec3(0.74, 0.71, 0.66), mix: mixed = 0, snow = 0 } = {}) {
  const B = brickGrid(q, bx, by);
  const mortar = float(1).sub(smoothstep(0.007, 0.015, B.e));
  const chip = smoothstep(0.62, 0.8, noise2(q.mul(13).add(B.h.mul(31)))).mul(float(1).sub(smoothstep(0.02, 0.045, B.e)));
  let col = c.mul(B.h.mul(0.34).add(0.78)).mul(noise2(q.mul(11)).mul(0.14).add(0.92));
  if (mixed) col = mix(col, mix(vec3(0.24, 0.14, 0.13), vec3(0.36, 0.22, 0.16), hash2(B.id.add(4.4))), step(0.55, B.h).mul(mixed));
  col = mix(col, col.mul(0.72), step(0.92, B.h));                     // the odd overburnt one
  col = mix(col, col.mul(0.8).add(vec3(0.05)), chip.mul(0.7));         // chipped corners show paler
  col = mix(col, mortarC.mul(noise2(q.mul(25)).mul(0.12).add(0.88)), mortar);
  // Snow lodged on the top of each brick, in the joint above it.
  const lodged = mortar.mul(step(0.5, B.f.y)).mul(smoothstep(0.45, 0.6, noise2(q.mul(vec2(2.2, 9))))).mul(snow);
  col = mix(col, vec3(0.93, 0.95, 1.0), lodged);
  const h = smoothstep(0.006, 0.03, B.e).mul(0.014).sub(mortar.mul(0.006)).sub(chip.mul(0.008)).add(lodged.mul(0.008));
  return { col, h, mortar, B, lodged };
}

// ---------- the surfaces ----------
const WOOD = { storybook: vec3(0.33, 0.2, 0.12), close: vec3(0.17, 0.11, 0.075), cross: vec3(0.43, 0.41, 0.38) };

function timber(q, c, v) {
  const ST = 2.6, bay = v === 'close' ? 0.62 : 1.5, top = ST - 0.09;
  const sv = fract(q.y.div(ST)).mul(ST), u = fract(q.x.div(bay)).mul(bay), bayI = floor(q.x.div(bay)), stI = floor(q.y.div(ST));
  const wr = 0.1, wp = v === 'close' ? 0.07 : 0.09, wb = 0.075;
  // Distances, in beam widths, to the rails (sills and plates), posts and braces.
  let dRail = min(abs(sv.sub(0.09)), abs(sv.sub(top)));
  if (v === 'close') dRail = min(dRail, abs(sv.sub(1.15)));
  const nRail = dRail.div(wr);
  const nPost = min(u, u.oneMinus().add(bay - 1)).div(wp);
  let nBrace = float(9);
  const pick = hash2(vec2(bayI, stI.add(3)));
  if (v === 'storybook') {
    // Curved knee braces in the top corners, and in some bays a sweeping one from the sill.
    const R = 0.75, cy = top - R;
    const kneeL = abs(length(vec2(u.sub(R), sv.sub(cy))).sub(R)).div(wb).add(step(R, u).mul(9)).add(step(sv, cy).mul(9));
    const kneeR = abs(length(vec2(u.sub(bay - R), sv.sub(cy))).sub(R)).div(wb).add(step(u, bay - R).mul(9)).add(step(sv, cy).mul(9));
    const RS = 1.35, flip = step(0.5, hash2(vec2(bayI, stI)));
    const ux = mix(u, float(bay).sub(u), flip);
    const sweep = abs(length(vec2(ux.sub(bay + 0.05), sv.sub(0.09))).sub(RS)).div(wb).add(step(ux, bay - RS).mul(9)).add(step(0.62, pick).mul(9));
    nBrace = min(min(kneeL, kneeR), sweep);
  } else if (v === 'cross') {
    const H = top - 0.09, L = Math.hypot(H, bay);
    const d1 = abs(u.mul(H).sub(sv.sub(0.09).mul(bay))).div(L), d2 = abs(float(bay).sub(u).mul(H).sub(sv.sub(0.09).mul(bay))).div(L);
    nBrace = min(d1, d2).div(wb).add(step(0.55, pick).mul(9)).add(step(sv, 0.09).mul(9)).add(step(top, sv).mul(9));
  }
  const n = min(min(nRail, nPost), nBrace);
  const wood = float(1).sub(smoothstep(0.96, 1.04, n));
  const horiz = step(nRail, min(nPost, nBrace));
  const grain = mix(noise2(vec2(q.x.mul(30), q.y.mul(0.9))), noise2(vec2(q.x.mul(0.9), q.y.mul(30))), horiz);
  const check = smoothstep(0.93, 0.99, mix(noise2(vec2(q.x.mul(60), q.y.mul(1.3))), noise2(vec2(q.x.mul(1.3), q.y.mul(60))), horiz));
  const piece = hash2(vec2(floor(q.x.div(bay).mul(horiz.oneMinus())), stI.add(horiz.mul(7))));
  let wc = WOOD[v].mul(grain.mul(0.35).add(0.78)).mul(piece.mul(0.22).add(0.88));
  wc = wc.mul(float(1).sub(check.mul(0.45))).mul(mix(1.0, 0.7, smoothstep(0.7, 1.0, n)));
  // Snow dusting the top face of the rails.
  const railC = sv.lessThan(1.3).select(float(0.09), float(top)), onTop = horiz.mul(step(railC, sv));
  const dust = wood.mul(onTop).mul(smoothstep(0.35, 0.8, nRail)).mul(smoothstep(0.4, 0.65, noise2(q.mul(vec2(3, 20)))));
  wc = mix(wc, vec3(0.92, 0.94, 0.99), dust);
  // The infill: lime plaster, lumpy, darker in the crevice against the timbers.
  const lumps = fbm(q.mul(2.6));
  let pc = c.mul(lumps.mul(0.12).add(0.9)).mul(noise2(q.mul(17)).mul(0.05).add(0.97));
  pc = pc.mul(mix(0.78, 1.0, smoothstep(1.0, 1.5, n)));
  let ph = lumps.mul(0.006).sub(0.004), pr = float(0.95);
  if (v !== 'close') {
    // Plaster fallen away to show the brick behind (most on the storybook frame).
    const amt = v === 'storybook' ? 0.68 : 0.74;
    const patchN = fbm(q.mul(0.9).add(hash2(vec2(bayI, stI)).mul(40)));
    const patch = smoothstep(amt, amt + 0.012, patchN).mul(smoothstep(1.6, 2.2, n));
    const rim = smoothstep(amt - 0.03, amt, patchN).sub(patch).mul(smoothstep(1.6, 2.2, n));
    const br = brickFace(q, vec3(0.6, 0.31, 0.22), { bx: 0.24, by: 0.085 });
    pc = mix(pc.mul(float(1).add(rim.mul(0.08))), br.col.mul(0.85), patch);
    ph = mix(ph.add(rim.mul(0.004)), br.h.sub(0.016), patch);
  }
  const col = mix(pc, wc, wood);
  const h = mix(ph, sqrt(clamp(float(1).sub(n.mul(n)), 0, 1)).mul(0.045).add(0.008).sub(check.mul(0.006)).add(dust.mul(0.004)), wood);
  return pack(col, h, mix(pr, mix(0.72, 0.9, dust), wood));
}

function stucco(q, c, v) {
  if (v === 'chipped') {
    const st = c.mul(noise2(q.mul(18)).mul(0.06).add(noise2(q.mul(2.3)).mul(0.07)).add(0.92));
    const pn = fbm(q.mul(0.75).add(4));
    const patch = smoothstep(0.7, 0.712, pn).mul(smoothstep(0.55, 0.75, lum(c)));
    const rim = smoothstep(0.66, 0.7, pn).mul(smoothstep(0.55, 0.75, lum(c))).sub(patch);
    const br = brickFace(q, vec3(0.62, 0.32, 0.23), { bx: 0.25, by: 0.088 });
    const col = mix(st.mul(float(1).add(rim.mul(0.1))), br.col.mul(0.85), patch);
    const h = mix(noise2(q.mul(3)).mul(0.005).add(rim.mul(0.004)), br.h.sub(0.018), patch);
    return pack(col, h, mix(0.93, 0.88, patch));
  }
  if (v === 'rough') {
    // Trowel swirls: arcs of slightly raised plaster in overlapping strokes.
    const sw = sin(length(fract(q.mul(vec2(1.1, 1.6))).sub(0.5)).mul(26).add(noise2(q.mul(2)).mul(6)));
    const lumps = fbm(q.mul(3.3));
    const h = sw.mul(0.0025).add(lumps.mul(0.012)).add(noise2(q.mul(30)).mul(0.002));
    const col = c.mul(lumps.mul(0.1).add(0.92)).mul(sw.mul(0.02).add(1));
    return pack(col, h, float(0.97));
  }
  // cracked
  const vc = voronoi(q.mul(vec2(1.3, 1.0)).add(2.3));
  const crack = float(1).sub(smoothstep(0.0, 0.022, vc.edge)).mul(smoothstep(0.45, 0.6, noise2(q.mul(1.7))));
  const col = c.mul(noise2(q.mul(1.4)).mul(0.08).add(0.94)).mul(float(1).sub(crack.mul(0.45)));
  return pack(col, noise2(q.mul(6)).mul(0.002).sub(crack.mul(0.004)), float(0.8));
}

function brick(q, c, v) {
  if (v === 'whitewash') {
    const br = brickFace(q, c, { bx: 0.3, by: 0.105 });
    const wear = smoothstep(0.45, 0.62, fbm(q.mul(1.4))).mul(smoothstep(0.004, 0.012, br.h)).add(smoothstep(0.66, 0.74, fbm(q.mul(0.7).add(9))).mul(0.6)).min(1);
    const paint = vec3(0.9, 0.89, 0.85).mul(noise2(q.mul(9)).mul(0.06).add(0.94));
    return pack(mix(paint, br.col, wear.mul(0.85)), br.h.mul(0.8).add(wear.mul(-0.001)), mix(0.86, 0.9, wear));
  }
  const br = brickFace(q, c, v === 'clinker' ? { mix: 1, mortarC: vec3(0.55, 0.53, 0.5) } : { snow: 1 });
  let r = mix(float(0.88), 0.95, br.mortar);
  if (v === 'clinker') r = mix(r, 0.32, step(0.82, hash2(br.B.id.add(9.1))).mul(br.mortar.oneMinus()));   // glazed headers
  return pack(br.col, br.h, r);
}

function stone(q, c, v, py) {
  if (v === 'ashlar') {
    const row = floor(q.y.div(0.34)), len = hash2(vec2(row, 7)).mul(0.4).add(0.5);
    const g = vec2(q.x.div(len).add(hash2(vec2(row, 2))), q.y.div(0.34)), f = fract(g), id = floor(g).add(row.mul(3.7)), h = hash2(id);
    const e = min(min(f.x, f.x.oneMinus()).mul(len), min(f.y, f.y.oneMinus()).mul(0.34));
    const joint = float(1).sub(smoothstep(0.006, 0.014, e));
    const chisel = sin(q.x.mul(70).add(q.y.mul(45)).add(noise2(q.mul(8)).mul(5))).mul(0.5).add(0.5);
    const col = mix(c.mul(h.mul(0.25).add(0.82)).mul(chisel.mul(0.07).add(0.95)).mul(noise2(q.mul(6)).mul(0.1).add(0.93)), c.mul(0.6), joint);
    const pillow = smoothstep(0.0, 0.06, e).mul(0.012);
    return pack(col, pillow.add(chisel.mul(0.0015)).sub(joint.mul(0.006)), float(0.9));
  }
  const vc = voronoi(q.mul(vec2(2.1, 3.0)).add(0.7));
  const mortar = float(1).sub(smoothstep(0.06, 0.16, vc.edge));
  const dome = smoothstep(0.05, 0.45, vc.edge);
  const tint = mix(vec3(1.06, 1.0, 0.92), vec3(0.92, 0.96, 1.04), hash2(vec2(vc.id, 3)));
  let col = c.mul(tint).mul(vc.id.mul(0.4).add(0.72)).mul(noise2(q.mul(9)).mul(0.16).add(0.9)).mul(dome.mul(0.15).add(0.88));
  const mc = vec3(0.36, 0.35, 0.33).mul(noise2(q.mul(30)).mul(0.2).add(0.8));
  col = mix(col, mc, mortar);
  let h = dome.mul(0.04).sub(mortar.mul(0.01));
  // Snow sitting on top of each stone (in the mortar above it).
  const lodged = mortar.mul(smoothstep(0.62, 0.72, noise2(q.mul(vec2(2, 7)).add(1.3)))).mul(0.6);
  col = mix(col, vec3(0.92, 0.94, 0.99), lodged);
  h = h.add(lodged.mul(0.008));
  let r = mix(float(0.88), 0.97, mortar);
  if (v === 'mossy') {
    const low = float(1).sub(smoothstep(0.0, 1.4, py));
    const moss = smoothstep(0.5, 0.7, noise2(q.mul(2.4))).mul(mortar.add(dome.oneMinus().mul(0.5)).min(1)).mul(low);
    col = mix(col, vec3(0.2, 0.27, 0.14).mul(noise2(q.mul(20)).mul(0.3).add(0.8)), moss.mul(0.85));
    const frost = smoothstep(0.55, 0.75, noise2(q.mul(16))).mul(low).mul(dome);
    col = mix(col, vec3(0.86, 0.9, 0.98), frost.mul(0.55));
    r = mix(r, 0.55, frost);
  }
  return pack(col, h, r);
}

function clapboard(q, c, v) {
  const BH = 0.2, f = fract(q.y.div(BH)), row = floor(q.y.div(BH));
  const grain = noise2(vec2(q.x.mul(0.8), q.y.mul(26)));
  const woodC = vec3(0.52, 0.4, 0.28).mul(grain.mul(0.3).add(0.8));
  const lap = mix(0.62, 1.0, smoothstep(0.0, 0.12, f)).mul(float(1).sub(smoothstep(0.9, 1.0, f).mul(0.08)));
  const h = float(1).sub(f).mul(0.02).add(smoothstep(0.0, 0.03, f).mul(0.004));
  if (v === 'fresh') return pack(c.mul(lap).mul(grain.mul(0.04).add(0.98)), h, float(0.5));
  if (v === 'worn') {
    const edge = max(float(1).sub(smoothstep(0.03, 0.14, f)), smoothstep(0.88, 0.98, f));
    const wear = smoothstep(0.62, 0.82, fbm(vec2(q.x.mul(1.1), q.y.mul(1.4))).add(edge.mul(0.12))).mul(edge.mul(0.7).add(0.3));
    const col = mix(c.mul(grain.mul(0.05).add(0.96)), woodC, wear.mul(0.9)).mul(lap);
    return pack(col, h.sub(wear.mul(0.0015)), mix(0.62, 0.85, wear));
  }
  // peeling: weathered grey wood, paint lifting off in flakes
  const grey = vec3(0.56, 0.54, 0.5).mul(grain.mul(0.3).add(0.8));
  const cover = fbm(q.mul(vec2(2.2, 5)).add(row.mul(0.37)));
  const paint = smoothstep(0.33, 0.35, cover), lift = smoothstep(0.33, 0.35, cover).sub(smoothstep(0.35, 0.4, cover));
  const col = mix(grey, c.mul(0.95).mul(float(1).add(lift.mul(0.15))), paint).mul(lap);
  return pack(col, h.add(paint.mul(0.0015)).add(lift.mul(0.002)), mix(0.88, 0.6, paint));
}

function planks(q, c, v) {
  const PH = 0.19, row = floor(q.y.div(PH)), f = fract(q.y.div(PH));
  const piece = floor(q.x.div(2.3).add(hash2(vec2(row, 3)))), h = hash2(vec2(row, piece));
  const seam = smoothstep(0, 0.06, f).mul(smoothstep(1, 0.94, f));
  const butt = smoothstep(0, 0.01, abs(fract(q.x.div(2.3).add(hash2(vec2(row, 3)))).sub(0.5)).sub(0.49).negate());
  const kc = vec2(piece.add(hash2(vec2(row, piece.add(1)))).mul(2.3), row.add(0.5).mul(PH));
  const knot = float(1).sub(smoothstep(0.012, 0.03, length(q.sub(kc).mul(vec2(1, 1.6))))).mul(step(0.55, h));
  const grain = noise2(vec2(q.x.mul(1.3), q.y.mul(45)).add(knot.mul(3)));
  const base = v === 'aged' ? mix(vec3(0.5, 0.48, 0.45), c, 0.25) : c;
  let col = base.mul(h.mul(0.3).add(0.82)).mul(grain.mul(0.22).add(0.84));
  col = mix(col, col.mul(0.45), knot.mul(0.8)).mul(mix(0.55, 1.0, seam)).mul(mix(0.6, 1, butt));
  let ht = seam.mul(0.01).add(grain.mul(0.0015));
  let r = float(0.78);
  if (v === 'aged') {
    const split = smoothstep(0.95, 0.99, noise2(vec2(q.x.mul(0.9), q.y.mul(80))));
    col = col.mul(float(1).sub(split.mul(0.5)));
    ht = ht.sub(split.mul(0.004)); r = float(0.92);
  }
  return pack(col, ht, r);
}

function shingles(q, c, v) {
  const RH = 0.24, row = floor(q.y.div(RH));
  const jitter = v === 'mossy' ? hash2(vec2(floor(q.x.div(0.3)), row)).mul(0.05) : float(0);
  const g = vec2(q.x.div(0.3).add(mod(row, 2).mul(0.5)), q.y.add(jitter).div(RH));
  const f = fract(g).sub(vec2(0.5, 0)), d = length(vec2(f.x.mul(1.25), f.y)), h = hash2(floor(g));
  const edgeS = smoothstep(0.42, 0.5, d).mul(float(1).sub(smoothstep(0.5, 0.6, d)));
  let col = c.mul(h.mul(0.22).add(0.86)).mul(float(1).sub(edgeS.mul(0.4))).mul(mix(0.78, 1.0, f.y));
  if (v === 'mossy') col = col.mul(0.85).mul(noise2(q.mul(4)).mul(0.2).add(0.9));
  return pack(col, f.y.mul(0.016).mul(float(1).sub(smoothstep(0.45, 0.55, d))), float(v === 'mossy' ? 0.92 : 0.7));
}

function simple(s, q, c) {
  const grain = noise2(vec2(q.x.mul(0.7), q.y.mul(22)));
  const out = vec4(0).toVar();
  If(s.equal(2), () => {                                // board and batten
    const f = fract(q.x.div(0.42)), bat = smoothstep(0.8, 0.84, f).mul(float(1).sub(smoothstep(0.96, 0.99, f)));
    out.assign(pack(c.mul(bat.mul(0.1).add(0.92)).mul(grain.mul(0.06).add(0.96)).mul(mix(1.0, 0.8, smoothstep(0.76, 0.8, f).sub(bat))), bat.mul(0.02), float(0.75)));
  }).ElseIf(s.equal(4), () => {                         // logs
    const f = fract(q.y.div(0.34)), rnd = sin(f.mul(3.14159));
    const hh = hash2(vec2(floor(q.y.div(0.34)), 1));
    out.assign(pack(c.mul(pow(rnd, 0.6).mul(0.5).add(0.5)).mul(hh.mul(0.2).add(0.88)).mul(grain.mul(0.14).add(0.9)), pow(rnd, 0.5).mul(0.07), float(0.85)));
  }).Else(() => {                                       // plain painted
    out.assign(pack(c.mul(fbm(q.mul(1.5)).mul(0.08).add(0.95)), noise2(q.mul(5)).mul(0.002), float(0.8)));
  });
  return out;
}

// How weathered each variant is (grime, rain streaks, frost at the foot).
const WEATHER = {
  storybook: 0.8, close: 0.5, cross: 1, chipped: 0.8, rough: 0.5, cracked: 1, oldred: 0.8, clinker: 0.6, whitewash: 0.9,
  fieldstone: 0.6, ashlar: 0.4, mossy: 1, worn: 0.7, fresh: 0.25, peeling: 1, honey: 0.5, aged: 0.9, plain: 0.4,
};

// One surface, by id (SURF in buildmat.js), using the given variant of each.
function surface(s, q, c, py, picks, inBand) {
  const out = vec4(0).toVar(), w = float(0.5).toVar();
  const fam = [
    [SURF.timber, () => timber(q, c, picks.timber), WEATHER[picks.timber]],
    [SURF.stucco, () => stucco(q, c, picks.stucco), WEATHER[picks.stucco]],
    [SURF.brick, () => brick(q, c, picks.brick), WEATHER[picks.brick]],
    [SURF.stone, () => stone(q, c, picks.stone, py), WEATHER[picks.stone]],
    [SURF.clapboard, () => clapboard(q, c, picks.clapboard), WEATHER[picks.clapboard]],
    [SURF.wood, () => planks(q, c, picks.wood), WEATHER[picks.wood]],
    [SURF.shingles, () => shingles(q, c, picks.shingles), picks.shingles === 'mossy' ? 0.9 : 0.4],
  ];
  if (inBand === true) { out.assign(stone(q, c, picks.stone, py)); w.assign(WEATHER[picks.stone]); return { out, w }; }
  let chain = null;
  for (const [id, fn, wt] of fam) {
    const body = () => { out.assign(fn()); w.assign(wt); };
    chain = chain ? chain.ElseIf(s.equal(id), body) : If(s.equal(id), body);
  }
  chain.Else(() => { out.assign(simple(s, q, c)); w.assign(0.5); });
  return { out, w };
}

// Far away (a building more than ~60 m off) the patterns are too fine to see but still cost
// the full price per pixel: draw each surface as its average look instead (the timber keeps
// its frame, which still reads from across town).
function farSurface(s, q, c, picks) {
  const out = vec3(0).toVar();
  If(s.equal(SURF.timber), () => {
    const sv = fract(q.y.div(2.6)).mul(2.6), u = fract(q.x.div(picks.timber === 'close' ? 0.62 : 1.5));
    const beam = max(step(sv, 0.19).add(step(2.42, sv)).min(1), step(u, 0.07).add(step(0.93, u)).min(1));
    out.assign(mix(c.mul(0.95), WOOD[picks.timber], beam.mul(0.85).add(0.06)));
  }).ElseIf(s.equal(SURF.brick), () => {
    out.assign(picks.brick === 'whitewash' ? mix(vec3(0.86, 0.85, 0.81), c, 0.2) : mix(c.mul(picks.brick === 'clinker' ? 0.78 : 0.92), vec3(0.74, 0.71, 0.66), 0.13));
  }).ElseIf(s.equal(SURF.stone), () => {
    out.assign(mix(c.mul(0.82), vec3(0.36, 0.35, 0.33), picks.stone === 'ashlar' ? 0.06 : 0.22));
  }).ElseIf(s.equal(SURF.clapboard), () => {
    out.assign(c.mul(mix(0.74, 1.0, smoothstep(0.0, 0.15, fract(q.y.div(0.2))))).mul(picks.clapboard === 'peeling' ? 0.9 : 1));
  }).ElseIf(s.equal(SURF.wood), () => {
    out.assign((picks.wood === 'aged' ? mix(vec3(0.5, 0.48, 0.45), c, 0.25) : c).mul(0.86));
  }).ElseIf(s.equal(SURF.shingles).or(s.equal(SURF.logs)), () => {
    out.assign(c.mul(0.85));
  }).Else(() => { out.assign(c.mul(0.97)); });
  return out;
}

// ---------- the material ----------
// force: { surf, band } draws one surface everywhere (the material board's panels).
export function wallNodeMaterial(src, { picks = wallPicks(), force = null } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  m.vertexColors = false;   // the paint is read below; left on, the node system would multiply it in a second time
  const p = positionGeometry, n = normalize(normalGeometry);
  const band = force ? float(force.band ? 1 : 0).greaterThan(0.5) : attribute('aBand', 'float').greaterThan(0.5);
  const sId = force ? float(force.surf) : band.select(float(SURF.stone), floor(attribute('aSurf', 'float').add(0.5)));
  const c = band.select(vec3(0.42, 0.4, 0.37), vertexColor().rgb);
  const arc = force ? float(-1) : attribute('aAlong', 'float');
  const packed = Fn(() => {
    const along = arc.greaterThanEqual(0).select(arc, abs(n.x).greaterThan(abs(n.z)).select(p.z.mul(n.x.sign()), p.x.negate().mul(n.z.sign())));
    const q = vec2(along, p.y);
    const result = vec4(0).toVar();
    If(length(cameraPosition.sub(positionWorld)).greaterThan(FAR), () => {
      const fc = farSurface(sId, q, c, picks).mul(mix(vec3(1), vec3(0.78, 0.74, 0.7), float(1).sub(smoothstep(0.0, 1.3, p.y)).mul(0.6)));
      result.assign(pack(fc, float(0), float(0.88)));
    }).Else(() => {
    const { out, w } = surface(sId, q, c, p.y, picks, force?.band ? true : false);
    // Weathering over every surface.
    const col = out.rgb.toVar(), a = out.a;
    let ht = fract(a).sub(0.25), r = floor(a).div(20);
    const foot = float(1).sub(smoothstep(0.0, 1.3, p.y));
    const grime = foot.mul(w).mul(noise2(q.mul(vec2(1.2, 2))).mul(0.5).add(0.5));
    col.mulAssign(mix(vec3(1), vec3(0.7, 0.66, 0.62), grime));
    r = mix(r, r.mul(0.8), grime);                                     // damp
    const streak = smoothstep(0.6, 0.85, noise2(vec2(q.x.mul(2.6), p.y.mul(0.12)))).mul(noise2(vec2(q.x.mul(9), p.y.mul(0.5))).mul(0.6).add(0.4));
    col.mulAssign(float(1).sub(streak.mul(w).mul(0.16)));
    const frost = float(1).sub(smoothstep(0.0, 0.45, p.y)).mul(smoothstep(0.62, 0.8, noise2(q.mul(14)))).mul(w);
    col.assign(mix(col, vec3(0.88, 0.92, 1.0), frost.mul(0.6)));
    // Crevices are darker than the faces around them.
    col.mulAssign(clamp(ht.mul(7).add(0.97), 0.78, 1.08));
    result.assign(pack(col, ht, r));
    });
    return result;
  })();
  m.colorNode = packed.rgb;
  m.roughnessNode = floor(packed.a).div(20);
  if (BUILDING_U.relief) {
    const rf = float(1).sub(smoothstep(14, 38, length(cameraPosition.sub(positionWorld))));
    m.normalNode = bumpMap(fract(packed.a).sub(0.25).mul(2.2).mul(rf), 1.0);
  }
  // At night: lift each building by its own colour, and warm the walls near the street lamps.
  let emit = packed.rgb.mul(reference('value', 'float', BUILDING_U.nightLift));
  if (SNOW_UNIFORMS.uLightMap?.value) emit = emit.add(packed.rgb.mul(nightLight(positionWorld)).mul(float(1).sub(smoothstep(0.5, 6, p.y))).mul(0.9));
  m.emissiveNode = emit;
  return m;
}
