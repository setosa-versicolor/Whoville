import * as THREE from 'three';

// The trail map: a world-space texture that remembers where snow has been disturbed.
//   R = compression (footprints, furrows), 0..1 of the local snow depth
//   G = added snow (rims pushed up around prints, mounds from fallen clumps)
// It tiles every `size` meters (toroidal), so it covers wherever the Grinch goes.
// Fresh snowfall slowly fills everything back in.
const STAMP_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const STAMP_FS = /* glsl */ `
varying vec2 vUv;
uniform float uPress, uRim, uMode;
void main() {
  vec2 q = (vUv - 0.5) * 2.0 * 1.7;          // footprint edge at |q| = 1
  if (uMode < 0.5) {
    // Foot: a rounded oval, slightly wider at the toe.
    q.y *= 1.0 + 0.18 * q.x;
    float d = length(q);
    float press = (1.0 - smoothstep(0.72, 1.0, d)) * uPress;
    float rim = smoothstep(0.85, 1.05, d) * (1.0 - smoothstep(1.05, 1.6, d)) * uRim;
    gl_FragColor = vec4(press, rim, 0.0, 1.0);
  } else {
    // Mound: a soft dome of extra snow.
    float d = length(q) / 1.6;
    gl_FragColor = vec4(0.0, (1.0 - smoothstep(0.0, 1.0, d)) * uRim, 0.0, 1.0);
  }
}`;

export class TrailMap {
  constructor(size = 64, res = 1024, refillSeconds = 150) {
    this.size = size; this.res = res; this.refill = 1 / refillSeconds;
    this.rt = new THREE.WebGLRenderTarget(res, res, {
      type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    });
    this.texture = this.rt.texture;
    this.camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);

    // Decay pass: dst = dst * (1 - k) everywhere.
    this.decayMat = new THREE.ShaderMaterial({
      uniforms: { uK: { value: 0 } },
      vertexShader: STAMP_VS,
      fragmentShader: 'uniform float uK; void main() { gl_FragColor = vec4(uK); }',
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      depthTest: false, depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.decayMat);
    quad.position.set(0.5, 0.5, 0);
    this.decayScene = new THREE.Scene(); this.decayScene.add(quad);

    // Stamps: a pool of quads drawn with MAX blending, so deeper prints win.
    this.stampScene = new THREE.Scene();
    this.pool = [];
    const geo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 128; i++) {
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        uniforms: { uPress: { value: 0 }, uRim: { value: 0 }, uMode: { value: 0 } },
        vertexShader: STAMP_VS, fragmentShader: STAMP_FS,
        blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendEquationAlpha: THREE.MaxEquation,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false,
      }));
      m.visible = false; m.frustumCulled = false;
      this.stampScene.add(m); this.pool.push(m);
    }
    this.queue = [];
    this.needsClear = true;
  }

  // A footprint at three.js (x, z), long axis along `heading` (world angle), sizes in meters.
  stamp(x, z, heading, len, wid, press, rim) { this.queue.push({ x, z, rot: -heading, len, wid, press, rim, mode: 0 }); }
  // A mound of snow (e.g. a clump that fell off a roof).
  mound(x, z, radius, height) { this.queue.push({ x, z, rot: 0, len: radius * 2, wid: radius * 2, press: 0, rim: height, mode: 1 }); }

  update(renderer, dt) {
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear;
    const prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rt);
    if (this.needsClear) { renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false); this.needsClear = false; }
    this.decayMat.uniforms.uK.value = 1 - Math.exp(-dt * this.refill);
    renderer.render(this.decayScene, this.camera);

    // Expand stamps into wrapped copies, then draw in batches of the pool size.
    const draws = [];
    for (const s of this.queue) {
      const u = ((s.x / this.size) % 1 + 1) % 1, v = ((s.z / this.size) % 1 + 1) % 1;
      const ext = (Math.max(s.len, s.wid) * 1.7) / this.size;
      for (const du of [-1, 0, 1]) for (const dv of [-1, 0, 1]) {
        const cu = u + du, cv = v + dv;
        if (cu + ext < 0 || cu - ext > 1 || cv + ext < 0 || cv - ext > 1) continue;
        draws.push([s, cu, cv]);
      }
    }
    this.queue.length = 0;
    for (let i = 0; i < draws.length; i += this.pool.length) {
      const batch = draws.slice(i, i + this.pool.length);
      batch.forEach(([s, cu, cv], k) => {
        const m = this.pool[k];
        m.visible = true;
        m.position.set(cu, cv, 0);
        m.rotation.z = s.rot;
        m.scale.set((s.len * 1.7) / this.size, (s.wid * 1.7) / this.size, 1);
        m.material.uniforms.uPress.value = s.press;
        m.material.uniforms.uRim.value = s.rim;
        m.material.uniforms.uMode.value = s.mode;
      });
      renderer.render(this.stampScene, this.camera);
      for (const m of this.pool) m.visible = false;
    }
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAuto;
    renderer.setClearColor(prevColor, prevAlpha);
  }
}

// The WebGPU renderer's version: the same passes rebuilt with node materials. T is three/webgpu,
// N is three/tsl (passed in, so the WebGL path never loads them).
TrailMap.prototype.toGPU = function (T, N) {
  const { uv, uniform, vec2, vec4, float, length, smoothstep, select } = N;
  this.rt = new T.RenderTarget(this.res, this.res, {
    type: T.HalfFloatType, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping,
  });
  this.texture = this.rt.texture;
  const uK = uniform(0);
  this.decayMat = new T.MeshBasicNodeMaterial({
    blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.ZeroFactor, blendDst: T.OneMinusSrcColorFactor,
    blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false,
  });
  this.decayMat.colorNode = vec4(uK); this.decayMat.uniforms = { uK };
  this.decayScene.children[0].material = this.decayMat;
  const geo = this.pool[0].geometry;
  for (const m of this.pool) {
    const u = { uPress: uniform(0), uRim: uniform(0), uMode: uniform(0) };
    const mat = new T.MeshBasicNodeMaterial({
      blending: T.CustomBlending, blendEquation: T.MaxEquation, blendEquationAlpha: T.MaxEquation,
      blendSrc: T.OneFactor, blendDst: T.OneFactor, depthTest: false, depthWrite: false,
    });
    const q0 = uv().sub(0.5).mul(2 * 1.7);
    const q = vec2(q0.x, q0.y.mul(q0.x.mul(0.18).add(1)));
    const d = length(q);
    const press = float(1).sub(smoothstep(0.72, 1.0, d)).mul(u.uPress);
    const rim = smoothstep(0.85, 1.05, d).mul(float(1).sub(smoothstep(1.05, 1.6, d))).mul(u.uRim);
    const mound = float(1).sub(smoothstep(0, 1, length(q0).div(1.6))).mul(u.uRim);
    mat.colorNode = select(u.uMode.lessThan(0.5), vec4(press, rim, 0, 1), vec4(0, mound, 0, 1));
    mat.uniforms = u;   // same shape as the GLSL version: .uniforms.uPress.value etc.
    m.material = mat; m.geometry = geo;
  }
  this.needsClear = true;
  this.gpu = true;
};
