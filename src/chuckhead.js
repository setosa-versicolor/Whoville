// Chuck's head, sculpted (the design studio's realistic look; the game keeps its own for now).
//
// The game builds his head from separate balls and capsules: a skull, a muzzle, a nose stuck on
// the front. Here it is one surface, modelled as a signed distance field (each feature a soft
// shape, blended into the next) and turned into a mesh once, when he is built:
//
//   SHAPE    an egg of a skull over broad jowls, a muzzle, a brow ridge he scowls from, eye sockets
//            the eyes sit deep in, puffy rims round them and bags beneath, a bulbous nose with a
//            lump on it, a pouty lower lip and a frown carved in.
//   SKIN     velvety green (fine short fur all over the face), a ruddy pink nose, glossier and
//            pored; dark in the mouth's crease.
//   EYES     glassy eyeballs: a wet clear coat, an amber iris with fibres and a dark rim round it,
//            a big pupil.
//   EARS     bigger, with pink skin inside.
import * as THREE from 'three/webgpu';
import { vertexColor, attribute, float, vec3, mix, smoothstep, normalize, positionLocal, length, atan, sin, step, max, bumpMap, mx_noise_float } from 'three/tsl';
import { grow } from './character.js';

// ---------- distance-field shapes ----------
const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
function ellipsoid(x, y, z, c, r) {
  const px = x - c[0], py = y - c[1], pz = z - c[2];
  const k0 = len3(px / r[0], py / r[1], pz / r[2]), k1 = len3(px / (r[0] * r[0]), py / (r[1] * r[1]), pz / (r[2] * r[2]));
  return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(...r);
}
const sphere = (x, y, z, c, r) => len3(x - c[0], y - c[1], z - c[2]) - r;
function segment(x, y, z, a, b, r) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return len3(px - bx * h, py - by * h, pz - bz * h) - r;
}
function torus(x, y, z, c, axis, R, r) {
  const qx = x - c[0], qy = y - c[1], qz = z - c[2], h = qx * axis[0] + qy * axis[1] + qz * axis[2];
  const rad = len3(qx - axis[0] * h, qy - axis[1] * h, qz - axis[2] * h);
  return Math.hypot(rad - R, h) - r;
}
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
const smax = (a, b, k) => -smin(-a, -b, k);
const norm = (v) => { const l = len3(...v); return v.map((c) => c / l); };

// The head's shape, in the head's own space (y up, z out of his face). eyes: [{ c, r, side }],
// brows: [{ a, b }] (the ends of each brow), from the rig, so the sculpt fits his eyes and brows.
export function headField(eyes, brows) {
  const nose = { c: [0, 0.198, 0.345], r: [0.07, 0.053, 0.058] }, lump = { c: [0.042, 0.172, 0.372], r: 0.026 };
  // The frown: a crease from corner to corner, lower on his left.
  const mouth = [[-0.135, 0.045, 0.262], [-0.07, 0.074, 0.314], [0, 0.082, 0.328], [0.07, 0.079, 0.318], [0.14, 0.06, 0.27]];
  const rims = eyes.map((e) => { const axis = norm([e.side * 0.35, 0.05, 1]); return { ...e, axis, rc: e.c.map((v, i) => v + axis[i] * e.r * 0.25) }; });
  const parts = (x, y, z) => {
    let d = ellipsoid(x, y, z, [0, 0.25, -0.01], [0.255, 0.275, 0.255]);                        // skull
    d = smin(d, ellipsoid(x, y, z, [0, 0.12, 0.06], [0.258, 0.165, 0.235]), 0.09);               // jowls
    d = smin(d, ellipsoid(x, y, z, [0, 0.12, 0.19], [0.17, 0.105, 0.15]), 0.06);                 // muzzle
    d = smin(d, ellipsoid(x, y, z, [0, -0.04, -0.01], [0.16, 0.13, 0.16]), 0.08);                // neck
    for (const b of brows) d = smin(d, segment(x, y, z, b.a, b.b, 0.04), 0.05);                  // brow ridge
    for (const e of rims) {
      d = smin(d, ellipsoid(x, y, z, [e.c[0] + e.side * 0.005, e.c[1] - 0.056, e.c[2] + 0.03], [0.072, 0.03, 0.042]), 0.03);   // bag under the eye
      d = smin(d, torus(x, y, z, e.rc, e.axis, e.r * 0.97, 0.013), 0.02);                          // puffy rim
    }
    for (const e of eyes) d = smax(d, -(sphere(x, y, z, e.c, e.r + 0.004)), 0.016);               // socket
    d = smin(d, ellipsoid(x, y, z, [0.012, 0.054, 0.302], [0.088, 0.03, 0.036]), 0.025);          // pouty lower lip
    let dm = 1e9;
    for (let i = 0; i < mouth.length - 1; i++) dm = Math.min(dm, segment(x, y, z, mouth[i], mouth[i + 1], 0));
    d = smax(d, -(dm - 0.008), 0.01);                                                            // frown
    const dn = smin(ellipsoid(x, y, z, nose.c, nose.r), sphere(x, y, z, lump.c, lump.r), 0.02);
    d = smin(d, dn, 0.016);                                                                        // nose
    return { d, dn, dm };
  };
  return { f: (x, y, z) => parts(x, y, z).d, parts, nose };
}

// ---------- meshing (surface nets) ----------
// A vertex in each grid cell the surface passes through, at the mean of its edge crossings, then
// pulled onto the surface; a quad across each grid edge the surface crosses.
function surfaceNets(f, min, max, h) {
  const nx = Math.ceil((max[0] - min[0]) / h) + 1, ny = Math.ceil((max[1] - min[1]) / h) + 1, nz = Math.ceil((max[2] - min[2]) / h) + 1;
  const F = new Float32Array(nx * ny * nz), at = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) F[at(i, j, k)] = f(min[0] + i * h, min[1] + j * h, min[2] + k * h);
  const cellV = new Int32Array(nx * ny * nz).fill(-1), pos = [];
  const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let neg = 0;
    for (let c = 0; c < 8; c++) { v[c] = F[at(i + corners[c][0], j + corners[c][1], k + corners[c][2])]; if (v[c] < 0) neg++; }
    if (neg === 0 || neg === 8) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]), A = corners[a], B = corners[b];
      sx += A[0] + (B[0] - A[0]) * t; sy += A[1] + (B[1] - A[1]) * t; sz += A[2] + (B[2] - A[2]) * t; n++;
    }
    cellV[at(i, j, k)] = pos.length / 3;
    pos.push(min[0] + (i + sx / n) * h, min[1] + (j + sy / n) * h, min[2] + (k + sz / n) * h);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, d, c, a, c, b); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s0 = F[at(i, j, k)] < 0;
    // x edge: cells round it in y and z
    if (i < nx - 1 && s0 !== (F[at(i + 1, j, k)] < 0)) quad(cellV[at(i, j, k)], cellV[at(i, j - 1, k)], cellV[at(i, j - 1, k - 1)], cellV[at(i, j, k - 1)], !s0);
    if (j < ny - 1 && s0 !== (F[at(i, j + 1, k)] < 0)) quad(cellV[at(i, j, k)], cellV[at(i, j, k - 1)], cellV[at(i - 1, j, k - 1)], cellV[at(i - 1, j, k)], !s0);
    if (k < nz - 1 && s0 !== (F[at(i, j, k + 1)] < 0)) quad(cellV[at(i, j, k)], cellV[at(i - 1, j, k)], cellV[at(i - 1, j - 1, k)], cellV[at(i, j - 1, k)], !s0);
  }
  // Onto the surface (one Newton step along the gradient), with normals from the gradient.
  const nrm = new Float32Array(pos.length), e = h * 0.5;
  for (let p = 0; p < pos.length; p += 3) {
    for (let it = 0; it < 2; it++) {
      const x = pos[p], y = pos[p + 1], z = pos[p + 2];
      const gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
      const gl = len3(gx, gy, gz) || 1, d = f(x, y, z);
      const step = Math.max(-h, Math.min(h, d)) / gl;
      if (it === 0) { pos[p] -= gx * step; pos[p + 1] -= gy * step; pos[p + 2] -= gz * step; }
      nrm[p] = gx / gl; nrm[p + 1] = gy / gl; nrm[p + 2] = gz / gl;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

// ---------- materials ----------
// His skin: velvet (a sheen at grazing angles), the nose glossier with pores. Colours are baked
// into the mesh; aNose says how much of the nose each point is.
function headMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const aNose = attribute('aNose', 'float');
  m.colorNode = vertexColor();
  m.roughnessNode = mix(float(0.82), float(0.4), aNose);
  m.sheenNode = vec3(0.22, 0.28, 0.15).mul(float(1).sub(aNose));
  m.sheenRoughnessNode = float(0.5);
  m.clearcoatNode = aNose.mul(0.3); m.clearcoatRoughnessNode = float(0.35);
  const pores = mx_noise_float(positionLocal.mul(420)).mul(0.6).add(mx_noise_float(positionLocal.mul(90)).mul(0.4));
  m.normalNode = bumpMap(pores.mul(aNose), 0.02);
  return m;
}

// A glassy eyeball (z out of the eye): white with a faint warm edge, an amber iris with fibres
// and a dark ring round it, a large pupil, under a wet clear coat.
function eyeMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const d = normalize(positionLocal), front = step(0, d.z);
  const rho = mix(float(1), length(d.xy), front);
  const irisR = 0.56, pupilR = 0.3;
  const ang = atan(d.y, d.x);
  const fib = sin(ang.mul(73)).mul(0.5).add(0.5).mul(0.5).add(mx_noise_float(vec3(ang.mul(9), rho.mul(14), 0)).mul(0.35).add(0.5));
  let iris = mix(vec3(0.62, 0.27, 0.05), vec3(0.24, 0.09, 0.015), smoothstep(pupilR + 0.05, irisR, rho));   // (brighter toward the pupil)
  iris = iris.mul(fib.mul(0.6).add(0.6));
  iris = mix(iris, vec3(0.05, 0.025, 0.01), smoothstep(irisR - 0.12, irisR, rho));                  // limbal ring
  const sclera = mix(vec3(0.86, 0.84, 0.78), vec3(0.7, 0.55, 0.5), smoothstep(0.45, 0.95, float(1).sub(d.z)));
  const tIris = smoothstep(irisR + 0.012, irisR - 0.012, rho), tPupil = smoothstep(pupilR + 0.015, pupilR - 0.015, rho);
  m.colorNode = mix(mix(sclera, iris, tIris), vec3(0.008, 0.006, 0.005), tPupil);
  m.roughnessNode = mix(float(0.35), float(0.55), tIris);
  m.clearcoatNode = float(1); m.clearcoatRoughnessNode = float(0.03);
  m.specularIntensityNode = float(0.5);
  return m;
}

// An ear: the game's flattened oval, with a cup pressed into its front (aCup: how deep, 0..1),
// pink skin in the cup and velvet green round the rim and on the back. Thin, so light glows
// through the pink: brighter where it is thinnest, toward the middle of the cup.
function earGeometry(green) {
  const g = new THREE.SphereGeometry(1, 48, 36); g.scale(0.088, 0.185, 0.04); g.translate(0, 0.165, 0);
  const p = g.attributes.position, n = p.count, col = new Float32Array(n * 3), cup = new Float32Array(n);
  const pink = new THREE.Color('#c48a7c'), deep = new THREE.Color('#a4645c');
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r2 = (x / 0.062) ** 2 + ((y - 0.18) / 0.142) ** 2, w = Math.max(0, 1 - r2);
    const inCup = z > 0 ? Math.min(1, w * 4) : 0;   // (a soft rim, then the cup's floor)
    if (z > 0) p.setZ(i, z - 0.05 * Math.sqrt(w) * inCup);
    const t = Math.sqrt(w), mix = (a, b, k) => a + (b - a) * k;
    const pr = mix(pink.r, deep.r, t), pg = mix(pink.g, deep.g, t), pb = mix(pink.b, deep.b, t);
    col[i * 3] = mix(green[0], pr, inCup); col[i * 3 + 1] = mix(green[1], pg, inCup); col[i * 3 + 2] = mix(green[2], pb, inCup);
    cup[i] = inCup * t;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aCup', new THREE.BufferAttribute(cup, 1));
  g.computeVertexNormals();
  return g;
}
function earMaterial() {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const cup = attribute('aCup', 'float');
  m.colorNode = vertexColor();
  m.roughnessNode = float(0.7);
  m.sheenNode = mix(vec3(0.22, 0.28, 0.15), vec3(0.4, 0.22, 0.2), cup); m.sheenRoughnessNode = float(0.45);
  m.aoNode = mix(float(1), float(0.6), cup);
  m.emissiveNode = vec3(0.1, 0.032, 0.022).mul(cup);   // (light through the thin skin)
  return m;
}

// ---------- the swap ----------
// Replace the rig's head with the sculpted one (before the studio converts his materials).
// furScale: the coat's density, as the rig was built with.
export function sculptHead(rig, { furScale = 1 } = {}) {
  const P = rig.headParts, head = rig.head;
  const gone = [P.skull, P.muzzle, ...P.nose, P.mouth, P.lip, ...P.fur];
  for (const o of gone) { o.parent?.remove(o); if (o.isInstancedMesh) o.dispose(); }

  head.updateMatrixWorld(true);
  const toHead = (o, v) => o.localToWorld(v.clone()).applyMatrix4(head.matrixWorld.clone().invert());
  const eyes = P.eyes.map((e) => ({ c: e.eye.position.toArray(), r: e.r, side: e.side }));
  const brows = P.eyes.map((e) => ({ a: toHead(e.brow, new THREE.Vector3(0, -0.06, -0.025)).toArray(), b: toHead(e.brow, new THREE.Vector3(0, 0.06, -0.025)).toArray() }));
  const F = headField(eyes, brows);

  const geo = surfaceNets(F.f, [-0.32, -0.17, -0.3], [0.32, 0.58, 0.46], 0.0055);
  // Colours and the nose's weight, per vertex.
  const pos = geo.attributes.position.array, n = pos.length / 3;
  const col = new Float32Array(n * 3), aNose = new Float32Array(n);
  const olive = (hex) => { const c = new THREE.Color(hex), l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, k = (v, w) => (l + (v - l) * 0.62) * w * 0.92; return [k(c.r, 1), k(c.g, 0.9), k(c.b, 0.62)]; };
  const green = olive('#5d9a34'), pink = new THREE.Color('#bd5a52'), ruddy = new THREE.Color('#8a3a36');
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], p = F.parts(x, y, z);
    const wn = ss(0.008, -0.002, p.dn), wm = ss(0.016, 0.005, p.dm), wl = ss(0.03, 0.012, p.dm);
    let sock = 0;
    for (const e of eyes) sock = Math.max(sock, ss(0.03, 0.004, sphere(x, y, z, e.c, e.r)));
    const under = ss(F.nose.c[1] + 0.02, F.nose.c[1] - 0.05, y);   // (ruddier underneath)
    let r = green[0], g = green[1], b = green[2];
    const k = 1 - sock * 0.35; r *= k; g *= k; b *= k;
    r += (pink.r + (ruddy.r - pink.r) * under - r) * wn; g += (pink.g + (ruddy.g - pink.g) * under - g) * wn; b += (pink.b + (ruddy.b - pink.b) * under - b) * wn;
    r *= 1 - wl * 0.3; g *= 1 - wl * 0.3; b *= 1 - wl * 0.3;   // (shadowed round the crease)
    r += (0.02 - r) * wm; g += (0.025 - g) * wm; b += (0.012 - b) * wm;
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b; aNose[i] = wn;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aNose', new THREE.BufferAttribute(aNose, 1));
  const sculpt = new THREE.Mesh(geo, headMaterial()); sculpt.name = 'sculpted-head';
  head.add(sculpt);

  // Fur: fine velvet over the face (not on the nose, in the eyes or in the frown), the coat over
  // the back of his head, and a spiky mop on top.
  const opts = { material: P.headFurMat, strand: P.strand };
  // (bare: the nose, the eyes and their sockets, the frown; by position, as the backs of the
  // nose and sockets face up and back too)
  const bare = (p) => {
    const q = F.parts(p.x, p.y, p.z);
    if (q.dn < 0.012 || q.dm < 0.024 || p.y < -0.02) return true;
    for (const e of eyes) if (sphere(p.x, p.y, p.z, e.c, e.r) < 0.02) return true;
    return false;
  };
  const onFace = (p, nn) => bare(p) || (nn.y > 0.58 && nn.z < 0.4);
  const velvet = grow(head, geo, Math.round(6000 * furScale), { ...opts, len: [0.016, 0.03], lie: 0.6, lock: 4, skip: (p, nn) => onFace(p, nn) || (nn.z < 0.05 && p.y > 0.3) });
  velvet.userData.furColor = green.map((c) => c * 1.05);
  grow(head, geo, Math.round(800 * furScale), { ...opts, len: [0.045, 0.085], lie: 0.5, skip: (p, nn) => (nn.z > 0.05 && Math.abs(nn.x) < 0.75) || p.z > 0.14 || p.y < 0.02 || nn.y < -0.3 || bare(p) });
  // ...and spikes along the front of it, up and forward off his forehead (well clear of his eyes).
  grow(head, geo, Math.round(150 * furScale), { ...opts, len: [0.09, 0.17], lie: -0.25, lock: 6, skip: (p, nn) => nn.y < 0.62 || nn.z < -0.02 || nn.z > 0.5 || p.y < 0.45 || bare(p) });
  grow(head, geo, Math.round(300 * furScale), { ...opts, len: [0.14, 0.26], lie: 0, lock: 7, skip: (p, nn) => nn.y < 0.5 || nn.z > -0.02 || p.z > 0.1 });   // (none at the front: it hung in his eyes)

  // Eyes: glassy balls in the sockets (turned with his gaze).
  const eyeMat = eyeMaterial(), brownC = new THREE.Color('#3a2c1a'), brown = [brownC.r, brownC.g, brownC.b];
  const browMat = new THREE.MeshStandardNodeMaterial({ color: brownC, roughness: 0.9 });
  for (const e of P.eyes) {
    for (const o of [e.eye, e.iris, e.pupil, e.glint]) o.visible = false;
    e.look.add(new THREE.Mesh(new THREE.SphereGeometry(e.r, 40, 28), eyeMat));
    // Thick dark brows: denser, browner tufts.
    e.brow.remove(e.browFur); e.browFur.dispose();
    e.brow.scale.set(1.15, 1.1, 1.15); e.brow.material = browMat;
    const bf = grow(e.brow, e.brow.geometry, Math.round(170 * furScale), { ...opts, len: [0.03, 0.055], lie: 0.12, lock: 5 });
    bf.userData.furColor = brown;
    // Eyes wider open than the game's (still heavy, still uneven).
    e.lid.userData.base = e.side < 0 ? 0.02 : 0.22; e.lid.rotation.x = e.lid.userData.base;
  }
  // Ears: bigger, pink inside.
  const earMat = earMaterial();
  for (const e of P.ears) { e.ear.scale.setScalar(1.25); e.ear.geometry = earGeometry(green); e.ear.material = earMat; e.inner.visible = false; }
  return sculpt;
}
