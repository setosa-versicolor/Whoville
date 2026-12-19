import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Post-processing, on top of the ordinary render:
//   - ambient occlusion (GTAO): soft contact shadows under eaves, in corners, between houses
//     and where buildings meet the snow (desktop only; it costs a second pass over the scene)
//   - bloom: lamps, lit windows, Christmas lights and signs glow and halo softly
//   - tone mapping (ACES, as before), then a storybook grade: warm highlights, cool blue
//     shadows, a touch more colour, a gentle vignette, and a faint film grain
// Phones get bloom (at half resolution) and the grade, without AO.
// URL: &post=0 turns it all off, &ao=0 just the AO.

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uNight: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uNight, uTime, uAspect; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      // Split toning: shadows lean blue (more at night), highlights lean warm.
      vec3 shadowTint = mix(vec3(0.94, 0.97, 1.06), vec3(0.86, 0.93, 1.12), uNight);
      vec3 lightTint = mix(vec3(1.03, 1.0, 0.96), vec3(1.06, 1.0, 0.9), uNight);
      c *= mix(shadowTint, lightTint, smoothstep(0.15, 0.75, l));
      // A little more colour, without pushing the snow off white.
      c = mix(vec3(l), c, 1.12 - 0.08 * smoothstep(0.75, 1.0, l));
      // Gentle vignette (round, whatever the screen shape).
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
      c *= mix(1.0, 1.0 - mix(0.22, 0.32, uNight), smoothstep(0.3, 0.85, length(d) * 1.35));
      // Faint grain, so gradients in the dark sky don't band.
      c += (hash(vUv * 1000.0 + fract(uTime) * 17.0) - 0.5) * 0.012;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

export function makePost(renderer, scene, camera, { lite = false, params } = {}) {
  if (params?.get('post') === '0') return { render: () => renderer.render(scene, camera), setSize() {}, setNight() {}, enabled: false };
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: lite ? 0 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  let ao = null;
  if (!lite && params?.get('ao') !== '0') {
    ao = new GTAOPass(scene, camera, size.x, size.y);
    ao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: 12 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    ao.blendIntensity = 0.85;
    composer.addPass(ao);
  }
  const bloomScale = lite ? 0.5 : 1;
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x * bloomScale, size.y * bloomScale), 0.2, 0.55, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  // Unlit glowing materials (lamp globes, bulbs, lanterns, signs; the moon and sky are left out).
  const glowMats = new Map();
  scene.traverse((o) => { const m = o.material; if (o.isMesh && m?.isMeshBasicMaterial && m.fog !== false && !m.map && !m.transparent && m.customProgramCacheKey?.() !== 'building-glass' && !glowMats.has(m)) glowMats.set(m, m.color.clone()); });
  let t = 0;
  return {
    enabled: true,
    render(dt = 0.016) { t += dt; grade.uniforms.uTime.value = t; composer.render(dt); },
    setSize(w, h) {
      const pr = renderer.getPixelRatio();
      composer.setPixelRatio(pr);   // (the resolution can change while playing: see adaptResolution in main.js)
      composer.setSize(w, h);
      if (ao) ao.setSize(w * pr, h * pr);
      bloom.resolution.set(w * pr * bloomScale, h * pr * bloomScale);
      grade.uniforms.uAspect.value = w / h;
    },
    setNight(on) {
      // Night: lights bloom generously; day: only the brightest glints.
      // Only emitters bloom: at night they're driven well above anything merely lit (see
      // boostGlow), so the threshold sits above lamplit snow.
      bloom.strength = on ? 0.5 : 0.05;
      bloom.threshold = on ? 2.6 : 3.2;
      bloom.radius = on ? 0.42 : 0.35;
      for (const [m, c] of glowMats) m.color.copy(c).multiplyScalar(on ? 2.9 : 1);
      grade.uniforms.uNight.value = on ? 1 : 0;
      if (ao) ao.blendIntensity = on ? 0.7 : 0.9;
    },
  };
}
