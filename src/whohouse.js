import * as THREE from 'three';
import { rng, tint, clean } from './util3d.js';
import { sweep } from './whimsy.js';
import { SURF, setSurf } from './buildmat.js';

// Storybook buildings from reusable, randomised building blocks (an original design in a
// whimsical, Seussian architectural style).
//
//   BLOCKS     body()     a lofted, soft-cornered volume that flares, pinches, leans, twists
//              roof()     an arched gable (5 styles, either orientation) under a snow slab
//              window()   pointed-arch / round-top / tall / porthole, trim, shutters, sill snow
//              door(), porchHood(), wreath(), chimney() (stone / brick / pipe),
//              bay(), balcony(), frontStair(), cupola(), shopFront()
//   LAYOUTS    tower, house, cottage, twin, towered, stacked: each combines blocks and
//              sizes them to fit the building's lot, so neighbours never overlap.
//
// Building-local space: ground at y = 0, the front faces +x (the street), the lot spans
// x in [-d/2, d/2] and z in [-w/2, w/2].

// Paint: saturated storybook colours, deep jewel tones and soft pastels.
const WALLS = ['#c8423a', '#6f9a4a', '#3f7f8c', '#c97a3d', '#d9a441', '#d9607a', '#3c6fa8', '#8a5a9e', '#e07b54', '#5aa58f',
  '#b23a5b', '#2f6f6a', '#e3b23c', '#7d4fa0', '#4a8fc2', '#c4582c', '#8fb34a', '#e2738f', '#5d4a9e', '#d18f3a', '#2e8b6e', '#a8324a'];
const PASTELS = ['#f3c6c6', '#c9e4d6', '#f6e3b0', '#d8c9ec', '#bfdbe8', '#f6cfae', '#e8f0c6', '#f2d3e3', '#cfe6e6', '#efe0c8'];
const WOODS = ['#8b5a33', '#a8703f', '#6e4528', '#b98a5a', '#7d5236', '#9c6a44', '#5e3c25'];
const BRICKS = ['#9c3f2e', '#b5523b', '#8a4a3a', '#c97b5a', '#d8c3a0', '#7a3b3b', '#a65d3f', '#c9a27c'];
const STONES = ['#8d8f98', '#a39a8e', '#7d7a78', '#b0a796', '#958a80'];
const TRIMS = ['#f3e6cf', '#fff8ee', '#f6d9a8', '#e8f1f4', '#fbe8ef', '#e9f3e2'];
const SHUTTERS = ['#3fa7a0', '#e08a2e', '#c8423a', '#2f5e8c', '#6f9a4a', '#f2c14e', '#8a5a9e', '#d9607a', '#264d3b', '#7a2d2a'];
const DOORS = ['#5b2c1d', '#2f5e8c', '#7a2d2a', '#3fa7a0', '#3d6b2f', '#b23a5b', '#e3b23c', '#4a2e6b'];
// Warm room light in many shades (and the rare pink lampshade).
const ROOMS = ['#ffe08a', '#ffd27a', '#ffc46b', '#ffb347', '#ffe6b0', '#ffcf99', '#ffd9a0', '#ffdcb4', '#ffbfa8'];
const FLOWERS = ['#ff4f79', '#ffd23f', '#ff8c42', '#c77dff', '#ffffff', '#ff6b6b'];
// A wall surface (see buildmat.js) and its colour: paint, or the natural tone of the material.
function skin(r, name) {
  const paintedBrick = name === 'brick' && r() < 0.25;
  const wall = name === 'wood' || name === 'logs' ? pick(r, WOODS) : name === 'brick' ? (paintedBrick ? pick(r, [...PASTELS, '#e8e2d6']) : pick(r, BRICKS))
    : name === 'stone' ? pick(r, STONES) : name === 'timber' ? pick(r, [...PASTELS, '#f3e6cf', '#efe4d0']) : name === 'stucco' ? pick(r, [...PASTELS, ...PASTELS, ...WALLS]) : pick(r, WALLS);
  return { siding: name, wall };
}
const BULBS = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
const pick = (r, a) => a[Math.floor(r() * a.length)];
const col = (c) => new THREE.Color(c);
const SEG = 6;   // curve segments for window/door shapes

// ---------- small helpers ----------
function shapeGeo(shape, depth, color) {
  const g = depth ? new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: SEG }) : new THREE.ShapeGeometry(shape, SEG);
  return clean(tint(g, color));
}
// Put a flat feature (built in xy, facing +z) on a wall that faces direction `face`.
function onWall(g, x, y, z, face, out = 0) {
  const o = new THREE.Object3D();
  o.position.set(x + Math.cos(face) * out, y, z - Math.sin(face) * out);
  o.rotation.y = face + Math.PI / 2;
  o.updateMatrix();
  return g.applyMatrix4(o.matrix);
}
const outline = {
  pointed: (w, h) => { const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(-w / 2, h); s.quadraticCurveTo(-w / 2, h + w * 0.64, 0, h + w * 0.75); s.quadraticCurveTo(w / 2, h + w * 0.64, w / 2, h); s.lineTo(w / 2, 0); s.lineTo(-w / 2, 0); return s; },
  roundtop: (w, h) => { const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(-w / 2, h); s.absarc(0, h, w / 2, Math.PI, 0, true); s.lineTo(w / 2, 0); s.lineTo(-w / 2, 0); return s; },
  tall: (w, h) => { const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(-w / 2, h); s.quadraticCurveTo(0, h + w * 0.5, w / 2, h); s.lineTo(w / 2, 0); s.lineTo(-w / 2, 0); return s; },
};

// ---------- BLOCK: body ----------
// A lofted superellipse: flat-ish faces with soft corners. Returns helpers to find its walls.
export function body(out, r, { cx = 0, cz = 0, y0 = 0, a, b, H, flare, waist, top, lean = [0, 0], twist = 0, wall, siding = 'boards', stone = true }) {
  flare ??= 0.12 + r() * 0.14; waist ??= 0.03 + r() * 0.06; top ??= 0.86 + r() * 0.1;
  const K = Math.max(8, Math.ceil(H / 0.22)), N = 32, n = 4.5;
  const scale = (y) => { const t = y / H; return (1 + flare * Math.exp(-y / 0.7)) * (1 - waist * Math.sin(Math.PI * t)) * (1 + (top - 1) * t); };
  const off = (y) => { const t = y / H; return [cx + lean[0] * t * t, cz + lean[1] * t * t]; };
  const pos = [], colors = [], surf = [], band = [], along = [], idx = [];
  const wc = col(wall), surfId = SURF[siding === 'boards' ? 'clapboard' : siding] ?? SURF.clapboard;
  const stoneC = col('#8d8f98');
  // A stone band at the foot (its top on a stone course, 0.84 m), unless the wall is masonry.
  const baseBand = stone && y0 === 0 && surfId !== SURF.stone && surfId !== SURF.brick, BAND = 0.84;
  for (let k = 0; k <= K; k++) {
    const y = (k / K) * H, sc = scale(y), [ox, oz] = off(y), tw = twist * (y / H);
    let run = 0, px = 0, pz = 0;
    for (let i = 0; i <= N; i++) {
      // Start round the ring at the back, so the pattern's seam is out of sight.
      const t = Math.PI + (i / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      let x = b * sc * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), z = a * sc * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
      [x, z] = [x * Math.cos(tw) - z * Math.sin(tw), x * Math.sin(tw) + z * Math.cos(tw)];
      pos.push(x + ox, y + y0, z + oz);
      if (i > 0) run += Math.hypot(x - px, z - pz);
      px = x; pz = z;
      // The wall's own surface everywhere (patterned in the shader); the band is a separate flag
      // so the shader switches cleanly to stone (no other patterns flashing through the edge).
      const inBand = baseBand && y < BAND;
      colors.push(wc.r, wc.g, wc.b); surf.push(surfId); band.push(inBand ? 1 : 0); along.push(run);
      // Wound so faces point outward (counter-clockwise seen from outside).
      if (k < K && i < N) { const q = k * (N + 1) + i; idx.push(q, q + N + 1, q + 1, q + 1, q + N + 1, q + N + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 1));
  g.setAttribute('aBand', new THREE.Float32BufferAttribute(band, 1));
  g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  g.setIndex(idx); g.computeVertexNormals();
  out.body.push(clean(g));
  // A little stone ledge capping the band.
  if (baseBand) {
    const led = new THREE.TorusGeometry(1, 0.08, 5, 36); led.rotateX(Math.PI / 2);
    const sc0 = scale(BAND);
    led.scale(b * sc0 * 1.02, 1, a * sc0 * 1.02); led.translate(off(BAND)[0], y0 + BAND, off(BAND)[1]);
    out.body.push(clean(tint(led, '#a7a39c')));
  }
  return {
    a, b, H, y0, wall, scale, off, surf: surfId, siding,
    frontX: (y) => b * scale(y - y0) + off(y - y0)[0],
    // The front wall's x at height y and sideways position z: the superellipse falls away toward
    // the corners, and a twisted body turns a little more at the edges.
    surfX: (y, z) => {
      const yl = Math.max(0, Math.min(H, y - y0)), sc = scale(yl), [ox, oz] = off(yl);
      const t = Math.min(0.999, Math.abs(z - oz) / (a * sc));
      return ox + b * sc * Math.pow(1 - Math.pow(t, n), 1 / n) - Math.abs(twist * (yl / H)) * Math.abs(z - oz) * 0.5;
    },
    midZ: (y) => off(y - y0)[1],
    halfW: (y) => a * scale(y - y0),
    topY: y0 + H,
  };
}

// ---------- BLOCK: roof ----------
// An arched gable buried under a bevelled snow slab. Styles change the arch profile.
const ROOF_STYLES = {
  round: { h: [1.8, 2.8], f: (s) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(s), 1.8)), 0.62) },
  pointed: { h: [2.4, 3.6], f: (s) => Math.pow(Math.max(0, 1 - Math.abs(s)), 0.75) },
  steep: { h: [3.4, 5.0], f: (s) => Math.pow(Math.max(0, 1 - Math.abs(s)), 0.9) },
  low: { h: [1.0, 1.6], f: (s) => Math.pow(Math.max(0, 1 - s * s), 0.5) },
  saltbox: { h: [2.4, 3.4], f: (s) => { const k = 0.35; return s < k ? Math.sin(((s + 1) / (k + 1)) * Math.PI / 2) : Math.pow(Math.sin(((1 - s) / (1 - k)) * Math.PI / 2), 1.4); } },
};
export function roof(out, r, bd, { style, alongZ = false, over = 0.5, lights = true, icing = null }) {
  // A 'low' roof on a narrow body reads as a snow mattress: give it a round one instead.
  if (style === 'low' && ((alongZ ? bd.b : bd.a) * bd.scale(bd.H) + 0.3) < 2.6) style = 'round';
  const st = ROOF_STYLES[style], hR = st.h[0] + r() * (st.h[1] - st.h[0]);
  const Hy = bd.topY - 0.02, sTop = bd.scale(bd.H), [tx, tz] = bd.off(bd.H);
  const across = (alongZ ? bd.b : bd.a) * sTop + 0.3, along = (alongZ ? bd.a : bd.b) * sTop;
  const pts = (A, h, n = 22) => Array.from({ length: n + 1 }, (_, i) => { const s = -1 + (2 * i) / n; return new THREE.Vector2(s * A, h * st.f(s)); });
  const arch = pts(across, hR);
  const axis = alongZ ? 0 : Math.PI / 2;
  const place = (geo, dAlong) => { geo.rotateY(axis); return geo.translate(tx + (alongZ ? 0 : dAlong), Hy, tz + (alongZ ? dAlong : 0)); };
  const gable = new THREE.Shape(arch); gable.lineTo(-across, 0);
  for (const sgn of [1, -1]) { const gg = setSurf(shapeGeo(gable, 0, bd.wall), bd.surf ?? 0); if (sgn < 0) gg.rotateY(Math.PI); out.body.push(place(gg, sgn * along)); }
  // Gingerbread icing: a row of scallops hanging under the gable's edge.
  if (icing) for (const sgn of [1, -1]) for (let i = 1; i < arch.length - 1; i++) {
    const sc = new THREE.CircleGeometry(0.17, 7, Math.PI, Math.PI); sc.translate(arch[i].x * 0.97, arch[i].y - 0.06, 0.03);
    const g2 = clean(tint(sc, icing)); if (sgn < 0) g2.rotateY(Math.PI); out.body.push(place(g2, sgn * (along + 0.01)));
  }
  // Snow slab: thicker on top, bevelled so its edges look soft and heavy.
  const T = Math.min(0.5 + r() * 0.35, 0.5 * hR);
  const outer = pts(across + 0.3, hR + T);
  const slab = new THREE.Shape(outer);
  for (let i = arch.length - 1; i >= 0; i--) slab.lineTo(arch[i].x, arch[i].y - 0.05);
  const L = 2 * along + 2 * over;
  const sg = new THREE.ExtrudeGeometry(slab, { depth: L, bevelEnabled: true, bevelThickness: 0.26, bevelSize: 0.24, bevelSegments: 3, curveSegments: 8 });
  sg.translate(0, 0, -L / 2);
  out.snow.push(clean(place(sg, 0)));
  // Drips along the gable edges.
  for (const sgn of [1, -1]) for (let k = 0; k < 6; k++) {
    const s = -0.92 + (1.84 * (k + r() * 0.7)) / 6, y = hR * st.f(s) - 0.08, br = 0.17 + r() * 0.15;
    const blob = new THREE.SphereGeometry(br, 7, 5); blob.scale(1, 1.5 + r(), 1); blob.translate(s * across, y, 0);
    out.snow.push(clean(place(blob, sgn * (along + over + 0.12))));
  }
  // Fairy lights on a garland along the front edge.
  if (lights) {
    const front = [];
    if (!alongZ) for (let i = 0; i < arch.length; i += 2) front.push(new THREE.Vector3(0, arch[i].y - 0.2, arch[i].x * 0.96));
    else for (let i = 0; i <= 12; i++) { const t = -1 + i / 6; front.push(new THREE.Vector3(0, -0.15 - 0.25 * (1 - Math.abs(Math.sin(t * Math.PI * 3))), t * along * 0.92)); }
    const fx = alongZ ? across + 0.15 : along + over * 0.55;
    const tr = (g) => g.translate(tx + fx, Hy, tz);
    out.body.push(tr(sweep(front, 0.08, '#2f6b33', { radial: 4, tubular: 30 })));
    for (let k = 1; k < front.length - 1; k++) {
      const b2 = new THREE.SphereGeometry(0.07, 5, 4); b2.translate(front[k].x, front[k].y - 0.1, front[k].z);
      out.glow.push(clean(tr(tint(b2, BULBS[(k + Math.floor(r() * 6)) % 6]))));
    }
  }
  return { top: Hy + hR + T, ridgeY: Hy + hR, tx, tz, across, along, gableX: tx + (alongZ ? across - 0.3 : along), alongZ };
}

// ---------- BLOCK: openings ----------
// Glass needs a seed and pane coordinates (0..1 across and up) for the window shader.
function glassAttrs(g, seed, x0, w, y0, h) {
  const p = g.attributes.position, n = p.count, uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = (p.getX(i) - x0) / w; uv[i * 2 + 1] = (p.getY(i) - y0) / h; }
  g.setAttribute('aWin', new THREE.BufferAttribute(new Float32Array(n).fill(seed), 1));
  g.setAttribute('aWinUV', new THREE.BufferAttribute(uv, 2));
  return g;
}
const bulb = (x, y, colr) => { const b = new THREE.OctahedronGeometry(0.065); b.translate(x, y, 0.1); return clean(tint(b, colr)); };
export function window(out, r, { x, y, z, face = 0, w, h, kind = 'pointed', trim, shutter, glow, shop = false, lights = null, flowers = null, wreathOn = false }) {
  glow ??= pick(r, ROOMS);
  const seed = (shop ? 10 : 0) + r();
  if (kind === 'porthole') {
    const R = w / 2;
    out.glow.push(onWall(glassAttrs(clean(tint(new THREE.CircleGeometry(R, 16), glow)), seed, -R, 2 * R, -R, 2 * R), x, y, z, face, 0.04));
    if (lights) for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; out.glow.push(onWall(bulb(Math.cos(a) * (R + 0.2), Math.sin(a) * (R + 0.2), lights[k % lights.length]), x, y, z, face, 0.04)); }
    out.body.push(onWall(clean(tint(new THREE.TorusGeometry(R + 0.07, 0.1, 5, 16), trim)), x, y, z, face, 0.06));
    out.body.push(onWall(clean(tint(new THREE.BoxGeometry(R * 2, 0.06, 0.05), trim)), x, y, z, face, 0.07));
    return;
  }
  const make = outline[kind];
  out.glow.push(onWall(glassAttrs(shapeGeo(make(w, h), 0, glow), seed, -w / 2, w, 0, h + w * 0.7), x, y - h / 2, z, face, 0.04));
  // Christmas lights round the frame.
  if (lights) {
    const pts = make(w + 0.42, h + 0.16).getSpacedPoints(Math.max(8, Math.round((2 * h + 2.4 * w) / 0.3)));
    pts.forEach((p, k) => { if (p.y > 0.05) out.glow.push(onWall(bulb(p.x, p.y - 0.08, lights[k % lights.length]), x, y - h / 2, z, face, 0.04)); });
  }
  // A window box heaped with snow, a few hardy flowers poking through.
  if (flowers) {
    const bx = new THREE.BoxGeometry(w + 0.34, 0.3, 0.36); bx.translate(0, -0.3, 0.24);
    out.body.push(onWall(clean(tint(bx, flowers.box)), x, y - h / 2, z, face, 0.02));
    const sn = new THREE.CapsuleGeometry(0.13, w + 0.2, 3, 6); sn.rotateZ(Math.PI / 2); sn.scale(1, 0.8, 1.2); sn.translate(0, -0.1, 0.24);
    out.snow.push(onWall(clean(sn), x, y - h / 2, z, face, 0.02));
    const n = 2 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      const fx = (r() - 0.5) * (w + 0.1), fy = 0.04 + r() * 0.12;
      const stalk = new THREE.CylinderGeometry(0.015, 0.015, 0.22, 3); stalk.translate(fx, fy - 0.06, 0.24);
      out.body.push(onWall(clean(tint(stalk, '#3f7a3a')), x, y - h / 2, z, face, 0.02));
      const fl = new THREE.IcosahedronGeometry(0.075, 0); fl.scale(1, 0.7, 1); fl.translate(fx, fy + 0.06, 0.24);
      out.body.push(onWall(clean(tint(fl, pick(r, FLOWERS))), x, y - h / 2, z, face, 0.02));
    }
  }
  if (wreathOn) wreath(out, x, y + h * 0.15, z, face, 0.2);
  const frame = make(w + 0.28, h + 0.12); frame.holes.push(make(w, h));
  const fg = shapeGeo(frame, 0.12, trim); fg.translate(0, -0.06, 0);
  out.body.push(onWall(fg, x, y - h / 2, z, face, 0.02));
  const mull = new THREE.BoxGeometry(0.05, h + w * 0.55, 0.05); mull.translate(0, h / 2 + 0.08, 0.03);
  out.body.push(onWall(clean(tint(mull, trim)), x, y - h / 2, z, face, 0.04));
  const sill = new THREE.CapsuleGeometry(0.11, w + 0.1, 3, 6); sill.rotateZ(Math.PI / 2); sill.translate(0, -0.08, 0.15);
  out.snow.push(onWall(clean(sill), x, y - h / 2, z, face, 0.02));
  if (shutter) for (const side of [-1, 1]) {
    const sh = new THREE.Shape(), sw = w * 0.5, tp = h + w * 0.25;
    sh.moveTo(0, 0); sh.lineTo(side * (sw + 0.12), 0); sh.lineTo(side * sw, tp); sh.lineTo(0, tp); sh.lineTo(0, 0);
    const sg = shapeGeo(sh, 0.05, shutter); sg.rotateY(side * 0.3); sg.translate(side * (w / 2 + 0.15), 0, 0.05);
    out.body.push(onWall(sg, x, y - h / 2, z, face, 0.02));
  }
}

export function wreath(out, x, y, z, face = 0, R = 0.3) {
  out.body.push(onWall(clean(tint(new THREE.TorusGeometry(R, R * 0.32, 5, 14), '#2f6b33')), x, y, z, face, 0.12));
  const bow = new THREE.SphereGeometry(R * 0.28, 6, 5); bow.translate(0, -R, 0);
  out.body.push(onWall(clean(tint(bow, '#d62828')), x, y, z, face, 0.16));
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2, b = new THREE.SphereGeometry(0.045, 5, 4); b.translate(Math.cos(a) * R, Math.sin(a) * R, 0);
    out.glow.push(onWall(clean(tint(b, BULBS[k])), x, y, z, face, 0.2));
  }
}

export function door(out, r, { x, z, y = 0, kind, trim, color, wreathOn = true, lantern = false, garland = null }) {
  const make = outline[kind === 'porthole' ? 'roundtop' : kind];
  out.body.push(onWall(shapeGeo(make(1.2, 1.75), 0.1, color), x, y + 0.15, z, 0, 0));
  const frame = make(1.55, 1.85); frame.holes.push(make(1.2, 1.75));
  out.body.push(onWall(shapeGeo(frame, 0.14, trim), x, y + 0.1, z, 0, 0));
  const knob = new THREE.SphereGeometry(0.07, 6, 5); knob.translate(0.38, 1.0, 0.14);
  out.body.push(onWall(clean(tint(knob, '#f4c542')), x, y + 0.15, z, 0, 0));
  if (y === 0) { const step = new THREE.BoxGeometry(1.9, 0.22, 0.9); step.translate(0, 0.11, 0.45); out.body.push(onWall(clean(tint(step, '#9a9ca5')), x, 0, z, 0, 0)); }
  if (wreathOn) wreath(out, x, y + 1.2, z, 0, 0.27);
  // A lantern beside the door: a glowing glass box under a little iron cap.
  if (lantern) {
    const lz = z + (r() < 0.5 ? -1 : 1) * 0.98;
    const gl = new THREE.BoxGeometry(0.2, 0.3, 0.2); gl.translate(x + 0.24, y + 2.0, lz);
    out.glow.push(clean(tint(gl, '#ffcf7a')));
    const capL = new THREE.ConeGeometry(0.19, 0.2, 4); capL.rotateY(Math.PI / 4); capL.translate(x + 0.24, y + 2.25, lz);
    out.body.push(clean(tint(capL, '#2d2d2d')));
    const arm = new THREE.BoxGeometry(0.26, 0.04, 0.04); arm.translate(x + 0.12, y + 2.2, lz);
    out.body.push(clean(tint(arm, '#2d2d2d')));
  }
  // A garland swagged over the door, with bulbs.
  if (garland) {
    const pts = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(new THREE.Vector3(0.16, y + 2.15 - 0.28 * Math.sin(t * Math.PI), z - 0.95 + 1.9 * t)); }
    out.body.push(sweep(pts.map((p) => p.clone().add(new THREE.Vector3(x, 0, 0))), 0.09, '#2f6b33', { radial: 5, tubular: 14 }));
    for (let i = 1; i < 10; i += 2) { const b = new THREE.OctahedronGeometry(0.06); b.translate(x + 0.24, pts[i].y - 0.06, pts[i].z); out.glow.push(clean(tint(b, garland[i % garland.length]))); }
  }
}

// A little arched hood over a door, heaped with snow.
export function porchHood(out, r, { x, z, y = 0, color }) {
  const s = new THREE.Shape(); s.absarc(0, 0, 1.05, 0, Math.PI, false); s.lineTo(-0.85, 0); s.absarc(0, 0, 0.85, Math.PI, 0, true);
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.0, bevelEnabled: false, curveSegments: 8 });
  out.body.push(onWall(clean(tint(g, color)), x, y + 2.35, z, 0, 0));
  const snow = new THREE.CapsuleGeometry(0.3, 1.2, 4, 8); snow.rotateZ(Math.PI / 2); snow.scale(1, 0.7, 1.4); snow.translate(0, 1.15, 0.5);
  out.snow.push(onWall(clean(snow), x, y + 2.35, z, 0, 0));
}

// ---------- BLOCK: chimneys ----------
export function chimney(out, r, { x, z, yBase, yTop, kind }) {
  const lean = (r() - 0.5) * 0.6;
  if (kind === 'pipe') {
    const dx = (r() - 0.5) * 1.4, dz = (r() - 0.5) * 1.4, H = yTop - yBase;
    const pts = [new THREE.Vector3(x, yBase, z), new THREE.Vector3(x + dx * 0.2, yBase + H * 0.45, z + dz * 0.2), new THREE.Vector3(x - dx * 0.3, yBase + H * 0.8, z - dz * 0.3), new THREE.Vector3(x + dx * 0.25, yTop, z + dz * 0.25)];
    out.body.push(sweep(pts, 0.26, '#4a3b3b', { radial: 7, tubular: 14 }));
    const cap = new THREE.SphereGeometry(0.45, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.6); cap.translate(pts[3].x, yTop + 0.2, pts[3].z);
    out.snow.push(clean(cap));
    return;
  }
  if (kind === 'crooked') {
    // A wonky stack: each course knocked a little off the last, then a fat cap.
    let ox = 0, oz = 0;
    for (let y = yBase; y < yTop; y += 0.4) {
      ox += (r() - 0.5) * 0.16; oz += (r() - 0.5) * 0.16;
      const g = new THREE.BoxGeometry(0.8, 0.38, 0.8); g.rotateY((r() - 0.5) * 0.4); g.translate(x + ox, y + 0.19, z + oz);
      out.body.push(setSurf(clean(tint(g, col(pick(r, BRICKS)).getStyle())), SURF.brick));
    }
    const capC = new THREE.BoxGeometry(1.0, 0.18, 1.0); capC.translate(x + ox, yTop + 0.05, z + oz);
    out.body.push(clean(tint(capC, '#6c6e78')));
    const sn = new THREE.SphereGeometry(0.62, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.6); sn.scale(1, 0.8, 1); sn.translate(x + ox, yTop + 0.2, z + oz);
    out.snow.push(clean(sn));
    return;
  }
  for (let y = yBase; y < yTop; y += 0.34) {
    const t = (y - yBase) / (yTop - yBase);
    const g = kind === 'brick' || kind === 'pots' ? new THREE.BoxGeometry(0.85, 0.32, 0.85) : new THREE.CylinderGeometry(0.42 + r() * 0.06, 0.45 + r() * 0.06, 0.32, 8);
    if (kind === 'brick' || kind === 'pots') g.rotateY((r() - 0.5) * 0.15);
    g.translate(x + lean * t * t, y + 0.16, z);
    out.body.push(setSurf(clean(tint(g, (kind === 'brick' || kind === 'pots' ? col('#9c4a3a') : col('#8d8f98')).multiplyScalar(0.85 + r() * 0.3).getStyle())), kind === 'brick' || kind === 'pots' ? SURF.brick : SURF.stone));
  }
  // Chimney pots: a pair of terracotta pots poking out of the snow.
  if (kind === 'pots') for (const s2 of [-0.18, 0.2]) {
    const pot = new THREE.CylinderGeometry(0.13, 0.17, 0.55, 8); pot.translate(x + lean + s2, yTop + 0.55, z + s2 * 0.5);
    out.body.push(clean(tint(pot, '#c8643b')));
  }
  const cap = new THREE.SphereGeometry(0.62, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.6); cap.scale(1, 0.9, 1); cap.translate(x + lean, yTop + 0.25, z);
  out.snow.push(clean(cap));
}

// ---------- BLOCK: add-ons ----------
// A bay window bulging out of the front at an upper floor, with its own little roof.
export function bay(out, r, bd, { y, z, trim, wall, kind, siding = 'clapboard' }) {
  const x = bd.frontX(y) - 0.2;
  body(out, r, { cx: x, cz: z, y0: y - 1.1, a: 0.95, b: 0.55, H: 2.0, flare: -0.1, waist: 0, top: 1.05, wall, siding, stone: false });
  window(out, r, { x: x + 0.62, y: y + 0.1, z, w: 0.75, h: 0.75, kind, trim });
  const cap = new THREE.SphereGeometry(1.15, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); cap.scale(0.7, 0.45, 1.05); cap.translate(x + 0.1, y + 0.95, z);
  out.snow.push(clean(cap));
  const corbel = new THREE.ConeGeometry(0.8, 0.9, 10); corbel.rotateX(Math.PI); corbel.scale(0.7, 1, 1.1); corbel.translate(x + 0.1, y - 1.55, z);
  out.body.push(clean(tint(corbel, wall)));
}

export function balcony(out, r, bd, { y, trim, color }) {
  const fx = bd.frontX(y), z = bd.midZ(y), hw = bd.halfW(y) * 0.8;
  const deck = new THREE.BoxGeometry(1.1, 0.16, hw * 2); deck.translate(fx + 0.5, y, z);
  out.body.push(clean(tint(deck, color)));
  const rail = new THREE.BoxGeometry(0.08, 0.08, hw * 2); rail.translate(fx + 1.0, y + 0.85, z);
  out.body.push(clean(tint(rail, color)));
  const posts = Math.round(hw * 4);
  for (let k = 0; k <= posts; k++) {
    const p = new THREE.CylinderGeometry(0.035, 0.035, 0.8, 4); p.translate(fx + 1.0, y + 0.45, z - hw + (k / posts) * hw * 2);
    out.body.push(clean(tint(p, trim)));
  }
  const sn = new THREE.CapsuleGeometry(0.09, hw * 2, 3, 6); sn.rotateX(Math.PI / 2); sn.translate(fx + 1.0, y + 0.95, z);
  out.snow.push(clean(sn));
  door(out, r, { x: fx + 0.02, z, y: y + 0.08, kind: 'roundtop', trim, color: pick(r, DOORS), wreathOn: false });
}

// A stair climbing across the front of the house to an upper door.
export function frontStair(out, r, bd, { rise, dir, trim }) {
  const z0 = bd.midZ(0) - dir * bd.halfW(0) * 0.85, z1 = bd.midZ(rise) + dir * bd.halfW(rise) * 0.35;
  const n = Math.round(rise / 0.3), rail = [];
  for (let i = 0; i < n; i++) {
    const t = i / n, y = t * rise, z = z0 + (z1 - z0) * t, x = Math.max(bd.frontX(y), bd.frontX(0)) + 0.55;
    const g = new THREE.BoxGeometry(1.0, 0.13, 0.36); g.translate(x, y + 0.08, z);
    out.body.push(clean(tint(g, '#7a4b2a')));
    const sn = new THREE.CapsuleGeometry(0.06, 0.8, 3, 5); sn.rotateZ(Math.PI / 2); sn.translate(x, y + 0.2, z);
    out.snow.push(clean(sn));
    rail.push(new THREE.Vector3(x + 0.48, y + 1.0, z));
  }
  out.body.push(sweep(rail, 0.045, '#2d2d2d', { radial: 4, tubular: 24 }));
  const x = bd.frontX(rise);
  const landing = new THREE.BoxGeometry(1.1, 0.16, 1.3); landing.translate(x + 0.55, rise + 0.02, z1);
  out.body.push(clean(tint(landing, '#7a4b2a')));
  door(out, r, { x: x + 0.02, z: z1, y: rise + 0.1, kind: 'roundtop', trim, color: pick(r, DOORS), wreathOn: r() < 0.5 });
}

// A small turret on the ridge with a pointed snowy cap.
export function cupola(out, r, rf, { wall, trim }) {
  const R = 0.6 + r() * 0.3, H = 1.4 + r() * 0.8, y = rf.ridgeY - 0.2;
  const g = new THREE.CylinderGeometry(R * 0.9, R, H, 10); g.translate(rf.tx, y + H / 2, rf.tz);
  out.body.push(clean(tint(g, wall)));
  window(out, r, { x: rf.tx + R * 0.92, y: y + H * 0.55, z: rf.tz, w: 0.5, h: 0.5, kind: 'porthole', trim });
  const cone = new THREE.ConeGeometry(R * 1.35, 1.6 + r(), 10); cone.translate(rf.tx, y + H + 0.7, rf.tz);
  out.snow.push(clean(cone));
}

// Shop front: a big window, a striped awning and a glowing sign.
export function shopFront(out, r, bd, { z, trim }) {
  const w = Math.min(2.2, bd.halfW(1.5) * 1.1), fx = bd.frontX(1.5);
  window(out, r, { x: windowX(bd, 1.55, z, 1.2, w) ?? fx + windowPush(bd, 1.55, 1.2, w), y: 1.55, z, w, h: 1.2, kind: 'roundtop', trim, glow: '#ffe7a8', shop: true });
  const stripe = pick(r, ['#c8423a', '#2f5e8c', '#3fa7a0', '#8a5a9e', '#e08a2e']);
  const n = Math.max(5, Math.round(w / 0.32));
  for (let k = 0; k < n; k++) {
    const g = new THREE.BoxGeometry(1.0, 0.05, w / n + 0.01); g.rotateZ(-0.5); g.translate(bd.frontX(2.8) + 0.42, 2.85, z - w / 2 + (k + 0.5) * (w / n));
    out.body.push(clean(tint(g, k % 2 ? '#fff6ea' : stripe)));
  }
  const sn = new THREE.CapsuleGeometry(0.1, w, 3, 6); sn.rotateX(Math.PI / 2); sn.translate(bd.frontX(2.8) + 0.3, 3.15, z);
  out.snow.push(clean(sn));
  const sign = new THREE.BoxGeometry(0.1, 0.55, w * 0.9); sign.translate(bd.frontX(3.7) + 0.08, 3.7, z);
  out.body.push(clean(tint(sign, '#4a2a1a')));
  const plate = new THREE.PlaneGeometry(w * 0.8, 0.4); plate.rotateY(Math.PI / 2); plate.translate(bd.frontX(3.7) + 0.14, 3.7, z);
  out.glow.push(clean(tint(plate, pick(r, ['#ffcf6b', '#ff8fa3', '#9fe0ff', '#b9f6a8']))));
}

// ---------- decorating a body ----------
// A window must stand clear of a leaning or tapering wall: how far out to set it.
// Where a flat window (or door) must stand so its whole frame clears the wall: the furthest-out
// point of the wall behind it, sampled over its corners and edges. Returns the x to use, or
// null if the wall curves away so much behind it that it would float (too near a corner).
function windowX(bd, y, z, h, w) {
  if (!bd.surfX) return bd.frontX(y) + 0.01;
  let hi = -1e9, lo = 1e9;
  for (const dy of [-h / 2, 0, h / 2 + w * 0.7]) for (const dz of [-w / 2 - 0.15, 0, w / 2 + 0.15]) {
    const x = bd.surfX(y + dy, z + dz); hi = Math.max(hi, x); lo = Math.min(lo, x);
  }
  return hi - lo > 0.45 ? null : hi + 0.01;
}
function windowPush(bd, y, h, w, z = bd.midZ(y)) { const x = windowX(bd, y, z, h, w); return (x ?? bd.frontX(y)) - bd.frontX(y) + 0.04; }
const hits = (rects, z0, z1, y0, y1) => rects.some((q) => z1 > q.z0 && z0 < q.z1 && y1 > q.y0 && y0 < q.y1);
function windowsFor(out, r, bd, s, { fromY, reserved = [] }) {
  const shW = (w) => w * 0.5 + 0.27;                       // how far a shutter reaches past the glass
  for (let y = fromY; y < bd.topY - 1.0; y += 2.6 + r() * 0.3) {
    const hw = bd.halfW(y), ww = s.winW, span = hw * 0.55;
    // As many windows as fit with breathing room; shutters only where they won't collide.
    const fits = (c, sh) => {
      const ext = ww / 2 + (sh ? shW(ww) : 0);
      if (c === 1) return ext <= 0.85 * hw;
      return (2 * span) / (c - 1) >= (sh ? 2 * ww + 0.8 : ww + 0.5) && span + ext <= 0.85 * hw;
    };
    let count = Math.max(1, Math.min(3, Math.floor((hw * 2) / 1.5)));
    while (count > 1 && !fits(count, false)) count--;
    const rowShutters = fits(count, true);
    for (let k = 0; k < count; k++) {
      const z = bd.midZ(y) + (count === 1 ? 0 : (-1 + (2 * k) / (count - 1)) * span);
      const kind = r() < 0.12 ? 'porthole' : s.window, wk = kind === 'porthole' ? 0.7 : ww;
      const shutter = rowShutters && r() < s.shutterChance ? s.shutter : null;
      const reach = wk / 2 + (shutter ? shW(wk) : 0) + 0.3;
      if (hits(reserved, z - reach, z + reach, y - s.winH / 2 - 0.6, y + s.winH / 2 + wk * 0.75 + 0.4)) continue;
      const wx = windowX(bd, y, z, s.winH, wk);
      if (wx === null) continue;
      window(out, r, { x: wx, y, z, w: wk, h: s.winH, kind, trim: s.trim, shutter,
        lights: s.lights, flowers: s.flowers && kind !== 'porthole' && y < 6 && !(s.shop && y < 5.8) ? s.flowers : null, wreathOn: s.wreaths && r() < 0.35 });
    }
    // A window or two on the back too (outer-ring houses show their backs to the river and Overlook).
    if (r() < 0.75) {
      const backX = -bd.b * bd.scale(y - bd.y0) + bd.off(y - bd.y0)[0];
      window(out, r, { x: backX, y, z: bd.midZ(y) + (r() - 0.5) * hw * 0.6, face: Math.PI, w: s.winW * 0.9, h: s.winH * 0.85, kind: r() < 0.3 ? 'porthole' : s.window, trim: s.trim });
    }
  }
}

// ---------- LAYOUTS ----------
// Build one building to fit its lot. kind: 'home' (pilferable) or 'shop'.
export function buildLot(seed, { w, d }, kind = 'home') {
  const r = rng('lot-' + seed);
  const out = { body: [], glow: [], snow: [] };
  const W2 = w / 2, D2 = d / 2;
  const s = {
    trim: pick(r, TRIMS), shutter: pick(r, SHUTTERS), shutterChance: r() < 0.3 ? 0 : 0.5 + r() * 0.5,
    window: pick(r, ['pointed', 'pointed', 'roundtop', 'tall']), winW: 0.65 + r() * 0.2, winH: 0.95 + r() * 0.45,
    siding: 'clapboard',
    // Decorations this household goes in for.
    lights: r() < 0.45 ? (r() < 0.55 ? BULBS : r() < 0.5 ? ['#fff2c4'] : [pick(r, BULBS), pick(r, BULBS)]) : null,
    flowers: r() < 0.45 ? { box: pick(r, [...WOODS, ...SHUTTERS]) } : null,
    wreaths: r() < 0.3,
    icing: r() < 0.35 ? pick(r, ['#fff6ea', '#fbe8ef', '#fff8ee']) : null,
    shop: kind === 'shop',
  };
  const shop = kind === 'shop';
  const layouts = shop ? ['house', 'twin', 'stacked', 'house'] : (w < 6.6 ? ['tower', 'house', 'stacked'] : ['house', 'cottage', 'twin', 'towered', 'stacked', 'tower']);
  const layout = pick(r, layouts);
  const leanX = () => (r() - 0.5) * 1.2, leanZ = (room) => (r() - 0.5) * Math.min(0.5, room);
  const roofStyle = () => pick(r, ['round', 'pointed', 'steep', 'saltbox', 'round', 'pointed', 'low']);
  const bodies = [];
  // The front building's flared foot stays modest, so the door and shop glass sit flush on it.
  const mk = (o) => { if (!bodies.length) o = { ...o, flare: Math.min(o.flare ?? 0.12 + r() * 0.14, kind === 'shop' ? 0.04 : 0.09) }; const bd = body(out, r, { siding: s.siding, ...o }); bodies.push(bd); return bd; };
  const rf = (bd, o = {}) => roof(out, r, bd, { style: roofStyle(), alongZ: r() < 0.3, over: 0.25, icing: s.icing, ...o });
  // Which wall surfaces suit which kind of building (whimsical, but never a mismatch).
  const shop0 = kind === 'shop';
  const SKINS = {
    tower: ['clapboard', 'shingles', 'stucco', 'brick', 'batten', 'shingles'],
    cottage: ['logs', 'wood', 'timber', 'stucco', 'clapboard'],
    house: ['clapboard', 'clapboard', 'batten', 'wood', 'brick', 'stucco', 'shingles', 'timber'],
    shop: ['brick', 'brick', 'stucco', 'clapboard', 'timber', 'batten'],
    lower: ['brick', 'stone', 'stucco', 'brick'],
    upper: ['clapboard', 'shingles', 'timber', 'batten'],
    slim: ['shingles', 'stucco', 'clapboard', 'brick'],
  };
  const skinOf = (set) => skin(r, pick(r, SKINS[shop0 && set !== 'lower' && set !== 'upper' ? 'shop' : set]));

  let main, mainRoof;
  const jobs = [];   // window rows, placed once the extras have claimed their patches of wall
  if (layout === 'twin') {
    // Two narrow buildings joined at the hip, different colours and heights.
    const a = W2 * 0.38, b = D2 * 0.7;
    const L = mk({ cz: -W2 * 0.47, a, b, H: 6 + r() * 4, ...skinOf('slim'), lean: [leanX(), -0.2 * r()] });
    const R = mk({ cz: W2 * 0.47, a, b: b * (0.85 + r() * 0.15), H: 6 + r() * 5, ...skinOf('slim'), lean: [leanX(), 0.2 * r()] });
    const rl = rf(L, { alongZ: false }), rr = rf(R, { alongZ: false });
    main = L.H > R.H ? L : R; mainRoof = L.H > R.H ? rl : rr;
    for (const bd of [L, R]) jobs.push([bd, s, 4.0]);
  } else if (layout === 'stacked') {
    // A wide ground floor with a narrower upper storey set back on top of it.
    const lower = mk({ a: W2 * 0.72, b: D2 * 0.72, H: 3.6 + r() * 0.8, ...skinOf('lower'), lean: [0, 0] });
    const ledge = new THREE.TorusGeometry(1, 0.22, 6, 28); ledge.rotateX(Math.PI / 2);
    ledge.scale(lower.b * lower.scale(lower.H) * 1.05, 1, lower.a * lower.scale(lower.H) * 1.05); ledge.translate(0, lower.topY + 0.05, 0);
    out.snow.push(clean(ledge));
    const upper = mk({ y0: lower.topY, a: W2 * 0.52, b: D2 * 0.55, H: 3.4 + r() * 4, ...skinOf('upper'), lean: [leanX() * 0.7, leanZ(W2 * 0.2)], flare: 0.04, stone: false });
    main = upper; mainRoof = rf(upper);
    jobs.push([upper, s, upper.y0 + 1.5]);
  } else {
    const H = layout === 'tower' ? 10 + r() * 6 : layout === 'cottage' ? 4.4 + r() * 1.4 : 6.2 + r() * 3.5;
    const a = layout === 'towered' ? W2 * 0.5 : W2 * (layout === 'tower' ? 0.62 : 0.72);
    const cz = layout === 'towered' ? -W2 * 0.22 : 0;
    main = mk({ cz, a, b: D2 * 0.72, H, ...skinOf(layout === 'tower' ? 'tower' : layout === 'cottage' ? 'cottage' : 'house'), lean: [leanX(), leanZ(W2 - a * 1.1)], twist: (r() - 0.5) * 0.2 });
    mainRoof = rf(main, layout === 'cottage' ? { style: pick(r, ['steep', 'pointed', 'saltbox']) } : {});
    jobs.push([main, s, 4.0]);
    if (layout === 'towered') {
      // A taller, skinnier tower beside it, with a roof turned the other way.
      const tw = mk({ cz: W2 * 0.55, a: W2 * 0.33, b: D2 * 0.5, H: H * (1.2 + r() * 0.4), ...skinOf('slim'), lean: [leanX() * 0.6, 0.15], flare: 0.18 });
      rf(tw, { alongZ: !mainRoof.alongZ, style: pick(r, ['steep', 'pointed', 'round']) });
      jobs.push([tw, { ...s, winW: 0.55 }, 3.2]);
    }
  }

  // Extras first (a bay, a balcony or a stair up to a second door), so the windows can keep clear
  // of them; then the ground floor; then the window rows.
  const g0 = bodies[0], reserved = [];
  const doorZ = shop ? g0.midZ(1) + g0.halfW(1) * 0.55 : g0.midZ(1) + (r() - 0.5) * g0.halfW(1) * 0.5;
  const extra = r(), tall = main.H > 6.5 && main.y0 === 0;
  const wantBay = !shop && extra < 0.22 && tall;
  const wantBalcony = !shop && !wantBay && extra < 0.42 && tall;
  const wantStair = !wantBay && !wantBalcony && !shop && extra < 0.6 && tall && main.halfW(0) > 2;
  if (wantBay) {
    const z = main.midZ(4.4);
    bay(out, r, main, { y: 4.4, z, trim: s.trim, wall: main.wall, siding: main.siding, kind: s.window });
    reserved.push({ z0: z - 1.3, z1: z + 1.3, y0: 2.6, y1: 5.9 });
  } else if (wantBalcony) {
    balcony(out, r, main, { y: 3.4, trim: s.trim, color: pick(r, ['#7a4b2a', '#2d2d2d', s.shutter]) });
    const z = main.midZ(3.4);
    reserved.push({ z0: z - 1.0, z1: z + 1.0, y0: 3.2, y1: 6.0 });
  } else if (wantStair) {
    // The stair starts on the far side from the door and climbs toward it, over its head.
    const dir = doorZ > main.midZ(0) ? 1 : -1, hw0 = main.halfW(0);
    frontStair(out, r, main, { rise: 3.2, dir, trim: s.trim });
    const za = main.midZ(0) - dir * hw0 * 0.85, zb = main.midZ(3.2) + dir * main.halfW(3.2) * 0.35;
    reserved.push({ z0: Math.min(za, zb) - 0.6, z1: Math.max(za, zb) + 0.9, y0: 0, y1: 6.0 });
  }
  door(out, r, { x: windowX(g0, 1.0, doorZ, 2.0, 1.5) ?? Math.max(g0.frontX(0.2), g0.frontX(1)), z: doorZ, kind: s.window === 'tall' ? 'roundtop' : s.window, trim: s.trim, color: pick(r, DOORS), wreathOn: !shop && r() < 0.8,
    lantern: r() < 0.5, garland: r() < 0.35 ? BULBS : null });
  const hood = !wantStair && r() < 0.35;
  if (hood) porchHood(out, r, { x: g0.frontX(2.3), z: doorZ, color: pick(r, SHUTTERS) });
  if (shop) shopFront(out, r, g0, { z: g0.midZ(1.5) - g0.halfW(1.5) * 0.3, trim: s.trim });
  else if (g0.halfW(1.6) > 1.8) {
    // A ground window beside the door: further off if there's a porch hood, shutters only with room.
    const gap = hood ? 2.1 : 1.6, z = doorZ > g0.midZ(1) ? doorZ - gap : doorZ + gap, wk = s.winW;
    let shutter = r() < s.shutterChance ? s.shutter : null;
    if (Math.abs(z - doorZ) - (wk / 2 + wk * 0.5 + 0.27) < 0.95) shutter = null;
    const reach = wk / 2 + (shutter ? wk * 0.5 + 0.27 : 0);
    if (Math.abs(z - g0.midZ(1.8)) + reach <= 0.85 * g0.halfW(1.8) && !hits(reserved, z - reach - 0.3, z + reach + 0.3, 0.8, 3.2))
      window(out, r, { x: windowX(g0, 1.8, z, s.winH * 0.9, wk) ?? g0.frontX(1.8), y: 1.8, z, w: wk, h: s.winH * 0.9, kind: s.window, trim: s.trim, shutter, lights: s.lights, flowers: s.flowers });
  }
  // Shops keep their ground floor (window, awning, sign) to themselves: upper windows start higher.
  for (const [bd, ss, fromY] of jobs) windowsFor(out, r, bd, ss, { fromY: shop && bd.y0 === 0 ? Math.max(fromY, 4.7) : fromY, reserved: bd === main ? reserved : [] });

  if (r() < 0.25 && !mainRoof.alongZ) cupola(out, r, mainRoof, { wall: pick(r, WALLS), trim: s.trim });
  if (!mainRoof.alongZ) window(out, r, { x: mainRoof.gableX + 0.02, y: main.topY + 0.85, z: mainRoof.tz, w: 0.7, h: 0.7, kind: r() < 0.6 ? 'porthole' : s.window, trim: s.trim });
  const chim = { x: mainRoof.tx - (mainRoof.alongZ ? mainRoof.across : mainRoof.along) * 0.35, z: mainRoof.tz + (r() - 0.5) * mainRoof.across * 0.6, yBase: main.topY + 0.3, yTop: mainRoof.top + 0.4 + r() * 1.4, kind: pick(r, ['stone', 'stone', 'brick', 'pipe', 'crooked', 'pots']) };
  chimney(out, r, chim);

  // Drifts heaped against the back and sides; small heaps by the front corners (door left clear).
  const drift = (x, z, lx, lz, h) => { const g = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(lx, h, lz); g.translate(x, -0.05, z); out.snow.push(clean(g)); };
  for (let k = 0; k < 2; k++) drift(-d / 2 + 0.2, -w / 4 + (k * w) / 2 + (r() - 0.5), 1.3 + r() * 0.5, w * 0.32, 0.55 + r() * 0.45);
  for (const sgn of [-1, 1]) drift(-d * 0.1 + (r() - 0.5) * d * 0.3, sgn * (w / 2 + 0.05), d * 0.38, 0.75 + r() * 0.3, 0.45 + r() * 0.4);
  for (const sgn of [-1, 1]) if (r() < 0.7) drift(d / 2 + 0.1, sgn * (w / 2 - 0.5), 0.6 + r() * 0.3, 0.6 + r() * 0.3, 0.3 + r() * 0.25);
  // A stone foundation reaching underground, so the building sits on sloping streets.
  for (let k = 0; k < 20; k++) {
    const c = col('#8a8278').multiplyScalar(0.78 + ((k * 7) % 5) * 0.06);
    const course = new THREE.BoxGeometry(d * (0.97 - k * 0.003), 0.56, w * (0.97 - k * 0.003)); course.translate(0, 0.02 - 0.28 - k * 0.56, 0);
    out.body.push(setSurf(clean(tint(course, c.getStyle())), SURF.stone));
  }
  const cap = { lx: mainRoof.tx, lz: mainRoof.tz, base: main.topY, top: mainRoof.top, r: mainRoof.across + 0.3 };
  return { ...out, cap, smoke: new THREE.Vector3(chim.x, chim.yTop + 0.7, chim.z), height: Math.max(...bodies.map((bd) => bd.topY)) + 3 };
}
