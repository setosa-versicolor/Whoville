// Shared GLSL for snow surfaces: a glitter of ice crystals that twinkles as the view moves.
export const SNOW_GLSL = /* glsl */ `
float snowHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 snowSparkle(vec3 wp, float amount) {
  vec2 cell = floor(wp.xz * 28.0);
  float h = snowHash(cell);
  vec3 vd = normalize(cameraPosition - wp);
  float tw = snowHash(cell + floor(vd.xz * 9.0 + vd.y * 5.0));
  float fade = 1.0 - smoothstep(12.0, 40.0, length(cameraPosition - wp));
  return vec3(1.0, 0.97, 0.9) * step(0.993, h) * step(0.55, tw) * 1.8 * fade * amount;
}
`;

// Give an ordinary MeshStandardMaterial the snow sparkle.
export function applySnowLook(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vSnowWorld;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  #ifdef USE_INSTANCING\n    vSnowWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n  #else\n    vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  #endif');
    sh.fragmentShader = 'varying vec3 vSnowWorld;\n' + SNOW_GLSL + sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n  totalEmissiveRadiance += snowSparkle(vSnowWorld, 1.0);');
  };
  mat.needsUpdate = true;
  return mat;
}
