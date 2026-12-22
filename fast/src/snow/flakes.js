import * as THREE from 'three';

// Falling snow and ground spindrift, simulated on the GPU.
// Each flake has a random seed; its position is a closed-form function of time, the wind's
// accumulated offset (so gusts shove every flake together) and its own flutter. Positions
// wrap around the camera, so there is always snow wherever you look.
//   fall  : the main snowfall, in a mix of sizes; the weather sets how many are falling
//   near  : a few big, soft, out-of-focus flakes drifting right past the camera
//   drift : spindrift racing along the ground in strong wind
// At night, flakes near a street lamp catch its warm light.
const MAX_LAMPS = 16;
const VS = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uScale, uGust, uGround, uFall;
uniform vec3 uCam, uWind, uBox;
uniform vec3 uLamps[${MAX_LAMPS}];
uniform float uLampCount;
varying float vAlpha;
varying float vGlint;
varying float vSoft;
void main() {
  float ph = aSeed.x * 61.0 + aSeed.z * 17.0;
  vec3 p = aSeed.xyz * uBox;
  float size;
#ifdef DRIFT
  // Spindrift: hugs the ground, races along faster than the wind average, skips and swirls.
  p.xz += uWind.xz * (1.25 + 0.4 * aSeed.w);
  p.y = pow(aSeed.y, 2.2) * uBox.y * (0.5 + uGust) + 0.25 * abs(sin(uTime * (2.0 + aSeed.w * 3.0) + ph));
  p.x += sin(uTime * 3.1 + ph) * 0.5;
  p.z += cos(uTime * 2.7 + ph * 1.3) * 0.5;
  vec3 rel = vec3(mod(p.x - uCam.x + uBox.x * 0.5, uBox.x) - uBox.x * 0.5, 0.0,
                  mod(p.z - uCam.z + uBox.z * 0.5, uBox.z) - uBox.z * 0.5);
  vec3 wp = vec3(uCam.x + rel.x, uGround + p.y, uCam.z + rel.z);
  size = 0.05 + 0.07 * aSeed.y;
  float edge = 1.0 - smoothstep(0.3, 0.5, max(abs(rel.x) / uBox.x, abs(rel.z) / uBox.z));
  vAlpha = edge * smoothstep(0.45, 0.85, uGust) * 0.6;
  vSoft = 0.0;
#else
  // Flakes fall at their own terminal speed, carried by the wind (light ones more), with a
  // lazy tumble that gets more violent when it gusts.
  float fall = 0.6 + aSeed.w * 0.9;
  p.y -= uTime * fall;
  p.xz += uWind.xz * (0.75 + 0.25 * aSeed.w);
  p.x += sin(uTime * (0.8 + aSeed.w) + ph) * 0.7 + sin(uTime * 2.3 + ph * 1.7) * 0.5 * uGust;
  p.z += cos(uTime * (0.6 + aSeed.y) + ph) * 0.7 + cos(uTime * 2.9 + ph) * 0.5 * uGust;
  p.y += sin(uTime * 1.1 + ph) * 0.3;
  vec3 rel = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 wp = uCam + rel;
  float edge = 1.0 - smoothstep(0.38, 0.5, max(abs(rel.x) / uBox.x, max(abs(rel.y) / uBox.y, abs(rel.z) / uBox.z)));
  // Mostly small flakes, some medium, a few big clumps.
  float k = fract(aSeed.x * 13.7 + aSeed.w * 3.1);
  size = 0.025 + 0.035 * aSeed.y + 0.07 * pow(k, 6.0);
  // The weather sets how many flakes are falling right now.
  float pick = fract(aSeed.z * 7.31 + aSeed.y * 2.7), shown = step(pick, uFall);
  vAlpha = edge * 0.9 * shown;
  #ifdef NEAR
    size = 0.14 + 0.22 * aSeed.y;
    vAlpha = edge * 0.28 * step(pick, min(uFall, 0.5));   // (never a face full of them)
    vSoft = 1.0;
  #else
    vSoft = 0.0;
  #endif
#endif
  // Lamplight: flakes passing near a lamp glint warm.
  float glint = 0.0;
  for (int i = 0; i < ${MAX_LAMPS}; i++) {
    if (float(i) >= uLampCount) break;
    float d = length(wp - uLamps[i]);
    glint += pow(max(0.0, 1.0 - d / 7.0), 2.0);
  }
  vGlint = min(1.0, glint);
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vAlpha *= smoothstep(0.25, 1.2, -mv.z) * (1.0 + vGlint * 0.8);
  gl_PointSize = max(1.0, size * uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying float vGlint;
varying float vSoft;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = mix(smoothstep(0.5, 0.12, d), smoothstep(0.5, 0.0, d) * (0.6 + 0.4 * smoothstep(0.5, 0.3, d)), vSoft) * vAlpha;
  if (a < 0.01) discard;
  vec3 c = mix(uColor, vec3(1.0, 0.86, 0.6), vGlint * 0.85);
  gl_FragColor = vec4(c * (1.0 + vGlint * 0.6), a);
}`;

function makePoints(count, box, defines) {
  const geo = new THREE.BufferGeometry();
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const uniforms = {
    uTime: { value: 0 }, uScale: { value: 800 }, uGust: { value: 0 }, uGround: { value: 0 }, uFall: { value: 1 },
    uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() },   // (uWind: how far the wind has carried things; uVel: its velocity now)
    uBox: { value: box }, uColor: { value: new THREE.Color('#ffffff') },
    uLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector3()) }, uLampCount: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, defines });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return { pts, uniforms };
}

export class Flakes {
  constructor(wind, { flakes = 16000, drift = 12000, near = 500 } = {}) {
    this.wind = wind;
    this.fall = makePoints(flakes, new THREE.Vector3(70, 45, 70), {});
    this.near = makePoints(near, new THREE.Vector3(14, 10, 14), { NEAR: 1 });
    this.drift = makePoints(drift, new THREE.Vector3(44, 1.8, 44), { DRIFT: 1 });
    this.group = new THREE.Group();
    this.group.add(this.fall.pts, this.near.pts, this.drift.pts);
    this.t = 0;
    this.lamps = [];          // three.js positions of lamp globes (set by main)
    this.lampTimer = 0;
  }

  update(dt, camera, renderer, groundZ, night) {
    this.t += dt;
    const scale = (renderer.domElement.height / 2) / Math.tan((camera.fov * Math.PI) / 360);
    // Every half second, the lamps nearest the camera (at night only).
    this.lampTimer -= dt;
    if (this.lampTimer <= 0) {
      this.lampTimer = 0.5;
      const near = night ? this.lamps.map((p) => [p, p.distanceToSquared(camera.position)]).filter((e) => e[1] < 60 * 60).sort((a, b) => a[1] - b[1]).slice(0, MAX_LAMPS) : [];
      for (const s of [this.fall, this.near, this.drift]) {
        near.forEach(([p], i) => s.uniforms.uLamps.value[i].copy(p));
        s.uniforms.uLampCount.value = near.length;
      }
    }
    for (const u of [this.fall.uniforms, this.near.uniforms, this.drift.uniforms]) {
      u.uTime.value = this.t;
      u.uScale.value = scale;
      u.uGust.value = this.wind.gust;
      u.uFall.value = this.wind.snowfall ?? 1;
      u.uGround.value = groundZ;
      u.uCam.value.copy(camera.position);
      u.uWind.value.copy(this.wind.offset); u.uVel.value.copy(this.wind.vec);
      u.uColor.value.set(night ? '#dfe8ff' : '#ffffff');
    }
  }
}
