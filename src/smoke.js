import * as THREE from 'three';

// Chimney smoke for every building, near or far: one instanced mesh of soft billboard puffs,
// animated entirely in the vertex shader. Each chimney emits a few puffs that rise, swell,
// fade and drift downwind; gusts lean the plumes over.
const VS = /* glsl */ `
attribute vec3 aBase;     // chimney top (three.js world)
attribute float aSeed;
uniform float uTime, uGust;
uniform vec3 uWindDir;
varying float vAlpha;
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  float life = 7.0 + 3.0 * fract(aSeed * 7.13);
  float t = fract(uTime / life + aSeed);
  vec3 p = aBase;
  p.y += t * (5.0 - 2.5 * uGust) + 0.3;
  p += uWindDir * (t * t) * (2.5 + 9.0 * uGust);
  p.x += sin(uTime * 0.7 + aSeed * 40.0) * 0.4 * t;
  p.z += cos(uTime * 0.6 + aSeed * 31.0) * 0.4 * t;
  float size = 0.6 + t * 2.4;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += position.xy * size;                 // billboard in view space
  vAlpha = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.55, 1.0, t)) * 0.5;
  vUv = uv;
  vec4 mvPosition = mv;
  gl_Position = projectionMatrix * mv;
  #include <fog_vertex>
}`;
const FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying vec2 vUv;
#include <fog_pars_fragment>
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
  #include <fog_fragment>
}`;

export function chimneySmoke(tops, { perChimney = 3 } = {}) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('uv', quad.attributes.uv);
  const n = tops.length * perChimney, base = new Float32Array(n * 3), seed = new Float32Array(n);
  tops.forEach((p, i) => {
    const s0 = Math.random();
    for (let k = 0; k < perChimney; k++) {
      const j = i * perChimney + k;
      base.set([p.x, p.y, p.z], j * 3);
      seed[j] = (s0 + k / perChimney) % 1;
    }
  });
  geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 3));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
  geo.instanceCount = n;
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 }, uGust: { value: 0 }, uWindDir: { value: new THREE.Vector3(1, 0, 0) }, uColor: { value: new THREE.Color('#eef2f6') },
  }]);
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, fog: true }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return {
    mesh,
    update(t, wind, night) {
      uniforms.uTime.value = t;
      uniforms.uGust.value = wind.gust;
      if (wind.speed > 0.01) uniforms.uWindDir.value.copy(wind.vec).multiplyScalar(1 / wind.speed);
      uniforms.uColor.value.set(night ? '#7a849c' : '#eef2f6');
    },
  };
}
