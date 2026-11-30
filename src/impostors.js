import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Impostors: distant buildings drawn as flat cards showing a snapshot of the real thing.
//
// At startup every building prototype is photographed from VIEWS directions around it into
// one texture atlas. Far away, each building is a single camera-facing card that shows the
// snapshot nearest to the viewing angle, sampled slightly blurred and hazed like distance.
// Up close the card is swapped for the full 3D building (see houses.js).
//
// Window glow survives: the atlas alpha channel encodes 0 = empty, 0.5 = building, 1 = lit
// window, so at night the card darkens the walls but keeps the windows bright.

export const DITHER_GLSL = /* glsl */ `
float bayer4(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int k = i.x + i.y * 4;
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[k] + 0.5) / 16.0;
}
`;
const DITHER = DITHER_GLSL;

const VS = /* glsl */ `
attribute vec3 aPos;      // base centre of the building (three.js world)
attribute vec4 aInfo;     // facing (world angle), card width, card height, card bottom offset
attribute float aTile;    // atlas tile of view 0 (views follow consecutively)
attribute vec3 aTint;
attribute float aFade;    // 0 = card fully shown, 1 = fully replaced by the 3D building
varying float vFade;
uniform float uViews, uCols, uRows;
uniform vec2 uTile;        // one tile's size as a fraction of the atlas
varying vec2 vUv;
varying vec3 vTint;
#include <fog_pars_vertex>
void main() {
  vec3 toCam = cameraPosition - aPos;
  // Which snapshot? The camera's angle around the building, relative to its front.
  float az = atan(toCam.z, toCam.x) + aInfo.x;
  float step = 6.2831853 / uViews;
  float view = mod(floor(az / step + 0.5) + uViews * 4.0, uViews);
  // A card that turns to face the camera around the vertical axis.
  vec3 right = normalize(vec3(-toCam.z, 0.0, toCam.x));
  vec3 p = aPos + right * (position.x * aInfo.y) + vec3(0.0, aInfo.w + position.y * aInfo.z, 0.0);
  float idx = aTile + view;
  float col = mod(idx, uCols), row = floor(idx / uCols);
  vec2 tuv = clamp(vec2(1.0 - uv.x, uv.y), 0.005, 0.995);
  vUv = (vec2(col, row) + tuv) * uTile;
  vTint = aTint;
  vFade = aFade;
  vec4 mvPosition = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FS = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uLight;
uniform float uLift;
uniform float uBias, uHaze;
uniform vec3 uHazeColor;
varying vec2 vUv;
varying vec3 vTint;
varying float vFade;
#include <fog_pars_fragment>
${DITHER}
void main() {
  if (vFade > 0.001 && vFade > bayer4(gl_FragCoord.xy)) discard;   // complement of the building's dither
  vec4 c = texture(uAtlas, vUv, uBias);           // a positive bias = slightly blurred
  if (c.a < 0.28) discard;
  float lit = smoothstep(0.68, 0.9, c.a);          // lit windows
  float white = smoothstep(0.75, 0.95, min(c.r, min(c.g, c.b)));
  vec3 base = c.rgb * mix(vTint, vec3(1.0), white);
  vec3 col = mix(base * uLight + base * uLift, c.rgb * 1.6, lit);
  col = mix(col, uHazeColor, uHaze);              // a touch of distance haze
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// Photograph every prototype into an atlas. protos: Map key -> { parts: {body, glow, snow} }
export function buildAtlas(renderer, protos, materials, { lite = false } = {}) {
  const maxTex = renderer.capabilities.maxTextureSize;
  const size = !lite && maxTex >= 4096 ? 4096 : 2048;
  const VIEWS = lite ? 6 : 8;
  const TW = lite ? 64 : 96, TH = lite ? 96 : 144;
  const cols = Math.floor(size / TW), rows = Math.floor(size / TH);
  const keys = [...protos.keys()];
  if (keys.length * VIEWS > cols * rows) throw new Error('impostor atlas too small');

  const canHalf = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const rt = new THREE.WebGLRenderTarget(size, size, {
    type: canHalf ? THREE.HalfFloatType : THREE.UnsignedByteType,
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true,
  });
  rt.texture.generateMipmaps = false;   // build mips once, after all snapshots
  rt.texture.isHDR = canHalf;

  // A little photo studio: soft daylight from the front and above.
  const studio = new THREE.Scene();
  // Kept gentle so colours don't clip in the 8-bit atlas.
  // Lit like the game's daytime (the atlas is half-float, so bright colours don't clip).
  const hdr = !!rt.texture.isHDR;
  studio.add(new THREE.HemisphereLight('#d8ecff', '#f2ecff', hdr ? 1.4 : 1.0));
  const key = new THREE.DirectionalLight('#fff1dc', hdr ? 2.2 : 1.3); key.position.set(30, 40, 10); studio.add(key);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const alphaHalf = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.NoBlending, opacity: 0.5, depthWrite: false });
  const alphaOne = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.NoBlending, opacity: 1.0, depthWrite: false });
  const gl = renderer.getContext(), colorBuf = renderer.state.buffers.color;
  const prev = { rt: renderer.getRenderTarget(), tone: renderer.toneMapping, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
  renderer.autoClear = false;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.setScissorTest(false);
  renderer.clear(true, true, false);
  renderer.setScissorTest(true);

  const info = new Map();
  keys.forEach((k, pi) => {
    const { parts } = protos.get(k);
    const body = new THREE.Mesh(mergeGeometries(parts.body), materials.body);
    const glow = new THREE.Mesh(mergeGeometries(parts.glow), materials.glow);
    const snow = new THREE.Mesh(mergeGeometries(parts.snow), materials.snow);
    const group = new THREE.Group(); group.add(body, glow, snow); studio.add(group);
    // Frame the building: everything above the foundation.
    const box = new THREE.Box3().setFromObject(group);
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    let rxz = 0;
    for (const m of [body, snow]) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i += 3) rxz = Math.max(rxz, Math.hypot(p.getX(i) - cx, p.getZ(i) - cz));
    }
    const bottom = -0.4, H = box.max.y - bottom;
    const s = Math.max((2 * rxz * 1.08) / TW, (H * 1.06) / TH);
    const fw = TW * s, fh = TH * s;
    cam.left = -fw / 2; cam.right = fw / 2; cam.bottom = -fh / 2; cam.top = fh / 2; cam.updateProjectionMatrix();
    const midY = bottom + fh / 2;
    for (let v = 0; v < VIEWS; v++) {
      const th = (v / VIEWS) * Math.PI * 2;
      // Camera in building-local space at angle th from the front (+x), looking slightly down
      // at the middle of the card, so the snowy roofs show.
      const R = 120, el = 0.12;
      cam.position.set(cx + Math.cos(th) * R, midY + R * Math.tan(el), cz + Math.sin(th) * R);
      cam.lookAt(cx, midY, cz);
      cam.updateMatrixWorld();
      const t = pi * VIEWS + v, col = t % cols, row = Math.floor(t / cols);
      renderer.setViewport(col * TW, row * TH, TW, TH);
      renderer.setScissor(col * TW, row * TH, TW, TH);
      renderer.clear(true, true, false);
      renderer.render(studio, cam);                          // colour, alpha 1 where covered
      gl.colorMask(false, false, false, true); colorBuf.setLocked(true);
      studio.overrideMaterial = alphaHalf; renderer.render(studio, cam);          // alpha 0.5: building
      body.visible = snow.visible = false; studio.overrideMaterial = alphaOne;
      renderer.render(studio, cam);                                              // alpha 1: lit windows
      body.visible = snow.visible = true; studio.overrideMaterial = null;
      colorBuf.setLocked(false); colorBuf.setMask(true); gl.colorMask(true, true, true, true);
    }
    info.set(k, { tile: pi * VIEWS, width: fw, height: fh, bottom, cx, cz });
    studio.remove(group);
    body.geometry.dispose(); glow.geometry.dispose(); snow.geometry.dispose();
  });
  // Build the mip chain once (this is what makes far cards look softly blurred).
  rt.texture.generateMipmaps = true;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, 1, 1);
  renderer.render(new THREE.Scene(), cam);
  renderer.setRenderTarget(prev.rt);
  renderer.setViewport(0, 0, renderer.domElement.width / renderer.getPixelRatio(), renderer.domElement.height / renderer.getPixelRatio());
  renderer.setClearColor(prev.color, prev.alpha);
  renderer.autoClear = prev.auto;
  return { rt, texture: rt.texture, info, views: VIEWS, cols, rows, TW, TH, size };
}

// One draw call for every distant building.
export function impostorMesh(atlas, capacity) {
  const plane = new THREE.PlaneGeometry(1, 1); plane.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = plane.index;
  geo.setAttribute('position', plane.attributes.position);
  geo.setAttribute('uv', plane.attributes.uv);
  const attr = (n) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPos', attr(3)); geo.setAttribute('aInfo', attr(4)); geo.setAttribute('aTile', attr(1)); geo.setAttribute('aTint', attr(3)); geo.setAttribute('aFade', attr(1));
  geo.instanceCount = 0;
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uAtlas: { value: atlas.texture }, uViews: { value: atlas.views }, uCols: { value: atlas.cols }, uRows: { value: atlas.rows },
    uTile: { value: new THREE.Vector2(atlas.TW / atlas.size, atlas.TH / atlas.size) },
    uLight: { value: new THREE.Color(1, 1, 1) }, uLift: { value: 0 }, uBias: { value: 0.6 }, uHaze: { value: 0.05 }, uHazeColor: { value: new THREE.Color('#cfe0f0') },
  }]);
  uniforms.uAtlas.value = atlas.texture;
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: FS, fog: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}
