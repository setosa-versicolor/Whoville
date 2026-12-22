// Store each distinct vertex once.
//
// Most of the town's geometry is built from flat-shaded pieces merged together without an index,
// so a corner shared by six triangles is stored six times, every attribute included. Once the
// town is built, each big static geometry gets an index and keeps one copy of each vertex that is
// exactly the same in every attribute (bit for bit). The triangles, their order and every value
// the GPU reads stay the same, so the picture is identical; vertex memory drops by about two
// thirds, and the GPU can reuse a vertex it has just transformed.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 32-bit words of an array, for exact comparison (floats compared by their bits).
const words = (arr) => (arr.BYTES_PER_ELEMENT === 4 ? new Uint32Array(arr.buffer, arr.byteOffset, arr.length) : arr);

const perInstance = (a) => a.isInstancedBufferAttribute || !!a.data?.isInstancedInterleavedBuffer;

function sources(g) {
  // The distinct arrays behind the per-vertex attributes, with each vertex's stride in them.
  const out = new Map();
  for (const a of Object.values(g.attributes)) {
    if (perInstance(a)) continue;
    if (a.isInterleavedBufferAttribute) { if (!out.has(a.data)) out.set(a.data, { arr: a.data.array, stride: a.data.stride, usage: a.data.usage }); }
    else out.set(a, { arr: a.array, stride: a.itemSize, usage: a.usage });
  }
  return [...out.entries()];
}

// The kinds of geometry left alone: anything that may change after loading, or that's small.
// (Per-copy attributes of instanced meshes may change; they aren't per vertex and stay as they are.)
function weldable(o, g, minVerts) {
  if (!o.isMesh || o.isSkinnedMesh || !o.visible || o.userData.noWeld || g.userData.noWeld) return false;
  const P = g.attributes.position;
  if (!P || P.count < minVerts || Object.keys(g.morphAttributes).length) return false;
  for (const [, s] of sources(g)) if (s.usage !== THREE.StaticDrawUsage || s.arr.length !== s.stride * P.count) return false;
  if (g.index && g.index.usage !== THREE.StaticDrawUsage) return false;
  return true;
}

// Weld one geometry in place. Returns the bytes saved (0 if not worth it).
export function weldGeometry(g, { minGain = 0.15 } = {}) {
  const n = g.attributes.position.count, src = sources(g);
  const W = src.map(([, s]) => ({ w: words(s.arr), k: s.stride }));
  // Open-addressing table of first occurrences, keyed by a hash of the vertex's words.
  let size = 1; while (size < n * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1), remap = new Uint32Array(n), keep = [];
  const m = W.length, ws = W.map((s) => s.w), ks = W.map((s) => s.k);   // (plain lists: these loops run for every number of every vertex)
  const same = (i, j) => { for (let s = 0; s < m; s++) { const w = ws[s], k = ks[s], a = i * k, b = j * k; for (let c = 0; c < k; c++) if (w[a + c] !== w[b + c]) return false; } return true; };
  for (let i = 0; i < n; i++) {
    let h = 0x811c9dc5;
    for (let s = 0; s < m; s++) { const w = ws[s], k = ks[s], a = i * k; for (let c = 0; c < k; c++) h = Math.imul(h ^ w[a + c], 0x01000193); }
    h ^= h >>> 15;
    let slot = h & (size - 1);
    for (;;) {
      const j = table[slot];
      if (j < 0) { table[slot] = i; remap[i] = keep.length; keep.push(i); break; }
      if (same(i, j)) { remap[i] = remap[j]; break; }
      slot = (slot + 1) & (size - 1);
    }
  }
  const u = keep.length, before = src.reduce((s, [, x]) => s + x.arr.byteLength, 0) + (g.index ? g.index.array.byteLength : 0);
  const old = g.index ? g.index.array : null, count = old ? old.length : n;
  const after = (before - (g.index ? g.index.array.byteLength : 0)) * (u / n) + count * (u > 65535 ? 4 : 2);
  if (after > before * (1 - minGain)) return 0;
  // New arrays holding just the kept vertices, in first-use order.
  const made = new Map();
  for (const [key, s] of src) {
    const k = s.stride, dst = new s.arr.constructor(u * k);
    for (let v = 0; v < u; v++) { const i = keep[v]; for (let c = 0; c < k; c++) dst[v * k + c] = s.arr[i * k + c]; }
    made.set(key, dst);
  }
  g.dispose();   // (lets the renderer free the old buffers, if it already uploaded them)
  const ib = new Map();
  for (const [name, a] of Object.entries(g.attributes)) {
    if (perInstance(a)) continue;   // (one value per copy, not per vertex: untouched)
    if (a.isInterleavedBufferAttribute) {
      if (!ib.has(a.data)) ib.set(a.data, new THREE.InterleavedBuffer(made.get(a.data), a.data.stride));
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(ib.get(a.data), a.itemSize, a.offset, a.normalized));
    } else g.setAttribute(name, new THREE.BufferAttribute(made.get(a), a.itemSize, a.normalized));
  }
  const index = u > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  for (let t = 0; t < count; t++) index[t] = remap[old ? old[t] : t];
  // (Groups and the draw range count index entries now, which line up one-to-one with the
  // vertices they counted before, so they stay as they are.)
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return before - after;
}

// Weld every eligible geometry under root (each shared geometry once).
export function weldStatic(root, { minVerts = 3000 } = {}) {
  const done = new Set(); let saved = 0, welded = 0;
  root.traverse((o) => {
    const g = o.geometry;
    if (!g || done.has(g)) return;
    done.add(g);
    if (!weldable(o, g, minVerts)) return;
    const s = weldGeometry(g);
    if (s > 0) { saved += s; welded++; }
  });
  return { welded, savedMB: saved / 1048576 };
}

// Merge pieces into one welded geometry as they come: add() each, then done(). They're merged and
// welded a batch at a time and let go, so the town's loose pieces and the finished meshes, every
// corner stored six times over in both, are never all in memory at once. (That was over 1.5 GB at
// its height, and iPhones closed the page for it halfway through loading.)
export function welder(batch = 60000) {
  const made = []; let list = [], n = 0;
  const flush = () => { if (!list.length) return; const g = mergeGeometries(list); list = []; n = 0; weldGeometry(g, { minGain: -Infinity }); made.push(g); };
  return {
    add(g) { list.push(g); n += g.attributes.position.count; if (n >= batch) flush(); },
    done() { flush(); const g = made.length === 1 ? made[0] : mergeGeometries(made); made.length = 0; return g; },
  };
}
export const mergeWelded = (geoms) => { const w = welder(); for (const g of geoms) w.add(g); return w.done(); };
