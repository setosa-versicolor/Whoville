// The snow caked on Chuck after a fall (character.js setCover): where it lies, and its clods.
//
// One field says where snow holds on longest, in blots of 3 to 10 cm. His skin and his fur both
// follow it, so a patch crosses from one to the other. It's a few warped sines: the same sum
// here (for each strand of fur), in GLSL (the WebGL fallback) and in TSL (gpumats.js).
import * as THREE from 'three';

const S = Math.sin, ss = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
// 0 where snow is last to go, 1 where it goes first (p in the body part's own space, metres).
export function snowPatch(x, y, z) {
  const a = S(x * 29 + 1.9 * S(y * 19 + z * 13)), b = S(y * 32 + 2 + 1.7 * S(z * 21 + x * 15)), c = S(z * 30 + 4 + 1.8 * S(x * 20 + y * 12));
  return ss(0.08, 0.92, 0.5 + (a + b + c) / 6);
}
export const SNOW_PATCH_GLSL = `float snowPatch(vec3 p) {
  float a = sin(p.x * 29.0 + 1.9 * sin(p.y * 19.0 + p.z * 13.0)), b = sin(p.y * 32.0 + 2.0 + 1.7 * sin(p.z * 21.0 + p.x * 15.0)), c = sin(p.z * 30.0 + 4.0 + 1.8 * sin(p.x * 20.0 + p.y * 12.0));
  return smoothstep(0.08, 0.92, 0.5 + (a + b + c) / 6.0);
}
`;

// A clod of snow: a crumbly, lopsided lump about r across, no two alike (seed).
export function clodGeometry(r, [sx, sy, sz], seed, rings = 14) {
  const seg = rings + 6, pos = [0, 1, 0], idx = [];
  for (let i = 1; i < rings; i++) for (let k = 0; k < seg; k++) {
    const t = (i / rings) * Math.PI, a = (k / seg) * Math.PI * 2;
    pos.push(S(t) * Math.cos(a), Math.cos(t), S(t) * S(a));
  }
  pos.push(0, -1, 0);
  const last = pos.length / 3 - 1, at = (i, k) => 1 + (i - 1) * seg + (k % seg);
  for (let k = 0; k < seg; k++) {
    idx.push(0, at(1, k + 1), at(1, k), last, at(rings - 1, k), at(rings - 1, k + 1));
    for (let i = 1; i < rings - 1; i++) idx.push(at(i, k), at(i, k + 1), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1), at(i + 1, k));
  }
  const lump = (x, y, z, f, s) => S(x * f + s + 1.6 * S(y * f * 0.8 + s * 2)) * S(y * f + s * 3 + 1.5 * S(z * f * 0.9)) + S(z * f + s * 5 + 1.4 * S(x * f * 0.7 + s));
  for (let i = 0; i <= last; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const k = r * (0.92 + 0.13 * lump(x, y, z, 2.1, seed) + 0.075 * lump(x, y, z, 5.3, seed + 1) + 0.03 * lump(x, y, z, 11, seed + 2));
    pos[i * 3] = x * k * sx; pos[i * 3 + 1] = y * k * sy; pos[i * 3 + 2] = z * k * sz;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((last + 1) * 2), 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
