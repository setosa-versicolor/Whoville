// Christmas lights for the WebGPU renderer: every little bulb in town (the garlands across Main
// Street, the fairy lights on the hill rails, the strings round windows and doors) gets a soft
// coloured halo at night that twinkles on its own rhythm, so the town glitters from afar.
// One instanced sprite draw for all of them.
import * as THREE from 'three/webgpu';
import { instancedBufferAttribute, vec3, float, uv, length, smoothstep, sin, fract, reference, cameraPosition, mix, pow, varying } from 'three/tsl';
import { BUILDING_U } from './buildmat.js';
import { SNOW_UNIFORMS } from './snow/look.js';

// Find the bulbs: small glowing things, from the houses' glass lists and the instanced bulbs.
function collectBulbs(scene, houses) {
  const out = [];
  const v = new THREE.Vector3(), c = new THREE.Color(), m = new THREE.Matrix4();
  const fromGeometry = (g, mtx) => {
    const a = g.attributes.aWin, P = g.attributes.position, C = g.attributes.color;
    if (!a || !P || a.getX(0) >= 0 || P.count > 40) return;
    g.computeBoundingBox(); const s = new THREE.Vector3(); g.boundingBox.getSize(s);
    if (Math.max(s.x, s.y, s.z) > 0.22) return;                       // lanterns and signs aren't bulbs
    g.boundingBox.getCenter(v); if (mtx) v.applyMatrix4(mtx);
    if (C) c.fromBufferAttribute(C, 0); else c.set(1, 0.8, 0.5);
    out.push([v.x, v.y, v.z, c.r, c.g, c.b]);
  };
  const src = houses?.glassSources?.();
  if (src) {
    for (const p of src.protos) for (const mtx of p.mtxs) for (const g of p.glow) fromGeometry(g, mtx);
    for (const g of src.merged) fromGeometry(g, null);
  }
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isInstancedMesh || !o.instanceColor || !o.material?.isMeshBasicMaterial) return;
    o.geometry.computeBoundingSphere();
    if (o.geometry.boundingSphere.radius > 0.25) return;
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m); m.premultiply(o.matrixWorld);
      v.setFromMatrixPosition(m); o.getColorAt(i, c);
      out.push([v.x, v.y, v.z, c.r, c.g, c.b]);
    }
  });
  return out;
}

// Add the colours the bulbs throw to the town's night light map (world.js bakeNightLight), which
// the snow, streets and lower walls read already: so every string of lights in town colours
// what's under it, near or far, and it costs nothing more to draw. One pool every few metres along
// a string, each a different colour from those beside it: a pool for every bulb would blend to
// white. (The map becomes a texture of the same size in memory that can hold more than 1, so the
// colours still show beside a street lamp.)
const PATCH = 4, GLOW = { near: 2.8, wide: 0.3, power: 3.5, high: 8, most: 2.5, amber: 0.5 };   // (m, m per m up, strength, m up where it's halved, limit, and less of the colour the street lamps have already)
export function paintBulbGlow(L, bulbs, G = GLOW) {
  const old = SNOW_UNIFORMS.uLightMap.value, c = old?.userData.lamps ?? old?.image, g = c?.getContext?.('2d'), box = SNOW_UNIFORMS.uAOBox.value;
  if (!g) return 0;
  const cells = new Map(), key = (i, j) => i + ',' + j;
  for (const b of bulbs) {
    const h = b[1] - L.topSurface(b[0], -b[2]);
    if (h > 11) continue;                                             // too high up to light the ground
    const i = Math.floor(b[0] / PATCH), j = Math.floor(b[2] / PATCH), k = key(i, j);
    if (!cells.has(k)) cells.set(k, { i, j, list: [] });
    cells.get(k).list.push([b, Math.max(h, 0)]);
  }
  const W = c.width, H = c.height, sc = W / box.z, sum = new Float32Array(W * H * 3), hue = (b) => b.slice(3).map((v) => v.toFixed(1)).join();
  for (const q of cells.values()) {
    const beside = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const n = cells.get(key(q.i + a, q.j + b)); if (n?.hue) beside.push(n.hue); }
    const seen = (e) => beside.filter((n) => n === hue(e[0])).length;
    const [b, h] = q.list.reduce((best, e) => (seen(e) < seen(best) ? e : best));
    q.hue = hue(b);
    // Higher up: a wider, fainter pool. A few bulbs give less than a whole string.
    const r = (G.near + h * G.wide) * sc, a = (G.power / (1 + (h / G.high) ** 2)) * Math.min(1, 0.4 + q.list.length * 0.12);
    const top = Math.max(b[3], b[4], b[5]), [cr, cg, cb] = [3, 4, 5].map((k) => (b[k] / top) ** 1.5);   // (purer than the bulb itself: the snow's own light washes colours out)
    const x = (b[0] - box.x) * sc - 0.5, y = (b[2] - box.y) * sc - 0.5;
    const p = cr === 1 && cg > 0.1 ? a * G.amber : a;
    for (let v = Math.max(0, Math.ceil(y - r)); v <= Math.min(H - 1, y + r); v++) for (let u = Math.max(0, Math.ceil(x - r)); u <= Math.min(W - 1, x + r); u++) {
      const t = 1 - ((u - x) ** 2 + (v - y) ** 2) / (r * r); if (t <= 0) continue;
      const k = (v * W + u) * 3, w = p * t * t * t;
      sum[k] += cr * w; sum[k + 1] += cg * w; sum[k + 2] += cb * w;
    }
  }
  // Packed as three 9-bit colours sharing a 5-bit exponent.
  const lamps = g.getImageData(0, 0, W, H).data, out = new Uint32Array(W * H);
  for (let n = 0; n < W * H; n++) {
    if (!sum[n * 3] && !sum[n * 3 + 1] && !sum[n * 3 + 2] && !lamps[n * 4] && !lamps[n * 4 + 1] && !lamps[n * 4 + 2]) continue;   // (dark: most of it)
    const k = n * 3, most = Math.max(sum[k], sum[k + 1], sum[k + 2]), f = 1 / (1 + most / G.most);
    const R = lamps[n * 4] / 255 + sum[k] * f, Gr = lamps[n * 4 + 1] / 255 + sum[k + 1] * f, B = lamps[n * 4 + 2] / 255 + sum[k + 2] * f, top = Math.max(R, Gr, B);
    if (top < 1e-4) continue;
    let e = Math.max(-16, Math.floor(Math.log2(top))) + 16, s = 2 ** (e - 24);
    if (Math.round(top / s) > 511) { e++; s *= 2; }
    out[n] = ((e << 27) | (Math.round(B / s) << 18) | (Math.round(Gr / s) << 9) | Math.round(R / s)) >>> 0;
  }
  if (old.userData.lamps) { old.image.data = out; old.needsUpdate = true; return cells.size; }   // (painted again: tuning)
  const map = new THREE.DataTexture(out, W, H, THREE.RGBFormat, THREE.UnsignedInt5999Type);
  map.minFilter = map.magFilter = THREE.LinearFilter; map.generateMipmaps = false; map.needsUpdate = true;
  map.userData.lamps = c;
  SNOW_UNIFORMS.uLightMap.value = map;
  return cells.size;
}

export function bulbHalos(scene, houses) {
  const bulbs = collectBulbs(scene, houses);
  if (!bulbs.length) return null;
  const pos = new Float32Array(bulbs.length * 3), col = new Float32Array(bulbs.length * 4);
  bulbs.forEach(([x, y, z, r, g, b], i) => { pos.set([x, y, z], i * 3); col.set([r, g, b, Math.random()], i * 4); });
  const P = instancedBufferAttribute(new THREE.InstancedBufferAttribute(pos, 3));
  const C = instancedBufferAttribute(new THREE.InstancedBufferAttribute(col, 4));
  const uT = reference('value', 'float', BUILDING_U.uTime), uN = reference('value', 'float', BUILDING_U.uNight);
  const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  mat.positionNode = P;
  // Each bulb breathes slowly, and now and then sparkles.
  const ph = C.w.mul(6.283);
  const breathe = sin(uT.mul(C.w.mul(1.4).add(0.6)).add(ph)).mul(0.25).add(0.75);
  const spark = pow(fract(uT.mul(0.13).add(C.w.mul(7.7))), 30).mul(1.5);
  const dist = length(cameraPosition.sub(P));   // (from the bulb itself: the sprite's own position would be circular)
  // A bit larger with distance, so far-off strings still read as twinkling points of colour.
  mat.scaleNode = float(0.75).add(dist.mul(0.012));
  const d = length(uv().sub(0.5)).mul(2);
  const glow = pow(float(1).sub(smoothstep(0.0, 1.0, d)), 2.2).add(float(1).sub(smoothstep(0.0, 0.18, d)).mul(0.6));
  mat.colorNode = mix(vec3(C.xyz), vec3(1), 0.25).mul(1.4);
  mat.opacityNode = glow.mul(breathe.add(spark)).mul(uN).mul(smoothstep(1.0, 3.0, varying(dist))).mul(0.55);
  const sprite = new THREE.Sprite(mat);
  sprite.count = bulbs.length; sprite.frustumCulled = false; sprite.renderOrder = 4;
  scene.add(sprite);
  return { sprite, count: bulbs.length, bulbs };
}
