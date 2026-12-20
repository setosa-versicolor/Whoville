// Chuck's hands and feet, sculpted (the design studio's realistic look; the game keeps its own).
//
// The game's are balls and capsules. Here each part is sculpted (distance fields, meshed once)
// and hung on the same joints, so they still curl into fists, splay and roll off the toes:
//
//   HANDS  a palm that is broad across the knuckles, with a fleshy pad and a tapered wrist;
//          fingers with knuckle bumps, fleshy pads underneath and round fingertip pads.
//   FEET   a long flat foot: a heel, an arch, a broad ball, a sole flat on the ground, a thick
//          ankle running up into the shin; three chubby toes, each with its pad.
//   CLAWS  curved, tapering talons, ivory at the tip, darker at the root, a little glossy.
//   SKIN   velvet green on top, leathery dark pads on palms, fingertips, soles and toes.
import * as THREE from 'three/webgpu';
import { vertexColor, attribute, float, vec3, mix, positionLocal, bumpMap, mx_noise_float, smoothstep } from 'three/tsl';
import { grow } from './character.js';
import { withSnowCover } from './chuckreal.js';
import { ellipsoid, sphere, cone, smin, smax, surfaceNets, ss } from './sdf.js';

// ---------- colour ----------
function olive(hex) {
  const c = new THREE.Color(hex), l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, k = (v, w) => (l + (v - l) * 0.62) * w * 0.92;
  return [k(c.r, 1), k(c.g, 0.9), k(c.b, 0.62)];
}
const GREEN = olive('#5d9a34'), PAD = (() => { const c = new THREE.Color('#463f2b'); return [c.r, c.g, c.b]; })();

// Colours a sculpted part: pad(x, y, z, nx, ny, nz) says how much of a pad each point is (0..1).
function paint(g, pad) {
  const p = g.attributes.position.array, n = g.attributes.normal.array, N = p.length / 3;
  const col = new Float32Array(N * 3), aPad = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const w = Math.max(0, Math.min(1, pad(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2])));
    for (let k = 0; k < 3; k++) col[i * 3 + k] = GREEN[k] + (PAD[k] - GREEN[k]) * w;
    aPad[i] = w;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPad', new THREE.BufferAttribute(aPad, 1));
  return g;
}

// Velvet green, and leathery pads: pebbled, a little shinier where they're worn smooth.
function hideMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const pad = attribute('aPad', 'float');
  m.colorNode = vertexColor().mul(mx_noise_float(positionLocal.mul(160)).mul(0.08).add(1));
  m.roughnessNode = mix(float(0.82), float(0.6), pad);
  m.sheenNode = vec3(0.22, 0.28, 0.15).mul(float(1).sub(pad)); m.sheenRoughnessNode = float(0.5);
  const pebbles = mx_noise_float(positionLocal.mul(520)).mul(0.6).add(mx_noise_float(positionLocal.mul(170)).mul(0.4));
  m.normalNode = bumpMap(pebbles.mul(pad).add(mx_noise_float(positionLocal.mul(700)).mul(0.15)), 0.012);
  return m;
}
function clawMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const t = attribute('aT', 'float');   // (0 at the root, 1 at the point)
  m.colorNode = mix(vec3(0.16, 0.12, 0.08), vec3(0.78, 0.7, 0.55), smoothstep(0.05, 0.6, t));
  m.roughnessNode = float(0.38); m.clearcoatNode = float(0.4); m.clearcoatRoughnessNode = float(0.25);
  return m;
}

// A curved, tapering claw: from its root, heading along dir, curling toward bend, length len.
function clawGeometry(r0, len, curl = 0.9) {
  const N = 16, M = 10, pos = [], tt = [], idx = [];
  const P = (t) => { const a = curl * t; return [0, -Math.sin(a) / curl * len, (1 - Math.cos(a)) / curl * len]; };
  for (let i = 0; i <= N; i++) {
    const t = i / N, c = P(t), d = P(Math.min(1, t + 0.01)), e = P(Math.max(0, t - 0.01));
    const ty = d[1] - e[1], tz = d[2] - e[2], tl = Math.hypot(ty, tz);
    const ny = -tz / tl, nz = ty / tl;                     // (the normal in the curl's plane)
    const r = r0 * Math.pow(1 - t, 0.75) * (i === N ? 0 : 1) + (i === N ? 0 : 0.0004);
    for (let k = 0; k < M; k++) {
      const a = (k / M) * Math.PI * 2, ca = Math.cos(a) * 0.8, sa = Math.sin(a);   // (a little flattened side to side)
      pos.push(c[0] + ca * r, c[1] + sa * r * ny, c[2] + sa * r * nz); tt.push(t);
    }
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < M; k++) { const a = i * M + k, b = i * M + (k + 1) % M; idx.push(a, a + M, b, b, a + M, b + M); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------- the parts (each in its joint's own space, as the rig hangs them) ----------
// Hand: y up the arm, fingers hang below (-y), the palm faces +z (they curl that way).
let K = 1;   // (the meshes' grid step: 1, or coarser for phones)
function palmGeometry() {
  const knuck = [-1, 0, 1].map((f) => [f * 0.036, -0.058, 0.004]);
  const f = (x, y, z) => {
    let d = ellipsoid(x, y, z, [0, -0.012, 0], [0.07, 0.078, 0.042]);
    d = smin(d, ellipsoid(x, y, z, [0, -0.045, 0.002], [0.078, 0.032, 0.04]), 0.03);       // broad across the knuckles
    for (const k of knuck) d = smin(d, sphere(x, y, z, k, 0.027), 0.02);                     // knuckles
    d = smin(d, ellipsoid(x, y, z, [0, 0.05, -0.004], [0.045, 0.05, 0.035]), 0.04);           // wrist
    d = smin(d, ellipsoid(x, y, z, [0, -0.02, 0.026], [0.056, 0.05, 0.022]), 0.02);          // the palm's pad
    return d;
  };
  const g = surfaceNets(f, [-0.11, -0.11, -0.08], [0.11, 0.14, 0.08], 0.0028 * K);
  return paint(g, (x, y, z, nx, ny, nz) => ss(0.35, 0.7, nz) * ss(1.1, 0.6, (x / 0.05) ** 2 + ((y + 0.022) / 0.045) ** 2));   // (the pad alone)
}
// A finger's first segment, hanging from its root (to y = -0.082, where the knuckle is).
function fingerGeometry(first) {
  const L = first ? 0.082 : 0.068, r0 = first ? 0.024 : 0.021, r1 = first ? 0.021 : 0.016;
  const f = (x, y, z) => {
    let d = cone(x, y, z, [0, 0.004, 0], [0, -L, 0], r0, r1);
    d = smin(d, ellipsoid(x, y, z, [0, -L * 0.5, 0.01], [r0 * 0.78, L * 0.4, r0 * 0.6]), 0.012);   // the fleshy pad
    d = smin(d, sphere(x, y, z, [0, -0.002, -0.006], r0 * 0.95), 0.01);                         // knuckle
    if (!first) d = smin(d, ellipsoid(x, y, z, [0, -L - 0.004, 0.006], [0.019, 0.02, 0.017]), 0.012);   // fingertip pad
    return d;
  };
  const g = surfaceNets(f, [-0.04, -L - 0.04, -0.04], [0.04, 0.035, 0.045], 0.0018 * K);
  return paint(g, (x, y, z, nx, ny, nz) => ss(0.55, 0.85, nz) * ss(1.1, 0.5, ((y + L * 0.5) / (L * 0.42)) ** 2) * 0.85 + (first ? 0 : ss(-L + 0.008, -L - 0.008, y) * ss(-0.2, 0.4, nz)));   // (a pad under each segment, and the fingertip)
}
// Foot (ankle space: y up, toes +z), a sole flat at y = -0.078 and the ball at z = 0.27 where the
// toes hinge.
function footGeometry() {
  const f = (x, y, z) => {
    let d = ellipsoid(x, y, z, [0, -0.025, 0.1], [0.095, 0.058, 0.19]);
    d = smin(d, ellipsoid(x, y, z, [0, -0.035, -0.06], [0.07, 0.05, 0.065]), 0.04);           // heel
    d = smin(d, ellipsoid(x, y, z, [0, -0.04, 0.23], [0.112, 0.045, 0.075]), 0.05);           // the ball, broad
    d = smin(d, ellipsoid(x, y, z, [0, 0.035, 0], [0.062, 0.08, 0.062]), 0.05);               // ankle
    d = smax(d, -0.078 - y, 0.012);                                                            // flat sole
    d = smax(d, -(ellipsoid(x, y, z, [0, -0.1, 0.09], [0.05, 0.04, 0.09])), 0.02);            // arch
    return d;
  };
  const g = surfaceNets(f, [-0.14, -0.1, -0.15], [0.14, 0.13, 0.34], 0.0035 * K);
  return paint(g, (x, y, z, nx, ny, nz) => ss(-0.4, -0.75, ny));
}
// Three toes (toes space: hinged at the ball), each chubby with a pad beneath.
const TOES = [-1, 0, 1].map((t) => [t * 0.056, -0.002, 0.066 - Math.abs(t) * 0.028]);
function toesGeometry() {
  const f = (x, y, z) => {
    let d = 1e9;
    for (const c of TOES) {
      let e = ellipsoid(x, y, z, c, [0.042, 0.034, 0.06]);
      e = smin(e, ellipsoid(x, y, z, [c[0], c[1] - 0.014, c[2] + 0.01], [0.034, 0.022, 0.045]), 0.012);   // pad
      d = smin(d, e, 0.012);
    }
    d = smin(d, ellipsoid(x, y, z, [0, -0.005, -0.01], [0.1, 0.035, 0.04]), 0.03);   // (joined back into the ball)
    return smax(d, -0.052 - y, 0.008);
  };
  const g = surfaceNets(f, [-0.13, -0.07, -0.07], [0.13, 0.06, 0.16], 0.0026 * K);
  return paint(g, (x, y, z, nx, ny, nz) => ss(-0.3, -0.7, ny));
}

// ---------- the swap ----------
// coarse: coarser meshes (phones).
export function sculptHandsFeet(rig, { furScale = 1, coarse = false } = {}) {
  K = coarse ? 1.4 : 1;
  const hide = withSnowCover(hideMaterial(), rig.coverU), clawM = clawMaterial();
  const palmG = palmGeometry(), f1 = fingerGeometry(true), f2 = fingerGeometry(false);
  const footG = footGeometry(), toesG = toesGeometry();
  const handClaw = clawGeometry(0.0085, 0.05, 1.1), toeClaw = clawGeometry(0.011, 0.06, 1.2);
  const furMat = rig.skinMats[2], strand = rig.headParts.strand, opts = { material: furMat, strand };
  const mesh = (g, m = hide) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };
  const drop = (o) => { o.parent.remove(o); if (o.isInstancedMesh) o.dispose(); };

  for (const arm of rig.arms) {
    const { hand, shoulder } = arm;
    // (the round top of the upper arm showed bare above the coat: fur over it too)
    const upper = shoulder.children.find((o) => o.isMesh && !o.isInstancedMesh);
    grow(shoulder, upper.geometry, Math.round(160 * furScale), { ...opts, len: [0.06, 0.1], lie: 0.55, skip: (q) => q.y < -0.1 });
    const palm = hand.children.find((o) => o.isMesh && !o.isInstancedMesh);
    palm.visible = false;
    hand.children.filter((o) => o.isInstancedMesh).forEach(drop);
    const p = mesh(palmG); hand.add(p);
    // (tufts over the back of the hand and the knuckles; the palm bare)
    grow(hand, palmG, Math.round(60 * furScale), { ...opts, len: [0.03, 0.055], lie: 0.55, skip: (q, n) => n.z > -0.2 || q.y > 0.06 });
    for (const fg of arm.fingers) {
      for (const o of [...fg.root.children, ...fg.knuckle.children]) if (o.isMesh) o.visible = false;
      fg.root.add(mesh(f1)); fg.knuckle.add(mesh(f2));
      const c = mesh(handClaw, clawM); c.position.set(0, -0.078, -0.006); c.rotation.x = -0.1; fg.knuckle.add(c);
      grow(fg.root, f1, Math.round(14 * furScale), { ...opts, len: [0.018, 0.03], lie: 0.7, skip: (q, n) => n.z > -0.3 });
    }
  }
  for (const leg of rig.legs) {
    const { ankle, toes } = leg;
    const foot = ankle.children.find((o) => o.isMesh && !o.isInstancedMesh && o.geometry.type === 'SphereGeometry');
    foot.visible = false;
    ankle.children.filter((o) => o.isInstancedMesh).forEach(drop);
    ankle.add(mesh(footG));
    grow(ankle, footG, Math.round(150 * furScale), { ...opts, len: [0.05, 0.09], lie: 0.35, skip: (q, n) => n.y < 0.3 || q.z > 0.25 });
    for (const o of toes.children) if (o.isMesh) o.visible = false;
    toes.add(mesh(toesG));
    for (const c of TOES) { const k = mesh(toeClaw, clawM); k.position.set(c[0], c[1] + 0.012, c[2] + 0.05); k.rotation.set(1.35, Math.PI, 0, 'YXZ'); toes.add(k); }   // (pointing forward, curling down)
    grow(toes, toesG, Math.round(40 * furScale), { ...opts, len: [0.02, 0.035], lie: 0.75, skip: (q, n) => n.y < 0.4 || q.z > 0.08 });
  }
}
