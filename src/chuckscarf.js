// Chuck's scarf, knitted (the design studio's realistic look; the game keeps its own for now).
//
// The game's scarf is a striped ring and two flat strips with V's drawn on. Here it is chunky
// wool: every stitch modelled as a pair of plump, twisted yarn loops (a height field that lifts
// the surface, shades the gaps between stitches and gives each loop its plies); a soft fuzz on
// it (a sheen); a ring that is a wrap of fabric rather than a smooth tube; and tails with real
// thickness, rebuilt each frame round the cloth simulation, with the fringe left as it was.
import * as THREE from 'three/webgpu';
import { uv, vec2, vec3, float, fract, floor, mod, mix, step, clamp, sqrt, sin, max, positionLocal, normalLocal, bumpMap, texture, attribute, mx_noise_float } from 'three/tsl';

const MUSTARD = new THREE.Color('#d39a2c'), PLUM = new THREE.Color('#651c44');
const W = 0.021, H = 0.016;   // a stitch (metres): across, along

// The knit's height (0 in the gaps, 1 on top of a loop) at (across, along), in metres: columns of
// V's, each V two loops leaning in, each loop of twisted plies.
function knitHeight(c, a) {
  const cell = fract(vec2(c.div(W), a.div(H)));
  const leg = (xc, lean) => {
    const dx = cell.x.sub(xc), dy = cell.y.sub(0.5);
    const cs = Math.cos(lean), sn = Math.sin(lean);
    const u = dx.mul(cs).add(dy.mul(sn)), v = dy.mul(cs).sub(dx.mul(sn));
    const lobe = clamp(float(1).sub(u.div(0.21).mul(u.div(0.21))).sub(v.div(0.52).mul(v.div(0.52))), 0, 1);
    const ply = sin(v.mul(34).add(u.mul(22))).mul(0.5).add(0.5);
    return sqrt(lobe).mul(ply.mul(0.22).add(0.78));
  };
  return max(leg(0.29, -0.45), leg(0.71, 0.45));
}

// A knitted material. coord: (across, along) in metres; stripe: a stripe's length along it.
function knitMaterial(coord, stripe, { lift = 0.0035 } = {}) {
  const m = new THREE.MeshPhysicalNodeMaterial({ side: THREE.DoubleSide });
  const h = knitHeight(coord.x, coord.y);
  const band = mod(floor(coord.y.div(stripe)), 2);
  const fleck = mx_noise_float(vec3(coord.mul(260), 0)).mul(0.08).add(1);   // (a little unevenness in the dye)
  const base = mix(vec3(MUSTARD.r, MUSTARD.g, MUSTARD.b), vec3(PLUM.r, PLUM.g, PLUM.b), band).mul(fleck);
  m.colorNode = base.mul(mix(float(0.3), float(1), h));
  m.roughnessNode = float(0.95);
  m.sheenNode = base.mul(1.4).add(0.08); m.sheenRoughnessNode = float(0.55);
  m.normalNode = bumpMap(h, 0.6);
  m.aoNode = mix(float(0.55), float(1), h);
  m.positionNode = positionLocal.add(normalLocal.mul(h.mul(lift)));
  return m;
}

// The ring round his neck: a fatter tube, rumpled as though wrapped, knitted along its length.
function ringGeometry() {
  const R = 0.17, r = 0.082, g = new THREE.TorusGeometry(R, r, 32, 120);
  const p = g.attributes.position, uvA = g.attributes.uv, v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const u = uvA.getX(i) * Math.PI * 2, w = uvA.getY(i) * Math.PI * 2;
    c.set(Math.cos(u) * R, Math.sin(u) * R, 0);
    // (a spiral roll of fabric round the tube, and the whole a little uneven)
    const k = 1 + 0.1 * Math.sin(u * 5 + w) + 0.04 * Math.sin(u * 3 + 1.3);
    v.sub(c).multiplyScalar(k).add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// A tail with thickness, round the cloth strip's simulated points: per row a rounded cross
// section (front, edge, back, edge), uv in metres (across round the section, along from the top).
class ThickTail {
  constructor(strip, material, half = 0.012, fringe = 0.1) {
    this.strip = strip; this.half = half;
    const { cols, rows } = strip;
    this.rows = Math.max(2, Math.ceil((rows - 1) * (1 - fringe)) + 1);   // rows down to the fringe
    this.endR = (rows - 1) * (1 - fringe);
    const K = 8, n = this.rows * K + 1;
    const g = new THREE.BufferGeometry(), uvs = [], idx = [];
    const width = strip.across * (cols - 1), round = half * Math.PI / 2;
    const ac = [0, width / 2, width, width + round, width + 2 * round, width * 1.5 + 2 * round, 2 * width + 2 * round, 2 * width + 3 * round];
    for (let r = 0; r < this.rows; r++) for (let k = 0; k < K; k++) uvs.push(ac[k], Math.min(r, this.endR) * strip.seg);
    uvs.push(width / 2, this.endR * strip.seg);
    for (let r = 0; r < this.rows - 1; r++) for (let k = 0; k < K; k++) {
      const a = r * K + k, b = r * K + (k + 1) % K, c = a + K, d = b + K;
      idx.push(a, c, b, b, c, d);
    }
    const cap = this.rows * K, last = (this.rows - 1) * K;
    for (let k = 0; k < K; k++) idx.push(last + k, cap, last + (k + 1) % K);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
  }
  update() {
    const { strip, half, rows } = this, P = strip.p, cols = strip.cols, R = strip.rows;
    const pos = this.mesh.geometry.attributes.position.array;
    const at = (r, c, out) => {   // (a point of the strip, between rows for a fractional r)
      const r0 = Math.min(Math.floor(r), R - 2), f = r - r0, i = (r0 * cols + c) * 3, j = i + cols * 3;
      return out.set(P[i] + (P[j] - P[i]) * f, P[i + 1] + (P[j + 1] - P[i + 1]) * f, P[i + 2] + (P[j + 2] - P[i + 2]) * f);
    };
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), up = new THREE.Vector3(), dn = new THREE.Vector3();
    const X = new THREE.Vector3(), A = new THREE.Vector3(), N = new THREE.Vector3(), q = new THREE.Vector3();
    let o = 0;
    const put = (v) => { pos[o++] = v.x; pos[o++] = v.y; pos[o++] = v.z; };
    for (let r = 0; r < rows; r++) {
      const rr = Math.min(r, this.endR);
      at(rr, 0, p0); at(rr, (cols - 1) >> 1, p1); at(rr, cols - 1, p2);
      at(Math.max(0, rr - 1), (cols - 1) >> 1, up); at(Math.min(R - 1, rr + 1), (cols - 1) >> 1, dn);
      X.subVectors(p2, p0).normalize(); A.subVectors(dn, up).normalize(); N.crossVectors(A, X).normalize();
      put(q.copy(p0).addScaledVector(N, half)); put(q.copy(p1).addScaledVector(N, half)); put(q.copy(p2).addScaledVector(N, half));
      put(q.copy(p2).addScaledVector(X, half));
      put(q.copy(p2).addScaledVector(N, -half)); put(q.copy(p1).addScaledVector(N, -half)); put(q.copy(p0).addScaledVector(N, -half));
      put(q.copy(p0).addScaledVector(X, -half));
      if (r === rows - 1) put(p1);
    }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
  }
}

// Knit his scarf. Call after the rig is built; returns { update() } to call after each wind step.
export function knitScarf(rig) {
  const { ring, knot } = rig.scarfParts;
  ring.geometry.dispose(); ring.geometry = ringGeometry();
  const ringLen = 2 * Math.PI * 0.17 * 1.09, tubeLen = 2 * Math.PI * 0.082;
  ring.material = knitMaterial(vec2(uv().y.mul(tubeLen), uv().x.mul(ringLen)), ringLen / 6);
  knot.scale.set(1.15, 1.05, 1.1);
  const kg = knot.geometry; knot.geometry = new THREE.SphereGeometry(0.07, 40, 30); kg.dispose();
  knot.material = knitMaterial(vec2(uv().x.mul(0.44), uv().y.mul(0.22)), 1);
  // Tails: thick knitted bodies, and the original strips kept for their fringe alone.
  const tailMat = knitMaterial(uv(), 0.075, { lift: 0.003 });
  const fringeTex = rig.tails[0].mesh.material.map;
  const fringe = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 1 });
  fringe.colorNode = vec3(MUSTARD.r, MUSTARD.g, MUSTARD.b).mul(0.85);
  fringe.opacityNode = texture(fringeTex, uv()).a.mul(step(uv().y, 0.1)); fringe.alphaTest = 0.5;
  const thick = rig.tails.map((t) => { t.mesh.material = fringe; const k = new ThickTail(t, tailMat); rig.clothGroup.add(k.mesh); return k; });
  return { update() { for (const k of thick) if (k.strip.ready) k.update(); } };
}
