import * as THREE from 'three';
import { rng, tint, clean } from './util3d.js';
import { sweep } from './whimsy.js';
import { roof, window as win, door, porchHood, wreath, chimney, bay } from './townhouse.js';
import { SURF, setSurf, BUILD } from './buildmat.js';

// Marquee buildings: a dozen hand-designed showpieces (homes and shops) for the town's key
// spots. Original storybook designs: crooked, tall, striped, domed and curled, built from the
// same parts and style as the generic kit in townhouse.js (soft lofted walls, glowing windows,
// heavy snow), plus a few new pieces: lathed towers and domes, curly spires, gears, clock
// faces, snow pillows, and chunky glowing block-letter signs (geometry only, no textures).
//
// Local frame (same as buildLot): ground at y = 0, the front door faces +x, the w x d lot is
// centred on the origin with x across the depth d and z across the width w.

export const MARQUEE_DESIGNS = [
  { id: 'teetering-tower', name: 'Teetering Tower', kind: 'home', w: 8, d: 8, height: 28 },
  { id: 'hat-stack', name: 'Hat Stack House', kind: 'home', w: 10, d: 9, height: 24 },
  { id: 'gumdrop-manor', name: 'Gumdrop Manor', kind: 'home', w: 12, d: 12, height: 17 },
  { id: 'lighthouse-home', name: 'Lantern Lighthouse', kind: 'home', w: 10, d: 9, height: 22 },
  { id: 'fir-hollow', name: 'Fir Hollow', kind: 'home', w: 11, d: 11, height: 22 },
  { id: 'bell-house', name: 'Bell House', kind: 'home', w: 10, d: 10, height: 17 },
  { id: 'toy-emporium', name: 'Toy Emporium', kind: 'shop', w: 16, d: 12, height: 22, sign: 'TOYS' },
  { id: 'clockworks', name: 'Clockworks', kind: 'shop', w: 10, d: 9, height: 20, sign: 'CLOCKS' },
  { id: 'cake-bakery', name: 'Tiered Bakery', kind: 'shop', w: 11, d: 10, height: 15, sign: 'BAKERY' },
  { id: 'music-hall', name: 'Music Hall', kind: 'shop', w: 14, d: 11, height: 17, sign: 'MUSIC' },
  { id: 'bauble-shop', name: 'Bauble Shop', kind: 'shop', w: 10, d: 10, height: 16, sign: 'BAUBLES' },
  { id: 'wobbly-inn', name: 'Wobbly Inn', kind: 'shop', w: 16, d: 10, height: 16, sign: 'INN' },
];

const TAU = Math.PI * 2;
const V3 = THREE.Vector3;
const pick = (r, a) => a[Math.floor(r() * a.length)];
const WARM = ['#ffe08a', '#ffe08a', '#ffd27a', '#ffb347'];
const BULBS = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
const DOORS = ['#5b2c1d', '#2f5e8c', '#7a2d2a', '#3fa7a0', '#3d6b2f'];
const ICE = '#d6ecff';

// ---------- plumbing ----------
const kit = () => ({ body: [], glow: [], snow: [] });
const mat = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1) =>
  new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), typeof s === 'number' ? new V3(s, s, s) : s);
const put = (g, ...a) => g.applyMatrix4(mat(...a));
function graft(out, sub, m) { for (const k of ['body', 'glow', 'snow']) for (const g of sub[k]) out[k].push(g.applyMatrix4(m)); }
const B = (out, g, c) => out.body.push(clean(tint(g, c)));
const G = (out, g, c) => out.glow.push(clean(tint(g, c)));
const S = (out, g) => out.snow.push(clean(g));
// A flat feature built in xy (facing +z), stood on a wall facing direction `face` (0 = +x, PI/2 = -z).
function wall(g, x, y, z, face = 0, outw = 0) {
  return g.applyMatrix4(mat(x + Math.cos(face) * outw, y, z - Math.sin(face) * outw, face + Math.PI / 2));
}
// Direction angle a (x = cos a, z = sin a) to a wall `face`.
const faceOf = (a) => -a;

// ---------- BLOCK: lofted superellipse storey (compatible with whohouse roof()/bay()) ----------
function loft(out, r, { cx = 0, cz = 0, y0 = 0, a, b, H, n = 4.5, N = 28, rows, flare = 0.12, waist = 0.05, top = 0.95, prof, lean = [0, 0], wall: wc, siding = 'boards', stone = false, soffit = false, colorFn }) {
  prof ??= (t) => (1 + flare * Math.exp(-(t * H) / 0.7)) * (1 - waist * Math.sin(Math.PI * t)) * (1 + (top - 1) * t);
  const scale = (yl) => prof(Math.max(0, Math.min(1, yl / H)));
  const off = (yl) => { const t = yl / H; return [cx + lean[0] * t * t, cz + lean[1] * t * t]; };
  // Painted patterns (colorFn) are drawn at the vertices: a finer mesh keeps their edges crisp.
  if (colorFn) N = Math.max(N * 2, 56);
  const K = rows ?? Math.max(6, Math.ceil(H / (colorFn ? 0.15 : 0.3)));
  const pos = [], colors = [], surf = [], band = [], along = [], idx = [];
  const base = new THREE.Color(wc), dark = base.clone().multiplyScalar(0.84), groove = base.clone().multiplyScalar(0.68);
  // Real wall surfaces (patterned by the building shader); colorFn walls (stripes etc.) stay plain.
  const surfId = colorFn ? SURF.plain : (SURF[siding === 'boards' ? 'clapboard' : siding] ?? SURF.clapboard);
  const stoneC = new THREE.Color('#8d8f98'), mortar = new THREE.Color('#6c6e78'), tmp = new THREE.Color();
  for (let k = 0; k <= K; k++) {
    const yl = (k / K) * H, sc = scale(yl), [ox, oz] = off(yl);
    let run = 0, px = 0, pz = 0;
    for (let i = 0; i <= N; i++) {
      const t = Math.PI + (i / N) * TAU, c = Math.cos(t), s = Math.sin(t);   // seam at the back
      const vx = ox + b * sc * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), vz = oz + a * sc * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
      pos.push(vx, y0 + yl, vz);
      if (i > 0) run += Math.hypot(vx - px, vz - pz);
      px = vx; pz = vz;
      const cc = colorFn ? tmp.set(colorFn(yl, t, k, i)) : base;
      colors.push(cc.r, cc.g, cc.b);
      surf.push(surfId); band.push(stone && y0 === 0 && yl < 0.84 ? 1 : 0); along.push(colorFn ? -1 : run);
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
  if (soffit) {   // underside, for storeys that overhang the one below
    const sh = superShape(a * scale(0), b * scale(0), n, 24);
    const sg = new THREE.ShapeGeometry(sh); sg.rotateX(Math.PI / 2); sg.translate(cx, y0 + 0.01, cz);
    B(out, sg, dark.getStyle());
  }
  return {
    a, b, H, y0, n, wall: wc, scale, off,
    frontX: (y) => b * scale(y - y0) + off(y - y0)[0],
    backX: (y) => -b * scale(y - y0) + off(y - y0)[0],
    midZ: (y) => off(y - y0)[1],
    halfW: (y) => a * scale(y - y0),
    halfD: (y) => b * scale(y - y0),
    topY: y0 + H,
  };
}
function superShape(a, b, n = 4.5, seg = 28) {
  const sh = new THREE.Shape();
  for (let i = 0; i < seg; i++) {
    const t = (i / seg) * TAU, c = Math.cos(t), s = Math.sin(t);
    const px = b * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), pz = a * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    if (i) sh.lineTo(px, -pz); else sh.moveTo(px, -pz);
  }
  sh.closePath();
  return sh;
}

// Windows on the four walls of a loft at the given heights. faces: 0 front(+x) 1 (-z) 2 back 3 (+z).
function boxWins(out, r, bd, { ys, faces = [0, 1, 2, 3], kind = 'pointed', w = 0.72, h = 1.05, trim = '#fff8ee', shutter = null, glow, maxPer = 3, spacing = 1.8, spread = 0.56 }) {
  for (const y of ys) {
    const yl = y - bd.y0, s = bd.scale(yl), [ox, oz] = bd.off(yl);
    for (const f of faces) {
      const face = [0, Math.PI / 2, Math.PI, -Math.PI / 2][f];
      const half = (f % 2 === 0 ? bd.a : bd.b) * s, depth = (f % 2 === 0 ? bd.b : bd.a) * s;
      // Windows (and shutters) keep to the flat middle of each face, clear of the rounded corners
      // and of the next face's windows; each pane sits where the curving wall actually is.
      const reachW = w / 2 + (shutter ? w * 0.5 + 0.27 : 0);
      let cnt = Math.max(1, Math.min(maxPer, Math.floor((half * 2 * 0.85) / spacing)));
      let sp = spread;
      while (cnt > 1 && half * sp + reachW > half * 0.8) { sp = Math.max(0, (half * 0.8 - reachW) / half); if (sp < 0.25) { cnt--; sp = spread; } else break; }
      const nn = bd.n ?? 4.5, depthAt = (u) => depth * Math.pow(1 - Math.pow(Math.min(0.999, Math.abs(u) / half), nn), 1 / nn);
      for (let k = 0; k < cnt; k++) {
        const u = cnt === 1 ? 0 : (-1 + (2 * k) / (cnt - 1)) * half * sp;
        const dd = depthAt(Math.max(0, Math.abs(u) - w / 2 - 0.1)) + 0.01;
        const x = f === 0 ? ox + dd : f === 2 ? ox - dd : ox + (f === 1 ? u : -u);
        const z = f === 1 ? oz - dd : f === 3 ? oz + dd : oz + (f === 0 ? u : -u);
        const kd = typeof kind === 'function' ? kind() : kind;
        win(out, r, { x, y, z, face, w: kd === 'porthole' ? Math.max(0.6, w) : w, h, kind: kd, trim, shutter: shutter && r() < 0.7 ? shutter : null, glow: glow ?? pick(r, WARM) });
      }
    }
  }
}

// ---------- BLOCK: lathe (towers, domes, tiers) ----------
// prof: [[radius, y], ...] from bottom to top along the outside. color: string or (y, angle) => colour.
function spin(out, prof, { x = 0, z = 0, y0 = 0, segs = 24, color = '#ffffff', lean = [0, 0], wobble = 0, phase = 0, ribs = 0, ribAmp = 0, to = 'body', arc = TAU, a0 = 0, step = 0.34 } = {}) {
  // Painted patterns follow the triangles, so they're drawn on a mesh four times as fine: their
  // edges step in teeth a quarter the size (these towers are few, so it costs little).
  if (typeof color === 'function') { segs *= 4; step /= 4; }
  if (typeof color === 'function' && step) {   // resample so colour bands stay crisp
    const d = [prof[0]];
    for (let k = 1; k < prof.length; k++) {
      const [r0, a] = prof[k - 1], [r1, b] = prof[k], n = Math.max(1, Math.ceil(Math.abs(b - a) / step));
      for (let j = 1; j <= n; j++) d.push([r0 + ((r1 - r0) * j) / n, a + ((b - a) * j) / n]);
    }
    prof = d;
  }
  const H = Math.max(1e-3, ...prof.map((p) => p[1]));
  const pos = [], cols = [], idx = [], N = segs, K = prof.length - 1;
  const cf = typeof color === 'function' ? color : () => color;
  const tmp = new THREE.Color();
  const offAt = (y) => { const t = Math.max(0, y) / H; return [x + lean[0] * t * t, z + lean[1] * t * t]; };
  for (let k = 0; k <= K; k++) {
    const [rr, y] = prof[k], [ox, oz] = offAt(y);
    for (let i = 0; i <= N; i++) {
      const a = a0 + (i / N) * arc;
      const s = 1 + wobble * Math.sin(3 * a + phase + y * 0.4) + (ribs ? ribAmp * Math.cos(ribs * a) : 0);
      pos.push(ox + Math.cos(a) * rr * s, y0 + y, oz + Math.sin(a) * rr * s);
      tmp.set(cf(y, a, k, i)); cols.push(tmp.r, tmp.g, tmp.b);
      if (k < K && i < N) { const q = k * (N + 1) + i; idx.push(q, q + N + 1, q + 1, q + 1, q + N + 1, q + N + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const gc = clean(g);
  if (typeof color === 'function') {
    // Stripes and ribs stay crisp: each triangle takes the colour at its own centre.
    const P = gc.attributes.position, C = gc.attributes.color;
    for (let t = 0; t < P.count; t += 3) {
      const cy = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, cz = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
      const [ox, oz] = offAt(cy - y0);
      let a = Math.atan2(cz - oz, cx - ox); if (a < a0) a += TAU;
      tmp.set(cf(cy - y0, a, 0, 0));
      for (let j = 0; j < 3; j++) C.setXYZ(t + j, tmp.r, tmp.g, tmp.b);
    }
  }
  out[to].push(gc);
  const R = (y) => {
    const yl = y - y0;
    for (let k = 1; k < prof.length; k++) {
      const [r0, a] = prof[k - 1], [r1, b] = prof[k];
      if ((yl >= a && yl <= b) || (yl <= a && yl >= b)) return b === a ? r1 : r0 + ((r1 - r0) * (yl - a)) / (b - a);
    }
    return prof.at(-1)[0];
  };
  return { R, off: (y) => offAt(y - y0), top: y0 + H, H, y0 };
}
// A window on a lathe wall, in direction a (x = cos a, z = sin a).
function roundWin(out, r, sp, { a, y, w = 0.7, h = 1.0, kind = 'roundtop', trim = '#fff8ee', glow, shutter = null, push = 0.04 }) {
  const [ox, oz] = sp.off(y), R = sp.R(y) + push;
  win(out, r, { x: ox + Math.cos(a) * R, y, z: oz + Math.sin(a) * R, face: faceOf(a), w, h, kind, trim, glow: glow ?? pick(r, WARM), shutter });
}
const stripes = (c1, c2, period, spiral = 0) => (y, a) => (Math.floor((y + (spiral * a) / TAU) / period) % 2 ? c1 : c2);

// ---------- BLOCK: snow ----------
// A soft snow pillow on a ledge or flat roof: a bevelled superellipse slab with drips and icicles.
function slab(out, r, { x = 0, y, z = 0, a, b, th = 0.28, ry = 0, n = 4, drips = 0, ice = 0, seg = 28 }) {
  const sub = kit();
  const g = new THREE.ExtrudeGeometry(superShape(a, b, n, seg), { depth: th, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.2, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2); g.translate(0, 0.06, 0);
  S(sub, g);
  for (let k = 0; k < drips + ice; k++) {
    const t = ((k + r() * 0.6) / (drips + ice)) * TAU, c = Math.cos(t), s = Math.sin(t);
    const px = (b + 0.16) * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), pz = (a + 0.16) * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    if (k < drips) {
      const br = 0.15 + r() * 0.13, blob = new THREE.SphereGeometry(br, 5, 3); blob.scale(1, 1.5 + r(), 1); blob.translate(px, 0.05, pz);
      S(sub, blob);
    } else {
      const len = 0.3 + r() * 0.7, ic = new THREE.ConeGeometry(0.05 + r() * 0.04, len, 6, 3); ic.rotateX(Math.PI); ic.translate(px * 0.98, -0.1 - len / 2, pz * 0.98);
      sub.body.push(setSurf(clean(tint(ic, ICE)), SURF.ice));
    }
  }
  graft(out, sub, mat(x, y, z, ry));
}
// A snow cap following the top of a lathe profile (dome, cone): the profile from y >= from, pushed out.
function spinSnow(out, prof, from, { x = 0, z = 0, y0 = 0, lean = [0, 0], thick = 0.28, segs = 24, lump = 0.06, drips = 0, r, ribs = 0, ribAmp = 0 }) {
  const H = Math.max(...prof.map((p) => p[1]));
  const pts = [];
  // interpolate a dense profile above `from`
  for (let k = 1; k < prof.length; k++) {
    const [r0, a] = prof[k - 1], [r1, b] = prof[k];
    if (b < from) continue;
    const st = Math.max(a, from), steps = 2;
    for (let j = 0; j < steps; j++) { const y = st + ((b - st) * j) / steps; pts.push([r0 + ((r1 - r0) * (y - a)) / (b - a || 1), y]); }
  }
  pts.push(prof.at(-1));
  const p2 = [[pts[0][0] + thick * 0.6, pts[0][1] - 0.12], ...pts.map(([rr, y], i) => [rr + thick, y + thick * (0.4 + (0.6 * i) / pts.length)]), [0.001, pts.at(-1)[1] + thick]];
  // spin wants y measured from y0 with H for lean scaling: keep lean consistent with the base profile.
  const Hs = Math.max(...p2.map((p) => p[1]));
  const sp = spin(out, p2, { x, z, y0, segs, color: '#ffffff', to: 'snow', wobble: lump, phase: 1.3, ribs, ribAmp, lean: lean.map((l) => l * (Hs / H) ** 2) });
  if (drips && r) {
    const [rr, y] = p2[0];
    for (let k = 0; k < drips; k++) {
      const a = ((k + r() * 0.7) / drips) * TAU, br = 0.16 + r() * 0.14, t = y / H;
      const blob = new THREE.SphereGeometry(br, 6, 4); blob.scale(1, 1.6 + r(), 1);
      blob.translate(x + lean[0] * t * t + Math.cos(a) * (rr - 0.05), y0 + y - 0.05, z + lean[1] * t * t + Math.sin(a) * (rr - 0.05));
      S(out, blob);
    }
  }
  return sp;
}
function icicleRing(out, r, { x = 0, y, z = 0, R, n = 8 }) {
  for (let k = 0; k < n; k++) {
    const a = ((k + r() * 0.8) / n) * TAU, len = 0.3 + r() * 0.8;
    const ic = new THREE.ConeGeometry(0.06 + r() * 0.04, len, 6, 3); ic.rotateX(Math.PI); ic.translate(x + Math.cos(a) * R, y - len / 2, z + Math.sin(a) * R);
    out.body.push(setSurf(clean(tint(ic, ICE)), SURF.ice));
  }
}
function lump(out, x, y, z, sx, sy, sz) { const g = new THREE.SphereGeometry(1, 8, 5); g.scale(sx, sy, sz); g.translate(x, y, z); S(out, g); }

// ---------- BLOCK: ornaments ----------
// A swept tube along pts, banded in alternating colours, with a radius that varies along it.
function bandedSweep(out, pts, radius, colors, bands, radial = 7) {
  const curve = new THREE.CatmullRomCurve3(pts);
  for (let k = 0; k < bands; k++) {
    const seg = [];
    for (let j = 0; j <= 3; j++) seg.push(curve.getPoint(Math.min(1, (k + j / 3) / bands)));
    const rf = (t) => (typeof radius === 'function' ? radius((k + t) / bands) : radius);
    out.body.push(sweep(seg, rf, colors[k % colors.length], { radial, tubular: 3 }));
  }
  return curve;
}
// A curly spire tip: a straight stem that rolls over into a tightening scroll. Returns the curl's crest.
function curlTip(out, { x, y, z, ry = 0, stem = 1.2, R0 = 0.8, turns = 1.3, r0 = 0.3, colors = ['#d62828', '#fff6ea'], bands = 14, ball = '#f4c542', snowy = true }) {
  const pts = [];
  for (let i = 0; i <= 3; i++) pts.push(new V3(0, (stem * i) / 3, 0));
  const n = 18;
  for (let i = 1; i <= n; i++) {
    const th = (i / n) * turns * TAU, rr = R0 * (1 - (0.6 * th) / (turns * TAU));
    pts.push(new V3(R0 - rr * Math.cos(th), stem + rr * Math.sin(th), 0));
  }
  const sub = kit();
  bandedSweep(sub, pts, (t) => r0 * Math.pow(1 - t, 0.7) + 0.05, colors, bands);
  const end = pts.at(-1);
  const bl = new THREE.SphereGeometry(0.16, 8, 6); bl.translate(end.x, end.y, end.z); B(sub, bl, ball);
  if (snowy) lump(sub, R0 * 0.75, stem + R0 * 1.0 + r0 * 0.4, 0, 0.32 + R0 * 0.25, 0.2, 0.28);
  graft(out, sub, mat(x, y, z, ry));
  return new V3(x, y + stem + R0 + r0, z);
}
function gear(out, { x, y, z, face = 0, R = 1, teeth = 10, color = '#c9a227', depth = 0.16, rot = 0, outw = 0.05 }) {
  const s = new THREE.Shape(), n = teeth * 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rot, rr = i % 4 < 2 ? R : R * 0.8;
    if (i) s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  s.closePath();
  const hole = new THREE.Path(); hole.absarc(0, 0, R * 0.42, 0, TAU, true); s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 8 });
  out.body.push(wall(clean(tint(g, color)), x, y, z, face, outw));
  // spokes and hub
  for (let k = 0; k < 3; k++) {
    const sp = new THREE.BoxGeometry(R * 1.0, R * 0.14, depth * 0.8); sp.rotateZ(rot + (k * Math.PI) / 3); sp.translate(0, 0, depth * 0.4);
    out.body.push(wall(clean(tint(sp, color)), x, y, z, face, outw));
  }
  const hub = new THREE.CylinderGeometry(R * 0.16, R * 0.16, depth * 2, 8); hub.rotateX(Math.PI / 2);
  out.body.push(wall(clean(tint(hub, '#4a3b3b')), x, y, z, face, outw));
}
function clockFace(out, { x, y, z, face = 0, R = 1.5, rim = '#c9a227', hands = [10, 2], dial = '#fff4d6' }) {
  out.glow.push(wall(clean(tint(new THREE.CircleGeometry(R, 28), dial)), x, y, z, face, 0.06));
  out.body.push(wall(clean(tint(new THREE.TorusGeometry(R + 0.08, Math.max(0.08, R * 0.08), 5, 28), rim)), x, y, z, face, 0.08));
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU, big = k % 3 === 0;
    const t = new THREE.BoxGeometry(R * (big ? 0.07 : 0.045), R * (big ? 0.2 : 0.12), 0.05);
    t.translate(0, R * 0.8, 0); t.rotateZ(a);
    out.body.push(wall(clean(tint(t, '#3a2a2a')), x, y, z, face, 0.08));
  }
  const [hh, mm] = hands;
  for (const [len, wid, ang] of [[R * 0.5, R * 0.08, -(hh / 12) * TAU], [R * 0.78, R * 0.05, -(mm / 12) * TAU]]) {
    const hg = new THREE.BoxGeometry(wid, len, 0.05); hg.translate(0, len / 2 - wid, 0); hg.rotateZ(ang);
    out.body.push(wall(clean(tint(hg, '#2a1d1d')), x, y, z, face, 0.12));
  }
  const pin = new THREE.SphereGeometry(R * 0.07, 6, 5);
  out.body.push(wall(clean(tint(pin, rim)), x, y, z, face, 0.14));
}
function lantern(out, x, y, z, color = '#fff1b8') {
  const g = new THREE.SphereGeometry(0.24, 8, 6); g.scale(1, 1.3, 1); g.translate(x, y, z); G(out, g, color);
  const c = new THREE.ConeGeometry(0.3, 0.3, 6); c.translate(x, y + 0.42, z); B(out, c, '#2d2d2d');
  lump(out, x, y + 0.55, z, 0.22, 0.1, 0.22);
}
function awning(out, { x, y, z, w, c1, c2 = '#fff6ea', depth = 1.2, drop = 0.5 }) {
  const n = Math.max(5, Math.round(w / 0.34));
  for (let k = 0; k < n; k++) {
    const g = new THREE.BoxGeometry(depth, 0.05, w / n + 0.01); g.rotateZ(-drop); g.translate(x + depth * 0.42, y, z - w / 2 + (k + 0.5) * (w / n));
    B(out, g, k % 2 ? c2 : c1);
    const sc = new THREE.ConeGeometry(w / n / 2, 0.22, 4); sc.rotateX(Math.PI); sc.rotateY(Math.PI / 4); sc.translate(x + depth * 0.84, y - Math.sin(drop) * depth * 0.45 - 0.12, z - w / 2 + (k + 0.5) * (w / n));
    B(out, sc, k % 2 ? c2 : c1);
  }
  const sn = new THREE.CapsuleGeometry(0.12, w, 3, 6); sn.rotateX(Math.PI / 2); sn.translate(x + depth * 0.35, y + 0.22, z); S(out, sn);
}
// A box with a different colour on each face (toy blocks).
function toyBlock(s, cols) {
  const g = new THREE.BoxGeometry(s, s, s);
  const c = new Float32Array(24 * 3), tmp = new THREE.Color();
  for (let f = 0; f < 6; f++) { tmp.set(cols[f % cols.length]); for (let v = 0; v < 4; v++) c.set([tmp.r, tmp.g, tmp.b], (f * 4 + v) * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return clean(g);
}

// ---------- BLOCK: block-letter signs ----------
const FONT = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'], C: ['.##', '#..', '#..', '#..', '.##'],
  E: ['###', '#..', '##.', '#..', '###'], I: ['###', '.#.', '.#.', '.#.', '###'], K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'], M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'], N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'], R: ['##.', '#.#', '##.', '#.#', '#.#'], S: ['.##', '#..', '.#.', '..#', '##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'], U: ['#.#', '#.#', '#.#', '#.#', '###'], Y: ['#.#', '.#.', '.#.', '.#.', '.#.'],
};
const signWidth = (text, px) => [...text].reduce((s, ch) => s + FONT[ch][0].length, 0) * px + (text.length - 1) * px;
// Glowing chunky letters on a dark board ringed with marquee bulbs. Built facing +z, then stood
// on a wall facing `face`. Returns the board size.
function sign(out, r, { x, y, z, text, px = 0.3, face = 0, board = '#3a1f2b', light = '#fff1c2', bulbs = true, tilt = 0, twoSided = false, rim = '#c9a227' }) {
  const sub = kit();
  const tw = signWidth(text, px), W = tw + px * 2.6, Hh = px * 7.4, D = 0.22;
  const sh = new THREE.Shape(), rr = px * 1.2;
  sh.moveTo(-W / 2 + rr, -Hh / 2); sh.lineTo(W / 2 - rr, -Hh / 2); sh.quadraticCurveTo(W / 2, -Hh / 2, W / 2, -Hh / 2 + rr);
  sh.lineTo(W / 2, Hh / 2 - rr); sh.quadraticCurveTo(W / 2 + px * 0.6, Hh / 2 + px * 0.6, W / 2 - rr, Hh / 2);
  sh.lineTo(-W / 2 + rr, Hh / 2); sh.quadraticCurveTo(-W / 2 - px * 0.6, Hh / 2 + px * 0.6, -W / 2, Hh / 2 - rr);
  sh.lineTo(-W / 2, -Hh / 2 + rr); sh.quadraticCurveTo(-W / 2, -Hh / 2, -W / 2 + rr, -Hh / 2);
  const bg = new THREE.ExtrudeGeometry(sh, { depth: D, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.08, bevelSegments: 1, curveSegments: 4 });
  bg.translate(0, 0, -D / 2);
  sub.body.push(setSurf(clean(tint(bg, board)), SURF.wood));   // a carved plank board
  // gold trim strip along the bottom, snow along the top
  const tr = new THREE.BoxGeometry(W + 0.1, px * 0.35, D + 0.14); tr.translate(0, -Hh / 2 + px * 0.1, 0); B(sub, tr, rim);
  const sn = new THREE.CapsuleGeometry(Math.min(0.2, px * 0.6), W - rr, 3, 6); sn.rotateZ(Math.PI / 2); sn.scale(1, 0.7, 1); sn.translate(0, Hh / 2 + 0.06, 0); S(sub, sn);
  for (const side of twoSided ? [1, -1] : [1]) {
    let cx = -tw / 2;
    [...text].forEach((ch, li) => {
      const gl = FONT[ch], lw = gl[0].length * px, lsub = kit();
      gl.forEach((row, ri) => {
        for (let c = 0; c < row.length; c++) {
          if (row[c] !== '#' || (c > 0 && row[c - 1] === '#')) continue;
          let e = c; while (e + 1 < row.length && row[e + 1] === '#') e++;
          const run = e - c + 1, bx = new THREE.BoxGeometry(run * px * 0.98, px * 0.98, 0.12);
          bx.translate((c + run / 2) * px - lw / 2, (2 - ri) * px, 0);
          G(lsub, bx, light);
        }
      });
      const bob = (li % 2 ? 1 : -1) * px * 0.25 + (r() - 0.5) * px * 0.3, rot = (r() - 0.5) * 0.22;
      const m = mat(side * (cx + lw / 2), bob, side * (D / 2 + 0.08), side > 0 ? 0 : Math.PI, 0, rot);
      graft(sub, lsub, m);
      cx += lw + px;
    });
  }
  if (bulbs) {
    const per = 2 * (W + Hh), nb = Math.max(8, Math.round(per / 0.5));
    for (let k = 0; k < nb; k++) {
      let d = (k / nb) * per, bx, by;
      if (d < W) { bx = -W / 2 + d; by = Hh / 2 + 0.02; } else if ((d -= W) < Hh) { bx = W / 2 + 0.02; by = Hh / 2 - d; } else if ((d -= Hh) < W) { bx = W / 2 - d; by = -Hh / 2 - 0.02; } else { d -= W; bx = -W / 2 - 0.02; by = -Hh / 2 + d; }
      const bl = new THREE.SphereGeometry(0.075 + px * 0.06, 5, 4); bl.translate(bx, by, 0);
      G(sub, bl, BULBS[k % BULBS.length]);
    }
  }
  graft(out, sub, mat(x, y, z, face + Math.PI / 2, 0, tilt));
  return { W, H: Hh };
}

// ---------- groundwork ----------
function groundwork(out, r, w, d, { round = false, drifts = true } = {}) {
  for (let k = 0; k < 14; k++) {
    const c = new THREE.Color('#8a8278').multiplyScalar(0.78 + ((k * 7) % 5) * 0.06);
    let g;
    if (round) { g = new THREE.CylinderGeometry(0.5, 0.5, 0.56, 18); g.scale(d * (0.88 - k * 0.004), 1, w * (0.88 - k * 0.004)); }
    else g = new THREE.BoxGeometry(d * (0.88 - k * 0.004), 0.56, w * (0.9 - k * 0.004));
    g.translate(0, 0.02 - 0.28 - k * 0.56, 0);
    B(out, g, c.getStyle());
  }
  if (!drifts) return;
  const drift = (x, z, lx, lz, h) => {
    if (BUILD.bakeDrifts) { (out.drifts ??= []).push([x, z, lx, lz, h]); return; }   // (real snow: see gpusnow.js)
    const g = new THREE.SphereGeometry(1, 10, 5, 0, TAU, 0, Math.PI / 2); g.scale(lx, h, lz); g.translate(x, -0.05, z); S(out, g);
  };
  for (let k = 0; k < 2; k++) drift(-d / 2 + 0.9, -w / 4 + (k * w) / 2 + (r() - 0.5), 1.0 + r() * 0.4, w * 0.25, 0.5 + r() * 0.4);
  for (const sgn of [-1, 1]) drift(-d * 0.1 + (r() - 0.5) * d * 0.3, sgn * (w / 2 - 0.9), d * 0.3, 0.8 + r() * 0.2, 0.45 + r() * 0.35);
  for (const sgn of [-1, 1]) drift(d / 2 - 0.6, sgn * (w / 2 - 0.7), 0.55, 0.6, 0.3 + r() * 0.2);
}

// =====================================================================================
//                                     THE DESIGNS
// =====================================================================================

// 1. Teetering Tower: six storeys, each jogged and turned from the last, under a curly spire.
function teeteringTower(r) {
  const out = kit();
  const cols = ['#e2507a', '#3fa7a0', '#f2994a', '#8a5a9e', '#f2d24b', '#d8433a'];
  const Hs = [3.9, 3.3, 3.4, 3.0, 3.1, 2.7], As = [3.05, 2.55, 2.95, 2.35, 2.75, 2.05];
  const rot = [0, 0.55, -0.2, 0.62, -0.08, 0.72], jog = [[0, 0], [0.45, -0.3], [0.35, 0.15], [0.05, 0.4], [-0.4, 0.35], [-0.5, 0.05]];
  const ns = [4.5, 7, 3.2, 7, 4, 7];
  const leans = [[0.35, 0], [-0.75, 0.4], [0.7, -0.5], [-0.55, -0.45], [0.65, 0.5], [-0.5, 0.35]];
  const trim = '#fff8ee', kinds = ['pointed', 'roundtop', 'tall', 'porthole'];
  let y = 0, ox = 0, oz = -0.45, smoke = null, ry = 0;
  for (let i = 0; i < 6; i++) {
    const sub = kit(), H = Hs[i], A = As[i];
    const bd = loft(sub, r, { a: A, b: A * 0.97, H, n: ns[i], wall: cols[i], stone: i === 0, flare: i === 0 ? 0.12 : -0.06, waist: -0.06, top: 0.96, lean: leans[i], siding: i % 2 ? 'shingles' : 'boards', soffit: i > 0 });
    const wo = { ys: [H * 0.56], kind: kinds[i % 4], w: 0.68, h: i === 0 ? 1.1 : 0.95, trim, shutter: i % 2 ? '#fff6ea' : '#3fa7a0', spacing: 1.9 };
    if (i > 0) boxWins(sub, r, bd, { ...wo, faces: [0], maxPer: 2 });
    boxWins(sub, r, bd, { ...wo, faces: i % 2 ? [1, 2] : [2, 3], maxPer: 1 });
    if (i === 0) {
      door(sub, r, { x: bd.frontX(1), z: 0, kind: 'roundtop', trim, color: '#2f5e8c' });
      porchHood(sub, r, { x: bd.frontX(2.3), z: 0, color: '#f2c14e' });
    }
    if (i === 2) bay(sub, r, bd, { y: 1.9, z: bd.midZ(1.9), trim, wall: '#6fb3d6', kind: 'roundtop' });
    if (i > 0) { // corbels under the jetty
      for (const s of [-1, 1]) { const c = new THREE.ConeGeometry(0.35, 0.8, 5); c.rotateX(Math.PI); c.translate(bd.frontX(0) - 0.25, -0.35, s * A * 0.6); B(sub, c, '#7a4b2a'); }
    }
    const sTop = bd.scale(H), [lx, lz] = bd.off(H);
    slab(sub, r, { x: lx, y: H, z: lz, a: A * sTop + 0.25, b: A * 0.97 * sTop + 0.25, th: 0.3, n: ns[i], drips: 8, ice: 5 });
    if (i === 4) { chimney(sub, r, { x: lx - A * 0.55, z: lz + A * 0.5, yBase: H, yTop: H + 3.6, kind: 'pipe' }); smoke = new V3(lx - A * 0.55, H + 4.2, lz + A * 0.5); }
    const m = mat(ox, y, oz, rot[i]);
    graft(out, sub, m);
    if (smoke && i === 4) smoke.applyMatrix4(m);
    const tv = new V3(lx, 0, lz).applyAxisAngle(new V3(0, 1, 0), rot[i]);
    ox += tv.x + (jog[i + 1]?.[0] ?? 0); oz += tv.z + (jog[i + 1]?.[1] ?? 0); y += H + 0.22; ry = rot[i];
  }
  // Shingled cone and a big curly spire.
  const sub = kit();
  const cone = [[2.45, 0], [2.35, 0.25], [1.9, 0.9], [1.35, 1.9], [0.85, 2.9], [0.5, 3.8], [0.32, 4.3]];
  spin(sub, cone, { segs: 20, color: stripes('#2f5e8c', '#3c6fa8', 0.36), wobble: 0.03, lean: [0.4, 0] });
  slab(sub, r, { y: 0.05, a: 2.4, b: 2.4, th: 0.25, n: 2, drips: 8, ice: 4 });
  for (let k = 0; k < 7; k++) { const a = (k / 7) * TAU; lump(sub, Math.cos(a) * 1.7 + 0.05, 0.75, Math.sin(a) * 1.7, 0.55, 0.3, 0.55); }
  win(sub, r, { x: 2.0, y: 1.25, z: 0, w: 0.6, h: 0.6, kind: 'porthole', trim, glow: '#ffd27a' });
  curlTip(sub, { x: 0.4, y: 4.2, z: 0, stem: 1.6, R0: 1.25, turns: 1.4, r0: 0.4, colors: ['#d62828', '#fff6ea'], bands: 18 });
  graft(out, sub, mat(ox, y - 0.2, oz, ry + 0.3));
  groundwork(out, r, 8, 8);
  return { out, cap: { lx: ox, lz: oz, base: y - 0.2, top: y + 4.2, r: 2.6 }, smoke };
}

// 2. Hat Stack House: four crooked cottages piled up, each smaller and turned, each with its own roof.
function hatStack(r) {
  const out = kit();
  const specs = [
    { a: 4.1, b: 3.5, H: 4.4, style: 'round', alongZ: false, ry: 0, jog: [0, 0], wall: '#d8433a', siding: 'boards', lean: [0.2, 0.1] },
    { a: 3.1, b: 2.8, H: 3.4, style: 'saltbox', alongZ: true, ry: 0.45, jog: [-0.4, 0.45], wall: '#3fa7a0', siding: 'shingles', lean: [-0.4, 0.35] },
    { a: 2.45, b: 2.25, H: 3.1, style: 'pointed', alongZ: false, ry: -0.35, jog: [0.45, -0.5], wall: '#f2d24b', siding: 'boards', lean: [0.45, -0.3] },
    { a: 1.75, b: 1.65, H: 2.7, style: 'steep', alongZ: true, ry: 0.6, jog: [-0.3, 0.3], wall: '#8a5a9e', siding: 'shingles', lean: [-0.3, 0.3] },
  ];
  const trim = '#fff3e6';
  let y = 0, ox = 0, oz = 0, smoke = null, cap = null;
  specs.forEach((s, i) => {
    const sub = kit();
    const bd = loft(sub, r, { a: s.a, b: s.b, H: s.H, wall: s.wall, siding: s.siding, stone: i === 0, lean: s.lean, flare: i === 0 ? 0.12 : -0.05, waist: 0.06, soffit: i > 0 });
    const rf = roof(sub, r, bd, { style: s.style, alongZ: s.alongZ, over: 0.4 });
    const y0w = i === 0 ? 2.9 : s.H * 0.55;
    boxWins(sub, r, bd, { ys: [y0w], faces: i === 0 ? [1, 2, 3] : [0, 1, 2, 3], kind: ['pointed', 'roundtop', 'tall', 'porthole'][i], w: 0.7, h: i === 3 ? 0.8 : 1.0, trim, shutter: ['#3fa7a0', '#e08a2e', '#c8423a', '#f2c14e'][i], maxPer: 2, spacing: 2.0 });
    if (i === 0) {
      door(sub, r, { x: bd.frontX(1), z: -1.1, kind: 'pointed', trim, color: '#3d6b2f' });
      porchHood(sub, r, { x: bd.frontX(2.3), z: -1.1, color: '#f2c14e' });
      win(sub, r, { x: bd.frontX(1.8), y: 1.8, z: 1.6, w: 0.9, h: 1.1, kind: 'pointed', trim, shutter: '#3fa7a0' });
    }
    if (!rf.alongZ) win(sub, r, { x: rf.gableX + 0.02, y: bd.topY + 0.8, z: rf.tz, w: 0.6, h: 0.6, kind: 'porthole', trim });
    // snow drifted round the foot of each upper cottage where it sits in the roof below
    if (i > 0) slab(sub, r, { y: -0.15, a: s.a * 1.05 + 0.35, b: s.b * 1.05 + 0.35, th: 0.35, drips: 6 });
    if (i === 3) {
      chimney(sub, r, { x: rf.tx - 0.6, z: rf.tz + 0.9, yBase: bd.topY + 0.3, yTop: rf.top + 1.4, kind: 'brick' });
      smoke = new V3(rf.tx - 0.6, rf.top + 2.1, rf.tz + 0.9);
      curlTip(sub, { x: rf.tx, y: rf.top - 0.3, z: rf.tz, stem: 0.6, R0: 0.45, turns: 1.2, r0: 0.14, colors: ['#f2c14e', '#8a5a9e'], bands: 10, ry: 0.5 });
    }
    const m = mat(ox, y, oz, s.ry);
    graft(out, sub, m);
    if (i === 3) { smoke.applyMatrix4(m); cap = { lx: ox, lz: oz, base: y + s.H, top: y + rf.top + 0.2, r: 2.4 }; }
    const hR = rf.ridgeY - bd.topY;
    const tv = new V3(...[bd.off(s.H)[0], 0, bd.off(s.H)[1]]).applyAxisAngle(new V3(0, 1, 0), s.ry);
    const nx = specs[i + 1];
    if (nx) { ox += tv.x + nx.jog[0]; oz += tv.z + nx.jog[1]; y += s.H + Math.min(1.3, hR * 0.42); }
  });
  groundwork(out, r, 10, 9);
  return { out, cap, smoke };
}

// 3. Gumdrop Manor: a round home under ribbed candy domes, with an onion-domed turret.
function gumdropDome(out, r, { x, y, z, R, H, c1, c2, ribs = 10, lean = [0, 0] }) {
  const prof = [];
  for (let k = 0; k <= 10; k++) { const t = k / 10; prof.push([R * Math.pow(1 - Math.pow(t, 2.6), 0.48) * (1 + 0.07 * Math.sin(Math.PI * t * 0.9)), H * t]); }
  const colorFn = (yy, a) => (Math.floor((a / TAU) * ribs + 0.5) % 2 ? c1 : c2);
  spin(out, prof, { x, z, y0: y, segs: ribs * 4, color: colorFn, ribs, ribAmp: 0.05, lean });
  spinSnow(out, prof, H * 0.55, { x, z, y0: y, thick: 0.26, lump: 0.03, drips: Math.round(R * 2.5), r, segs: ribs * 4, lean, ribs, ribAmp: 0.05 });
  // a sugar knob on top
  const kb = new THREE.SphereGeometry(R * 0.12, 8, 6); kb.translate(x + lean[0], y + H + 0.2, z + lean[1]); B(out, kb, c1);
  return prof;
}
function gumdropManor(r) {
  const out = kit();
  const trim = '#fff8ee';
  // main drum
  const drum = [[5.2, 0], [5.0, 0.4], [4.7, 1.2], [4.55, 2.6], [4.6, 4.0], [4.85, 4.8], [4.9, 5.0]];
  const dsp = spin(out, drum, { segs: 36, color: (yy) => (yy < 0.7 ? '#9a9ca5' : Math.floor(yy / 0.45) % 2 ? '#f3c9a0' : '#eab98b'), wobble: 0.02 });
  // icing band
  const band = new THREE.TorusGeometry(4.95, 0.22, 6, 36); band.rotateX(Math.PI / 2); band.translate(0, 4.95, 0); B(out, band, '#fff6ea');
  for (let k = 0; k < 18; k++) { const a = (k / 18) * TAU, b = new THREE.SphereGeometry(0.18, 6, 4); b.translate(Math.cos(a) * 5.05, 4.65, Math.sin(a) * 5.05); B(out, b, BULBS[k % 6]); }
  gumdropDome(out, r, { x: 0, y: 4.9, z: 0, R: 4.75, H: 6.4, c1: '#ec6f8e', c2: '#fff0f4', ribs: 12 });
  // windows round the drum
  for (const a of [-0.55, 0.55, 1.6, -1.6, 2.4, -2.4, Math.PI]) roundWin(out, r, dsp, { a, y: 2.6, w: 0.85, h: 1.1, kind: 'roundtop', trim, shutter: '#ec6f8e' });
  // dome dormers: portholes on the dome
  const domeR = (t) => 4.75 * Math.pow(1 - Math.pow(t, 2.6), 0.48);
  for (const a of [0, 1.3, -1.3, 2.6]) {
    const t = 0.28, rr = domeR(t) + 0.12, yy = 4.9 + 6.4 * t;
    win(out, r, { x: Math.cos(a) * rr, y: yy, z: Math.sin(a) * rr, face: faceOf(a), w: 0.8, h: 0.8, kind: 'porthole', trim, glow: '#ffd27a' });
  }
  door(out, r, { x: dsp.R(1) + 0.05, z: 0, kind: 'roundtop', trim, color: '#d62828' });
  porchHood(out, r, { x: dsp.R(2.3) + 0.05, z: 0, color: '#7fd1a8' });
  // three side pods with their own gumdrops
  const pods = [[0.95, 4.0, 1.75, '#7fd1a8', '#e9fff4', 2.6], [-1.05, 4.0, 1.65, '#f7d154', '#fff8d8', 2.3], [2.5, 3.9, 1.6, '#f2994a', '#fff1e0', 2.9]];
  for (const [a, d, R, c1, c2, h] of pods) {
    const px = Math.cos(a) * d, pz = Math.sin(a) * d;
    const pd = spin(out, [[R * 1.08, 0], [R, 0.5], [R * 0.97, h - 0.3], [R * 1.02, h]], { x: px, z: pz, segs: 20, color: (yy) => (Math.floor(yy / 0.45) % 2 ? '#f3c9a0' : '#eab98b') });
    const bnd = new THREE.TorusGeometry(R * 1.03, 0.14, 5, 20); bnd.rotateX(Math.PI / 2); bnd.translate(px, h, pz); B(out, bnd, '#fff6ea');
    gumdropDome(out, r, { x: px, y: h, z: pz, R: R * 1.06, H: R * 1.5, c1, c2, ribs: 8 });
    roundWin(out, r, pd, { a, y: h * 0.55, w: 0.6, h: 0.7, kind: 'roundtop', trim });
  }
  // onion-domed turret at the back left
  const tx = -2.4, tz = -2.9, lean = [0.5, -0.3];
  const tower = [[1.35, 0], [1.25, 1], [1.1, 4], [1.0, 8], [1.05, 11], [1.12, 12.6]];
  const tsp = spin(out, tower, { x: tx, z: tz, segs: 18, color: stripes('#8a5a9e', '#b58fd6', 0.9, 1.0), lean });
  for (const [y, a] of [[6.5, 0.4], [8.4, -0.5], [10.2, 1.2], [11.6, 0.1]]) roundWin(out, r, tsp, { a, y, w: 0.55, h: 0.75, kind: 'pointed', trim });
  const TY = 12.6, [ex, ez] = tsp.off(TY);
  const onion = [[1.15, 0], [1.45, 0.35], [1.75, 0.95], [1.6, 1.6], [1.05, 2.2], [0.5, 2.7], [0.18, 3.2], [0.06, 3.9]].map(([a, b]) => [a, b]);
  spin(out, onion, { x: ex, z: ez, y0: TY, segs: 24, color: (yy, a) => (Math.floor((a / TAU) * 8 + yy * 0.9) % 2 ? '#3fa7a0' : '#f2d24b'), ribs: 8, ribAmp: 0.05 });
  spinSnow(out, onion, 1.3, { x: ex, z: ez, y0: TY, thick: 0.2, lump: 0.05, drips: 5, r, segs: 20 });
  const bal = new THREE.TorusGeometry(1.3, 0.16, 5, 18); bal.rotateX(Math.PI / 2); bal.translate(ex, TY, ez); B(out, bal, '#f2d24b');
  const fin = new THREE.SphereGeometry(0.2, 8, 6); fin.translate(ex, TY + 4.05, ez); B(out, fin, '#f4c542');
  // candy-cane chimney on the main dome
  const ch = [new V3(1.9, 8.6, 1.6), new V3(2.0, 10.0, 1.7), new V3(2.2, 11.2, 1.7), new V3(2.6, 11.6, 1.7), new V3(2.8, 11.3, 1.7)];
  bandedSweep(out, ch, 0.28, ['#d62828', '#fff6ea'], 10);
  groundwork(out, r, 12, 12, { round: true });
  return { out, cap: { lx: 0, lz: 0, base: 8.2, top: 11.6, r: 4.2 }, smoke: new V3(2.9, 11.4, 1.7) };
}

// 4. Lantern Lighthouse: a striped tapering tower home with a glowing lantern room, plus a cottage annex.
function lighthouseHome(r) {
  const out = kit();
  const trim = '#fff8ee';
  const tx = -0.9, tz = -1.6, lean = [0.55, -0.4], H = 14;
  const prof = [[3.05, 0], [2.9, 0.5], [2.7, 3], [2.45, 7], [2.2, 11], [2.05, 13.6], [2.25, 14]];
  const tsp = spin(out, prof, { x: tx, z: tz, segs: 30, color: (yy, a) => (yy < 0.6 ? '#9a9ca5' : Math.floor((yy + (a / TAU) * 2.0) / 1.6) % 2 ? '#d8433a' : '#fff6ea'), lean, wobble: 0.015 });
  // portholes spiralling up
  for (let k = 0; k < 8; k++) roundWin(out, r, tsp, { a: 0.3 + k * 0.95, y: 3.2 + k * 1.3, w: 0.75, h: 0.75, kind: 'porthole', trim: '#2f5e8c' });
  door(out, r, { x: tx + tsp.R(1) + 0.02, z: tz, kind: 'roundtop', trim, color: '#2f5e8c' });
  porchHood(out, r, { x: tx + tsp.R(2.3), z: tz, color: '#2f5e8c' });
  // gallery
  const [gx, gz] = tsp.off(H);
  const deck = new THREE.CylinderGeometry(3.1, 2.4, 0.4, 24); deck.translate(gx, H + 0.1, gz); B(out, deck, '#4a3b3b');
  for (let k = 0; k < 16; k++) { const a = (k / 16) * TAU, p = new THREE.CylinderGeometry(0.05, 0.05, 1.0, 4); p.translate(gx + Math.cos(a) * 2.95, H + 0.8, gz + Math.sin(a) * 2.95); B(out, p, '#2d2d2d'); }
  const rail = new THREE.TorusGeometry(2.95, 0.07, 4, 28); rail.rotateX(Math.PI / 2); rail.translate(gx, H + 1.3, gz); B(out, rail, '#2d2d2d');
  const railSnow = new THREE.TorusGeometry(2.95, 0.12, 4, 28); railSnow.rotateX(Math.PI / 2); railSnow.scale(1, 1.2, 1); railSnow.translate(gx, H + 1.42, gz); S(out, railSnow);
  const deckSnow = new THREE.TorusGeometry(2.55, 0.32, 5, 28); deckSnow.rotateX(Math.PI / 2); deckSnow.scale(1, 0.6, 1); deckSnow.translate(gx, H + 0.33, gz); S(out, deckSnow);
  icicleRing(out, r, { x: gx, y: H - 0.1, z: gz, R: 3.0, n: 10 });
  // lantern room
  const lr = new THREE.CylinderGeometry(1.55, 1.6, 2.4, 16, 1, true); lr.translate(gx, H + 1.5, gz); G(out, lr, '#fff3b0');
  const core = new THREE.SphereGeometry(0.8, 10, 8); core.translate(gx, H + 1.5, gz); G(out, core, '#ffffff');
  for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU, p = new THREE.BoxGeometry(0.14, 2.4, 0.14); p.translate(gx + Math.cos(a) * 1.62, H + 1.5, gz + Math.sin(a) * 1.62); B(out, p, '#2d2d2d'); }
  const lb = new THREE.TorusGeometry(1.62, 0.1, 4, 16); lb.rotateX(Math.PI / 2); lb.translate(gx, H + 0.35, gz); B(out, lb, '#2d2d2d');
  // dome roof and finial
  const dome = [[2.15, 0], [2.0, 0.35], [1.6, 1.1], [0.9, 1.8], [0.3, 2.3], [0.08, 2.6]];
  spin(out, dome, { x: gx, z: gz, y0: H + 2.7, segs: 20, color: '#d8433a' });
  spinSnow(out, dome, 0.2, { x: gx, z: gz, y0: H + 2.7, thick: 0.25, lump: 0.06, drips: 8, r, segs: 20 });
  const stalk = new THREE.CylinderGeometry(0.07, 0.1, 1.4, 6); stalk.translate(gx, H + 5.8, gz); B(out, stalk, '#2d2d2d');
  const ball = new THREE.SphereGeometry(0.28, 10, 8); ball.translate(gx, H + 6.6, gz); G(out, ball, '#ffcf6b');
  curlTip(out, { x: gx, y: H + 6.8, z: gz, stem: 0.4, R0: 0.4, turns: 1.1, r0: 0.08, colors: ['#2d2d2d'], bands: 4, ry: 1.2, snowy: false });
  // cottage annex at the foot
  const an = loft(out, r, { cx: 0.4, cz: 2.55, a: 1.95, b: 3.1, H: 3.4, wall: '#6fb3d6', siding: 'shingles', stone: true, lean: [0.2, 0.35] });
  const arf = roof(out, r, an, { style: 'round', alongZ: false, over: 0.4 });
  door(out, r, { x: an.frontX(1), z: 2.6, kind: 'roundtop', trim, color: '#d62828' });
  boxWins(out, r, an, { ys: [1.9], faces: [2, 3], kind: 'roundtop', w: 0.7, h: 1.0, trim, shutter: '#d8433a', maxPer: 2 });
  win(out, r, { x: arf.gableX + 0.02, y: an.topY + 0.75, z: arf.tz, w: 0.55, h: 0.55, kind: 'porthole', trim });
  chimney(out, r, { x: arf.tx - 1.6, z: arf.tz + 0.6, yBase: an.topY, yTop: arf.top + 1.2, kind: 'stone' });
  groundwork(out, r, 10, 9);
  return { out, cap: { lx: gx, lz: gz, base: H + 2.7, top: H + 5.4, r: 2.4 }, smoke: new V3(arf.tx - 1.6, arf.top + 1.9, arf.tz + 0.6) };
}

// 5. Fir Hollow: a round cottage wrapped round the trunk of a giant snow-laden fir.
function firHollow(r) {
  const out = kit();
  const trim = '#f6d9a8';
  const tx = -0.4, tz = 0;
  // trunk with root flare
  const trunk = [[2.6, -0.2], [2.2, 0.6], [1.8, 2.5], [1.6, 5], [1.4, 8], [1.1, 11], [0.7, 15], [0.25, 20.5]];
  const tsp = spin(out, trunk, { x: tx, z: tz, segs: 18, color: (yy, a) => (Math.floor(a * 3 + Math.sin(yy * 1.7) * 0.6) % 2 ? '#6b4226' : '#7f5233'), wobble: 0.07, lean: [0.6, 0.3] });
  // the cottage ring
  const ring = [[4.85, 0], [4.7, 0.5], [4.45, 1.8], [4.5, 3.4], [4.65, 3.8]];
  const csp = spin(out, ring, { x: tx, z: tz, segs: 32, color: (yy) => (yy < 0.6 ? '#8d8f98' : Math.floor(yy / 0.3) % 3 === 0 ? '#9c3a2f' : '#c8423a'), wobble: 0.025 });
  const roofP = [[5.4, 0], [4.9, 0.4], [3.8, 1.4], [2.6, 2.4], [1.75, 3.1]];
  spin(out, roofP, { x: tx, z: tz, y0: 3.7, segs: 28, color: stripes('#3d6b2f', '#4f8a3a', 0.32) });
  spinSnow(out, roofP, 0.1, { x: tx, z: tz, y0: 3.7, thick: 0.35, lump: 0.08, drips: 16, r, segs: 28 });
  icicleRing(out, r, { x: tx, y: 3.6, z: tz, R: 5.2, n: 12 });
  for (const a of [0.7, -0.7, 1.6, -1.6, 2.5, -2.5, Math.PI]) roundWin(out, r, csp, { a, y: 2.1, w: 0.8, h: 0.95, kind: 'roundtop', trim, shutter: '#f2c14e' });
  door(out, r, { x: tx + csp.R(1) + 0.02, z: tz, kind: 'roundtop', trim, color: '#3d6b2f' });
  porchHood(out, r, { x: tx + csp.R(2.3), z: tz, color: '#f2c14e' });
  // round windows set in the trunk, a door up there, a landing round the trunk
  for (const [y, a] of [[7.6, 0.2], [9.2, -0.9], [10.6, 1.0], [8.3, 2.6], [12.0, -0.2]]) roundWin(out, r, tsp, { a, y, w: 0.75, h: 0.75, kind: 'porthole', trim: '#f2c14e', push: 0.1 });
  const ly = 6.85, [lx0, lz0] = tsp.off(ly);
  const deck = new THREE.CylinderGeometry(2.7, 2.5, 0.22, 20); deck.translate(lx0, ly, lz0); B(out, deck, '#7a4b2a');
  const dsn = new THREE.TorusGeometry(2.45, 0.25, 5, 20); dsn.rotateX(Math.PI / 2); dsn.scale(1, 0.6, 1); dsn.translate(lx0, ly + 0.15, lz0); S(out, dsn);
  for (let k = 0; k < 14; k++) { const a = (k / 14) * TAU; if (Math.abs(Math.cos(a - 0.5)) > 0.97 && Math.sin(a - 0.5) > 0) continue; const p = new THREE.CylinderGeometry(0.04, 0.04, 0.9, 4); p.translate(lx0 + Math.cos(a) * 2.6, ly + 0.5, lz0 + Math.sin(a) * 2.6); B(out, p, '#4a2a1a'); }
  const rl = new THREE.TorusGeometry(2.6, 0.06, 4, 24); rl.rotateX(Math.PI / 2); rl.translate(lx0, ly + 0.95, lz0); B(out, rl, '#4a2a1a');
  const rls = new THREE.TorusGeometry(2.6, 0.1, 4, 24); rls.rotateX(Math.PI / 2); rls.translate(lx0, ly + 1.05, lz0); S(out, rls);
  const dR = tsp.R(ly + 1.2) + 0.06;
  door(out, r, { x: lx0 + dR, z: lz0, y: ly + 0.1, kind: 'roundtop', trim, color: '#d62828', wreathOn: true });
  lantern(out, lx0 + dR + 0.3, ly + 2.4, lz0 + 1.0);
  // ladder-stair: from the ground at the front-right corner up over the roof to the landing
  const a0 = 0.62, rungs = [];
  const P = (t) => { // path from the ground outside the cottage to the landing edge
    const rad = 5.6 - t * 3.0, yy = t < 0.5 ? t * 2 * 4.2 : 4.2 + (t - 0.5) * 2 * (ly - 4.1), ang = a0 + t * 0.15;
    return new V3(tx + Math.cos(ang) * rad, yy, tz + Math.sin(ang) * rad);
  };
  for (const side of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) { const p = P(i / 8), n = new V3(-Math.sin(a0), 0, Math.cos(a0)).multiplyScalar(side * 0.45); pts.push(p.add(n).add(new V3(0, 0.25, 0))); }
    out.body.push(sweep(pts, 0.07, '#6b4226', { radial: 5, tubular: 20 }));
  }
  for (let i = 1; i < 16; i++) {
    const p = P(i / 16), st = new THREE.BoxGeometry(0.32, 0.08, 0.95); st.rotateY(-a0); st.translate(p.x, p.y + 0.2, p.z); B(out, st, '#8a5a3a'); rungs.push(p);
    if (i % 2) { const sn = new THREE.CapsuleGeometry(0.06, 0.7, 2, 5); sn.rotateX(Math.PI / 2); sn.rotateY(-a0); sn.translate(p.x, p.y + 0.3, p.z); S(out, sn); }
  }
  // the fir: drooping tiers heaped with snow
  const tiers = 6;
  for (let k = 0; k < tiers; k++) {
    const y0 = 9.4 + k * 1.95, R = 5.6 - k * 0.78, h = 3.1 - k * 0.12;
    const [ox, oz] = tsp.off(y0 + h * 0.3);
    const prof = [[0.4, -0.2], [R, 0], [R * 0.93, 0.35], [R * 0.62, h * 0.45], [R * 0.32, h * 0.78], [0.12, h]];
    spin(out, prof, { x: ox, z: oz, y0, segs: 22, color: k % 2 ? '#357a38' : '#2c6a30', wobble: 0.11, phase: k * 1.7 });
    spinSnow(out, prof.slice(2), h * 0.4, { x: ox, z: oz, y0, thick: 0.26, lump: 0.15, drips: 0, r, segs: 22 });
    for (let j = 0; j < 5; j++) { const a = (j / 5) * TAU + k * 0.9; lump(out, ox + Math.cos(a) * R * 0.72, y0 + h * 0.3, oz + Math.sin(a) * R * 0.72, 0.55, 0.22, 0.55); }
    // a few glowing ornaments hung in the boughs
    for (let j = 0; j < 3; j++) { const a = r() * TAU, bl = new THREE.SphereGeometry(0.22, 7, 5); bl.translate(ox + Math.cos(a) * R * 0.92, y0 - 0.25, oz + Math.sin(a) * R * 0.92); G(out, bl, BULBS[(j + k) % 6]); }
  }
  const [qx, qz] = tsp.off(21);
  curlTip(out, { x: qx, y: 21.0, z: qz, stem: 0.4, R0: 0.6, turns: 1.1, r0: 0.25, colors: ['#285c2c', '#2f6b33'], bands: 6, ry: -0.4, ball: '#ffd166' });
  const star = new THREE.OctahedronGeometry(0.45); star.translate(qx + 0.2, 21.4, qz - 0.4); G(out, star, '#ffe08a');
  chimney(out, r, { x: tx - 3.0, z: tz - 2.0, yBase: 4.4, yTop: 7.6, kind: 'pipe' });
  groundwork(out, r, 11, 11, { round: true });
  return { out, cap: { lx: tx + 0.4, lz: tz + 0.2, base: 12, top: 19, r: 4.5 }, smoke: new V3(tx - 3.0, 8.3, tz - 2.0) };
}

// 6. Bell House: a bell-shaped home with a brass bell in an arched cupola and a curly weathervane.
function bellHouse(r) {
  const out = kit();
  const trim = '#fff3d6', lean = [0.35, 0.25];
  const prof = [[4.68, 0], [4.72, 0.25], [4.45, 0.6], [3.9, 1.2], [3.3, 2.0], [3.0, 3.0], [2.9, 4.2], [2.95, 5.4], [3.05, 6.4], [3.0, 7.3], [2.65, 8.2], [1.95, 9.0], [1.05, 9.5], [0.3, 9.7]];
  const gold = '#d9a441';
  const bsp = spin(out, prof, { segs: 36, lean, wobble: 0.02, color: (yy) => (yy < 0.5 ? '#9a9ca5' : (yy > 5.65 && yy < 5.95) || (yy > 1.1 && yy < 1.4) ? gold : Math.floor(yy / 0.42) % 2 ? '#2f8f88' : '#3fa7a0') });
  for (const [yy, rr] of [[1.25, 3.85], [5.8, 3.0]]) { const [ox, oz] = bsp.off(yy); const t = new THREE.TorusGeometry(rr + 0.05, 0.16, 5, 36); t.rotateX(Math.PI / 2); t.translate(ox, yy, oz); B(out, t, gold); }
  const lip = new THREE.TorusGeometry(4.68, 0.24, 6, 36); lip.rotateX(Math.PI / 2); lip.translate(0, 0.3, 0); B(out, lip, gold);
  const [sx, sz] = bsp.off(5.9);
  slab(out, r, { x: sx, y: 5.85, z: sz, a: 3.0, b: 3.0, n: 2, th: 0.12, drips: 0, ice: 10 });
  spinSnow(out, prof, 7.4, { thick: 0.32, lump: 0.06, drips: 12, r, segs: 32, lean });
  for (const a of [0.6, -0.6, 1.6, -1.6, 2.5, -2.5, Math.PI]) roundWin(out, r, bsp, { a, y: 3.4, w: 0.85, h: 1.15, kind: 'pointed', trim, shutter: '#d8433a' });
  for (const a of [0, 1.05, -1.05, 2.1, -2.1, Math.PI]) roundWin(out, r, bsp, { a, y: 6.55, w: 0.7, h: 0.7, kind: 'porthole', trim: gold });
  door(out, r, { x: bsp.R(1.5) + 0.1, z: 0, kind: 'pointed', trim, color: '#d8433a' });
  porchHood(out, r, { x: bsp.R(2.2) + 0.05, z: 0, color: gold });
  // arched cupola
  const [cx, cz] = bsp.off(9.6), cy = 9.4;
  const base = new THREE.CylinderGeometry(1.75, 2.0, 0.8, 16); base.translate(cx, cy + 0.3, cz); B(out, base, '#2f8f88');
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + Math.PI / 4;
    const p = new THREE.CylinderGeometry(0.18, 0.22, 2.4, 8); p.translate(cx + Math.cos(a) * 1.45, cy + 1.8, cz + Math.sin(a) * 1.45); B(out, p, '#fff6ea');
  }
  for (let k = 0; k < 4; k++) { // arches between posts
    const a = (k / 4) * TAU, arch = new THREE.TorusGeometry(1.03, 0.14, 5, 12, Math.PI); arch.rotateY(-a + Math.PI / 2); arch.translate(cx + Math.cos(a) * 1.02, cy + 3.0, cz + Math.sin(a) * 1.02); B(out, arch, '#fff6ea');
  }
  const ring = new THREE.TorusGeometry(1.55, 0.2, 5, 16); ring.rotateX(Math.PI / 2); ring.translate(cx, cy + 3.05, cz); B(out, ring, gold);
  const cdome = [[1.85, 0], [1.75, 0.3], [1.3, 0.9], [0.7, 1.4], [0.2, 1.75], [0.06, 1.9]];
  spin(out, cdome, { x: cx, z: cz, y0: cy + 3.1, segs: 18, color: '#d8433a' });
  spinSnow(out, cdome, 0.1, { x: cx, z: cz, y0: cy + 3.1, thick: 0.22, lump: 0.07, drips: 6, r, segs: 18 });
  // the big brass bell, lit from above
  const bell = [[0.06, 0], [0.95, 0.02], [1.0, 0.15], [0.8, 0.5], [0.6, 1.1], [0.55, 1.45], [0.35, 1.7], [0.05, 1.78]];
  spin(out, bell, { x: cx, z: cz, y0: cy + 0.95, segs: 16, color: '#e0b040' });
  const clap = new THREE.SphereGeometry(0.2, 8, 6); clap.translate(cx, cy + 0.85, cz); B(out, clap, '#8a6a20');
  const lamp = new THREE.SphereGeometry(0.3, 8, 6); lamp.translate(cx, cy + 2.95, cz); G(out, lamp, '#fff1b8');
  // weathervane
  const vy = cy + 5.0;
  const rod = new THREE.CylinderGeometry(0.05, 0.07, 1.8, 6); rod.translate(cx, vy + 0.9, cz); B(out, rod, '#2d2d2d');
  const arrow = new THREE.ConeGeometry(0.18, 0.5, 4); arrow.rotateZ(-Math.PI / 2); arrow.translate(cx + 1.0, vy + 1.3, cz); B(out, arrow, '#2d2d2d');
  const shaft = new THREE.CylinderGeometry(0.035, 0.035, 2.0, 4); shaft.rotateZ(Math.PI / 2); shaft.translate(cx, vy + 1.3, cz); B(out, shaft, '#2d2d2d');
  curlTip(out, { x: cx - 0.9, y: vy + 1.3, z: cz, stem: 0.1, R0: 0.32, turns: 1.4, r0: 0.05, colors: ['#2d2d2d'], bands: 3, ry: Math.PI, snowy: false });
  curlTip(out, { x: cx, y: vy + 1.8, z: cz, stem: 0.3, R0: 0.3, turns: 1.3, r0: 0.05, colors: ['#2d2d2d'], bands: 3, ry: Math.PI / 2, snowy: false, ball: gold });
  const bb = new THREE.SphereGeometry(0.16, 8, 6); bb.translate(cx, vy + 0.4, cz); B(out, bb, gold);
  chimney(out, r, { x: -2.2, z: 1.6, yBase: 7.6, yTop: 10.6, kind: 'brick' });
  groundwork(out, r, 10, 10, { round: true });
  return { out, cap: { lx: 0.3, lz: 0.2, base: 7.6, top: 10.4, r: 3.4 }, smoke: new V3(-2.0, 11.3, 1.6) };
}

// 7. Toy Emporium: a big store with two leaning corner towers, awnings, a huge sign and giant toys on top.
function toyEmporium(r) {
  const out = kit();
  const trim = '#fff3e6', mx = -0.7;
  const main = loft(out, r, { cx: mx, a: 5.7, b: 4.6, H: 11, wall: '#b5523b', siding: 'brick', stone: true, flare: 0.08, waist: 0.05, top: 0.97, lean: [0.25, 0], N: 32 });
  for (const yy of [4.0, 7.6]) slab(out, r, { x: main.off(yy)[0], y: yy, a: main.halfW(yy) + 0.15, b: main.halfD(yy) + 0.15, th: 0.1, drips: 0, ice: 6 });
  boxWins(out, r, main, { ys: [5.8, 9.4], faces: [0], kind: 'roundtop', w: 0.95, h: 1.4, trim, shutter: '#f2c14e', maxPer: 4, spacing: 2.1, spread: 0.62 });
  boxWins(out, r, main, { ys: [5.8, 9.4], faces: [2], kind: 'roundtop', w: 0.9, h: 1.3, trim, maxPer: 2, spacing: 2.4 });
  boxWins(out, r, main, { ys: [7.6], faces: [1, 3], kind: 'porthole', w: 0.8, h: 0.8, trim, maxPer: 1 });
  // ground floor: three shop windows with awnings and a door in the middle
  const fx = main.frontX(1.6);
  for (const z of [-3.1, 3.1]) {
    win(out, r, { x: fx, y: 1.75, z, w: 2.2, h: 1.6, kind: 'roundtop', trim, glow: '#ffe7a8' });
    awning(out, { x: main.frontX(3.2), y: 3.25, z, w: 2.7, c1: z < 0 ? '#3fa7a0' : '#f2c14e' });
  }
  door(out, r, { x: main.frontX(1), z: 0, kind: 'roundtop', trim, color: '#2f5e8c', wreathOn: true });
  awning(out, { x: main.frontX(3.2), y: 3.35, z: 0, w: 2.2, c1: '#8a5a9e' });
  // roof: low snowy hump, the sign standing on the front, toys behind it
  const rf = roof(out, r, main, { style: 'low', alongZ: true, over: 0.3 });
  const signY = 13.0;
  const sg = sign(out, r, { x: main.frontX(11) + 0.1, y: signY, z: 0, text: 'TOYS', px: 0.46, board: '#2f5e8c', light: '#fff1a8', tilt: 0.04 });
  for (const s of [-1, 1]) { const p = new THREE.BoxGeometry(0.2, 2.2, 0.2); p.translate(main.frontX(11) - 0.15, 11.2, s * sg.W * 0.3); B(out, p, '#2d2d2d'); }
  const ry = rf.ridgeY - 0.25;
  const b1 = toyBlock(1.9, ['#f2c14e', '#3c6fa8', '#ffffff', '#ffffff', '#d62828', '#6f9a4a']); put(b1, mx - 1.2, ry + 0.95, -2.2, 0.3); out.body.push(b1);
  const b2 = toyBlock(1.9, ['#6f9a4a', '#d62828', '#ffffff', '#ffffff', '#3c6fa8', '#f2c14e']); put(b2, mx - 1.0, ry + 0.95, -0.2, -0.2); out.body.push(b2);
  const b3 = toyBlock(1.7, ['#e2507a', '#f2c14e', '#ffffff', '#ffffff', '#3fa7a0', '#8a5a9e']); put(b3, mx - 1.0, ry + 2.75, -1.2, 0.7, 0.0, 0.12); out.body.push(b3);
  for (const [x, y, z, s] of [[mx - 1.2, ry + 1.95, -2.2, 1.0], [mx - 1.0, ry + 1.95, -0.2, 1.0], [mx - 0.95, ry + 3.65, -1.1, 0.9]]) lump(out, x, y, z, s * 0.85, 0.16, s * 0.85);
  // a giant spinning top, tipped over a little
  const topP = [[0.05, 0], [0.7, 0.5], [1.5, 1.2], [1.65, 1.5], [1.2, 1.95], [0.35, 2.15], [0.3, 2.9], [0.12, 3.0]];
  const tsub = kit();
  spin(tsub, topP, { segs: 20, color: (yy, a) => (yy > 2.1 ? '#2d2d2d' : Math.floor((a / TAU) * 8) % 2 ? '#3fa7a0' : '#f2d24b') });
  lump(tsub, 0, 2.15, 0, 0.9, 0.22, 0.9);
  graft(out, tsub, mat(mx - 1.6, ry - 0.1, 2.6, 0.3, 0.0, 0.32));
  // a giant striped ball
  const ballG = new THREE.SphereGeometry(1.05, 14, 10), bc = [], tmpC = new THREE.Color(), bp = ballG.attributes.position;
  for (let i = 0; i < bp.count; i++) { const a = Math.atan2(bp.getZ(i), bp.getX(i)); tmpC.set(['#d62828', '#ffffff', '#3c6fa8', '#f2c14e'][Math.floor(((a + Math.PI) / TAU) * 6) % 4]); bc.push(tmpC.r, tmpC.g, tmpC.b); }
  ballG.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3)); ballG.translate(mx - 3.3, ry + 0.75, 0.9); out.body.push(clean(ballG));
  lump(out, mx - 3.3, ry + 1.7, 0.9, 0.55, 0.16, 0.55);
  // two leaning corner towers with curly candy cones
  for (const s of [-1, 1]) {
    const x = 3.55, z = s * 5.95, H = s < 0 ? 15.0 : 16.6, lean = [0.5, s * 0.6];
    const c1 = s < 0 ? '#3fa7a0' : '#8a5a9e', c2 = s < 0 ? '#fff6ea' : '#f2d24b';
    const prof = [[2.0, 0], [1.9, 0.6], [1.75, 4], [1.85, 9], [1.7, H - 0.4], [1.95, H]];
    const tsp = spin(out, prof, { x, z, segs: 20, step: 0.55, color: (yy, a) => (yy < 0.6 ? '#9a9ca5' : stripes(c1, c2, 1.1, s)(yy, a)), lean });
    for (let k = 0; k < 6; k++) roundWin(out, r, tsp, { a: (k % 2 ? 0.2 : -0.5 * s) + (k > 3 ? s * 1.2 : 0), y: 2.4 + k * 2.2, w: 0.75, h: 0.75, kind: k % 2 ? 'porthole' : 'roundtop', trim });
    const [ex, ez] = tsp.off(H);
    const cone = [[2.25, 0], [2.12, 0.3], [1.5, 1.3], [0.9, 2.4], [0.5, 3.4], [0.28, 3.9]];
    spin(out, cone, { x: ex, z: ez, y0: H, segs: 20, color: stripes('#d62828', '#fff6ea', 0.6, 1), lean: [s * 0.2, s * 0.35] });
    slab(out, r, { x: ex, y: H + 0.02, z: ez, a: 2.15, b: 2.15, n: 2, th: 0.2, drips: 7, ice: 5 });
    for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + s; lump(out, ex + Math.cos(a) * 1.6, H + 0.75, ez + Math.sin(a) * 1.75, 0.5, 0.28, 0.5); }
    curlTip(out, { x: ex + s * 0.2, y: H + 3.7, z: ez + s * 0.35, stem: 0.8, R0: 0.65, turns: 1.3, r0: 0.25, colors: [c1, c2], bands: 10, ry: s > 0 ? -1.2 : 1.2 });
  }
  groundwork(out, r, 16, 12);
  return { out, cap: { lx: rf.tx, lz: rf.tz, base: main.topY, top: rf.top, r: 5.5 }, smoke: null };
}

// 8. Clockworks: a clockmaker's with a giant clock on the gable, gears on the walls and a thin clock spire.
function clockworks(r) {
  const out = kit();
  const trim = '#f6d9a8', brass = '#c9a227', copper = '#b87333', steel = '#8d99a6';
  const main = loft(out, r, { cx: 0.2, cz: 0.85, a: 3.3, b: 3.65, H: 8.0, wall: '#3c6fa8', stone: true, flare: 0.1, waist: 0.07, lean: [0.35, 0.25], siding: 'shingles' });
  const rf = roof(out, r, main, { style: 'steep', alongZ: false, over: 0.6 });
  slab(out, r, { x: main.off(4.2)[0], y: 4.2, z: main.midZ(4.2), a: main.halfW(4.2) + 0.12, b: main.halfD(4.2) + 0.12, th: 0.1, ice: 8 });
  // giant clock on the front gable
  const ccx = rf.gableX + 0.65, ccy = main.topY + 1.75;
  clockFace(out, { x: ccx, y: ccy, z: rf.tz, R: 1.65, hands: [10, 2] });
  lump(out, ccx + 0.1, ccy + 1.85, rf.tz, 0.9, 0.18, 0.4);
  // pendulum hanging below the clock
  const pend = new THREE.CylinderGeometry(0.04, 0.04, 1.1, 4); pend.translate(ccx + 0.12, ccy - 2.15, rf.tz + 0.25); B(out, pend, brass);
  const bob = new THREE.CylinderGeometry(0.28, 0.28, 0.08, 12); bob.rotateZ(Math.PI / 2); bob.translate(ccx + 0.14, ccy - 2.75, rf.tz + 0.25); G(out, bob, '#ffd27a');
  // shop front, sign, upper windows
  const fx = main.frontX(1.6);
  win(out, r, { x: fx, y: 1.7, z: main.midZ(1.6) - 1.2, w: 2.0, h: 1.5, kind: 'roundtop', trim, glow: '#ffe7a8' });
  door(out, r, { x: main.frontX(1), z: main.midZ(1) + 1.75, kind: 'roundtop', trim, color: '#7a2d2a', wreathOn: true });
  awning(out, { x: main.frontX(3.1), y: 3.15, z: main.midZ(3) - 1.2, w: 2.5, c1: '#c9a227' });
  sign(out, r, { x: main.frontX(4.9) + 0.15, y: 4.85, z: main.midZ(4.8), text: 'CLOCKS', px: 0.19, board: '#2a2340', light: '#ffe9a8', tilt: -0.03 });
  boxWins(out, r, main, { ys: [6.6], faces: [0], kind: 'tall', w: 0.7, h: 1.0, trim, shutter: '#f2c14e', maxPer: 2, spacing: 2.6, spread: 0.6 });
  boxWins(out, r, main, { ys: [2.0, 5.6], faces: [2, 3], kind: 'tall', w: 0.7, h: 1.05, trim, maxPer: 2, spacing: 2.8 });
  // gears on the walls
  gear(out, { x: main.off(3)[0] - 0.5, y: 3.3, z: main.midZ(3) + main.halfW(3), face: -Math.PI / 2, R: 1.3, teeth: 12, color: brass, rot: 0.1 });
  gear(out, { x: main.off(5)[0] + 1.35, y: 5.0, z: main.midZ(5) + main.halfW(5), face: -Math.PI / 2, R: 0.85, teeth: 9, color: copper, rot: 0.3 });
  gear(out, { x: main.off(6)[0] - 1.6, y: 6.4, z: main.midZ(6) + main.halfW(6), face: -Math.PI / 2, R: 0.7, teeth: 8, color: steel });
  gear(out, { x: main.frontX(6.6), y: 6.6, z: main.midZ(6.6) + 0.05, face: 0, R: 0.55, teeth: 8, color: brass, rot: 0.2 });
  gear(out, { x: main.backX(4.5), y: 4.5, z: main.midZ(4.5), face: Math.PI, R: 1.2, teeth: 11, color: copper });
  // the thin clock spire at the back left corner
  const sp = loft(out, r, { cx: -2.55, cz: -3.45, a: 1.2, b: 1.2, H: 13.6, wall: '#c97a3d', stone: true, flare: 0.15, waist: 0.04, top: 0.92, lean: [0.45, -0.55], siding: 'boards', N: 20 });
  boxWins(out, r, sp, { ys: [3.0, 5.8, 8.6], faces: [0, 1, 2, 3], kind: 'tall', w: 0.5, h: 0.75, trim, maxPer: 1 });
  const sy = 12.3, [sox, soz] = sp.off(sy - 0), sh = sp.halfW(sy) + 0.02;
  for (const [f, dx, dz] of [[0, sh, 0], [Math.PI / 2, 0, -sh], [Math.PI, -sh, 0], [-Math.PI / 2, 0, sh]]) clockFace(out, { x: sox + dx, y: sy, z: soz + dz, face: f, R: 0.78, hands: [4 + f, 8], rim: brass });
  const [tox, toz] = sp.off(13.6);
  slab(out, r, { x: tox, y: 13.6, z: toz, a: 1.4, b: 1.4, th: 0.15, n: 3, drips: 6, ice: 4 });
  const needle = [[1.35, 0], [1.2, 0.3], [0.75, 1.6], [0.4, 3.2], [0.16, 4.6], [0.05, 5.4]];
  spin(out, needle, { x: tox, z: toz, y0: 13.7, segs: 12, color: stripes('#2a2340', brass, 0.5) });
  spinSnow(out, needle.slice(0, 3), 0.15, { x: tox, z: toz, y0: 13.7, thick: 0.12, lump: 0.1, segs: 12 });
  const orb = new THREE.SphereGeometry(0.22, 8, 6); orb.translate(tox, 19.25, toz); G(out, orb, '#ffd27a');
  chimney(out, r, { x: rf.tx - 1.7, z: rf.tz + 1.4, yBase: main.topY + 0.3, yTop: rf.top + 0.9, kind: 'brick' });
  groundwork(out, r, 10, 9);
  return { out, cap: { lx: rf.tx, lz: rf.tz, base: main.topY, top: rf.top, r: rf.across + 0.3 }, smoke: new V3(rf.tx - 1.7 + 0.2, rf.top + 1.6, rf.tz + 1.4) };
}

// 9. Tiered Bakery: a gingerbread shop under a giant wobbly layer cake with frosting drips and candles.
function cakeBakery(r) {
  const out = kit();
  const trim = '#fff3e6';
  const base = loft(out, r, { a: 4.75, b: 4.25, H: 4.6, wall: '#b5763f', stone: true, flare: 0.1, waist: 0.06, top: 1.0, siding: 'logs' });
  const fx = base.frontX(1.6);
  for (const z of [-2.6, 2.6]) { win(out, r, { x: fx, y: 1.7, z, w: 1.9, h: 1.4, kind: 'roundtop', trim, glow: '#ffe7a8' }); awning(out, { x: base.frontX(3.1), y: 3.15, z, w: 2.4, c1: '#ec6f8e' }); }
  door(out, r, { x: base.frontX(1), z: 0, kind: 'roundtop', trim, color: '#7a2d2a', wreathOn: true });
  porchHood(out, r, { x: base.frontX(2.3), z: 0, color: '#ec6f8e' });
  boxWins(out, r, base, { ys: [2.1], faces: [2, 1, 3], kind: 'roundtop', w: 0.8, h: 1.0, trim, shutter: '#ec6f8e', maxPer: 2, spacing: 2.6 });
  // icing trim along the eaves
  slab(out, r, { y: 4.5, a: base.halfW(4.5) + 0.1, b: base.halfD(4.5) + 0.1, th: 0.15, drips: 14 });
  // the cake: three wobbly tiers, each a little off-centre
  const tiers = [
    { x: -0.25, z: 0.1, R: 4.35, h: 2.7, c1: '#f4a7c0', c2: '#ec8fae', y: 4.75 },
    { x: 0.15, z: -0.3, R: 3.2, h: 2.35, c1: '#7a4b2a', c2: '#6b3f22', y: 0 },
    { x: -0.15, z: 0.25, R: 2.05, h: 2.0, c1: '#9fe0c0', c2: '#86cfa9', y: 0 },
  ];
  let y = 4.75, top = 0;
  tiers.forEach((t, i) => {
    t.y = y;
    const prof = [[t.R * 0.98, 0], [t.R * 1.02, t.h * 0.3], [t.R, t.h * 0.7], [t.R * 0.97, t.h]];
    const sp = spin(out, prof, { x: t.x, z: t.z, y0: y, segs: 32, color: (yy, a) => (Math.floor((a / TAU) * 16) % 2 ? t.c1 : t.c2), wobble: 0.015, phase: i });
    // frosting on top: a pillow, a bead border, drips down the side
    slab(out, r, { x: t.x, y: y + t.h - 0.1, z: t.z, a: t.R * 0.99, b: t.R * 0.99, n: 2, th: 0.18, seg: 32 });
    const nd = Math.round(t.R * 4.2);
    for (let k = 0; k < nd; k++) {
      const a = ((k + r() * 0.5) / nd) * TAU, len = 0.4 + r() * (0.9 + i * 0.2), rr = t.R * 1.0 + 0.1;
      const d = new THREE.CapsuleGeometry(0.17 + r() * 0.06, len, 2, 5); d.translate(t.x + Math.cos(a) * rr, y + t.h - len / 2 - 0.05, t.z + Math.sin(a) * rr); S(out, d);
    }
    // piped beads round the bottom of each tier
    const nb = Math.round(t.R * 6);
    for (let k = 0; k < nb; k++) { const a = (k / nb) * TAU, b = new THREE.SphereGeometry(0.17, 5, 3); b.translate(t.x + Math.cos(a) * (t.R + 0.05), y + 0.12, t.z + Math.sin(a) * (t.R + 0.05)); B(out, b, i === 1 ? '#fff6ea' : '#fff0f4'); }
    if (i === 0) for (const a of [1.1, -1.1, 1.9, -1.9, 2.7, -2.7, Math.PI]) roundWin(out, r, sp, { a, y: y + 1.35, w: 0.8, h: 0.8, kind: 'porthole', trim: '#fff6ea', glow: '#ffd27a', push: 0.1 });
    if (i === 1) for (const a of [0.35, -0.9, 1.9, -2.5]) roundWin(out, r, sp, { a, y: y + 1.1, w: 0.6, h: 0.75, kind: 'roundtop', trim: '#f4a7c0', push: 0.08 });
    // candles round the ledge of the tier below the next
    const ncand = i === 2 ? 5 : 7;
    for (let k = 0; k < ncand; k++) {
      const a = (k / ncand) * TAU + i, rr = i === 2 ? t.R * 0.55 : t.R * 0.86 + 0.15;
      if (i < 2) { const nx = tiers[i + 1]; if (Math.hypot(t.x + Math.cos(a) * rr - nx.x, t.z + Math.sin(a) * rr - nx.z) < nx.R + 0.4) continue; }
      const ch = i === 2 ? 1.5 + (k % 2) * 0.35 : 0.9;
      const cx = t.x + Math.cos(a) * rr, cz = t.z + Math.sin(a) * rr, cy = y + t.h + 0.15;
      const c = new THREE.CylinderGeometry(0.15, 0.15, ch, 8); c.translate(cx, cy + ch / 2, cz);
      const cc = c.attributes.position, col = [], tc = new THREE.Color();
      for (let v = 0; v < cc.count; v++) { tc.set(Math.floor((cc.getY(v) - cy) / 0.25 + 0.5) % 2 ? '#fff6ea' : BULBS[(k + i) % 6]); col.push(tc.r, tc.g, tc.b); }
      c.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); out.body.push(clean(c));
      const fl = new THREE.SphereGeometry(0.13, 6, 5); fl.scale(1, 1.9, 1); fl.translate(cx, cy + ch + 0.22, cz); G(out, fl, '#ffcf6b');
      lump(out, cx, cy + ch, cz, 0.18, 0.06, 0.18);
    }
    y += t.h + 0.15; top = y;
  });
  // sign on the bottom tier
  const t0 = tiers[0];
  sign(out, r, { x: base.frontX(4.5) + 0.05, y: t0.y + 1.0, z: 0, text: 'BAKERY', px: 0.22, board: '#5b2c1d', light: '#fff1c2', tilt: 0.04 });
  // a cherry on top
  const t2 = tiers[2];
  const ch = new THREE.SphereGeometry(0.75, 14, 10); ch.translate(t2.x - 0.5, top + 0.65, t2.z - 0.3); B(out, ch, '#c8102e');
  const stem = [new V3(t2.x - 0.5, top + 1.3, t2.z - 0.3), new V3(t2.x - 0.35, top + 1.9, t2.z - 0.3), new V3(t2.x + 0.1, top + 2.3, t2.z - 0.3)];
  out.body.push(sweep(stem, 0.06, '#3d6b2f', { radial: 5, tubular: 8 }));
  lump(out, t2.x - 0.55, top + 1.3, t2.z - 0.3, 0.38, 0.12, 0.38);
  // a stovepipe for the ovens, out of the back of the bottom tier
  chimney(out, r, { x: -3.2, z: -1.8, yBase: 7.2, yTop: 10.4, kind: 'pipe' });
  groundwork(out, r, 11, 10);
  return { out, cap: { lx: tiers[1].x, lz: tiers[1].z, base: tiers[1].y, top: top, r: 3.3 }, smoke: new V3(-3.2, 11.1, -1.8) };
}

// 10. Music Hall: an organ-pipe facade of tall glowing pipes and a horn-shaped porch.
function musicHall(r) {
  const out = kit();
  const trim = '#f6d9a8';
  const hall = loft(out, r, { cx: -1.4, a: 6.1, b: 3.7, H: 8, wall: '#7b4fa0', stone: true, flare: 0.08, waist: 0.05, lean: [0, 0.2], N: 32 });
  const rf = roof(out, r, hall, { style: 'round', alongZ: true, over: 0.45 });
  boxWins(out, r, hall, { ys: [2.4, 5.6], faces: [1, 3], kind: 'tall', w: 0.75, h: 1.4, trim, maxPer: 3, spacing: 2.2 });
  boxWins(out, r, hall, { ys: [2.4, 5.6], faces: [2], kind: 'tall', w: 0.75, h: 1.4, trim, maxPer: 3, spacing: 2.6 });
  for (const s of [-1, 1]) win(out, r, { x: hall.off(8)[0], y: 9.0, z: hall.midZ(8) + s * (rf.along + 0.05), face: s * -Math.PI / 2, w: 0.9, h: 0.9, kind: 'porthole', trim });
  // organ pipes
  const px = hall.frontX(4) + 0.45, n = 11;
  for (let j = 0; j < n; j++) {
    const u = -1 + (2 * j) / (n - 1), z = u * 5.7;
    const centre = Math.abs(z) < 1.9;
    const h = 8.6 + 8.2 * Math.pow(1 - u * u, 1.1) + (j % 2 ? -0.6 : 0.3);
    const y0 = centre ? 4.6 : 0;
    const rr = 0.5 - Math.abs(u) * 0.1;
    const metal = j % 3 === 0 ? '#c9b8a0' : j % 3 === 1 ? '#d9a441' : '#e8c66a';
    const sub = kit(), L = h - y0;
    const prof = centre ? [[rr * 0.5, 0], [rr * 1.25, 0.3], [rr, 0.9], [rr, L - 0.35], [rr * 1.15, L - 0.3], [rr * 1.15, L]] : [[rr * 1.4, 0], [rr * 1.3, 0.5], [rr * 0.45, 1.6], [rr, 2.4], [rr, L - 0.35], [rr * 1.15, L - 0.3], [rr * 1.15, L]];
    spin(sub, prof, { segs: 12, step: 0, color: (yy) => (yy > L - 0.36 ? '#7a2d2a' : metal) });
    // glowing strip and mouth on the front of each pipe
    const strip = new THREE.PlaneGeometry(rr * 0.55, L - (centre ? 1.6 : 3.4)); strip.rotateY(Math.PI / 2); strip.translate(rr + 0.02, (centre ? 1.0 : 2.8) + (L - (centre ? 1.6 : 3.4)) / 2, 0); G(sub, strip, j % 2 ? '#ffe7a8' : '#ffd27a');
    const mouth = new THREE.Shape(); mouth.moveTo(-rr * 0.6, 0); mouth.lineTo(rr * 0.6, 0); mouth.lineTo(0, rr * 1.1); mouth.closePath();
    const mg = new THREE.ShapeGeometry(mouth); sub.glow.push(wall(clean(tint(mg, '#fff3c4')), rr + 0.03, centre ? 0.4 : 2.4, 0, 0, 0));
    const cap = new THREE.SphereGeometry(rr * 1.35, 10, 5, 0, TAU, 0, Math.PI / 2); cap.scale(1, 0.75, 1); cap.translate(0, L, 0); S(sub, cap);
    lump(sub, 0, L + rr * 0.9, 0, rr * 0.7, rr * 0.5, rr * 0.7);
    graft(out, sub, mat(px + (centre ? 0.25 : 0) - Math.abs(u) * 0.35, y0, z, 0, u * 0.06, 0.0 + (j % 2 ? 0.02 : -0.02)));
  }
  // a ledge the centre pipes stand on, above the horn
  const ledge = new THREE.BoxGeometry(1.6, 0.35, 4.4); ledge.translate(px + 0.1, 4.45, 0); B(out, ledge, '#4a2a4a');
  slab(out, r, { x: px + 0.1, y: 4.6, z: 0, a: 2.2, b: 0.75, th: 0.12, ice: 8 });
  // horn porch: a brass trumpet bell lying on its side, mouth to the street
  const horn = [[1.35, 0], [1.45, 0.6], [1.7, 1.4], [2.1, 2.1], [2.6, 2.6], [2.85, 2.8], [2.85, 2.95], [2.65, 2.9], [2.2, 2.55], [1.75, 1.95], [1.4, 1.2], [1.2, 0.5], [1.15, 0.0]];
  const hs = kit();
  spin(hs, horn, { segs: 28, color: (yy, a, k) => (k >= 7 ? '#8a2d3a' : k >= 5 ? '#f2c14e' : '#d9a441') });
  graft(out, hs, mat(hall.frontX(1) - 0.3, 1.55, 0, 0, 0, -Math.PI / 2));
  const hsnow = new THREE.CapsuleGeometry(0.32, 2.2, 3, 8); hsnow.rotateZ(Math.PI / 2); hsnow.scale(1, 0.7, 1); hsnow.translate(hall.frontX(1) + 1.3, 1.55 + 2.0, 0); S(out, hsnow);
  door(out, r, { x: hall.frontX(1), z: 0, kind: 'roundtop', trim, color: '#d62828', wreathOn: false });
  lantern(out, hall.frontX(1) + 0.6, 2.5, 0);
  sign(out, r, { x: px + 0.95, y: 6.0, z: 0, text: 'MUSIC', px: 0.3, board: '#2a2340', light: '#fff1a8', tilt: 0.03 });
  // giant quavers dancing on the roof
  for (const [z, s, ry] of [[-3.2, 1.0, 0.3], [3.4, 0.85, -0.4]]) {
    const nsub = kit();
    const head = new THREE.SphereGeometry(0.62, 12, 8); head.scale(1.3, 0.9, 0.7); head.rotateZ(0.4); B(nsub, head, '#2a2340');
    const stemG = new THREE.CylinderGeometry(0.1, 0.1, 3.4, 6); stemG.translate(0.7, 1.7, 0); B(nsub, stemG, '#2a2340');
    nsub.body.push(sweep([new V3(0.7, 3.4, 0), new V3(1.2, 3.0, 0), new V3(1.5, 2.4, 0), new V3(1.3, 1.9, 0)], 0.14, '#2a2340', { radial: 5, tubular: 10 }));
    lump(nsub, 0.0, 0.55, 0, 0.6, 0.18, 0.4);
    graft(out, nsub, mat(rf.tx - 0.2, rf.ridgeY + 0.9, z, ry + Math.PI / 2, 0, 0.12, s));
  }
  chimney(out, r, { x: rf.tx - 2.0, z: 4.5, yBase: hall.topY, yTop: rf.top + 1.2, kind: 'stone' });
  groundwork(out, r, 14, 11);
  return { out, cap: { lx: rf.tx, lz: rf.tz, base: hall.topY, top: rf.top, r: 4.5 }, smoke: new V3(rf.tx - 2.0 + 0.2, rf.top + 1.9, 4.5) };
}

// 11. Bauble Shop: an ornament shop under stacked glass baubles glowing from inside.
function bauble(out, r, { x, y, z, R, body, glass, crownUp = true, panels = 8, snow = true }) {
  const sp = new THREE.SphereGeometry(R, 18, 12); sp.translate(x, y, z); B(out, sp, body);
  // glowing glass panes in a lattice (leaded windows into the lit inside)
  for (let k = 0; k < panels; k++) {
    for (const [t0, tl] of [[0.3, 0.2], [0.53, 0.2]]) {
      const p = new THREE.SphereGeometry(R + 0.03, 4, 3, (k / panels) * TAU + 0.06, TAU / panels - 0.12, t0 * Math.PI, tl * Math.PI);
      p.translate(x, y, z); G(out, p, glass);
    }
  }
  const belt = new THREE.TorusGeometry(R * 1.0, 0.07, 4, 28); belt.rotateX(Math.PI / 2); belt.translate(x, y - R * 0.05, z); B(out, belt, '#e8c66a');
  if (crownUp) {
    const cr = new THREE.CylinderGeometry(R * 0.26, R * 0.3, R * 0.28, 10); cr.translate(x, y + R * 1.02, z); B(out, cr, '#d9a441');
    const loop = new THREE.TorusGeometry(R * 0.14, 0.05, 4, 10); loop.translate(x, y + R * 1.26, z); B(out, loop, '#d9a441');
  }
  if (snow) { const cap = new THREE.SphereGeometry(R + 0.1, 16, 4, 0, TAU, 0, 0.3 * Math.PI); cap.scale(1, 1.06, 1); cap.translate(x, y + 0.02, z); S(out, cap); }
}
function baubleShop(r) {
  const out = kit();
  const trim = '#fff3d6';
  const base = loft(out, r, { a: 4.3, b: 4.15, H: 4.4, wall: '#2f5e8c', stone: true, flare: 0.1, waist: 0.05, siding: 'shingles' });
  const fx = base.frontX(1.6);
  for (const z of [-2.4, 2.4]) { win(out, r, { x: fx, y: 1.7, z, w: 1.8, h: 1.4, kind: 'roundtop', trim, glow: '#ffe7a8' }); awning(out, { x: base.frontX(3.0), y: 3.0, z, w: 2.2, c1: z < 0 ? '#d62828' : '#3fa7a0' }); }
  door(out, r, { x: base.frontX(1), z: 0, kind: 'roundtop', trim, color: '#d62828', wreathOn: true });
  boxWins(out, r, base, { ys: [2.0], faces: [1, 2, 3], kind: 'roundtop', w: 0.8, h: 1.0, trim, maxPer: 2, spacing: 2.4 });
  slab(out, r, { y: 4.4, a: base.halfW(4.4) + 0.15, b: base.halfD(4.4) + 0.15, th: 0.3, drips: 12, ice: 8 });
  sign(out, r, { x: base.frontX(4.0) + 0.3, y: 3.95, z: 0, text: 'BAUBLES', px: 0.17, board: '#5b1f2b', light: '#fff1c2', tilt: -0.02 });
  // the stack
  bauble(out, r, { x: -0.35, y: 6.75, z: 0.25, R: 2.75, body: '#9c1a2a', glass: '#ff6b7a', panels: 10 });
  bauble(out, r, { x: 0.15, y: 10.95, z: -0.45, R: 1.85, body: '#1f6b5a', glass: '#7ff0c8', panels: 8 });
  bauble(out, r, { x: -0.25, y: 13.55, z: -0.1, R: 1.1, body: '#7a4b00', glass: '#ffd166', panels: 6 });
  // two smaller ones at the corners of the roof
  bauble(out, r, { x: 2.3, y: 5.55, z: 3.0, R: 1.2, body: '#4b2a7a', glass: '#c9a2ff', panels: 6 });
  bauble(out, r, { x: -2.6, y: 5.45, z: -3.0, R: 1.05, body: '#1f4f8a', glass: '#8fd3ff', panels: 6 });
  // hook and loop on the very top, a curl like a ribbon
  curlTip(out, { x: -0.25, y: 14.95, z: -0.1, stem: 0.25, R0: 0.38, turns: 1.2, r0: 0.09, colors: ['#d62828', '#fff6ea'], bands: 6, ry: 0.4, snowy: false });
  // little lit ornaments hanging from the eaves
  for (const [z, c] of [[-4.0, '#ff4d4d'], [-1.3, '#4cc9f0'], [1.3, '#ffd166'], [4.0, '#06d6a0']]) {
    const hx = base.frontX(4.3) + 0.35, len = 0.6 + Math.abs(z) * 0.12;
    const str = new THREE.CylinderGeometry(0.02, 0.02, len, 3); str.translate(hx, 4.35 - len / 2, z); B(out, str, '#2d2d2d');
    const b = new THREE.SphereGeometry(0.26, 10, 8); b.translate(hx, 4.35 - len - 0.2, z); G(out, b, c);
    const cp = new THREE.CylinderGeometry(0.08, 0.08, 0.1, 6); cp.translate(hx, 4.35 - len + 0.07, z); B(out, cp, '#d9a441');
  }
  groundwork(out, r, 10, 10);
  return { out, cap: { lx: -0.35, lz: 0.25, base: 7.5, top: 9.6, r: 2.8 }, smoke: null };
}

// 12. Wobbly Inn: a long inn with three leaning gables, jettied upper floor, lots of lit windows and a hanging sign.
function wobblyInn(r) {
  const out = kit();
  const trim = '#fff8ee';
  const timber = (c1) => (yy, a, k, i) => (i % 4 === 0 ? '#5b3a24' : c1);
  const g0 = loft(out, r, { cx: -0.45, a: 7.15, b: 3.85, H: 3.8, wall: '#f3e6cf', stone: true, flare: 0.05, waist: 0.03, top: 1.0, N: 32 });
  const up = loft(out, r, { cx: -0.45, y0: 3.8, a: 7.55, b: 4.45, H: 3.3, wall: '#f6d9a8', flare: 0, waist: -0.03, top: 1.02, lean: [0.25, 0.35], N: 32, soffit: true, siding: 'timber' });
  for (let k = 0; k < 7; k++) { const z = -6.3 + k * 2.1, c = new THREE.ConeGeometry(0.28, 0.6, 4); c.rotateX(Math.PI); c.translate(g0.frontX(3.5) + 0.25, 3.55, z); B(out, c, '#5b3a24'); }
  const rf = roof(out, r, up, { style: 'low', alongZ: true, over: 0.35 });
  // ground floor: door in the middle, windows along, lanterns
  door(out, r, { x: g0.frontX(1), z: 0.6, kind: 'roundtop', trim, color: '#7a2d2a', wreathOn: true });
  porchHood(out, r, { x: g0.frontX(2.3), z: 0.6, color: '#3d6b2f' });
  for (const z of [-5.4, -3.2, 3.0, 5.3]) win(out, r, { x: g0.frontX(1.8), y: 1.8, z, w: 1.1, h: 1.1, kind: 'pointed', trim, shutter: '#3d6b2f', glow: '#ffd27a' });
  lantern(out, g0.frontX(2.6) + 0.35, 2.4, -0.7); lantern(out, g0.frontX(2.6) + 0.35, 2.4, 1.9);
  boxWins(out, r, g0, { ys: [1.9], faces: [1, 2, 3], kind: 'pointed', w: 0.8, h: 1.0, trim, maxPer: 3, spacing: 2.6 });
  boxWins(out, r, up, { ys: [5.5], faces: [0], kind: 'roundtop', w: 0.7, h: 0.95, trim, shutter: '#d8433a', maxPer: 5, spacing: 1.9, spread: 0.78 });
  boxWins(out, r, up, { ys: [5.5], faces: [1, 2, 3], kind: 'roundtop', w: 0.7, h: 0.95, trim, maxPer: 3, spacing: 2.8, spread: 0.7 });
  // three leaning gables of different heights
  const gables = [
    { cz: -4.75, H: 2.4, a: 2.2, wall: '#d8433a', style: 'steep', lean: [0.3, -0.7] },
    { cz: 0.3, H: 4.6, a: 2.35, wall: '#3fa7a0', style: 'pointed', lean: [0.5, 0.35] },
    { cz: 5.0, H: 1.4, a: 2.05, wall: '#8cc152', style: 'round', lean: [0.2, 0.8] },
  ];
  let cap = null, smoke = null;
  gables.forEach((gd, i) => {
    const bd = loft(out, r, { cx: up.off(3.3)[0] + 0.1, cz: gd.cz + up.off(3.3)[1], y0: 7.0, a: gd.a, b: 4.1, H: gd.H, wall: gd.wall, flare: 0, waist: -0.04, lean: gd.lean, siding: i === 1 ? 'shingles' : 'boards' });
    const grf = roof(out, r, bd, { style: gd.style, alongZ: false, over: 0.45 });
    // Gable windows only where they clear the main roof's snow.
    const gys = (i === 1 ? [7.0 + gd.H * 0.8] : gd.H > 2 ? [7.0 + gd.H * 0.4, 7.0 + gd.H * 0.8] : [7.0 + gd.H * 0.55]).filter((y) => y >= rf.top + 0.4);
    if (gys.length) boxWins(out, r, bd, { ys: gys, faces: [0], kind: i === 1 ? 'tall' : 'pointed', w: 0.65, h: 0.85, trim, maxPer: i === 1 ? 2 : 1, spacing: 1.6 });
    win(out, r, { x: grf.gableX + 0.02, y: bd.topY + 0.8, z: grf.tz, w: 0.6, h: 0.6, kind: 'porthole', trim });
    if (i === 1) {
      cap = { lx: grf.tx, lz: grf.tz, base: bd.topY, top: grf.top, r: grf.across + 0.3 };
      sign(out, r, { x: bd.frontX(8.5) + 0.2, y: 8.5, z: bd.midZ(8.5), text: 'INN', px: 0.24, board: '#3d1f1f', light: '#ffe08a', tilt: -0.05 });
    }
  });
  // hanging sign on a curly iron bracket
  const sx = g0.frontX(3.2), sz = -2.0, sy = 3.45;
  out.body.push(sweep([new V3(sx - 0.1, sy, sz), new V3(sx + 0.8, sy + 0.05, sz), new V3(sx + 1.5, sy, sz), new V3(sx + 1.8, sy + 0.25, sz), new V3(sx + 1.65, sy + 0.45, sz)], 0.06, '#2d2d2d', { radial: 5, tubular: 14 }));
  out.body.push(sweep([new V3(sx - 0.05, sy - 0.9, sz), new V3(sx + 0.5, sy - 0.4, sz), new V3(sx + 1.1, sy - 0.05, sz)], 0.045, '#2d2d2d', { radial: 4, tubular: 8 }));
  for (const dx of [0.35, 1.45]) { const ch = new THREE.CylinderGeometry(0.02, 0.02, 0.4, 3); ch.translate(sx + dx, sy - 0.2, sz); B(out, ch, '#2d2d2d'); }
  sign(out, r, { x: sx + 0.9, y: sy - 0.85, z: sz, text: 'INN', px: 0.13, face: -Math.PI / 2, board: '#3d6b2f', light: '#fff1c2', twoSided: true, bulbs: false, tilt: 0.06 });
  // big lit letters across the tallest gable too
  for (const [x, z, h, kind] of [[-2.6, -2.6, 3.2, 'brick'], [-2.4, 3.4, 2.6, 'stone']]) {
    chimney(out, r, { x, z, yBase: up.topY, yTop: rf.top + h, kind });
    if (!smoke) smoke = new V3(x, rf.top + h + 0.7, z);
  }
  groundwork(out, r, 16, 10);
  return { out, cap, smoke };
}

const BUILDERS = {
  'teetering-tower': teeteringTower, 'hat-stack': hatStack, 'gumdrop-manor': gumdropManor, 'lighthouse-home': lighthouseHome,
  'fir-hollow': firHollow, 'bell-house': bellHouse, 'toy-emporium': toyEmporium, clockworks, 'cake-bakery': cakeBakery,
  'music-hall': musicHall, 'bauble-shop': baubleShop, 'wobbly-inn': wobblyInn,
};

// Build one marquee building in its local frame. Same result shape as buildLot().
export function buildMarquee(id, seed = id) {
  const make = BUILDERS[id];
  if (!make) throw new Error(`Unknown marquee design: ${id}`);
  const r = rng('marquee-' + seed);
  const { out, cap, smoke } = make(r);
  let top = 0;
  for (const k of ['body', 'glow', 'snow']) for (const g of out[k]) { g.computeBoundingBox(); top = Math.max(top, g.boundingBox.max.y); }
  for (const g of out.snow) if (g.attributes.color) g.deleteAttribute('color');
  const design = MARQUEE_DESIGNS.find((d) => d.id === id);
  const res = { body: out.body, glow: out.glow, snow: out.snow, cap, smoke: smoke ?? null, height: Math.round(top * 10) / 10 };
  if (design.sign) res.sign = design.sign;
  return res;
}
