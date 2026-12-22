// The WebGPU renderer (?gpu=1), being brought up alongside the WebGL one. It uses three.js's
// node system (TSL) for materials and post-processing; on browsers without WebGPU it falls back
// to WebGL 2 by itself. Custom shaders are being ported one by one: until a part is ported it's
// drawn with plain materials (or hidden, for effects that can't run without their shader).
import * as THREE from 'three/webgpu';
import { If, pass, mrt, output, normalView, vec3, vec4, float, uniform, uv, Fn, mix, smoothstep, length, dot, renderOutput, hash, screenUV, time, reference, uniformArray, Loop, step, normalize, atan, max, min, exp, getViewPosition, cameraProjectionMatrixInverse, cameraWorldMatrix, cameraPosition, texture as tslTexture, int, convertToTexture } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { SURF, interleaveAttributes } from './buildmat.js';

// three.js works through every light for every pixel, even one that's switched off or too far away
// to reach it. Here a lamp's whole shading is skipped wherever none of its light arrives: the sum
// is the same, since those would have added exactly zero. (?lightskip=0 to compare.)
class NearLightsNode extends THREE.LightsNode {
  static get type() { return 'NearLightsNode'; }
  setupDirectLight(builder, lightNode, data) {
    const l = lightNode.light;
    if (!(l?.isPointLight || l?.isSpotLight)) { super.setupDirectLight(builder, lightNode, data); return; }
    const lightColor = vec3(data.lightColor).toVar();
    If(max(lightColor.r, max(lightColor.g, lightColor.b)).greaterThan(0), () => { super.setupDirectLight(builder, lightNode, { ...data, lightColor }); });
  }
}
class NearLighting extends THREE.Lighting {
  createNode(lights = []) { return new NearLightsNode().setLights(lights); }
}

export async function makeGpuRenderer(canvas, { lite }) {
  // (The town is drawn with 4 samples a pixel, in makeGpuPost. The canvas itself only ever gets the
  // finished picture, one full-screen triangle: there, more samples and a depth buffer are wasted.)
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, depth: false, alpha: false });
  if (new URLSearchParams(location.search).get('lightskip') !== '0') renderer.lighting = new NearLighting();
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
  const scenePass = pass(scene, camera, { samples: 4 });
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
  const uNight = uniform(1);
  // Glowing air round the lamps: the light the falling snow scatters toward the eye, integrated
  // exactly along each pixel's line of sight up to whatever it hits (so walls and roofs cut the
  // glow off where they should). Thicker when more snow is falling.
  let flakesU = null;
  scene.traverse((o) => { const u = o.material?.uniforms; if (!flakesU && o.isPoints && u?.uLamps && u?.uFall) flakesU = u; });
  if (flakesU && !new URLSearchParams(location.search).has('nohaze')) {
    const lamps = uniformArray(flakesU.uLamps.value, 'vec3'), count = reference('value', 'float', flakesU.uLampCount);
    const fallU = reference('value', 'float', flakesU.uFall), gust = reference('value', 'float', flakesU.uGust);
    const depthTex = scenePass.getTextureNode('depth');
    const haze = Fn(() => {
      const vp = getViewPosition(screenUV, depthTex.sample(screenUV).r, cameraProjectionMatrixInverse);
      const wpos = cameraWorldMatrix.mul(vec4(vp, 1)).xyz;
      const toP = wpos.sub(cameraPosition), tmax = min(length(toP), 160), dir = normalize(toP);
      const sum = float(0).toVar();
      // (Only over the lamps there are: none by day, so then it costs nothing.)
      Loop({ start: int(0), end: count.toInt(), type: 'int', condition: '<' }, ({ i }) => {
        const o = lamps.element(i).sub(cameraPosition), tc = dot(o, dir);
        const h = max(length(o.sub(dir.mul(tc))), 0.35);
        const I = atan(tmax.sub(tc).div(h)).sub(atan(tc.negate().div(h))).div(h);
        sum.addAssign(I.mul(exp(length(o).mul(-0.012))));
      });
      const density = fallU.mul(0.6).add(0.4).mul(gust.mul(0.5).add(1));
      return vec3(1.0, 0.66, 0.34).mul(sum).mul(density).mul(0.18).mul(uNight);
    })();
    lit = vec4(lit.rgb.add(haze), lit.a);
  }
  const bloomPass = bloom(lit, 0.5, 0.42, 2.6);
  // By day the glow is a faint 0.05 over only the very brightest spots, too little to see, so its
  // passes (a bright pass and ten blurs) are skipped then, and its stale image is weighted out.
  const uBloom = uniform(1), runBloom = bloomPass.updateBefore.bind(bloomPass);
  bloomPass.updateBefore = (frame) => { if (uBloom.value) runBloom(frame); };
  const graded = Fn(() => {
    const c = renderOutput(lit.add(bloomPass.mul(uBloom))).rgb.toVar();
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
  // Smooth the edges last (SMAA; the cheaper FXAA on phones), so fine detail doesn't shimmer.
  const noAA = new URLSearchParams(location.search).has('noaa');
  // (The graded image is already display-ready, 0 to 1, so the copy the smoothing reads is 8 bits
  // a channel, as the screen is, and has no depth buffer: half the memory traffic of the default.)
  const gradedTex = () => convertToTexture(graded, null, null, { type: THREE.UnsignedByteType, depthBuffer: false });
  pipe.outputNode = noAA ? graded : lite ? fxaa(gradedTex()) : smaa(gradedTex());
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
      uBloom.value = on ? 1 : 0;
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
  const Tr = await import('./gputrees.js');
  // The wall materials are baked into textures once, by the GPU (gpuwalls.js).
  const picks = wallPicks(), baked = await W.bakeWalls(renderer, W.pairsFor(picks), { res: 512 });   // phones too: the detail is the point
  // Windows light the snow in front of them; set up before any snow material is built.
  if (L && houses) console.log('window light pools:', G.setupWindowLight(L, houses));
  if (houses) {
    const B = await import('./gpulights.js'), h = B.bulbHalos(scene, houses);
    scene.userData.bulbs = h?.bulbs ?? null;
    const painted = h && L && new URLSearchParams(location.search).get('bulbglow') !== '0' ? B.paintBulbGlow(L, h.bulbs) : 0;   // (?bulbglow=0: without)
    console.log('bulb halos:', h?.count ?? 0, 'painted pools:', painted);
    houses.releaseBuild?.();   // (nobody needs the loose glass now)
  }
  // Make sure the walls compile on this device; if not, use the earlier (procedural) walls.
  const check = await W.compilesHere(renderer, W.wallNodeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), { baked, picks }));
  const wallsOK = check.ok && new URLSearchParams(location.search).get('walls') !== 'simple';   // (?walls=simple: the earlier walls)
  if (!wallsOK) {
    console.warn('baked walls failed to compile here; using the procedural walls:', check.msg);
    // Say so on screen too (phones have no console), small and out of the way; tap to dismiss.
    const el = document.createElement('div');
    el.textContent = 'Walls: simple fallback (' + check.msg.slice(0, 160) + ')';
    Object.assign(el.style, { position: 'fixed', left: '8px', bottom: '8px', maxWidth: '70vw', font: '11px system-ui', color: '#ffd0d0', background: 'rgba(40,0,0,.6)', padding: '3px 6px', borderRadius: '6px', zIndex: 50 });
    el.onclick = () => el.remove();
    document.body.appendChild(el);
  }
  let flakesU = null;   // the nearest-lamp list the game keeps for the flakes (fur backlight)
  scene.traverse((o) => { const u = o.material?.uniforms; if (!flakesU && o.isPoints && u?.uLamps && u?.uFall) flakesU = u; });
  const cache = new Map(), { fadeMask } = await import('./impostors-gpu.js');
  const conv = (mat, inst) => {
    if (!mat || mat.isNodeMaterial) return mat;
    const key = inst ? mat.uuid + 'i' : mat;
    if (cache.has(key)) return cache.get(key);
    mat.__instanced = inst;
    let out = mat;
    if (mat.userData?.snowLook) out = M.snowNodeMaterial(mat);
    else if (mat.userData?.building === 'body') out = wallsOK ? W.wallNodeMaterial(mat, { baked, picks }) : M.wallNodeMaterial(mat);
    else if (mat.userData?.building === 'glass') out = G.glassNodeMaterial(mat);
    else if (mat.userData?.garland && wallsOK) out = W.wallNodeMaterial(mat, { baked, picks, force: { surf: SURF.garland, paint: mat.color } });
    else if (mat.userData?.tree) out = Tr.treeNodeMaterial(mat);
    else if (mat.userData?.fur) out = M.furNodeMaterial(mat, { lamps: flakesU });
    else if (mat.userData?.skinSnow) out = M.skinSnowNodeMaterial(mat);
    if (out !== mat && mat.userData?.building) out.userData.building = mat.userData.building;
    if (out !== mat && mat.userData?.dither) out.maskNode = fadeMask(false);   // (near buildings dissolve in over their cards)
    cache.set(key, out);
    return out;
  };
  scene.traverse((o) => { if (o.material?.userData?.fur) M.prepFurMesh(o); });
  // Wall geometry: one vertex buffer instead of eight (see interleaveAttributes).
  // (?pack=0 turns this off, for tracking down device-specific problems.)
  if (new URLSearchParams(location.search).get('pack') !== '0') scene.traverse((o) => { if (o.isMesh && o.geometry?.attributes?.aSurf) interleaveAttributes(o.geometry); });
  scene.traverse((o) => { if (o.material) o.material = Array.isArray(o.material) ? o.material.map((x) => conv(x, !!o.isInstancedMesh)) : conv(o.material, !!o.isInstancedMesh); });
  return cache.size;
}

// The footprint map and the deformable snow layer round Chuck.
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
  // The game reads snow depth too (wading, tripping, footprints): include the baked drifts.
  {
    const F = map.fine, data = map.tex.image.data, W = map.tex.image.width, base = L.snowDepthAt;
    // (Bilinear, as the cover draws it. Where the rules give a thin or no layer, a stair, a deck,
    // the river, the swept ground round steps, they're exact, so they're kept as they are.)
    L.snowDepthAt = (x, y) => {
      const d = base(x, y);
      if (d <= 0.1) return d;
      const fx = (x - F.x0) / F.s, fy = (y - F.y0) / F.s, i = Math.floor(fx), j = Math.floor(fy);
      if (i < 0 || j < 0 || i >= F.nx - 1 || j >= F.ny - 1) return d;
      const u = fx - i, v = fy - j, at = (a, b) => data[((j + b) * W + i + a) * 4 + 1];
      return Math.max(0, (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v);
    };
  }
  const mainFlakes = [];
  scene.traverse((o) => { if (o.isPoints && o.material?.uniforms?.uLamps && !('NEAR' in (o.material.defines ?? {})) && !('DRIFT' in (o.material.defines ?? {}))) mainFlakes.push(o); });
  // The cover reflects the lamps nearest the camera (the flakes' list, kept up to date by the game).
  const cover = S.makeSnowCover(map, trail, { lite, lamps: mainFlakes[0]?.material.uniforms ?? null });
  scene.add(cover.mesh);
  layer.group.visible = false;
  layer.update = (px, pz) => cover.update(px, pz);   // no CPU tiles
  // Compute snowfall, replacing the main sprite flakes (soft near flakes and spindrift stay).
  let fall = null;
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

// Windows that show somewhere else (the bakery's: the shop from the square, the square from the
// shop). A render target, and a material that shows it at each pixel's place on screen, so the
// pane looks through to wherever the target's camera was.
export function portalKit() {
  return {
    target: (w, h) => new THREE.RenderTarget(w, h, { type: THREE.HalfFloatType }),
    material(rt, tint = [1, 1, 1]) {
      const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
      m.colorNode = tslTexture(rt.texture, screenUV).rgb.mul(vec3(...tint));
      return m;
    },
  };
}
