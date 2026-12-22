// The sun's (or moon's) shadow map covers 280 m round Chuck, so on a phone each of its dots is some
// 27 cm across. Most of the triangles drawn into it (window bars, brick edges, Chuck's nose) are far
// smaller than that and can't show. So for that map only, each big mesh is drawn with a shorter
// list of triangles over the very same vertices: corners closer together than CELL count as one,
// and triangles that shrink to nothing are left out. What's seen on screen is always the full mesh.
// ?shadowlod=0 turns it off.
import * as THREE from 'three';

const CELL = 0.07;           // (m; about a quarter of a dot, so thin posts and rails keep their shadows)
const MIN_TRIS = 600, MIN_GAIN = 0.25;

// The shorter list for a geometry, or null if it isn't worth it. scale: how big a unit of it is (m).
function shortList(g, scale) {
  const P = g.attributes.position, I = g.index?.array ?? null, n = P.count, tris = (I ? I.length : n) / 3;
  const arr = P.isInterleavedBufferAttribute ? P.data.array : P.array, stride = P.isInterleavedBufferAttribute ? P.data.stride : P.itemSize, off = P.isInterleavedBufferAttribute ? P.offset : 0;
  const k = scale / CELL, rep = new Uint32Array(n);
  let size = 1; while (size < n * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1), cx = new Int32Array(n), cy = new Int32Array(n), cz = new Int32Array(n);
  for (let i = 0, a = off; i < n; i++, a += stride) {
    const x = cx[i] = Math.round(arr[a] * k), y = cy[i] = Math.round(arr[a + 1] * k), z = cz[i] = Math.round(arr[a + 2] * k);
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); h ^= h >>> 15;
    let s = h & (size - 1);
    for (;;) {
      const j = table[s];
      if (j < 0) { table[s] = i; rep[i] = i; break; }
      if (cx[j] === x && cy[j] === y && cz[j] === z) { rep[i] = j; break; }
      s = (s + 1) & (size - 1);
    }
  }
  const out = new Uint32Array(tris * 3); let m = 0;
  for (let t = 0; t < tris; t++) {
    const a = rep[I ? I[t * 3] : t * 3], b = rep[I ? I[t * 3 + 1] : t * 3 + 1], c = rep[I ? I[t * 3 + 2] : t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    out[m++] = a; out[m++] = b; out[m++] = c;
  }
  if (m > tris * 3 * (1 - MIN_GAIN)) return null;
  return n > 65535 ? out.slice(0, m) : Uint16Array.from(out.subarray(0, m));
}

export function lightenShadows(scene, sun) {
  const done = new Map(), v = new THREE.Vector3(), stats = { meshes: 0, before: 0, after: 0 };
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const g = o.geometry, P = g?.attributes?.position;
    if (!o.isMesh || !o.castShadow || !P || g.isInstancedBufferGeometry || Array.isArray(o.material) || g.groups.length > 1 || Object.keys(g.morphAttributes).length) return;
    if ((P.data?.usage ?? P.usage) !== THREE.StaticDrawUsage || g.drawRange.start || g.drawRange.count !== Infinity) return;   // (rewritten as it moves, or drawn in part)
    const tris = (g.index ? g.index.count : P.count) / 3;
    if (tris < MIN_TRIS) return;
    if (!done.has(g)) {
      v.setFromMatrixScale(o.matrixWorld);
      const list = shortList(g, Math.max(v.x, v.y, v.z) || 1);
      let low = null;
      if (list?.length) {
        low = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(g.attributes)) low.setAttribute(name, a);   // (shared, not copied)
        low.setIndex(new THREE.BufferAttribute(list, 1));
        g.userData.shadowIndex = low.index;   // (gpumem.js lets go of its JavaScript copy too)
      }
      done.set(g, low);
      stats.before += tris; stats.after += low ? low.index.count / 3 : tris; stats.meshes += low ? 1 : 0;
    }
    const low = done.get(g); if (!low) return;
    o.onBeforeShadow = (r, ob, cam, shadowCam) => { if (shadowCam === sun.shadow.camera && ob.geometry === g) { low.boundingSphere = g.boundingSphere; ob.geometry = low; } };
    o.onAfterShadow = (r, ob) => { if (ob.geometry === low) ob.geometry = g; };
  });
  return stats;
}
