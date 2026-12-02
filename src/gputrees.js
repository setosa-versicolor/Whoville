// Pine trees for the WebGPU renderer. The forest's trees are stacked cones (a white snow cone
// over a green branch cone per tier, and a trunk), told apart here by their colour:
//   snow     soft and glittering, its rim broken into ragged scallops that hang over the
//            branches (the green shows through underneath), so no tier is a perfect cone;
//   branches needle strands sweeping down and out, darker deep in, with clumps of snow resting
//            on the upward-facing parts;
//   trunk    furrowed bark.
import * as THREE from 'three/webgpu';
import { Fn, If, Discard, vec2, vec3, float, uv, vertexColor, normalWorld, positionWorld, mix, smoothstep, step, dot, abs, fract, floor, bumpMap, mx_noise_float } from 'three/tsl';
import { copyBasics, sparkle, hash2 } from './gpumats.js';

const n2 = (p) => mx_noise_float(vec3(p, 0.5)).mul(0.5).add(0.5);

export function treeNodeMaterial(src) {
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  m.vertexColors = false;
  const c = vertexColor().rgb, t = uv();
  const lum = dot(c, vec3(0.299, 0.587, 0.114));
  const isSnow = smoothstep(0.7, 0.8, lum), isTrunk = step(c.g, 0.3).mul(step(c.b, c.g)).mul(step(lum, 0.3)).mul(step(0.15, c.r.sub(c.b)));
  const isGreen = float(1).sub(isSnow).sub(isTrunk).max(0);
  // Around the cone (uv.x) and down from its tip to the rim (uv.y: 1 at the top, 0 at the rim).
  const around = t.x, down = t.y;
  const instSeed = fract(positionWorld.x.mul(0.013).add(positionWorld.z.mul(0.017)));
  const scallop = n2(vec2(around.mul(18), instSeed.mul(40))).mul(0.6).add(n2(vec2(around.mul(47), 3)).mul(0.4));
  // Needles and strands in world units, so a 2 m fir and the 30 m Town Square tree match.
  const pw = positionWorld, n3 = (v) => mx_noise_float(v).mul(0.5).add(0.5);
  const needles = n3(vec3(pw.x.mul(16), pw.y.mul(4), pw.z.mul(16)));
  const strands = n3(vec3(pw.x.mul(4.5), pw.y.mul(1.2).add(instSeed.mul(9)), pw.z.mul(4.5)));
  const up = smoothstep(0.1, 0.6, normalWorld.y);
  const clump = smoothstep(0.62, 0.74, n3(pw.mul(vec3(2.6, 1.4, 2.6)))).mul(up);
  const bark = n2(vec2(around.mul(26), down.mul(2.5)));
  m.colorNode = Fn(() => {
    // Ragged snow edge: cut away the rim of each snow cone in hanging scallops.
    If(isSnow.greaterThan(0.5).and(down.lessThan(scallop.mul(0.22).add(0.02))), () => { Discard(); });
    const snowC = vec3(0.95, 0.97, 1.0).mul(n2(positionWorld.xz.mul(2.1)).mul(0.08).add(0.93));
    const greenC = c.mul(needles.mul(0.45).add(0.6)).mul(strands.mul(0.35).add(0.75)).mul(mix(0.55, 1.05, down.oneMinus().mul(0.5).add(up.mul(0.5))));
    const trunkC = c.mul(bark.mul(0.5).add(0.6));
    let col = snowC.mul(isSnow).add(mix(greenC, vec3(0.92, 0.95, 1.0), clump.mul(0.85)).mul(isGreen)).add(trunkC.mul(isTrunk));
    return col;
  })();
  const h = needles.mul(0.5).add(strands.mul(0.5)).mul(isGreen).mul(float(1).sub(clump)).add(bark.mul(isTrunk)).add(clump.mul(0.6).mul(isGreen)).add(n2(positionWorld.xz.mul(6)).mul(0.25).mul(isSnow));
  m.normalNode = bumpMap(h.mul(0.6), 1.0);
  m.roughnessNode = mix(float(0.85), float(0.95), isGreen);
  m.emissiveNode = sparkle(positionWorld, isSnow.add(clump.mul(isGreen)).mul(0.6));
  return m;
}
