import * as THREE from 'three';
import { rng, tint, clean } from './util3d.js';

// Shared procedural helpers (lathe, sweep, curls) and street dressing: curly lamp posts
// and spiral topiaries. The houses themselves are built in townhouse.js.
const pick = (r, a) => a[Math.floor(r() * a.length)];

// ---------- geometry helpers ----------
// Spin a profile [[radius, y], ...] around y, then make it wobble and lean like a Seuss tower.
export function lathe(profile, color, { segs = 20, wobble = 0, phase = 0, lean = [0, 0], height = 1, bands = null } = {}) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y)), segs);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x), s = 1 + wobble * Math.sin(3 * a + phase + y * 0.4);
    x *= s; z *= s;
    const t = y / height;
    x += lean[0] * t * t; z += lean[1] * t * t;           // a curved lean, not a straight tilt
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  tint(g, color);
  if (bands) {   // shingle rows: alternate shades by height
    const c = g.attributes.color, a = new THREE.Color(bands[0]), b = new THREE.Color(bands[1]);
    for (let i = 0; i < p.count; i++) { const k = Math.floor(p.getY(i) / 0.32) % 2 ? a : b; c.setXYZ(i, k.r, k.g, k.b); }
  }
  return clean(g);
}

// Sweep a circle along a curve with a radius that varies along it (pipes, curly tips, rails).
export function sweep(points, radius, color, { radial = 8, tubular = 24 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubular, false);
  const pos = [], idx = [];
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular, P = curve.getPointAt(t), r = typeof radius === 'function' ? radius(t) : radius;
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      pos.push(P.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * r, P.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * r, P.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * r);
      if (i < tubular && j < radial) { const k = i * (radial + 1) + j; idx.push(k, k + radial + 1, k + 1, k + 1, k + radial + 1, k + radial + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return clean(tint(g, color));
}

export const at = (g, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) =>
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s)));

// A curl: a spiral that tightens, for finials and bracket scrolls.
export function curlPoints(turns, r0, rise, n = 28, dir = 1) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n, a = dir * t * turns * Math.PI * 2, r = r0 * (1 - t * 0.85); pts.push(new THREE.Vector3(Math.cos(a) * r - r0, t * rise, Math.sin(a) * r)); }
  return pts;
}

// A curly lamp post: a stem that bends over into a scroll, with a lantern hanging from it.
export function curlyLamp() {
  const out = [];
  const stem = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.1, 2, 0), new THREE.Vector3(-0.1, 3.6, 0), new THREE.Vector3(0.4, 4.6, 0), new THREE.Vector3(1.2, 4.8, 0), new THREE.Vector3(1.5, 4.4, 0)];
  out.push(sweep(stem, (t) => 0.12 * (1 - t * 0.6), '#2d3a2e', { radial: 6, tubular: 30 }));
  out.push(at(sweep(curlPoints(1.2, 0.25, 0, 18).map((p) => new THREE.Vector3(p.x, p.z, 0)), 0.04, '#2d3a2e'), 1.5, 4.4, 0));
  for (const [x, y, s] of [[0.75, 4.86, 0.55], [1.25, 4.9, 0.45], [0.05, 3.7, 0.3]]) { const sn = new THREE.SphereGeometry(0.2, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2); sn.scale(s * 2.2, 0.7, 0.9); out.push(clean(at(tint(sn, '#ffffff'), x, y, 0))); }
  const glow = new THREE.SphereGeometry(0.28, 10, 8); glow.scale(1, 1.3, 1);
  return { body: out, glow: [clean(at(tint(glow, '#ffc77a'), 1.5, 3.9, 0))] };
}

// A spiral-clipped topiary in a pot.
export function topiary(r) {
  const out = [];
  out.push(lathe([[0.45, 0], [0.6, 0.6], [0.55, 0.7], [0.4, 0.7]], pick(r, ['#c2394e', '#3e5ba8', '#d98d1f'])));
  const pts = [];
  for (let i = 0; i <= 40; i++) { const t = i / 40, a = t * Math.PI * 7; pts.push(new THREE.Vector3(Math.cos(a) * 0.5 * (1 - t), 0.8 + t * 2.4, Math.sin(a) * 0.5 * (1 - t))); }
  out.push(sweep(pts, (t) => 0.32 * (1 - t) + 0.08, '#2f7d46', { radial: 8, tubular: 80 }));
  return out;
}

// A giant striped candy cane (Fir Lane): a J-shaped tube in alternating red and white bands.
export function candyCane(r) {
  const out = [];
  const pts = [];
  for (let i = 0; i <= 10; i++) pts.push(new THREE.Vector3(0, i * 0.3, 0));
  for (let i = 1; i <= 10; i++) { const a = (i / 10) * Math.PI; pts.push(new THREE.Vector3(0.45 - Math.cos(a) * 0.45, 3 + Math.sin(a) * 0.45, 0)); }
  const curve = new THREE.CatmullRomCurve3(pts);
  const bands = 18;
  for (let k = 0; k < bands; k++) {
    const seg = [];
    for (let j = 0; j <= 4; j++) seg.push(curve.getPoint(Math.min(1, (k + j / 4) / bands)));
    out.push(sweep(seg, 0.13, k % 2 ? '#fff6ea' : '#d62828', { radial: 8, tubular: 4 }));
  }
  const snow = new THREE.SphereGeometry(0.2, 8, 6); snow.scale(1.4, 0.6, 1.2); snow.translate(0.2, 3.5, 0);
  out.push(clean(tint(snow, '#ffffff')));
  return out;
}
