// Phone memory, without touching the visuals (WebGPU only).
//
// three.js keeps a JavaScript copy of every geometry buffer after it has been sent to the GPU.
// For the town that is hundreds of MB, held by the web page's own process, which is the one
// iOS kills (and reloads) when memory runs short. And the very first frame used to compile
// every pipeline and upload every buffer at once: the moment the page was most likely to die.
//
//  - warmUp(): behind the loading screen, draw the town a slice at a time, one frame each,
//    letting each slice's copies go before the next, so memory never peaks all at once.
//  - freeUploaded(): let go of the JavaScript copy of big, never-changing meshes once the GPU
//    has them. Swept again every few seconds, for things first drawn later.
// ?keepgeo turns both off.
import * as THREE from 'three';

const MIN_BYTES = 256 * 1024;   // small things aren't worth it (and the characters, flags and snow tiles that change live are small)

const attrsOf = (g) => [...Object.values(g.attributes), g.index].filter(Boolean);

export function freeUploaded(scene, renderer) {
  const backend = renderer.backend;
  if (!backend?.isWebGPUBackend) return 0;
  let freed = 0;
  scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    const g = o.geometry, u = g?.userData;
    if (!g || u.freed || Object.keys(g.morphAttributes).length) return;
    // The buffers behind the attributes (interleaved attributes share one).
    const bufs = new Set();
    for (const a of attrsOf(g)) bufs.add(a.isInterleavedBufferAttribute ? a.data : a);
    let bytes = 0; for (const b of bufs) bytes += b.array?.byteLength ?? 0;
    if (bytes < MIN_BYTES) return;
    // Anything that might be rewritten keeps its copy: per-instance data, and anything marked dynamic.
    // (What changes during play is small or marked dynamic: characters, particles, the flag, the fades of
    // the house instances. Big static meshes are only edited while the town is being built, before this.)
    const keep = (b) => b.isInstancedBufferAttribute || b.isInstancedInterleavedBuffer || b.usage !== THREE.StaticDrawUsage || !b.array || !b.array.byteLength;
    const todo = [...bufs].filter((b) => !keep(b));
    // Not drawn yet: the GPU doesn't have it. Try again next sweep.
    if (!todo.every((b) => backend.get(b).buffer)) return;
    // Culling needs the bounds: work them out while the positions are still here.
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    // Keep each array's type (the renderer reads it for the vertex layout) but not its contents.
    // (The vertex count is stored separately, so draws are unaffected.)
    for (const b of todo) { freed += b.array.byteLength; b.array = new b.array.constructor(0); }
    u.freed = true;
  });
  // The shorter triangle lists the shadow map draws with (shadowlod.js).
  scene.traverse((o) => {
    const ix = o.geometry?.userData?.shadowIndex;
    if (!ix || !ix.array.byteLength || !backend.get(ix).buffer) return;
    freed += ix.array.byteLength; ix.array = new ix.array.constructor(0);
  });
  return freed;
}

// Draw everything once, a slice per frame, with culling off so the whole town reaches the GPU now
// rather than in a rush on the first frames. onStep(fraction) reports progress.
export async function warmUp(scene, renderer, draw, onStep) {
  if (!renderer.backend?.isWebGPUBackend) return 0;
  const list = [];
  scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.visible) list.push(o); });
  const inList = new Set(list);
  const sizeOf = (o) => { if (!o.geometry) return 0; const bufs = new Set(attrsOf(o.geometry).map((a) => (a.isInterleavedBufferAttribute ? a.data : a))); let b = 0; for (const x of bufs) b += x.array?.byteLength ?? 0; return b; };
  const BATCH = 24e6, MAX_N = 250;
  let freed = 0, i = 0;
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  while (i < list.length) {
    const batch = []; let bytes = 0;
    while (i < list.length && (bytes < BATCH && batch.length < MAX_N || !batch.length)) { const o = list[i++]; batch.push(o); bytes += sizeOf(o); }
    // Show only this slice (and any of our meshes it hangs under), draw it, and put everything back at once:
    // on the change of day to night the game goes on between slices, and may show or hide things itself.
    const show = new Set();
    for (const o of batch) for (let p = o; p; p = p.parent) if (inList.has(p)) show.add(p);
    const was = list.map((o) => [o.visible, o.frustumCulled]);
    for (const o of list) { o.visible = o.visible && show.has(o); o.frustumCulled = false; }
    try { draw(); } finally { list.forEach((o, k) => { [o.visible, o.frustumCulled] = was[k]; }); }
    freed += freeUploaded(scene, renderer);
    onStep?.(i / list.length);
    await frame();
  }
  return freed;
}
