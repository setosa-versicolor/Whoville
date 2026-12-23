// Node (TSL) versions of the game's custom materials, for the WebGPU renderer. They run on
// WebGPU and on its WebGL 2 fallback alike. Each is built from the original material's
// settings, so the game code is unchanged: gpu.js swaps them in after the world is built.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, texture, reference, positionWorld, normalWorld, cameraPosition, attribute,
  mix, smoothstep, floor, fract, sin, dot, abs, min, max, clamp, exp, step, length, normalize, mx_noise_float, bumpMap, materialColor,
} from 'three/tsl';
import { SNOW_UNIFORMS } from './snow/look.js';
import { uv as uvT, normalMap as normalMapT, positionView, normalView, normalWorldGeometry, faceDirection, sign } from 'three/tsl';
import { snowPatch } from './snowcoat.js';

// ---------- shared helpers ----------
export const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
export const noise2 = Fn(([p]) => mx_noise_float(vec3(p.x, p.y, 0.37)).mul(0.5).add(0.5));
const uNight = reference('value', 'float', SNOW_UNIFORMS.uNight);
const box = SNOW_UNIFORMS.uAOBox.value;   // three x0, z0, width, depth
const boxUV = (wp) => vec2(wp.x.sub(box.x).div(box.z), wp.z.sub(box.y).div(box.w));
const inBox = (uvn) => step(0, uvn.x).mul(step(uvn.x, 1)).mul(step(0, uvn.y)).mul(step(uvn.y, 1));

// Top-down maps baked by world.js: contact darkening, and the night light pools.
export const snowAO = (wp) => { const u = boxUV(wp); return mix(float(1), texture(SNOW_UNIFORMS.uSnowAO.value, u).r, inBox(u)); };
// Plus, once gpuglass.js has set it up, the light pooling below each lit window.
let windowLight = null;
export const setWindowLight = (f) => { windowLight = f; };
export const nightLight = (wp) => {
  const u = boxUV(wp), base = texture(SNOW_UNIFORMS.uLightMap.value, u).rgb.mul(inBox(u)).mul(uNight);
  return windowLight ? base.add(windowLight(wp)) : base;
};

// A glitter of ice crystals that twinkles as the view moves.
export const sparkle = Fn(([wp, amount]) => {
  const cell = floor(wp.xz.mul(30));
  const h = hash2(cell);
  const vd = normalize(cameraPosition.sub(wp));
  const tw = hash2(cell.add(floor(vd.xz.mul(11).add(vd.y.mul(6)))));
  const fade = float(1).sub(smoothstep(10, 45, length(cameraPosition.sub(wp))));
  return vec3(1.0, 0.97, 0.9).mul(step(0.991, h).mul(step(0.5, tw)).mul(2.2).mul(fade).mul(amount));
});

// Boot prints: one soft hollow per cell, at a random place and angle (two staggered layers).
export const prints = Fn(([p, seed]) => {
  const c = floor(p.div(0.48)), f = p.sub(c.mul(0.48));
  const o = vec2(hash2(c.add(seed)), hash2(c.add(seed).add(7.1))).mul(0.3).add(0.09).sub(f);
  const a = hash2(c.add(seed).add(9.7)).mul(6.2832), ca = a.cos(), sa = a.sin();
  const q = vec2(ca.mul(o.x).sub(sa.mul(o.y)), sa.mul(o.x).add(ca.mul(o.y))).div(vec2(0.075, 0.15));
  return float(1).sub(smoothstep(0.15, 1.25, length(q))).mul(step(0.55, hash2(c.add(seed).add(3.3))));
});
export const slush = (xz, edge) => smoothstep(0.62, 0.78, noise2(xz.mul(0.45).add(3)).mul(0.65).add(noise2(xz.mul(1.7)).mul(0.35)).add(edge.mul(0.35)));

// ---------- snow ----------
// Ground, hill, drifts, roofs and streets (opts as given to applySnowLook in look.js).
export function snowNodeMaterial(src, extra = {}) {
  const o = { ...(src.userData.snowLook ?? {}), ...extra };
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  const wp = positionWorld;
  let col = materialColor.rgb;
  if (o.ao !== false) col = col.mul(mix(0.55, 1.0, snowAO(wp)));
  let wet = float(0), bare = float(0);
  const street = !!o.street, trample = street || !!o.trample;
  const tw = o.trampleW ?? float(1);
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
    if (!street) wet = slush(wp.xz, float(0)).mul(tw);
    const pr = max(prints(wp.xz, 0), prints(wp.xz.add(0.23), 11).mul(0.8)).mul(tw);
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
    if (o.cliffs) {
      // A crisp, ragged line between stone and snow: faded in across a face, the stone looked like snow
      // turning transparent. A face that's plainly level or plainly a wall is all one or the other.
      const fc = normalize(cross(dFdx(wp), dFdy(wp))), fy = abs(fc.y), steep = float(1).sub(fy.mul(fy)).max(0).sqrt().div(fy.max(0.01));
      const amount = mix(wallMix.mul(smoothstep(0.5, 0.7, steep)), float(1), smoothstep(2.0, 2.4, steep));
      const ragged = noise2(wp.xz.mul(1.3).add(wp.y.mul(0.9))).mul(0.4).add(0.3);
      wallMix = smoothstep(-0.05, 0.05, amount.sub(ragged));
      // Level ground right beside a wall is lit as level ground (its corners' normals lean out over the
      // drop, which drew a dark seam along the top of every wall).
      const up = fc.mul(fc.y.sign()), lean = smoothstep(0.93, 0.8, dot(normalize(normalWorld), up)).mul(smoothstep(0.8, 0.9, fy));
      m.normalNode = normalize(mix(m.normalNode, cameraViewMatrix.transformDirection(up), lean));
    }
    const q = wp.mul(vec3(1.25, 2.6, 1.25)), row = floor(q.y), off = fract(row.mul(0.5));
    const qq = q.add(vec3(off, 0, off)), cid = floor(qq), fq = fract(qq);
    const h = hash2(cid.xz.add(cid.y.mul(7.13)));
    const mortar = clamp(step(fq.y, 0.09).add(step(0.93, max(fq.x, fq.z))), 0, 1);
    let stone = mix(vec3(0.55, 0.47, 0.44), vec3(0.66, 0.6, 0.55), h).mul(noise2(wp.xz.mul(0.7).add(wp.y)).mul(0.3).add(0.85));
    stone = mix(stone, vec3(0.36, 0.33, 0.32), mortar.mul(0.8));
    col = mix(col, mix(stone, vec3(0.95), smoothstep(0.75, 0.95, fract(q.y)).mul(0.6)), wallMix);
  }
  if (o.roof && src.__instanced) {
    // Roofs: where the snow has slid or melted off a pitched face, shingles show through: rows of
    // staggered tabs (slate, barn red or moss green, by house), dark in the gaps.
    const nw = normalize(normalWorld), pg = positionGeometry;
    const pitched = smoothstep(0.35, 0.5, nw.y).mul(float(1).sub(smoothstep(0.82, 0.93, nw.y))).mul(smoothstep(2.2, 3.0, pg.y));
    const tang = normalize(cross(vec3(0, 1, 0), nw).add(vec3(1e-4, 0, 0)));
    const u = dot(wp, tang), v = wp.y;
    const seed = hash2(floor(wp.xz.div(12)));
    const melt = smoothstep(0.6, 0.66, noise2(vec2(u.mul(0.22), v.mul(0.5)).add(seed.mul(50))).add(noise2(vec2(u.mul(1.4), v.mul(2))).mul(0.06)));
    const bareR = melt.mul(pitched);
    const row = floor(v.div(0.2)), f = fract(v.div(0.2)), tab = fract(u.div(0.28).add(mod(row, 2).mul(0.5)));
    const tabId = hash2(vec2(floor(u.div(0.28).add(mod(row, 2).mul(0.5))), row));
    const base = mix(mix(vec3(0.24, 0.26, 0.3), vec3(0.42, 0.14, 0.11), step(0.4, seed)), vec3(0.2, 0.3, 0.2), step(0.78, seed));
    const gaps = smoothstep(0.0, 0.1, f).mul(smoothstep(0.0, 0.05, tab).mul(smoothstep(1.0, 0.95, tab)).mul(0.6).add(0.4));
    const shingle = base.mul(tabId.mul(0.35).add(0.75)).mul(mix(0.45, 1.0, gaps)).mul(mix(1.15, 0.85, f));
    const rim = smoothstep(0.54, 0.6, noise2(vec2(u.mul(0.22), v.mul(0.5)).add(seed.mul(50)))).sub(melt).max(0).mul(pitched);
    col = mix(col.mul(float(1).sub(rim.mul(0.15))), shingle, bareR);
  }
  if (o.colorHook) col = o.colorHook(col);
  m.colorNode = col;
  // Sparkle (mostly where lamplight falls at night) and the pooled night light on up-facing snow.
  const nl = nightLight(wp);
  const spAmt = wallMix.oneMinus().mul(wet.oneMinus()).mul(mix(float(1), dot(nl, vec3(0.33)).mul(3).add(0.25), uNight));
  let emit = sparkle(wp, spAmt.mul(o.sparkleW ?? float(1)));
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

// ---------- building walls ----------
// The nine wall surfaces of buildmat.js, painted from the building's own coordinates, with the
// same relief bent into the lighting. A surface id rides on each vertex (aSurf); the stone band
// at a wall's foot has its own flag (aBand); aAlong is the distance round a lofted wall.
import { BUILDING_U } from './buildmat.js';
import { positionGeometry, normalGeometry, vertexColor, If, varying, uniform, time, mod, pow, modelWorldMatrix, instanceIndex, vec4 } from 'three/tsl';

const brickAt = (q, c) => {
  const by = 0.13, bx = 0.34;
  const row = floor(q.y.div(by));
  const g = vec2(q.x.div(bx).add(mod(row, 2).mul(0.5)), q.y.div(by)), f = fract(g), h = hash2(floor(g));
  const m = float(1).sub(smoothstep(0.03, 0.09, min(min(f.x, f.x.oneMinus()).mul(bx / by), min(f.y, f.y.oneMinus()))));
  let brick = c.mul(h.mul(0.32).add(0.8)).mul(noise2(q.mul(9)).mul(0.12).add(0.93));
  brick = mix(brick, brick.mul(vec3(0.72, 0.7, 0.72)), step(0.93, h));
  return vec4(mix(brick, vec3(0.78, 0.75, 0.70), m.mul(0.9)), m.oneMinus().mul(0.014).add(h.mul(0.003)));
};

const wallPattern = Fn(([s, p, n, c, arc]) => {
  const along = arc.greaterThanEqual(0).select(arc, abs(n.x).greaterThan(abs(n.z)).select(p.z.mul(n.x.sign()), p.x.negate().mul(n.z.sign())));
  const q = vec2(along, p.y);
  const grain = noise2(vec2(q.x.mul(0.7), q.y.mul(22)));
  const out = vec4(c.mul(noise2(p.xz.mul(3).add(p.y)).mul(0.06).add(0.96)), 0).toVar();
  If(s.equal(1), () => {                                       // painted clapboard
    const f = fract(q.y.div(0.21));
    const lap = mix(0.74, 1.0, smoothstep(0, 0.22, f)).mul(float(1).sub(smoothstep(0.85, 1, f).mul(0.06)));
    out.assign(vec4(c.mul(lap).mul(grain.mul(0.05).add(0.97)), f.oneMinus().mul(0.022).mul(smoothstep(0, 0.05, f))));
  }).ElseIf(s.equal(2), () => {                                // board and batten
    const f = fract(q.x.div(0.42)), bat = smoothstep(0.8, 0.84, f).mul(float(1).sub(smoothstep(0.96, 0.99, f)));
    out.assign(vec4(c.mul(bat.mul(0.1).add(0.93)).mul(grain.mul(0.05).add(0.97)), bat.mul(0.03)));
  }).ElseIf(s.equal(3), () => {                                // natural wood planks
    const row = floor(q.y.div(0.19)), f = fract(q.y.div(0.19));
    const h = hash2(vec2(row, floor(q.x.div(2.3).add(hash2(vec2(row, 3))))));
    const seam = smoothstep(0, 0.07, f).mul(smoothstep(1, 0.93, f));
    const w = c.mul(h.mul(0.3).add(0.82)).mul(noise2(vec2(q.x.mul(1.2), q.y.mul(40))).mul(0.2).add(0.85));
    out.assign(vec4(w.mul(mix(0.6, 1.0, seam)), seam.mul(0.01).add(h.mul(0.002))));
  }).ElseIf(s.equal(4), () => {                                // logs
    const f = fract(q.y.div(0.34)), rnd = sin(f.mul(3.14159));
    const h = hash2(vec2(floor(q.y.div(0.34)), 1));
    out.assign(vec4(c.mul(pow(rnd, 0.6).mul(0.5).add(0.55)).mul(h.mul(0.2).add(0.88)).mul(grain.mul(0.12).add(0.9)), pow(rnd, 0.5).mul(0.07)));
  }).ElseIf(s.equal(5), () => {                                // brick
    out.assign(brickAt(q, c));
  }).ElseIf(s.equal(6), () => {                                // stucco, chipped (when pale) to show brick
    const st = c.mul(noise2(q.mul(18)).mul(0.06).add(noise2(q.mul(2.3)).mul(0.07)).add(0.92));
    const chip = smoothstep(0.86, 0.9, noise2(q.mul(0.9).add(4))).mul(smoothstep(0.6, 0.65, noise2(q.mul(3.1)))).mul(smoothstep(0.55, 0.75, dot(c, vec3(0.299, 0.587, 0.114))));
    out.assign(vec4(mix(st, brickAt(q, vec3(0.66, 0.33, 0.25)).rgb, chip), noise2(q.mul(14)).mul(0.004).add(noise2(q.mul(3)).mul(0.006))));
  }).ElseIf(s.equal(7), () => {                                // fish-scale shingles
    const row = floor(q.y.div(0.24));
    const g = vec2(q.x.div(0.3).add(mod(row, 2).mul(0.5)), q.y.div(0.24));
    const f = fract(g).sub(vec2(0.5, 0)), d = length(vec2(f.x.mul(1.25), f.y)), h = hash2(floor(g));
    const edgeS = smoothstep(0.42, 0.5, d).mul(float(1).sub(smoothstep(0.5, 0.6, d)));
    out.assign(vec4(c.mul(h.mul(0.22).add(0.86)).mul(float(1).sub(edgeS.mul(0.35))).mul(mix(0.82, 1.0, f.y)), f.y.mul(0.014).mul(float(1).sub(smoothstep(0.45, 0.55, d)))));
  }).ElseIf(s.equal(8), () => {                                // rough coursed stone
    const row = floor(q.y.div(0.42)), len = hash2(vec2(row, 7)).mul(0.4).add(0.55);
    const g = vec2(q.x.div(len).add(hash2(vec2(row, 2))), q.y.div(0.42)), f = fract(g), h = hash2(floor(g).add(row.mul(3.7)));
    const m = float(1).sub(smoothstep(0.04, 0.12, min(min(f.x, f.x.oneMinus()).mul(len).div(0.42), min(f.y, f.y.oneMinus()))));
    const st = c.mul(h.mul(0.34).add(0.78)).mul(noise2(q.mul(5)).mul(0.18).add(0.9));
    out.assign(vec4(mix(st, c.mul(0.5), m), m.oneMinus().mul(noise2(q.mul(4).add(h.mul(9))).mul(0.012).add(0.03))));
  }).ElseIf(s.equal(9), () => {                                // half-timbered
    const infill = c.mul(noise2(q.mul(16)).mul(0.05).add(0.95));
    const oak = vec3(0.27, 0.17, 0.11).mul(grain.mul(0.25).add(0.85));
    const storey = fract(q.y.div(2.6)), bayF = fract(q.x.div(1.4)), bayI = floor(q.x.div(1.4));
    const beam = step(storey, 0.06).add(step(0.95, storey));
    const post = step(abs(bayF.sub(0.5)), 0.05);
    const kx = mod(bayI, 2).lessThan(1).select(bayF, bayF.oneMinus());
    const knee = step(abs(storey.sub(kx.mul(0.75).add(0.06))), 0.035).mul(step(kx, 0.46)).mul(step(0.5, hash2(vec2(bayI, floor(q.y.div(2.6))))));
    const wood = clamp(beam.add(post).add(knee), 0, 1);
    out.assign(vec4(mix(infill, oak, wood), wood.mul(0.035).add(wood.oneMinus().mul(noise2(q.mul(14)).mul(0.004)))));
  });
  return out;
});

export function wallNodeMaterial(src) {
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  m.vertexColors = false;   // the paint is read below (left on, it would be applied twice)
  const band = attribute('aBand', 'float').greaterThan(0.5);
  const s = band.select(float(8), floor(attribute('aSurf', 'float').add(0.5)));
  const base = band.select(vec3(0.55, 0.55, 0.58), vertexColor().rgb);
  const wp = wallPattern(s, positionGeometry, normalize(normalGeometry), base, attribute('aAlong', 'float'));
  m.colorNode = wp.rgb;
  if (BUILDING_U.relief) {
    const rf = float(1).sub(smoothstep(14, 38, length(cameraPosition.sub(positionWorld))));
    m.normalNode = bumpMap(wp.a.mul(2.2).mul(rf), 1.0);
  }
  // At night, lift each building by its own colour (a red house stays red).
  m.emissiveNode = wp.rgb.mul(reference('value', 'float', BUILDING_U.nightLift));
  return m;
}

// ---------- glass windows ----------
// Glass by day; at night only some rooms lit, each on its own schedule, some with a fire.
export function glassNodeMaterial(src) {
  const m = new THREE.MeshBasicNodeMaterial();
  copyBasics(m, src);
  const uT = reference('value', 'float', BUILDING_U.uTime), uN = reference('value', 'float', BUILDING_U.uNight);
  const vWin = varying(attribute('aWin', 'float')).setInterpolation('flat');
  const uvW = attribute('aWinUV', 'vec2');
  // One seed per building (roughly): from a coarse grid cell of where it stands, passed flat so a
  // pane never splits. Merged one-off buildings: always someone home.
  const cellSeed = varying(hash2(floor(positionWorld.xz.div(12)))).setInterpolation('flat');
  const bldg = src.__instanced ? cellSeed : float(0.5);
  const camDist = length(cameraPosition.sub(positionWorld));
  const warm = vertexColor().rgb;
  const night = uN.greaterThan(0.5);
  const sky = night.select(mix(vec3(0.02, 0.03, 0.07), vec3(0.10, 0.14, 0.26), uvW.y), mix(vec3(0.16, 0.22, 0.32), vec3(0.62, 0.74, 0.88), uvW.y));
  const sheen = smoothstep(0.08, 0, abs(fract(uvW.x.mul(0.8).add(uvW.y.mul(0.55))).sub(0.35))).mul(night.select(0.12, 0.28));
  const glass = sky.add(sheen);
  const seed = fract(vWin.mul(7.31).add(bldg.mul(3.17)));
  const shop = step(9.5, vWin);
  const home = shop.greaterThan(0.5).select(float(1), step(0.22, fract(bldg.mul(13.7))));
  const period = fract(seed.mul(3.3)).mul(55).add(35);
  const tt = uT.add(seed.mul(211)).div(period), ep = floor(tt);
  const onNow = step(0.42, hash2(vec2(seed, ep))), onPrev = step(0.42, hash2(vec2(seed, ep.sub(1))));
  const on = max(mix(onPrev, onNow, smoothstep(0, float(2).div(period), fract(tt))), shop.mul(0.9)).mul(home);
  const fire = step(0.8, fract(seed.mul(5.7)));
  const flick = float(1).sub(fire.mul(0.18).mul(sin(uT.mul(9).add(seed.mul(40))).mul(sin(uT.mul(4.3).add(seed.mul(13)))).mul(0.5).add(0.5)));
  const curtain = clamp(smoothstep(0.24, 0.12, uvW.x).add(smoothstep(0.76, 0.88, uvW.x)), 0, 1);
  let room = warm.mul(mix(vec3(0.95, 0.6, 0.3), vec3(1.0, 0.88, 0.7), clamp(uvW.y, 0, 1))).mul(flick);
  room = mix(room, warm.mul(vec3(0.8, 0.38, 0.28)).mul(0.75), curtain.mul(0.7));
  const boost = mix(float(1.35), mix(float(3.4), float(2.45), shop), smoothstep(5, 16, camDist));
  let col = mix(glass, room.mul(boost), on.mul(uN));
  const bars = max(step(abs(uvW.x.sub(0.5)), 0.028), step(abs(uvW.y.sub(0.52)), 0.022));
  col = mix(col, vec3(0.93, 0.9, 0.84).mul(night.select(on.mul(0.5).add(0.18), float(1))), bars);
  // Bulbs, lanterns and signs (aWin < 0): their own colour, shining at night.
  const glowOnly = warm.mul(uN.mul(2.6).mul(smoothstep(5, 16, camDist)).add(1));
  m.colorNode = vWin.greaterThanEqual(0).select(col, glowOnly);
  return m;
}

// ---------- the deformable snow layer round Chuck ----------
import { positionLocal, textureLevel, transformNormalToView, Discard, dFdx, dFdy, cross } from 'three/tsl';
export function snowLayerNodeMaterial(layer) {
  const src = new THREE.MeshStandardMaterial({ color: '#f7faff', roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const U = layer.uniforms, tex = layer.trail.texture, size = U.uTrailSize.value, res = U.uTrailRes.value;
  const center = uniform(U.uCenter.value), fadeR = U.uFadeR.value;
  const depthA = attribute('aDepth', 'float');
  // The trail map is written with y up and read top-down on WebGPU: flip v.
  const tuv = (xz) => vec2(xz.x.div(size), float(1).sub(xz.y.div(size)));
  const trailAt = (xz) => textureLevel(tex, tuv(xz), 0);
  const p = positionLocal.xz;
  const fade = float(1).sub(smoothstep(fadeR * 0.7, fadeR, length(p.sub(center))));
  const snowH = (xz) => { const t = trailAt(xz); return fade.mul(depthA.mul(float(1).sub(clamp(t.r, 0, 1).mul(0.85))).add(clamp(t.g, 0, 1.5).mul(0.22))); };
  const e = size / res * 1.5;
  const hL = snowH(p.sub(vec2(e, 0))), hR = snowH(p.add(vec2(e, 0))), hD = snowH(p.sub(vec2(0, e))), hU = snowH(p.add(vec2(0, e)));
  const objN = normalize(vec3(hL.sub(hR), 2 * e, hD.sub(hU)));
  const tr = trailAt(p);
  const vPress = varying(tr.r.mul(fade)), vRim = varying(tr.g.mul(fade)), vDepth = varying(depthA);
  const pr = clamp(vPress, 0, 1);
  const m = snowNodeMaterial(src, {
    trample: true, trampleW: smoothstep(0.2, 0.11, vDepth), sparkleW: pr.oneMinus(),
    colorHook: (c) => {
      let col = c.mul(mix(vec3(1), vec3(0.88, 0.88, 0.93), float(1).sub(smoothstep(0.08, 0.25, vDepth))));
      col = mix(col, vec3(0.62, 0.72, 0.9), pr.mul(0.7)).mul(float(1).sub(pr.mul(0.18)));
      return col.mul(clamp(vRim, 0, 1).mul(0.06).add(1));
    },
  });
  m.positionNode = positionLocal.add(vec3(0, snowH(p), 0));
  m.normalNode = transformNormalToView(varying(objN));
  // Where the blanket would stretch down a wall, there is no snow. (Judged on the snow before
  // anything pressed into it, so the sides of deep prints stay solid instead of opening up.)
  const vBase = varying(positionLocal.y.add(fade.mul(depthA)));
  const base = m.colorNode;
  m.colorNode = Fn(() => {
    const bp = vec3(positionWorld.x, vBase, positionWorld.z);
    const fN = normalize(cross(dFdx(bp), dFdy(bp)));
    If(abs(fN.y).lessThan(0.4), () => { Discard(); });
    return base;
  })();
  m.__setCenter = (v) => center.value.copy(v);
  return m;
}

// ---------- Chuck's fur and his snow coat ----------
// Strands sway downwind, flutter in gusts and catch snow on their tips (as in character.js).
// Per-strand values the GLSL took from instanceMatrix are precomputed into instanced attributes.
import { cameraProjectionMatrix, cameraViewMatrix, cos, uniformArray, Loop, int } from 'three/tsl';
export function prepFurMesh(mesh) {
  if (!mesh.isInstancedMesh || mesh.geometry.attributes.aLen) return;
  mesh.geometry = mesh.geometry.clone();
  const n = mesh.count, len = new Float32Array(n), up = new Float32Array(n), patch = new Float32Array(n);
  const m4 = new THREE.Matrix4(), e = m4.elements, h = (x, y, z) => { const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < n; i++) {
    mesh.getMatrixAt(i, m4);
    const l = Math.hypot(e[4], e[5], e[6]); len[i] = l; up[i] = e[5] / (l || 1);
    patch[i] = snowPatch(e[12], e[13], e[14]) * 0.85 + h(e[12] * 10, e[13] * 10, e[14] * 10) * 0.15;   // (the skin's patches; each strand a little off)
  }
  mesh.geometry.setAttribute('aLen', new THREE.InstancedBufferAttribute(len, 1));
  mesh.geometry.setAttribute('aUp', new THREE.InstancedBufferAttribute(up, 1));
  mesh.geometry.setAttribute('aPatch', new THREE.InstancedBufferAttribute(patch, 1));
  packFur(mesh.geometry);
}
// WebGPU on phones allows only 8 vertex buffers per draw, and fur reads up to 11 attributes (the
// draw is refused over 8, and the fur not drawn). So the per-vertex attributes share one buffer,
// and the per-strand ones (length, upness, patch) another: 4 buffers with the instance matrix and
// colour.
function packFur(g) {
  const pack = (names, instanced) => {
    const list = names.map((n) => [n, g.attributes[n]]).filter(([, a]) => a && !a.isInterleavedBufferAttribute);
    if (list.length < 2) return;
    const count = list[0][1].count, stride = list.reduce((s, [, a]) => s + a.itemSize, 0), data = new Float32Array(count * stride);
    let off = 0;
    for (const [, a] of list) { for (let i = 0; i < count; i++) for (let k = 0; k < a.itemSize; k++) data[i * stride + off + k] = a.getComponent(i, k); off += a.itemSize; }
    const ib = instanced ? new THREE.InstancedInterleavedBuffer(data, stride, 1) : new THREE.InterleavedBuffer(data, stride);
    off = 0;
    for (const [n, a] of list) { g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, a.itemSize, off)); off += a.itemSize; }
  };
  pack(['position', 'normal', 'uv', 'color', 'aT', 'tangent'], false);
  pack(['aLen', 'aUp', 'aPatch'], true);
}
// lamps: the uniforms holding the lamps nearest the camera (uLamps, uLampCount), for backlight.
export function furNodeMaterial(src, { lamps = null } = {}) {
  const U = src.userData.fur, m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  const uWind = reference('value', 'vec3', U.uWind), uTime = reference('value', 'float', U.uTime), uGust = reference('value', 'float', U.uGust);
  const uSnow = reference('value', 'float', U.uSnow), uCover = reference('value', 'float', U.uCover);
  const aT = attribute('aT', 'float'), hairLen = attribute('aLen', 'float'), upness = attribute('aUp', 'float'), patchK = attribute('aPatch', 'float');
  const wp = positionWorld, tip = aT.mul(aT);
  const ph = dot(wp, vec3(13.1, 7.7, 5.3));
  const ws = length(uWind), wd = uWind.div(max(ws, 0.01)).mul(step(0.01, ws)), strength = min(ws.div(12), 1);
  let sway = wd.mul(strength).mul(0.55).mul(sin(uTime.mul(uGust.mul(5).add(6)).add(ph)).mul(0.25).add(0.75));
  sway = sway.add(vec3(sin(uTime.mul(2.1).add(ph)), 0, cos(uTime.mul(1.7).add(ph.mul(1.3)))).mul(0.06)).sub(vec3(0, strength.mul(0.12), 0));
  // Inertia: strands lag behind the body's accelerations (character.js secondary()).
  // (?inertia=0 turns this off, for tracking down device-specific problems.)
  if (U.uInertia && new URLSearchParams(location.search).get('inertia') !== '0') sway = sway.add(reference('value', 'vec3', U.uInertia));
  m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(wp.add(sway.mul(tip).mul(hairLen)), 1)));
  let snowy = uSnow.mul(smoothstep(-0.2, 0.7, upness)).mul(smoothstep(0.35, 0.9, aT));
  // (none at all with no cover: the patches under 0.35 started part-frosted)
  const frost = smoothstep(patchK.sub(0.35), patchK.add(0.1), uCover.mul(1.1)).mul(smoothstep(0, 0.05, uCover));
  snowy = max(snowy, frost.mul(mix(0.55, 0.97, smoothstep(0.1, 0.9, aT))));
  // Slush soaks the fur on his feet and lower legs: darker, slicker, clumped.
  const wetK = U.uWet ? reference('value', 'float', U.uWet).mul(float(1).sub(smoothstep(0.15, 0.55, wp.y.sub(reference('value', 'float', U.uFeetY))))) : float(0);
  m.colorNode = mix(mix(vertexColor().rgb, vertexColor().rgb.mul(0.55), wetK), vec3(0.97, 0.98, 1.0), clamp(varying(snowy), 0, 1).mul(float(1).sub(wetK)));
  m.roughnessNode = mix(float(0.85), float(0.45), wetK);
  // At night he must read against the dark snow: lamps behind him shine through his fur tips (a
  // warm glowing outline), the moon rims him cool, and a little lift keeps him from going black.
  // Worked out per strand (in the vertex stage), so it's cheap.
  const V = normalize(cameraPosition.sub(wp));
  let glowV = vec3(0);
  if (lamps) {
    const L = uniformArray(lamps.uLamps.value, 'vec3'), count = reference('value', 'float', lamps.uLampCount);
    const sum = Fn(() => {
      const acc = float(0).toVar();
      Loop({ start: int(0), end: count.toInt(), type: 'int', condition: '<' }, ({ i }) => {   // (the lamps there are: none by day)
        const d = L.element(i).sub(wp), dist = length(d), Ld = d.div(dist.max(0.01));
        const back = pow(max(dot(V.negate(), Ld), 0), 4).mul(0.65).add(0.05);
        acc.addAssign(back.div(dist.mul(dist).mul(0.012).add(1)));
      });
      return acc;
    })();
    glowV = vec3(1.0, 0.62, 0.3).mul(sum);
  }
  const MOON = normalize(vec3(-1400, 1500, -3000));
  const moonRim = pow(float(1).sub(max(dot(V, MOON), 0)), 2).mul(0.05);
  const strandGlow = varying(glowV.mul(tip.mul(0.8).add(0.1)).add(vec3(0.55, 0.68, 1.0).mul(moonRim).mul(tip)));
  m.emissiveNode = strandGlow.mul(mix(vertexColor().rgb, vec3(1), 0.3)).mul(uNight).add(vertexColor().rgb.mul(uNight).mul(0.035));
  return m;
}
// Snow caked on his skin as he gets covered (coverU.value from 0 to 1): it lies in the blots of
// snowPatch, more on what faces up, thick with a ragged, crumbling edge, and hides the shine of
// what's under it. Costs next to nothing while there's none on him: the noise is skipped.
const snowPatchT = (p) => {
  const a = sin(p.x.mul(29).add(sin(p.y.mul(19).add(p.z.mul(13))).mul(1.9))), b = sin(p.y.mul(32).add(2).add(sin(p.z.mul(21).add(p.x.mul(15))).mul(1.7))), c = sin(p.z.mul(30).add(4).add(sin(p.x.mul(20).add(p.y.mul(12))).mul(1.8)));
  return smoothstep(0.08, 0.92, a.add(b).add(c).div(6).add(0.5));
};
export function cakeWithSnow(m, coverU) {
  const cover = reference('value', 'float', coverU), p = positionGeometry;
  const patch = varying(snowPatchT(p));   // (big and smooth: once per corner is enough)
  // x: how much snow (0 to 1), y: its height in metres, z: its grain
  const snow = Fn(() => {
    const o = vec3(0).toVar();
    If(cover.greaterThan(0.001), () => {
      const lumps = mx_noise_float(p.mul(34)), grain = mx_noise_float(p.mul(150));
      const s = cover.mul(1.15).sub(patch.mul(0.85)).add(lumps.mul(0.24)).add(normalWorldGeometry.y.mul(0.1)).toVar();
      // (the height leaves the grain out: finer than a pixel or two, it lit up as squares)
      o.assign(vec3(smoothstep(0, 0.09, s.add(grain.mul(0.12))).mul(smoothstep(0, 0.05, cover)), smoothstep(-0.05, 0.4, s).mul(lumps.mul(0.35).add(1)).mul(0.014), grain));
    });
    return o;
  })().toVar();
  const k = snow.x, bare = float(1).sub(k);
  m.colorNode = mix(m.colorNode, vec3(0.95, 0.97, 1.0).mul(snow.z.mul(0.05).add(0.98)), k.mul(0.96));
  m.roughnessNode = mix(m.roughnessNode ?? float(m.roughness), float(0.95), k);
  for (const n of ['clearcoatNode', 'sheenNode', 'emissiveNode']) if (m[n]) m[n] = m[n].mul(bare);
  m.normalNode = raised(m.normalNode ?? normalView, snow.y);
  return m;
}
// The surface normal N with a height h (metres) on it, from how h changes across the screen.
const raised = (N, h) => {
  const dx = dFdx(positionView), dy = dFdy(positionView), r1 = cross(dy, N), r2 = cross(N, dx), det = dot(dx, r1).mul(faceDirection);
  return normalize(max(abs(det), 1e-9).mul(N).sub(r1.mul(dFdx(h)).add(r2.mul(dFdy(h))).mul(sign(det))));
};
// The clods stuck on him: crumbly all over.
export function clodNodeMaterial(src) {
  const m = new THREE.MeshStandardNodeMaterial(), p = positionGeometry;
  copyBasics(m, src);
  const crumbs = mx_noise_float(p.mul(42)).mul(0.65).add(mx_noise_float(p.mul(95)).mul(0.35)).toVar();
  m.colorNode = materialColor.rgb.mul(smoothstep(-0.5, 0.35, crumbs).mul(0.12).add(0.9));   // (hollows a little darker)
  m.normalNode = raised(normalView, crumbs.mul(0.007));
  return m;
}
export function skinSnowNodeMaterial(src) {
  const m = new THREE.MeshStandardNodeMaterial();
  copyBasics(m, src);
  // (Chuck's skin has his undercoat: a fur map and its normal map.)
  let base = materialColor.rgb;
  if (src.map) {
    const uvR = uvT().mul(vec2(src.map.repeat.x, src.map.repeat.y));
    m.map = null;   // (applied here, with its repeat)
    base = base.mul(texture(src.map, uvR).rgb);
    if (src.normalMap) m.normalNode = normalMapT(texture(src.normalMap, uvR), vec2(src.normalScale.x, src.normalScale.y));
  }
  m.colorNode = base;
  return cakeWithSnow(m, src.userData.skinSnow);
}
