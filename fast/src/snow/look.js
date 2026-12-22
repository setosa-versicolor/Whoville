import * as THREE from 'three';

// The look of snow, shared by every snowy surface (ground, terraces, drifts, roofs, the
// deformable layer round Chuck):
//   - micro-relief: soft lumps plus fine wind ripples running across the wind, bent into the
//     surface normal so it reads as snow even in flat light (fades out with distance)
//   - cool blue shadows and a little light "inside" shaded snow (fake subsurface scattering)
//   - contact darkening where snow meets walls, buildings and posts, from a baked top-down map
//   - a glitter of ice crystals that twinkles as the view moves, brighter where light hits it
export const SNOW_UNIFORMS = {
  uSnowAO: { value: null },                       // top-down occlusion map (set by world.js)
  uAOBox: { value: new THREE.Vector4(0, 0, 1, 1) }, // three.js x0, z0, width, depth
  uWindXZ: { value: new THREE.Vector2(-0.94, 0.34) }, // prevailing wind (toward the SSW), three.js xz
  uLightMap: { value: null },                     // top-down night light: lamp pools, window spill
  uNight: { value: 0 },                           // 0 by day, ~1 at night (flickers a little)
};
{
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;
  SNOW_UNIFORMS.uSnowAO.value = white;
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;
  SNOW_UNIFORMS.uLightMap.value = black;
}

export const SNOW_GLSL = /* glsl */ `
uniform sampler2D uSnowAO;
uniform sampler2D uLightMap;
uniform float uNight;
uniform vec4 uAOBox;
uniform vec2 uWindXZ;
float snowHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float snowNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(snowHash(i), snowHash(i + vec2(1, 0)), u.x), mix(snowHash(i + vec2(0, 1)), snowHash(i + vec2(1, 1)), u.x), u.y);
}
// Height of the snow's surface relief at a point (metres-ish, small).
float snowRelief(vec2 xz) {
  vec2 w = normalize(uWindXZ + 1e-4), c = vec2(-w.y, w.x);
  float along = dot(xz, w), across = dot(xz, c);
  // Wind ripples: long crests across the wind, wavy and broken up.
  float warp = snowNoise(xz * 0.35) * 2.5;
  float rip = sin(along * 3.1 + warp + snowNoise(vec2(across * 0.25, along * 0.1)) * 3.0);
  rip *= smoothstep(0.25, 0.7, snowNoise(xz * 0.12 + 7.0));
  // Soft lumps.
  float lump = snowNoise(xz * 0.45) * 0.7 + snowNoise(xz * 1.3 + 3.1) * 0.3;
  return rip * 0.035 + lump * 0.12;
}
vec3 snowSparkle(vec3 wp, float amount) {
  vec2 cell = floor(wp.xz * 30.0);
  float h = snowHash(cell);
  vec3 vd = normalize(cameraPosition - wp);
  float tw = snowHash(cell + floor(vd.xz * 11.0 + vd.y * 6.0));
  float fade = 1.0 - smoothstep(10.0, 45.0, length(cameraPosition - wp));
  return vec3(1.0, 0.97, 0.9) * step(0.991, h) * step(0.5, tw) * 2.2 * fade * amount;
}
vec3 nightLight(vec3 wp) {
  vec2 uv = (wp.xz - uAOBox.xy) / uAOBox.zw;
  if (uNight < 0.01 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  return texture(uLightMap, uv).rgb * uNight;
}
// Bump from a height's screen-space slope (no tangents needed; works on any surface).
vec3 bumpNormal(vec3 surfPos, vec3 n, float h, float faceDir) {
  vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
// Trampled snow: overlapping boot prints at all angles, lumps, sled runners along streets.
float printAt(vec2 p, float seed) {
  vec2 c = floor(p / 0.48), f = p - c * 0.48;
  float best = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 cc = c + vec2(i, j), h = vec2(snowHash(cc + seed), snowHash(cc + seed + 7.1));
    if (snowHash(cc + seed + 3.3) < 0.55) continue;
    vec2 o = (vec2(i, j) + h) * 0.48 - f;
    float a = snowHash(cc + seed + 9.7) * 6.2832, ca = cos(a), sa = sin(a);
    vec2 q = vec2(ca * o.x - sa * o.y, sa * o.x + ca * o.y) / vec2(0.075, 0.15);
    best = max(best, 1.0 - smoothstep(0.15, 1.25, length(q)));   // a soft hollow, not an outline
  }
  return best;
}
float trampleH(vec2 xz) {
  float pr = max(printAt(xz, 0.0), printAt(xz + 0.23, 11.0) * 0.8);
  float lump = snowNoise(xz * 2.3) * 0.5 + snowNoise(xz * 6.1) * 0.25;
  return lump * 0.035 - pr * 0.05;
}
// Slush: wet, darker, glossy patches (more of it in the warmth by walls and doors).
float slushAt(vec2 xz, float edge) {
  float n = snowNoise(xz * 0.45 + 3.0) * 0.65 + snowNoise(xz * 1.7) * 0.35;
  return smoothstep(0.62, 0.78, n + edge * 0.35);
}
float snowAO(vec3 wp) {
  vec2 uv = (wp.xz - uAOBox.xy) / uAOBox.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  return texture(uSnowAO, uv).r;
}
`;

// Patch an already-prepared standard-material shader (vSnowWorld must be set in the vertex
// shader). sparkle: a GLSL float expression for the sparkle amount.
export function patchSnowFragment(sh, { sparkle = '1.0', relief = '1.0', ao = true, wall = false, cliffs = false, street = false, lights = true, trample = street ? '1.0' : null } = {}) {
  const edgeExpr = street ? 'smoothstep(0.62, 0.95, abs(vStreetUV.x) / max(1.0, vStreetHalfW))' : '0.0';
  Object.assign(sh.uniforms, SNOW_UNIFORMS);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
  {
    // Bend the normal by the snow's micro-relief (only on upward-facing snow, near the camera).
    vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    float up = smoothstep(0.35, 0.8, nW.y) * (1.0 - smoothstep(25.0, 70.0, length(cameraPosition - vSnowWorld))) * (${relief});
    if (up > 0.0) {
      float e = 0.06, h0 = snowRelief(vSnowWorld.xz);
      vec2 g = vec2(snowRelief(vSnowWorld.xz + vec2(e, 0.0)) - h0, snowRelief(vSnowWorld.xz + vec2(0.0, e)) - h0) / e;
      normal = normalize(normal + (viewMatrix * vec4(-g.x, 0.0, -g.y, 0.0)).xyz * up * 1.5);
    }
  }${trample ? `
  {
    // Trampled street snow: prints, lumps and runners show in the light (fading with distance).
    float tr = (${trample}) * (1.0 - smoothstep(18.0, 45.0, length(cameraPosition - vSnowWorld)));
    if (tr > 0.01) {
      float h = trampleH(vSnowWorld.xz) * tr * (1.0 - 0.7 * slushAt(vSnowWorld.xz, ${edgeExpr}));
      normal = bumpNormal(-vViewPosition, normal, h * 2.6, faceDirection);
    }
  }` : ''}`)
    .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
  ${ao ? 'diffuseColor.rgb *= mix(0.55, 1.0, snowAO(vSnowWorld));' : ''}
  ${trample ? `float snowWet = 0.0;
  {
    float tr = ${trample};
    float pr = max(printAt(vSnowWorld.xz, 0.0), printAt(vSnowWorld.xz + 0.23, 11.0) * 0.8) * tr;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.88, 0.91, 0.97), pr * 0.7);
    snowWet = slushAt(vSnowWorld.xz, ${edgeExpr}) * tr;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.5, 0.53), snowWet);
  }` : ''}
  ${street ? `{
    // Cobblestones under packed snow: they show through in two worn tracks and in scuffed
    // patches; mortar lines between, each stone its own shade.
    vec2 q = vec2(vStreetUV.x, vStreetUV.y) * vec2(1.0 / 0.42, 1.0 / 0.36);
    float row = floor(q.y); q.x += fract(row * 0.5) * 1.0;
    vec2 cell = floor(q), f = fract(q);
    float h = snowHash(cell + row * 3.1);
    float edge = min(min(f.x, 1.0 - f.x) * 0.42, min(f.y, 1.0 - f.y) * 0.36);
    float mortar = 1.0 - smoothstep(0.012, 0.045, edge);
    vec3 stone = mix(vec3(0.47, 0.42, 0.40), vec3(0.62, 0.56, 0.50), h) * (0.9 + 0.2 * snowNoise(vSnowWorld.xz * 2.0));
    stone = mix(stone, vec3(0.30, 0.28, 0.28), mortar);
    float hw = max(1.0, vStreetHalfW);
    float a = abs(vStreetUV.x);
    // Two worn tracks (and a trodden middle), patchy where the snow drifts back.
    float track = max(exp(-pow((a - hw * 0.45) / 0.85, 2.0)), 0.6 * exp(-pow(a / 0.9, 2.0)));
    float patches = smoothstep(0.5, 0.78, snowNoise(vSnowWorld.xz * 0.35 + 11.0));
    float bare = clamp(track * (0.65 + 0.35 * snowNoise(vSnowWorld.xz * 0.9)) + patches * 0.6, 0.0, 1.0) * (1.0 - smoothstep(hw * 0.8, hw, a));
    // Far away the stones blur into their average colour instead of shimmering.
    float far = smoothstep(25.0, 90.0, length(cameraPosition - vSnowWorld));
    stone = mix(stone, vec3(0.55, 0.5, 0.47), far);
    diffuseColor.rgb = mix(diffuseColor.rgb * 0.96, stone, bare * 0.9);
  }` : ''}
  ${wall ? `float wallMix = vWall;
  ${cliffs ? `{
    // A crisp, ragged line between stone and snow (as in gpumats.js).
    float fy = abs(normalize(cross(dFdx(vSnowWorld), dFdy(vSnowWorld))).y), steep = sqrt(max(0.0, 1.0 - fy * fy)) / max(fy, 0.01);
    float amount = mix(vWall * smoothstep(0.5, 0.7, steep), 1.0, smoothstep(2.0, 2.4, steep));
    wallMix = smoothstep(-0.05, 0.05, amount - (0.3 + 0.4 * snowNoise(vSnowWorld.xz * 1.3 + vSnowWorld.y * 0.9)));
  }` : ''}
  {
    // Steep banks and retaining walls: rough-coursed stone, a little snow clinging to the ledges.
    vec3 q = vSnowWorld * vec3(1.25, 2.6, 1.25);
    float row = floor(q.y), off = fract(row * 0.5) * 2.0;
    vec3 cid = floor(q + vec3(off * 0.5, 0.0, off * 0.5));
    float h = snowHash(cid.xz + cid.y * 7.13);
    vec3 fq = fract(q + vec3(off * 0.5, 0.0, off * 0.5));
    float mortar = step(fq.y, 0.09) + step(max(abs(fq.x - 0.5), abs(fq.z - 0.5)), 0.035) * 0.0 + step(0.93, max(fq.x, fq.z));
    vec3 stone = mix(vec3(0.55, 0.47, 0.44), vec3(0.66, 0.6, 0.55), h) * (0.85 + 0.3 * snowNoise(vSnowWorld.xz * 0.7 + vSnowWorld.y));
    stone = mix(stone, vec3(0.36, 0.33, 0.32), clamp(mortar, 0.0, 1.0) * 0.8);
    float ledge = smoothstep(0.75, 0.95, fract(q.y)) * 0.6;
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(stone, vec3(0.95), ledge), wallMix);
  }` : ''}`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>${trample ? '\n  roughnessFactor = mix(roughnessFactor, 0.18, snowWet);' : ''}`)
    .replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
  {
    // Shadowed snow turns cool blue and glows a little from light scattered inside it.
    float dl = dot(reflectedLight.directDiffuse, vec3(0.333)), il = dot(reflectedLight.indirectDiffuse, vec3(0.333));
    float shade = 1.0 - smoothstep(0.0, 1.2, dl / (il * 1.3 + 1e-4));
    reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.76, 0.87, 1.2), shade);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.025, 0.045, 0.085) * shade;
  }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += snowSparkle(vSnowWorld, (${sparkle})${wall ? ' * (1.0 - wallMix)' : ''}${trample ? ' * (1.0 - snowWet)' : ''} * (uNight > 0.5 ? 0.25 + 3.0 * dot(nightLight(vSnowWorld), vec3(0.33)) : 1.0));${lights ? `
  {
    // Lamplight and window light pooled on the ground at night (up-facing surfaces only).
    vec3 nW2 = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    totalEmissiveRadiance += diffuseColor.rgb * nightLight(vSnowWorld) * smoothstep(0.2, 0.7, nW2.y) * 1.15;
  }` : ''}`);
  sh.fragmentShader = 'varying vec3 vSnowWorld;\n' + (wall ? 'varying float vWall;\n' : '') + (street ? 'varying vec2 vStreetUV;\nvarying float vStreetHalfW;\n' : '') + SNOW_GLSL + sh.fragmentShader;
}

// Give an ordinary MeshStandardMaterial the snow look.
export function applySnowLook(mat, opts = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vSnowWorld;\n' + (opts.wall ? 'attribute float aWall;\nvarying float vWall;\n' : '') +
      (opts.street ? 'attribute vec2 aStreetUV;\nvarying vec2 vStreetUV;\nuniform float uStreetHalfW;\nvarying float vStreetHalfW;\n' : '') + sh.vertexShader.replace(
      '#include <project_vertex>',
      (opts.wall ? '  vWall = aWall;\n' : '') + (opts.street ? '  vStreetUV = aStreetUV; vStreetHalfW = uStreetHalfW;\n' : '') + '#include <project_vertex>\n  #ifdef USE_INSTANCING\n    vSnowWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n  #else\n    vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  #endif');
    if (opts.street) sh.uniforms.uStreetHalfW = { value: opts.halfW ?? 3 };
    patchSnowFragment(sh, opts);
  };
  mat.customProgramCacheKey = () => 'snow-' + JSON.stringify(opts);
  mat.userData.snowLook = opts;   // the WebGPU path rebuilds the look as nodes (gpumats.js)
  mat.needsUpdate = true;
  return mat;
}
