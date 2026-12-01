import * as THREE from 'three';

// The look of snow, shared by every snowy surface (ground, terraces, drifts, roofs, the
// deformable layer round the Grinch):
//   - micro-relief: soft lumps plus fine wind ripples running across the wind, bent into the
//     surface normal so it reads as snow even in flat light (fades out with distance)
//   - cool blue shadows and a little light "inside" shaded snow (fake subsurface scattering)
//   - contact darkening where snow meets walls, buildings and posts, from a baked top-down map
//   - a glitter of ice crystals that twinkles as the view moves, brighter where light hits it
export const SNOW_UNIFORMS = {
  uSnowAO: { value: null },                       // top-down occlusion map (set by world.js)
  uAOBox: { value: new THREE.Vector4(0, 0, 1, 1) }, // three.js x0, z0, width, depth
  uWindXZ: { value: new THREE.Vector2(-0.94, 0.34) }, // prevailing wind (toward the SSW), three.js xz
};
{
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;
  SNOW_UNIFORMS.uSnowAO.value = white;
}

export const SNOW_GLSL = /* glsl */ `
uniform sampler2D uSnowAO;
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
float snowAO(vec3 wp) {
  vec2 uv = (wp.xz - uAOBox.xy) / uAOBox.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
  return texture(uSnowAO, uv).r;
}
`;

// Patch an already-prepared standard-material shader (vSnowWorld must be set in the vertex
// shader). sparkle: a GLSL float expression for the sparkle amount.
export function patchSnowFragment(sh, { sparkle = '1.0', relief = '1.0', ao = true, wall = false } = {}) {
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
  }`)
    .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
  ${ao ? 'diffuseColor.rgb *= mix(0.55, 1.0, snowAO(vSnowWorld));' : ''}
  ${wall ? `{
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
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(stone, vec3(0.95), ledge), vWall);
  }` : ''}`)
    .replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
  {
    // Shadowed snow turns cool blue and glows a little from light scattered inside it.
    float dl = dot(reflectedLight.directDiffuse, vec3(0.333)), il = dot(reflectedLight.indirectDiffuse, vec3(0.333));
    float shade = 1.0 - smoothstep(0.0, 1.2, dl / (il * 1.3 + 1e-4));
    reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.76, 0.87, 1.2), shade);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.025, 0.045, 0.085) * shade;
  }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += snowSparkle(vSnowWorld, (${sparkle})${wall ? ' * (1.0 - vWall)' : ''});`);
  sh.fragmentShader = 'varying vec3 vSnowWorld;\n' + (wall ? 'varying float vWall;\n' : '') + SNOW_GLSL + sh.fragmentShader;
}

// Give an ordinary MeshStandardMaterial the snow look.
export function applySnowLook(mat, opts = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vSnowWorld;\n' + (opts.wall ? 'attribute float aWall;\nvarying float vWall;\n' : '') + sh.vertexShader.replace(
      '#include <project_vertex>',
      (opts.wall ? '  vWall = aWall;\n' : '') + '#include <project_vertex>\n  #ifdef USE_INSTANCING\n    vSnowWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n  #else\n    vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  #endif');
    patchSnowFragment(sh, opts);
  };
  mat.customProgramCacheKey = () => 'snow-' + JSON.stringify(opts);
  mat.needsUpdate = true;
  return mat;
}
