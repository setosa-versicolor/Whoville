// Town-wide meshes cut into tiles, so the renderer can skip the parts out of view.
//
// Much of the town is built as a few big merged meshes (all 223 homes, the retaining walls, the
// streets and terrain, the mountains), each spanning hundreds of metres. A mesh is drawn whole or
// not at all, so these were drawn in full in the main view and in every shadow pass, even with
// nearly all of them behind the camera or outside the lamp's 40 m cone. Once the town is built,
// each one is cut into square tiles (by where each triangle's middle falls) that share its
// material: the same triangles, the same look, and each tile is culled on its own.
import * as THREE from 'three';

// Only big, static, plain meshes: anything that changes later, or that other code may hold on
// to and change (it would be holding the old, removed mesh), is left whole.
function eligible(o, minRadius) {
  if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || o.isSprite) return false;
  if (!o.frustumCulled || !o.visible || o.children.length || o.userData.noChunk || Array.isArray(o.material)) return false;
  if (o.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
  const g = o.geometry;
  if (!g?.attributes.position || g.groups.length > 1 || Object.keys(g.morphAttributes).length) return false;
  if (g.drawRange.start !== 0 || Number.isFinite(g.drawRange.count)) return false;
  for (const a of [...Object.values(g.attributes), g.index].filter(Boolean)) {
    if (a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || a.usage !== THREE.StaticDrawUsage || !a.array?.length) return false;
  }
  if (!g.boundingSphere) g.computeBoundingSphere();
  const s = Math.max(o.scale.x, o.scale.y, o.scale.z);
  return g.boundingSphere.radius * s > minRadius;
}

// Split points (x, z per item) into square cells, quartering a cell only while it holds more than
// maxPer items and is wider than minCell: dense parts get small tiles, sparse ones stay in big
// ones, so the number of draws stays modest.
export function quadSplit(xs, zs, maxPer, minCell) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < xs.length; i++) { x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); z0 = Math.min(z0, zs[i]); z1 = Math.max(z1, zs[i]); }
  const out = [];
  const go = (ids, x, z, size) => {
    if (ids.length <= maxPer || size <= minCell) { if (ids.length) out.push(ids); return; }
    const h = size / 2, q = [[], [], [], []];
    for (const i of ids) q[(xs[i] >= x + h ? 1 : 0) + (zs[i] >= z + h ? 2 : 0)].push(i);
    go(q[0], x, z, h); go(q[1], x + h, z, h); go(q[2], x, z + h, h); go(q[3], x + h, z + h, h);
  };
  go(Array.from(xs, (_, i) => i), x0, z0, Math.max(x1 - x0, z1 - z0) + 1e-3);
  return out;
}

// The triangles of g, grouped into tiles by where their middles fall (in the mesh's own x, z).
function bucket(g, maxTris, minCell) {
  const P = g.attributes.position, idx = g.index, tris = (idx ? idx.count : P.count) / 3;
  const at = (t, k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k);
  const xs = new Float32Array(tris), zs = new Float32Array(tris);
  for (let t = 0; t < tris; t++) {
    const a = at(t, 0), b = at(t, 1), c = at(t, 2);
    xs[t] = (P.getX(a) + P.getX(b) + P.getX(c)) / 3; zs[t] = (P.getZ(a) + P.getZ(b) + P.getZ(c)) / 3;
  }
  return quadSplit(xs, zs, maxTris, minCell);
}

// A new geometry holding just the given triangles of g (with only the vertices they use).
function extract(g, tris, remap) {
  const idx = g.index, at = (t, k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k);
  const used = [];
  const index = new Uint32Array(tris.length * 3);
  let n = 0;
  for (let i = 0; i < tris.length; i++) for (let k = 0; k < 3; k++) {
    const v = at(tris[i], k);
    if (remap[v] < 0) { remap[v] = used.length; used.push(v); }
    index[n++] = remap[v];
  }
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const s = a.itemSize, src = a.array, dst = new src.constructor(used.length * s);
    for (let i = 0; i < used.length; i++) for (let k = 0; k < s; k++) dst[i * s + k] = src[used[i] * s + k];
    out.setAttribute(name, new THREE.BufferAttribute(dst, s, a.normalized));
  }
  out.setIndex(new THREE.BufferAttribute(used.length > 65535 ? index : Uint16Array.from(index), 1));
  for (const v of used) remap[v] = -1;   // (ready for the next tile)
  out.userData = { ...g.userData };
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}

export function chunkStatic(root, { maxTris = 60000, minCell = 56, minRadius = 70 } = {}) {
  const list = [];
  root.traverse((o) => { if (eligible(o, minRadius)) list.push(o); });
  let made = 0, split = 0; const which = [];
  for (const o of list) {
    const g = o.geometry, cells = bucket(g, maxTris, minCell);
    if (cells.length < 2) continue;
    const remap = new Int32Array(g.attributes.position.count).fill(-1);
    const parent = o.parent, at = parent.children.indexOf(o);
    const tiles = [];
    for (const tris of cells) {
      const m = new THREE.Mesh(extract(g, tris, remap), o.material);
      m.name = o.name; m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow; m.renderOrder = o.renderOrder;
      m.layers.mask = o.layers.mask; m.userData = { ...o.userData };
      m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
      m.matrixAutoUpdate = o.matrixAutoUpdate; m.updateMatrix();
      m.parent = parent; tiles.push(m);
    }
    // Same place among its siblings (the draw order of equal-depth transparent things keeps).
    parent.children.splice(at, 1, ...tiles);
    o.parent = null;
    g.dispose();
    made += tiles.length; split++;
    which.push(`${o.material.type}${o.material.userData?.building ? ':' + o.material.userData.building : ''} ${Math.round(g.boundingSphere.radius)} m → ${tiles.length}`);
  }
  return { split, tiles: made, which };
}

// Instanced copies spread over the whole town (the forest): split into one instanced mesh per
// tile (a few hundred copies each), so whole tiles of trees out of view are skipped.
export function chunkInstanced(mesh, { maxPer = 400, minCell = 56 } = {}) {
  const m = new THREE.Matrix4(), c = new THREE.Color();
  const xs = new Float32Array(mesh.count), zs = new Float32Array(mesh.count);
  for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, m); xs[i] = m.elements[12]; zs[i] = m.elements[14]; }
  const out = new THREE.Group();
  for (const ids of quadSplit(xs, zs, maxPer, minCell)) {
    // (Room for 1024 in every tile, so they all share one shader: see grow() in character.js.)
    const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, Math.max(1024, ids.length));
    im.count = ids.length;
    ids.forEach((i, k) => {
      mesh.getMatrixAt(i, m); im.setMatrixAt(k, m);
      if (mesh.instanceColor) { mesh.getColorAt(i, c); im.setColorAt(k, c); }
    });
    im.castShadow = mesh.castShadow; im.receiveShadow = mesh.receiveShadow;
    im.computeBoundingSphere();
    out.add(im);
  }
  return out;
}
