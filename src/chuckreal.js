// Chuck, toward realism (the design studio's ?kind=chuck look; the game keeps its own for now).
//
//   HAIR CARDS   each strand of his coat becomes a card carrying a dozen fine tapered hairs (a
//                texture with see-through gaps between them), so the coat is dense and soft at
//                its edges instead of a pile of green ribbons. Each hair is shaded as a round
//                fibre (a normal map across it), not a flat leaf.
//   FUR SHADING  light runs along hair: a glossy highlight stretched across the strands
//                (anisotropic), roots shadowed deep in the coat, tips catching the light and
//                paler, yellower; a soft sheen at grazing angles.
//   STUDIO LIGHT soft light from all round (a studio environment with a big softbox), a soft
//                key light that casts shadows, a cool rim from behind, ambient occlusion in
//                every crease, and film-like tone mapping.
import * as THREE from 'three/webgpu';
import { texture, uv, attribute, vec2, vec3, vec4, float, mix, dot, smoothstep, clamp, fract, floor, sin, step, reference, positionLocal, normalMap, pass, mrt, output, normalView } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { furNodeMaterial, prepFurMesh } from './gpumats.js';

// ---------- hair cards ----------
// A card's texture: u across it, v from root (0) to tip (1). alpha: G = coverage, R = each hair's
// own shade; normal: each hair as a little cylinder (tangent-space normals across it).
let cards = null;
export function hairCardTextures() {
  if (cards) return cards;
  const W = 128, H = 512, HAIRS = 8;
  const rnd = mulberry(7);
  const hairs = [];
  for (let k = 0; k < HAIRS; k++) {
    const x0 = (k + 0.5 + (rnd() - 0.5) * 0.8) / HAIRS;
    hairs.push({ x0, bend: (rnd() - 0.5) * 0.12 + (0.5 - x0) * 0.25, len: 0.62 + rnd() * 0.38, w: (4 + rnd() * 3) / W, shade: 0.75 + rnd() * 0.5, wave: rnd() * 6 });
  }
  const A = new Uint8ClampedArray(W * H * 4), Nm = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = 1 - (y + 0.5) / H;   // (canvas row 0 is the tip: the texture is flipped)
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, i = (y * W + x) * 4;
      let best = 0, across = 0, shade = 1;
      for (const h of hairs) {
        if (v > h.len) continue;
        const t = v / h.len;
        // (tips drawn in toward the middle of the card, as a lock's do; a slight wave along it)
        const cx = h.x0 + h.bend * t * t + Math.sin(t * 5 + h.wave) * 0.008;
        const hw = h.w * (1 - Math.pow(t, 1.6) * 0.92);
        const d = (u - cx) / hw;
        if (Math.abs(d) < 1) { const c = 1 - Math.pow(Math.abs(d), 4); if (c > best) { best = c; across = d; shade = h.shade * (0.85 + 0.15 * (1 - t)); } }
      }
      A[i] = Math.min(255, shade * 170); A[i + 1] = best * 255; A[i + 2] = 0; A[i + 3] = 255;
      const nx = across * 0.85, nz = Math.sqrt(Math.max(0, 1 - nx * nx));
      Nm[i] = (nx * 0.5 + 0.5) * 255; Nm[i + 1] = 128; Nm[i + 2] = (nz * 0.5 + 0.5) * 255; Nm[i + 3] = 255;
    }
  }
  const tex = (data, srgb) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    c.getContext('2d').putImageData(new ImageData(data, W, H), 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t;
  };
  cards = { alpha: tex(A, false), normal: tex(Nm, false) };
  return cards;
}
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// A fur mesh made ready for the hair-card look: wider cards (each holds many hairs now), with
// tangents for the stretched highlight.
// len: how much longer than the game's (the coat 1.55: longer and fuller; the velvet and brows less).
// (Marked on the mesh: a geometry's clones share its userData object.)
export function prepRealFur(mesh, { len = 1.55 } = {}) {
  if (!mesh.isInstancedMesh || mesh.userData.realFur || mesh.geometry.attributes.aLen) return;
  const g = mesh.geometry = mesh.geometry.clone();
  g.scale(1.5, len, 1);   // (wider, as it holds many hairs; and longer)
  g.computeVertexNormals(); g.computeTangents();
  prepFurMesh(mesh);      // (the per-strand values, and everything packed into few buffers)
  mesh.userData.realFur = true;
}


// The fur's material: the game's own (its sway in the wind, inertia, snow), relit as hair.
// color: this fur's own colour (linear rgb), in place of the coat's (the velvet on his face is
// his skin's green, without the coat's dark roots and pale tips; his brows are brown).
// lamps: as for furNodeMaterial (at night, lamps behind him glow through the tips).
export function realFurMaterial(src, { color = null, lamps = null } = {}) {
  const base = furNodeMaterial(src, { lamps }), C = hairCardTextures();
  const m = new THREE.MeshPhysicalNodeMaterial({ side: THREE.DoubleSide });
  m.vertexNode = base.vertexNode;
  m.emissiveNode = base.emissiveNode;
  const a = texture(C.alpha, uv()), t = attribute('aT', 'float');
  m.opacityNode = a.g; m.alphaTest = 0.25; m.alphaToCoverage = true;
  m.normalNode = normalMap(texture(C.normal, uv()));
  // Deep in the coat the roots are in each other's shadow; tips are paler and yellower.
  const depth = smoothstep(0.0, 0.75, t);
  let col = olive(base.colorNode).mul(mix(float(0.62), float(1), depth)).mul(a.r.mul(1.5));
  col = mix(col, col.mul(vec3(1.12, 1.1, 0.72)), smoothstep(0.55, 1.0, t).mul(0.55));
  if (color) col = vec3(...color).mul(mix(float(0.7), float(1.05), depth)).mul(a.r.mul(0.5).add(0.6));
  const sheen = color ? vec3(...color).mul(1.6) : vec3(0.25, 0.32, 0.18);
  m.colorNode = col;
  m.aoNode = mix(float(color ? 0.7 : 0.35), float(1), depth);
  m.roughnessNode = float(0.5);
  m.anisotropyNode = vec2(0.9, 0);
  m.specularIntensityNode = float(color ? 0.25 : 0.45);
  m.specularColorNode = vec3(0.85, 0.95, 0.7);
  m.sheenNode = sheen;
  m.sheenRoughnessNode = float(0.45);
  return m;
}

// His green, moved from the game's lime toward the concept art's olive: less saturated, the
// blue pulled down, a touch darker. Only the greens: snow on him stays white.
export function olive(c) {
  const l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  const graded = mix(vec3(l), c, 0.62).mul(vec3(1.0, 0.9, 0.62)).mul(0.92);
  return mix(c, graded, clamp(c.y.sub(c.z).mul(5), 0, 1));
}
// His bare skin (palms, soles, face) in the same olive.
export function realSkinMaterial(m) { m.colorNode = olive(m.colorNode); return m; }
// Snow caked on skin as he gets covered (the game's patches: cells of white that come in one by
// one as coverU.value goes from 0 to 1).
export function withSnowCover(m, coverU) {
  if (!coverU) return m;
  const pk = fract(sin(dot(floor(positionLocal.mul(14)), vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
  const cover = reference('value', 'float', coverU);
  m.colorNode = mix(m.colorNode, vec3(0.96, 0.98, 1.0), step(pk.add(0.002), cover.mul(0.9)).mul(0.9));
  return m;
}

// ---------- the studio ----------
// A studio environment: a soft grey-blue room, a big softbox up front to his right, a strip
// light behind, a warm grey floor (as an equirectangular image, for light from every side).
function studioEnvironment() {
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#f4f7fb'); g.addColorStop(0.45, '#d2dce4'); g.addColorStop(0.52, '#b9b6b0'); g.addColorStop(1, '#8e8a84');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const blob = (cx, cy, rx, ry, col) => { const r = x.createRadialGradient(cx, cy, 0, cx, cy, rx); r.addColorStop(0, col); r.addColorStop(1, 'rgba(255,255,255,0)'); x.save(); x.translate(cx, cy); x.scale(1, ry / rx); x.translate(-cx, -cy); x.fillStyle = r; x.fillRect(cx - rx, cy - rx, rx * 2, rx * 2); x.restore(); };
  // (u = 0.75 faces +z, where he looks; the softbox up and to his right, the rim strip behind.)
  blob(W * 0.69, H * 0.24, 150, 110, 'rgba(255,250,240,1)');
  blob(W * 0.69, H * 0.24, 70, 52, 'rgba(255,255,255,1)');
  blob(W * 0.23, H * 0.3, 120, 50, 'rgba(225,238,255,0.9)');
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Light the studio for him: returns { render(), dispose() }. target: where he stands (a Vector3).
export function studioLook(renderer, scene, camera, { lights = [] } = {}) {
  const saved = { tone: renderer.toneMapping, exp: renderer.toneMappingExposure, env: scene.environment, envI: scene.environmentIntensity, bg: scene.background, shadow: renderer.shadowMap.type, lights: lights.map((l) => l.intensity) };
  for (const l of lights) l.intensity *= 0.15;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0;   // (keeps his greens green)
  scene.environment = studioEnvironment(); scene.environmentIntensity = 0.85;
  scene.background = new THREE.Color('#cbd7e0');
  const key = new THREE.DirectionalLight('#fff4e6', 2.6); key.position.set(2.2, 4.2, 3.4); key.target.position.set(0, 1, 0);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 2.6, bottom: -0.6, near: 0.5, far: 12 });
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.01; key.shadow.radius = 5;
  const rim = new THREE.DirectionalLight('#dbe8ff', 1.6); rim.position.set(-2.5, 2.6, -3.5); rim.target.position.set(0, 1, 0);
  scene.add(key, key.target, rim, rim.target);
  // Ambient occlusion: every crease and contact a little darker (the scarf on his chest, under
  // his arms, between his toes, his feet on the floor).
  const Pipeline = THREE.RenderPipeline ?? THREE.PostProcessing;
  const pipe = new Pipeline(renderer);
  const sp = pass(scene, camera);
  sp.setMRT(mrt({ output, normal: normalView }));
  const aoPass = ao(sp.getTextureNode('depth'), sp.getTextureNode('normal'), camera);
  aoPass.radius.value = 0.35; aoPass.thickness.value = 0.6; aoPass.distanceExponent.value = 1.4; aoPass.scale.value = 1.1;
  const col = sp.getTextureNode('output');
  pipe.outputNode = vec4(col.rgb.mul(mix(float(1), aoPass.getTextureNode().r, 0.9)), col.a);
  return {
    key, rim,
    render() { pipe.render(); },
    dispose() {
      scene.remove(key, key.target, rim, rim.target); key.dispose(); rim.dispose();
      lights.forEach((l, i) => { l.intensity = saved.lights[i]; });
      renderer.toneMapping = saved.tone; renderer.toneMappingExposure = saved.exp;
      scene.environment = saved.env; scene.environmentIntensity = saved.envI ?? 1; scene.background = saved.bg;
      pipe.dispose?.();
    },
  };
}
