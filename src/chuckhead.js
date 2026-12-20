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
import { withSnowCover } from './chuckreal.js';
import { ellipsoid, sphere, segment, torus, smin, smax, norm, surfaceNets, ss } from './sdf.js';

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
// coarse: a coarser mesh (phones: quicker to build and to draw).
export function sculptHead(rig, { furScale = 1, coarse = false } = {}) {
  const P = rig.headParts, head = rig.head;
  const gone = [P.skull, P.muzzle, ...P.nose, P.mouth, P.lip, ...P.fur];
  for (const o of gone) { o.parent?.remove(o); if (o.isInstancedMesh) o.dispose(); }

  head.updateMatrixWorld(true);
  const toHead = (o, v) => o.localToWorld(v.clone()).applyMatrix4(head.matrixWorld.clone().invert());
  const eyes = P.eyes.map((e) => ({ c: e.eye.position.toArray(), r: e.r, side: e.side }));
  const brows = P.eyes.map((e) => ({ a: toHead(e.brow, new THREE.Vector3(0, -0.06, -0.025)).toArray(), b: toHead(e.brow, new THREE.Vector3(0, 0.06, -0.025)).toArray() }));
  const F = headField(eyes, brows);

  const geo = surfaceNets(F.f, [-0.32, -0.17, -0.3], [0.32, 0.58, 0.46], coarse ? 0.0075 : 0.0055);
  // Colours and the nose's weight, per vertex.
  const pos = geo.attributes.position.array, n = pos.length / 3;
  const col = new Float32Array(n * 3), aNose = new Float32Array(n);
  const olive = (hex) => { const c = new THREE.Color(hex), l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, k = (v, w) => (l + (v - l) * 0.62) * w * 0.92; return [k(c.r, 1), k(c.g, 0.9), k(c.b, 0.62)]; };
  const green = olive('#5d9a34'), pink = new THREE.Color('#bd5a52'), ruddy = new THREE.Color('#8a3a36');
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
  const sculpt = new THREE.Mesh(geo, withSnowCover(headMaterial(), rig.coverU)); sculpt.name = 'sculpted-head';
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
  const earMat = withSnowCover(earMaterial(), rig.coverU);
  for (const e of P.ears) { e.ear.scale.setScalar(1.25); e.ear.geometry = earGeometry(green); e.ear.material = earMat; e.inner.visible = false; }
  return sculpt;
}
