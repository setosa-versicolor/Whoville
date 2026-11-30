import * as THREE from 'three';

// Falling snow and ground spindrift, both simulated on the GPU.
// Each flake has a random seed; its position is a closed-form function of time, the
// wind's accumulated offset (so gusts shove every flake together), and its own flutter.
// Positions wrap around the camera, so there is always snow wherever you look.
const VS = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime, uScale, uGust, uGround;
uniform vec3 uCam, uWind, uBox;
varying float vAlpha;
void main() {
  float ph = aSeed.x * 61.0 + aSeed.z * 17.0;
  vec3 p = aSeed.xyz * uBox;
#ifdef DRIFT
  // Spindrift: hugs the ground, races along faster than the wind average, skips and swirls.
  p.xz += uWind.xz * (1.25 + 0.4 * aSeed.w);
  p.y = pow(aSeed.y, 2.2) * uBox.y * (0.5 + uGust) + 0.25 * abs(sin(uTime * (2.0 + aSeed.w * 3.0) + ph));
  p.x += sin(uTime * 3.1 + ph) * 0.5;
  p.z += cos(uTime * 2.7 + ph * 1.3) * 0.5;
  vec3 rel = vec3(mod(p.x - uCam.x + uBox.x * 0.5, uBox.x) - uBox.x * 0.5, 0.0,
                  mod(p.z - uCam.z + uBox.z * 0.5, uBox.z) - uBox.z * 0.5);
  vec3 wp = vec3(uCam.x + rel.x, uGround + p.y, uCam.z + rel.z);
  float size = 0.05 + 0.07 * aSeed.y;
  float edge = 1.0 - smoothstep(0.3, 0.5, max(abs(rel.x) / uBox.x, abs(rel.z) / uBox.z));
  vAlpha = edge * smoothstep(0.45, 0.85, uGust) * 0.6;
#else
  // Flakes: fall at their own terminal speed, carried by the wind (light ones more),
  // with a lazy tumble that gets more violent when it gusts.
  float fall = 0.6 + aSeed.w * 0.9;
  p.y -= uTime * fall;
  p.xz += uWind.xz * (0.75 + 0.25 * aSeed.w);
  p.x += sin(uTime * (0.8 + aSeed.w) + ph) * 0.7 + sin(uTime * 2.3 + ph * 1.7) * 0.5 * uGust;
  p.z += cos(uTime * (0.6 + aSeed.y) + ph) * 0.7 + cos(uTime * 2.9 + ph) * 0.5 * uGust;
  p.y += sin(uTime * 1.1 + ph) * 0.3;
  vec3 rel = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 wp = uCam + rel;
  float size = 0.035 + 0.05 * aSeed.y;
  float edge = 1.0 - smoothstep(0.38, 0.5, max(abs(rel.x) / uBox.x, max(abs(rel.y) / uBox.y, abs(rel.z) / uBox.z)));
  vAlpha = edge * 0.9;
#endif
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vAlpha *= smoothstep(0.25, 1.2, -mv.z);
  gl_PointSize = max(1.0, size * uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.12, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

function makePoints(count, box, drift) {
  const geo = new THREE.BufferGeometry();
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const uniforms = {
    uTime: { value: 0 }, uScale: { value: 800 }, uGust: { value: 0 }, uGround: { value: 0 },
    uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector3() },
    uBox: { value: box }, uColor: { value: new THREE.Color('#ffffff') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
    defines: drift ? { DRIFT: 1 } : {},
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return { pts, uniforms };
}

export class Flakes {
  constructor(wind, { flakes = 16000, drift = 12000 } = {}) {
    this.wind = wind;
    this.fall = makePoints(flakes, new THREE.Vector3(70, 45, 70), false);
    this.drift = makePoints(drift, new THREE.Vector3(44, 1.8, 44), true);
    this.group = new THREE.Group();
    this.group.add(this.fall.pts, this.drift.pts);
    this.t = 0;
  }

  update(dt, camera, renderer, groundZ, night) {
    this.t += dt;
    const scale = (renderer.domElement.height / 2) / Math.tan((camera.fov * Math.PI) / 360);
    for (const u of [this.fall.uniforms, this.drift.uniforms]) {
      u.uTime.value = this.t;
      u.uScale.value = scale;
      u.uGust.value = this.wind.gust;
      u.uGround.value = groundZ;
      u.uCam.value.copy(camera.position);
      u.uWind.value.copy(this.wind.offset);
      u.uColor.value.set(night ? '#dfe8ff' : '#ffffff');
    }
  }
}
