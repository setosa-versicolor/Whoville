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
  scenePass.setMRT(mrt({ output, normal: normalView }));
  const color = scenePass.getTextureNode('output');
  let lit = color;
  let aoPass = null;
  if (!lite) {
    aoPass = ao(scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), camera);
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
export async function convertMaterials(scene) {
  const M = await import('./gpumats.js');
  const cache = new Map();
  const conv = (mat, inst) => {
    if (!mat || mat.isNodeMaterial) return mat;
    const key = inst ? mat.uuid + 'i' : mat;
    if (cache.has(key)) return cache.get(key);
    mat.__instanced = inst;
    let out = mat;
    if (mat.userData?.snowLook) out = M.snowNodeMaterial(mat);
    else if (mat.userData?.building === 'body' && M.wallNodeMaterial) out = M.wallNodeMaterial(mat);
    else if (mat.userData?.building === 'glass' && M.glassNodeMaterial) out = M.glassNodeMaterial(mat);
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
