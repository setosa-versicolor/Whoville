// The WebGPU renderer (?gpu=1), being brought up alongside the WebGL one. It uses three.js's
// node system (TSL) for materials and post-processing; on browsers without WebGPU it falls back
// to WebGL 2 by itself. Custom shaders are being ported one by one: until a part is ported it's
// drawn with plain materials (or hidden, for effects that can't run without their shader).
import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, vec3, vec4, float, uniform, uv, Fn, mix, smoothstep, length, dot, renderOutput, hash, screenUV, time } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';

export async function makeGpuRenderer(canvas, { lite }) {
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
  await renderer.init();
  renderer.isGPU = true;
  renderer.backendName = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL 2 (fallback)';
  return renderer;
}

// Ambient occlusion, bloom, tone mapping, then the storybook grade (as in post.js).
export function makeGpuPost(renderer, scene, camera, { lite = false } = {}) {
  const Pipeline = THREE.RenderPipeline ?? THREE.PostProcessing;
  const pipe = new Pipeline(renderer);
  pipe.outputColorTransform = false;   // tone mapping is done in the graph, before the grade
  const scenePass = pass(scene, camera);
  const color = scenePass.getTextureNode('output');
  let lit = color;
  let aoPass = null;
  if (!lite && !new URLSearchParams(location.search).has('noao')) {
    // Normals rebuilt from depth: transparent sprites (flakes, smoke) write no depth, so they
    // can't cast AO (a normal buffer would take their square outlines).
    aoPass = ao(scenePass.getTextureNode('depth'), null, camera);
    aoPass.radius.value = 1.4; aoPass.thickness.value = 1.2; aoPass.distanceExponent.value = 1.6;
    lit = vec4(color.rgb.mul(mix(float(1), aoPass.getTextureNode().r, 0.85)), color.a);
  }
  const bloomPass = bloom(lit, 0.5, 0.42, 2.6);
  const uNight = uniform(1);
  const graded = Fn(() => {
    const c = renderOutput(lit.add(bloomPass)).rgb.toVar();
    const l = dot(c, vec3(0.299, 0.587, 0.114));
    const shadowTint = mix(vec3(0.94, 0.97, 1.06), vec3(0.86, 0.93, 1.12), uNight);
    const lightTint = mix(vec3(1.03, 1.0, 0.96), vec3(1.06, 1.0, 0.9), uNight);
    c.mulAssign(mix(shadowTint, lightTint, smoothstep(0.15, 0.75, l)));
    c.assign(mix(vec3(l), c, float(1.12).sub(smoothstep(0.75, 1.0, l).mul(0.08))));
    const d = screenUV.sub(0.5);
    c.mulAssign(mix(float(1), float(1).sub(mix(float(0.22), float(0.32), uNight)), smoothstep(0.3, 0.85, length(d).mul(1.35))));
    c.addAssign(hash(screenUV.mul(1000).add(time.fract().mul(17))).sub(0.5).mul(0.012));
    return vec4(c.clamp(0, 1), 1);
  })();
  pipe.outputNode = graded;
  // Unlit glowing materials, driven brighter at night so only they bloom (as in post.js).
  const glowMats = new Map();
  const collect = () => scene.traverse((o) => { const m = o.material; if (o.isMesh && !m?.userData?.building && m?.isMeshBasicMaterial && m.fog !== false && !m.map && !m.transparent && !glowMats.has(m)) glowMats.set(m, m.color.clone()); });
  collect();
  return {
    enabled: true,
    render() { pipe.render(); },
    setSize() {},
    setNight(on) {
      uNight.value = on ? 1 : 0;
      bloomPass.strength.value = on ? 0.5 : 0.05;
      bloomPass.threshold.value = on ? 2.6 : 3.2;
      bloomPass.radius.value = on ? 0.42 : 0.35;
      collect();
      for (const [m, c] of glowMats) m.color.copy(c).multiplyScalar(on ? 2.9 : 1);
    },
  };
}

// Hide what can't be drawn yet (GLSL ShaderMaterials), so the renderer doesn't fail on them.
export function hideUnported(scene) {
  scene.traverse((o) => {
    const m = o.material;
    if (m && (m.isShaderMaterial || m.isRawShaderMaterial) && !m.isNodeMaterial) o.visible = false;
  });
}

// Swap the game's custom materials for their node versions (gpumats.js), once per material.
export async function convertMaterials(scene, renderer, { lite = false, L = null, houses = null } = {}) {
  const M = await import('./gpumats.js');
  const W = await import('./gpuwalls.js'), { wallPicks } = await import('./wallvariants.js');
  const G = await import('./gpuglass.js');
  // The wall materials are baked into textures once, by the GPU (gpuwalls.js).
  const picks = wallPicks(), baked = await W.bakeWalls(renderer, W.pairsFor(picks), { res: 512 });   // phones too: the detail is the point
  // Windows light the snow in front of them; set up before any snow material is built.
  if (L && houses) console.log('window light pools:', G.setupWindowLight(L, houses));
  // Make sure the walls compile on this device; if not, use the earlier (procedural) walls.
  let wallsOK = await compilesHere(renderer, W.wallNodeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), { baked, picks }));
  if (!wallsOK) console.warn('baked walls failed to compile here; using the procedural walls');
  const cache = new Map();
  const conv = (mat, inst) => {
    if (!mat || mat.isNodeMaterial) return mat;
    const key = inst ? mat.uuid + 'i' : mat;
    if (cache.has(key)) return cache.get(key);
    mat.__instanced = inst;
    let out = mat;
    if (mat.userData?.snowLook) out = M.snowNodeMaterial(mat);
    else if (mat.userData?.building === 'body') out = wallsOK ? W.wallNodeMaterial(mat, { baked, picks }) : M.wallNodeMaterial(mat);
    else if (mat.userData?.building === 'glass') out = G.glassNodeMaterial(mat);
    else if (mat.userData?.fur) out = M.furNodeMaterial(mat);
    else if (mat.userData?.skinSnow) out = M.skinSnowNodeMaterial(mat);
    if (out !== mat && mat.userData?.building) out.userData.building = mat.userData.building;
    cache.set(key, out);
    return out;
  };
  scene.traverse((o) => { if (o.material?.userData?.fur) M.prepFurMesh(o); });
  scene.traverse((o) => { if (o.material) o.material = Array.isArray(o.material) ? o.material.map((x) => conv(x, !!o.isInstancedMesh)) : conv(o.material, !!o.isInstancedMesh); });
  return cache.size;
}

// Compile a material on a tiny wall-like mesh and report whether the GPU accepted it (shader
// errors only show up as validation errors on the device, not as exceptions).
async function compilesHere(renderer, material) {
  const dev = renderer.backend?.device;
  const g = new THREE.BoxGeometry(1, 1, 1), n = g.attributes.position.count;
  const fill = (k, v) => new THREE.BufferAttribute(new Float32Array(n * k).fill(v), k);
  g.setAttribute('color', fill(3, 0.8)); g.setAttribute('aSurf', fill(1, 9)); g.setAttribute('aBand', fill(1, 0)); g.setAttribute('aAlong', fill(1, 1));
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
  cam.position.set(0, 0, 3); scene.add(new THREE.Mesh(g, material));
  let ok = true;
  if (dev) dev.pushErrorScope('validation');
  try { await renderer.compileAsync(scene, cam); } catch (e) { console.warn(e); ok = false; }
  if (dev) { const err = await dev.popErrorScope(); if (err) { console.warn(err.message); ok = false; } }
  g.dispose();
  return ok;
}

// The footprint map and the deformable snow layer round the Grinch.
export async function portSnow(trail, layer) {
  const N = await import('three/tsl');
  const M = await import('./gpumats.js');
  trail.toGPU(THREE, N);
  layer.uniforms.uTrail.value = trail.texture;
  const mat = M.snowLayerNodeMaterial(layer);
  layer.material = mat;
  for (const t of layer.tiles) t.mesh.material = mat;
}

// The redesigned snow (gpusnow.js): continuous GPU snow cover and compute-driven snowfall.
export async function gpuSnow(L, trail, layer, scene, camera, renderer, { lite }) {
  const S = await import('./gpusnow.js');
  const map = S.bakeSnowMap(L);
  const cover = S.makeSnowCover(map, trail, { lite });
  scene.add(cover.mesh);
  layer.group.visible = false;
  layer.update = (px, pz) => cover.update(camera.position.x, camera.position.z, px, pz);   // no CPU tiles
  // Compute snowfall, replacing the main sprite flakes (soft near flakes and spindrift stay).
  let fall = null;
  const mainFlakes = [];
  scene.traverse((o) => { if (o.isPoints && o.material?.uniforms?.uLamps && !('NEAR' in (o.material.defines ?? {})) && !('DRIFT' in (o.material.defines ?? {}))) mainFlakes.push(o); });
  if (mainFlakes[0] && !new URLSearchParams(location.search).has('nocompute')) {
    try {
      fall = S.makeComputeSnow(map, mainFlakes[0].material.uniforms, { count: lite ? 9000 : 22000 });
      scene.add(fall.mesh);
      if (mainFlakes[0].userData.portedTo) mainFlakes[0].userData.portedTo.visible = false;
    } catch (e) { console.warn('compute snow unavailable:', e); fall = null; }
  }
  return {
    tick(dt) {
      if (!fall) return;
      try { fall.update(renderer, dt); } catch (e) { console.warn('compute snow failed:', e); fall.mesh.visible = false; fall = null; }
    },
  };
}

export function noAOWrites() {}   // (no longer needed: AO reads depth only)
