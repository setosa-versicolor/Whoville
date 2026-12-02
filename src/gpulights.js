// Christmas lights for the WebGPU renderer: every little bulb in town (the garlands across Main
// Street, the fairy lights on the hill rails, the strings round windows and doors) gets a soft
// coloured halo at night that twinkles on its own rhythm, so the town glitters from afar.
// One instanced sprite draw for all of them.
import * as THREE from 'three/webgpu';
import { instancedBufferAttribute, vec3, float, uv, length, smoothstep, sin, fract, reference, cameraPosition, mix, pow, varying } from 'three/tsl';
import { BUILDING_U } from './buildmat.js';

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
