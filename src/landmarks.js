import * as THREE from 'three';
import { V, tint, clean } from './util3d.js';
import { sweep, curlPoints } from './whimsy.js';

// Mid-height landmarks: one tall, lit, one-of-a-kind thing in each of the courts the clock tower and
// the giant tree can't be seen from, so every corner of town has something to steer by. Built in
// three.js coordinates about the court's middle, standing on the ground; { body, glow, lamp: the
// height its light comes from }. They're about as tall as the houses' chimneys and half as much again.
const TAU = Math.PI * 2;
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const IRON = '#2d3a2e', GOLD = '#d4a72c', WARM = '#ffd27a';

// A round stone plinth with a cap of snow, for all of them to stand on.
function plinth(body, r = 1.25) {
  const st = new THREE.CylinderGeometry(r * 0.92, r, 0.7, 20); st.translate(0, 0.35, 0); body.push(clean(tint(st, '#9a958f')));
  const sn = new THREE.SphereGeometry(r * 0.95, 18, 6, 0, TAU, 0, Math.PI / 2); sn.scale(1, 0.22, 1); sn.translate(0, 0.68, 0); body.push(clean(tint(sn, '#ffffff')));
}
// A tall wrought post, gently wavy, with curls where it meets what it holds.
function mast(body, h, r = 0.2) {
  const pts = []; for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(v3(Math.sin(t * TAU) * 0.12, 0.5 + t * (h - 0.5), 0)); }
  body.push(sweep(pts, (t) => r * (1 - t * 0.45), IRON, { radial: 8, tubular: 40 }));
  for (const a of [0, TAU / 4, TAU / 2, TAU * 0.75]) {
    const c = sweep(curlPoints(1.1, 0.42, 0, 18).map((p) => v3(p.x, p.z, 0)), 0.06, IRON, { radial: 5, tubular: 24 });
    c.rotateY(a); c.translate(0, h - 0.9, 0); body.push(c);
  }
  const lan = [0.42, 0.68]; return lan.map((f) => f * h);
}
const bulb = (glow, x, y, z, c, r = 0.16) => { const b = new THREE.IcosahedronGeometry(r, 1); b.translate(x, y, z); glow.push(clean(tint(b, c))); };
// A flat shape given some thickness, centred and stood upright; and the same again crossways, so it
// reads from every side.
function plate(shape, depth, list, col, y, cross = false) {
  for (const a of cross ? [0, Math.PI / 2] : [0]) {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 24 });
    g.translate(0, 0, -depth / 2); g.rotateY(a); g.translate(0, y, 0); list.push(clean(tint(g, col)));
  }
}

const KINDS = {
  // A candy cane as tall as a house, lit from inside.
  candycane() {
    const body = [], glow = [], pts = [], H = 11.5, R = 2.1;
    for (let i = 0; i <= 12; i++) pts.push(v3(-R, 0.5 + (i / 12) * (H - 0.5), 0));
    for (let i = 1; i <= 14; i++) { const a = (i / 14) * Math.PI * 1.12; pts.push(v3(-Math.cos(a) * R, H + Math.sin(a) * R, 0)); }
    const curve = new THREE.CatmullRomCurve3(pts), N = 22;
    for (let k = 0; k < N; k++) {
      const seg = []; for (let j = 0; j <= 5; j++) seg.push(curve.getPointAt(Math.min(1, (k + j / 5) / N)));
      glow.push(sweep(seg, k % 2 ? 0.5 : 0.54, k % 2 ? '#ffe9cf' : '#cf2b2b', { radial: 14, tubular: 8 }));
    }
    const cap = new THREE.SphereGeometry(0.8, 14, 6, 0, TAU, 0, Math.PI / 2); cap.scale(1.5, 0.45, 0.75); cap.translate(0, H + R + 0.42, 0); body.push(clean(tint(cap, '#ffffff')));
    const bow = v3(-R, 5.4, 0);
    for (const s of [-1, 1]) { const l = new THREE.TorusGeometry(0.62, 0.17, 8, 18); l.scale(1.3, 0.8, 1); l.rotateZ(s * 0.35); l.translate(bow.x + s * 0.85, bow.y, 0.55); body.push(clean(tint(l, '#2f7d46'))); }
    const kn = new THREE.SphereGeometry(0.3, 10, 8); kn.translate(bow.x, bow.y, 0.6); body.push(clean(tint(kn, '#2f7d46')));
    for (const list of [body, glow]) for (const g of list) g.translate(R, 0, 0);   // (its stem in the middle of the court)
    return { body, glow, lamp: 8 };
  },
  // A crescent moon hung on a tall post, with stars on threads from its horns.
  moon() {
    const body = [], glow = [], H = 10; mast(body, H);
    const s = new THREE.Shape(); s.absarc(0, 0, 2.7, 0.918, TAU - 0.918, false); s.absarc(1.15, 0, 2.2, -1.346, 1.346, true); s.closePath();   // (the two circles cross at the horns)
    const g0 = []; plate(s, 0.7, g0, '#fff0b8', 0, false);
    for (const g of g0) { g.rotateZ(0.25); g.translate(0, H + 2.6, 0); glow.push(g); }
    const star = new THREE.Shape(); for (let q = 0; q <= 10; q++) { const a = (q / 10) * TAU + Math.PI / 2, r = q % 2 ? 0.2 : 0.48; q ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    for (const [x, y, l] of [[1.06, H + 4.9, 1.6], [2.1, H + 0.9, 1.0], [-0.9, H + 0.3, 1.2]]) {
      const th = new THREE.CylinderGeometry(0.02, 0.02, l, 4); th.translate(x, y - l / 2, 0); body.push(clean(tint(th, '#cfc6bd')));
      const st = []; plate(star, 0.14, st, '#ffd166', y - l - 0.4, true); for (const g of st) { g.translate(x, 0, 0); glow.push(g); }
    }
    return { body, glow, lamp: H + 2.6 };
  },
  // A tower of glass baubles, biggest at the bottom, each with its gold cap.
  baubles() {
    const body = [], glow = []; let y = 0.8;
    [[1.7, '#ff6b5e'], [1.4, '#ffd166'], [1.15, '#5fd68a'], [0.9, '#5ec8ff'], [0.65, '#ff8ac0']].forEach(([r, c], k) => {
      const b = new THREE.SphereGeometry(r, 22, 16); b.translate(0, y + r * 0.95, 0); glow.push(clean(tint(b, c)));
      for (const f of [-0.35, 0.35]) { const rr = r * Math.sqrt(1 - f * f), t = new THREE.TorusGeometry(rr + 0.02, 0.07, 6, 28); t.rotateX(Math.PI / 2); t.translate(0, y + r * (0.95 + f), 0); body.push(clean(tint(t, GOLD))); }
      const cap = new THREE.CylinderGeometry(r * 0.3, r * 0.36, 0.34, 14); cap.translate(0, y + r * 1.95 + 0.1, 0); body.push(clean(tint(cap, GOLD)));
      const sn = new THREE.SphereGeometry(r * 0.62, 14, 5, 0, TAU, 0, Math.PI / 2); sn.scale(1, 0.3, 1); sn.translate((k % 2 ? 1 : -1) * r * 0.18, y + r * 1.72, 0); body.push(clean(tint(sn, '#ffffff')));
      y += r * 1.95 + 0.25;
    });
    const tip = new THREE.ConeGeometry(0.22, 1.6, 10); tip.translate(0, y + 0.7, 0); body.push(clean(tint(tip, GOLD)));
    return { body, glow, lamp: 5 };
  },
  // A six-armed snowflake of ice-blue light.
  snowflake() {
    const body = [], glow = [], H = 9.5; mast(body, H);
    const cy = H + 2.7, rod = (x0, y0, x1, y1, r) => {
      for (const a of [0, Math.PI / 2]) { const l = Math.hypot(x1 - x0, y1 - y0), g = new THREE.CylinderGeometry(r, r, l, 6); g.rotateZ(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2); g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0); g.rotateY(a); g.translate(0, cy, 0); glow.push(clean(tint(g, a ? '#8fd8ff' : '#bdeaff'))); }
    };
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + Math.PI / 6, c = Math.cos(a), s = Math.sin(a); rod(0, 0, c * 2.7, s * 2.7, 0.15);
      for (const [f, l] of [[0.45, 0.95], [0.72, 0.65]]) for (const d of [-1, 1]) { const b = a + d * 0.95; rod(c * 2.7 * f, s * 2.7 * f, c * 2.7 * f + Math.cos(b) * l, s * 2.7 * f + Math.sin(b) * l, 0.1); }
    }
    bulb(glow, 0, cy, 0, '#ffffff', 0.42);
    return { body, glow, lamp: cy };
  },
  // A great knitted mitten, hung up to dry.
  mitten() {
    const body = [], glow = [], H = 8.6; mast(body, H);
    const hand = new THREE.SphereGeometry(1.5, 20, 16); hand.scale(1, 1.35, 0.6); hand.translate(0, H + 2.9, 0); glow.push(clean(tint(hand, '#f0564a')));
    const thumb = new THREE.SphereGeometry(0.6, 14, 12); thumb.scale(0.8, 1.45, 0.75); thumb.rotateZ(-0.75); thumb.translate(1.6, H + 2.5, 0); glow.push(clean(tint(thumb, '#f0564a')));
    const cuff = new THREE.CylinderGeometry(1.2, 1.25, 1.0, 20); cuff.scale(1, 1, 0.68); cuff.translate(0, H + 0.95, 0); glow.push(clean(tint(cuff, '#fff1dc')));
    for (const [y, r, c] of [[2.4, 1.44, '#fff1dc'], [3.1, 1.5, '#ffd166'], [3.8, 1.18, '#fff1dc']]) { const t = new THREE.TorusGeometry(r, 0.1, 6, 30); t.scale(1, 0.62, 1); t.rotateX(Math.PI / 2); t.translate(0, H + y, 0); glow.push(clean(tint(t, c))); }
    return { body, glow, lamp: H + 2.6 };
  },
  // A lucky glass pickle, warts and all.
  pickle() {
    const body = [], glow = [], H = 8.4, cy = H + 2.6; mast(body, H);
    const g = new THREE.SphereGeometry(1, 26, 22), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = 1 + 0.07 * Math.sin(y * 11) * Math.cos(Math.atan2(z, x) * 5); P.setXYZ(i, x * k * 0.95 + 0.45 * y * y, y * 2.4, z * k * 0.95); }
    g.computeVertexNormals(); g.translate(-0.2, cy, 0); glow.push(clean(tint(g, '#6fce58')));
    for (let k = 0; k < 16; k++) { const y = -0.8 + (k % 8) * 0.23, a = k * 2.4, r = 0.95 * Math.sqrt(1 - y * y); bulb(glow, Math.cos(a) * r + 0.45 * y * y - 0.2, cy + y * 2.4, Math.sin(a) * r, '#b9f2a0', 0.13); }
    const cap = new THREE.CylinderGeometry(0.34, 0.42, 0.42, 14); cap.translate(0.25, cy + 2.45, 0); body.push(clean(tint(cap, GOLD)));
    return { body, glow, lamp: cy };
  },
  // A sleigh bell as big as a sleigh, with a red bow.
  bell() {
    const body = [], glow = [], H = 8.4, cy = H + 1.9; mast(body, H);
    const b = new THREE.SphereGeometry(1.75, 26, 18); b.translate(0, cy, 0); glow.push(clean(tint(b, '#ffcf4d')));
    for (const y of [-0.12, 0.12]) { const t = new THREE.TorusGeometry(1.77, 0.09, 6, 36); t.rotateX(Math.PI / 2); t.translate(0, cy + y, 0); body.push(clean(tint(t, GOLD))); }
    for (const a of [0, Math.PI / 2]) { const s = new THREE.BoxGeometry(2.3, 0.2, 0.2); s.translate(0, -1.32, 0); s.rotateY(a); s.translate(0, cy, 0); body.push(clean(tint(s, '#3a2a12'))); }
    for (const a of [0, 1, 2, 3]) { const h = new THREE.SphereGeometry(0.3, 10, 8), q = a * Math.PI / 2; h.translate(Math.cos(q) * 1.42, cy - 0.98, Math.sin(q) * 1.42); body.push(clean(tint(h, '#3a2a12'))); }
    for (const s of [-1, 1]) { const l = new THREE.TorusGeometry(0.62, 0.2, 8, 18); l.scale(1.25, 0.85, 1); l.rotateZ(s * 0.4); l.translate(s * 0.85, cy + 2.05, 0); glow.push(clean(tint(l, '#e2403a'))); }
    const kn = new THREE.SphereGeometry(0.34, 12, 9); kn.translate(0, cy + 1.9, 0); glow.push(clean(tint(kn, '#e2403a')));
    return { body, glow, lamp: cy };
  },
  // Two cogwheels in mesh, one brass, one copper.
  cogs() {
    const body = [], glow = [], H = 8.2; mast(body, H);
    const cog = (R, n, x, y, col, off) => {
      const s = new THREE.Shape(), N = n * 4;
      for (let i = 0; i <= N; i++) { const a = off + (i / N) * TAU, r = i % 4 < 2 ? R : R * 0.8; i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      const hole = new THREE.Path(); hole.absarc(0, 0, R * 0.34, 0, TAU, true); s.holes.push(hole);
      const l = []; plate(s, 0.5, l, col, y); for (const g of l) { g.translate(x, 0, 0); glow.push(g); }
      const hub = new THREE.TorusGeometry(R * 0.36, 0.1, 6, 22); hub.translate(x, y, 0.3); const hub2 = hub.clone().translate(0, 0, -0.6); body.push(clean(tint(hub, GOLD)), clean(tint(hub2, GOLD)));
    };
    cog(2.0, 10, -0.5, H + 1.9, '#ffc24a', 0); cog(1.2, 6, 2.05, H + 3.4, '#ff9457', 0.2);
    return { body, glow, lamp: H + 2.2 };
  },
};
// Which court has which (by name).
const WHERE = { 'Snickerdoodle Court': 'candycane', 'Hush Court': 'moon', 'Pickle Court': 'pickle', 'Wobble Court': 'snowflake', 'Mitten Court': 'mitten', 'Bauble Court': 'baubles', 'Jingle Court': 'bell', 'Gizmo Court': 'cogs' };
export const landmarkIn = (plaza) => WHERE[plaza.name] ?? null;

// Stand a court's landmark up in the middle of it: its parts go into the lists given, lit bulbs wind
// round its foot, and it lights the snow about it.
// face: the way out to its lane (world radians), which it stands broadside to.
export function placeLandmark(plaza, { body, glow, colliders, lamps, face = 0 }) {
  const kind = landmarkIn(plaza); if (!kind) return false;
  const m = KINDS[kind](), { x, y, z } = plaza, at = V(x, y, z); plinth(m.body);
  for (let k = 0; k < 14; k++) { const a = (k / 14) * TAU; bulb(m.glow, Math.cos(a) * 1.18, 0.74, Math.sin(a) * 1.18, k % 2 ? WARM : '#ff6b5e', 0.09); }
  const turn = (k) => k.rotateY(face + Math.PI / 2).translate(at.x, at.y, at.z);
  for (const g of m.body) body.push(turn(g)); for (const g of m.glow) glow.push(turn(g));
  colliders.push({ x, y, r: 1.35, zMin: z - 1, zMax: z + 9 });
  lamps.push([x, y, z, m.lamp]);
  return true;
}
