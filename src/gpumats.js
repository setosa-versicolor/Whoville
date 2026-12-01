// Node (TSL) versions of the game's custom materials, for the WebGPU renderer. They run on
// WebGPU and on its WebGL 2 fallback alike. Each is built from the original material's
// settings, so the game code is unchanged: gpu.js swaps them in after the world is built.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, texture, reference, positionWorld, normalWorld, cameraPosition, attribute,
  mix, smoothstep, floor, fract, sin, dot, abs, min, max, clamp, exp, step, length, normalize, mx_noise_float, bumpMap, materialColor,
} from 'three/tsl';
import { SNOW_UNIFORMS } from './snow/look.js';

// ---------- shared helpers ----------
export const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
export const noise2 = Fn(([p]) => mx_noise_float(vec3(p.x, p.y, 0.37)).mul(0.5).add(0.5));
const uNight = reference('value', 'float', SNOW_UNIFORMS.uNight);
const box = SNOW_UNIFORMS.uAOBox.value;   // three x0, z0, width, depth
const boxUV = (wp) => vec2(wp.x.sub(box.x).div(box.z), wp.z.sub(box.y).div(box.w));
const inBox = (uvn) => step(0, uvn.x).mul(step(uvn.x, 1)).mul(step(0, uvn.y)).mul(step(uvn.y, 1));

// Top-down maps baked by world.js: contact darkening, and the night light pools.
const snowAO = (wp) => { const u = boxUV(wp); return mix(float(1), texture(SNOW_UNIFORMS.uSnowAO.value, u).r, inBox(u)); };
export const nightLight = (wp) => { const u = boxUV(wp); return texture(SNOW_UNIFORMS.uLightMap.value, u).rgb.mul(inBox(u)).mul(uNight); };

// A glitter of ice crystals that twinkles as the view moves.
const sparkle = Fn(([wp, amount]) => {
  const cell = floor(wp.xz.mul(30));
  const h = hash2(cell);
  const vd = normalize(cameraPosition.sub(wp));
  const tw = hash2(cell.add(floor(vd.xz.mul(11).add(vd.y.mul(6)))));
  const fade = float(1).sub(smoothstep(10, 45, length(cameraPosition.sub(wp))));
  return vec3(1.0, 0.97, 0.9).mul(step(0.991, h).mul(step(0.5, tw)).mul(2.2).mul(fade).mul(amount));
});

// Boot prints: one soft hollow per cell, at a random place and angle (two staggered layers).
const prints = Fn(([p, seed]) => {
  const c = floor(p.div(0.48)), f = p.sub(c.mul(0.48));
  const o = vec2(hash2(c.add(seed)), hash2(c.add(seed).add(7.1))).mul(0.3).add(0.09).sub(f);
  const a = hash2(c.add(seed).add(9.7)).mul(6.2832), ca = a.cos(), sa = a.sin();
  const q = vec2(ca.mul(o.x).sub(sa.mul(o.y)), sa.mul(o.x).add(ca.mul(o.y))).div(vec2(0.075, 0.15));
  return float(1).sub(smoothstep(0.15, 1.25, length(q))).mul(step(0.55, hash2(c.add(seed).add(3.3))));
});
const slush = (xz, edge) => smoothstep(0.62, 0.78, noise2(xz.mul(0.45).add(3)).mul(0.65).add(noise2(xz.mul(1.7)).mul(0.35)).add(edge.mul(0.35)));

// ---------- snow ----------
// Ground, hill, drifts, roofs and streets (opts as given to applySnowLook in look.js).
export function snowNodeMaterial(src) {
  const o = src.userData.snowLook ?? {};
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  const wp = positionWorld;
  let col = materialColor.rgb;
  if (o.ao !== false) col = col.mul(mix(0.55, 1.0, snowAO(wp)));
  let wet = float(0), bare = float(0);
  const street = !!o.street, trample = street || o.trample;
  if (street) {
    // Cobbles under packed snow, showing through in two worn tracks and scuffed patches.
    const su = attribute('aStreetUV', 'vec2'), hw = float(Math.max(1, o.halfW ?? 3));
    const q0 = su.mul(vec2(1 / 0.42, 1 / 0.36)), row = floor(q0.y), q = vec2(q0.x.add(fract(row.mul(0.5))), q0.y);
    const cell = floor(q), f = fract(q), h = hash2(cell.add(row.mul(3.1)));
    const edge = min(min(f.x, f.x.oneMinus()).mul(0.42), min(f.y, f.y.oneMinus()).mul(0.36));
    let stone = mix(vec3(0.47, 0.42, 0.40), vec3(0.62, 0.56, 0.50), h).mul(noise2(wp.xz.mul(2)).mul(0.2).add(0.9));
    stone = mix(stone, vec3(0.30, 0.28, 0.28), float(1).sub(smoothstep(0.012, 0.045, edge)));
    const a = abs(su.x);
    const track = max(exp(a.sub(hw.mul(0.45)).div(0.85).pow(2).negate()), exp(a.div(0.9).pow(2).negate()).mul(0.6));
    const patches = smoothstep(0.5, 0.78, noise2(wp.xz.mul(0.35).add(11)));
    bare = clamp(track.mul(noise2(wp.xz.mul(0.9)).mul(0.35).add(0.65)).add(patches.mul(0.6)), 0, 1).mul(float(1).sub(smoothstep(hw.mul(0.8), hw, a)));
    stone = mix(stone, vec3(0.55, 0.5, 0.47), smoothstep(25, 90, length(cameraPosition.sub(wp))));
    col = mix(col.mul(0.96), stone, bare.mul(0.9));
    const edgeF = smoothstep(0.62, 0.95, a.div(hw));
    wet = slush(wp.xz, edgeF);
  }
  if (trample) {
    const pr = max(prints(wp.xz, 0), prints(wp.xz.add(0.23), 11).mul(0.8));
    col = col.mul(mix(vec3(1), vec3(0.88, 0.91, 0.97), pr.mul(0.7)));
    col = mix(col, col.mul(vec3(0.5, 0.5, 0.53)), wet);
    // Prints and lumps in the light, fading with distance.
    const near = float(1).sub(smoothstep(18, 45, length(cameraPosition.sub(wp))));
    const hgt = noise2(wp.xz.mul(2.3)).mul(0.035).sub(pr.mul(0.05)).mul(near).mul(wet.oneMinus().mul(0.7).add(0.3));
    m.normalNode = bumpMap(hgt, 2.6);
    m.roughnessNode = mix(float(src.roughness ?? 0.9), 0.18, wet);
  } else if (o.relief !== '0.0') {
    // Soft lumps on open snow (near the camera only).
    const near = float(1).sub(smoothstep(25, 70, length(cameraPosition.sub(wp))));
    m.normalNode = bumpMap(noise2(wp.xz.mul(0.45)).mul(0.12).add(noise2(wp.xz.mul(1.3)).mul(0.05)).mul(near), 1.0);
  }
  let wallMix = float(0);
  if (o.wall) {
    // Steep banks and retaining walls: rough-coursed stone with a little snow on the ledges.
    wallMix = attribute('aWall', 'float');
    const q = wp.mul(vec3(1.25, 2.6, 1.25)), row = floor(q.y), off = fract(row.mul(0.5));
    const qq = q.add(vec3(off, 0, off)), cid = floor(qq), fq = fract(qq);
    const h = hash2(cid.xz.add(cid.y.mul(7.13)));
    const mortar = clamp(step(fq.y, 0.09).add(step(0.93, max(fq.x, fq.z))), 0, 1);
    let stone = mix(vec3(0.55, 0.47, 0.44), vec3(0.66, 0.6, 0.55), h).mul(noise2(wp.xz.mul(0.7).add(wp.y)).mul(0.3).add(0.85));
    stone = mix(stone, vec3(0.36, 0.33, 0.32), mortar.mul(0.8));
    col = mix(col, mix(stone, vec3(0.95), smoothstep(0.75, 0.95, fract(q.y)).mul(0.6)), wallMix);
  }
  m.colorNode = col;
  // Sparkle (mostly where lamplight falls at night) and the pooled night light on up-facing snow.
  const nl = nightLight(wp);
  const spAmt = wallMix.oneMinus().mul(wet.oneMinus()).mul(mix(float(1), dot(nl, vec3(0.33)).mul(3).add(0.25), uNight));
  let emit = sparkle(wp, spAmt);
  if (o.lights !== false) emit = emit.add(col.mul(nl).mul(smoothstep(0.2, 0.7, normalWorld.y)).mul(1.15));
  m.emissiveNode = emit;
  return m;
}

export function copyBasics(m, src) {
  for (const k of ['color', 'roughness', 'metalness', 'vertexColors', 'side', 'transparent', 'opacity', 'depthWrite', 'depthTest',
    'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'fog', 'alphaTest', 'flatShading', 'map']) {
    if (src[k] === undefined) continue;
    if (src[k]?.isColor) m[k].copy(src[k]); else m[k] = src[k];
  }
  m.name = src.name;
}
