import * as THREE from 'three';

// The trail map: a world-space texture that remembers where snow has been disturbed.
//   R = compression (footprints, furrows), 0..1 of the local snow depth
//   G = added snow (rims pushed up around prints, mounds from fallen clumps)
// It tiles every `size` meters (toroidal), so it covers wherever Chuck goes.
// Fresh snowfall slowly fills everything back in.
const STAMP_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const STAMP_FS = /* glsl */ `
varying vec2 vUv;
uniform float uPress, uRim, uMode;
void main() {
  vec2 q = (vUv - 0.5) * 2.0 * 1.7;          // footprint edge at |q| = 1
  if (uMode < 0.5 || uMode > 2.5) {
    // Foot (or boot): a rounded oval, slightly wider at the toe.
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
    this.decayT = 0;
  }

  // A footprint at three.js (x, z), long axis along `heading` (world angle), sizes in meters.
  // extra (WebGPU): { side: -1 left / 1 right, kick: 0 walking .. 1 running, seed } shape the print;
  // boot: a townsperson's boot (an oval sole and heel, no toes), also a snowball's dent.
  stamp(x, z, heading, len, wid, press, rim, extra = {}) { this.queue.push({ x, z, rot: -heading, len, wid, press, rim, mode: extra.boot ? 3 : 0, side: extra.side ?? 0, kick: extra.kick ?? 0, seed: extra.seed ?? Math.random() }); }
  // A stretch of trench plowed through deep snow, from (x0, z0) to (x1, z1) (WebGPU; a print otherwise).
  furrow(x0, z0, x1, z1, wid, press, rim) {
    const len = Math.hypot(x1 - x0, z1 - z0) + wid * 0.6;
    this.queue.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, rot: -Math.atan2(-(z1 - z0), x1 - x0), len, wid, press, rim, mode: this.gpu ? 2 : 0, side: 0, kick: 0, seed: Math.random() });
  }
  // A mound of snow (e.g. a clump that fell off a roof).
  mound(x, z, radius, height) { this.queue.push({ x, z, rot: 0, len: radius * 2, wid: radius * 2, press: 0, rim: height, mode: 1, side: 0, kick: 0, seed: Math.random() }); }

  update(renderer, dt) {
    // Refilling is slow (minutes), so it's applied in steps of half a second rather than every frame:
    // one pass over the map instead of thirty. (Per frame the change was also below what the map's
    // half-float numbers can hold, so prints barely refilled at all on fast machines.)
    this.decayT += dt;
    const decay = this.decayT >= 0.5;
    // Loose snow (WebGPU, see gpusnow.js): it slides for a few seconds after anything new is
    // pressed or heaped into the snow, then the pass rests till the next disturbance.
    if (this.queue.length) this.awake = 4;
    const slump = this.slump && this.awake > 0;
    if (slump) this.awake -= dt;
    if (!decay && !this.queue.length && !this.needsClear) { if (slump) this.slump(renderer); return; }
    const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear;
    const prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rt);
    if (this.needsClear) { renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false); this.needsClear = false; }
    if (decay) {
      this.decayMat.uniforms.uK.value = 1 - Math.exp(-this.decayT * this.refill);
      // (The WebGPU refill varies with shelter and the snowfall: see gpusnow.js makeRefill.)
      if (this.decayMat.uniforms.uDT) { this.decayMat.uniforms.uDT.value = this.decayT * this.refill; this.decayMat.uniforms.uFall.value = this.wind?.snowfall ?? 0.5; }
      renderer.render(this.decayScene, this.camera);
      this.decayT = 0;
    }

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
        if (m.material.uniforms.uSeed) { m.material.uniforms.uSeed.value = s.seed; m.material.uniforms.uSide.value = s.side; m.material.uniforms.uKick.value = s.kick; m.material.uniforms.uAspect.value = s.len / s.wid; }
      });
      renderer.render(this.stampScene, this.camera);
      for (const m of this.pool) m.visible = false;
    }
    if (slump) this.slump(renderer);
    renderer.setRenderTarget(prevRT);
    renderer.autoClear = prevAuto;
    renderer.setClearColor(prevColor, prevAlpha);
  }
}

// The WebGPU renderer's version: the same passes rebuilt with node materials. T is three/webgpu,
// N is three/tsl (passed in, so the WebGL path never loads them).
TrailMap.prototype.toGPU = function (T, N) {
  const mix3 = N.mix;
  const { uv, uniform, vec2, vec4, float, length, smoothstep, select, mx_noise_float, vec3, max, min, abs, hash, floor, exp, clamp, positionWorld } = N;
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
    const u = { uPress: uniform(0), uRim: uniform(0), uMode: uniform(0), uSeed: uniform(0), uSide: uniform(0), uKick: uniform(0), uAspect: uniform(1) };
    const mat = new T.MeshBasicNodeMaterial({
      blending: T.CustomBlending, blendEquation: T.MaxEquation, blendEquationAlpha: T.MaxEquation,
      blendSrc: T.OneFactor, blendDst: T.OneFactor, depthTest: false, depthWrite: false,
    });
    const q0 = uv().sub(0.5).mul(2 * 1.7);       // x along the heading (toe at +1), y across; edge near 1
    const sd = u.uSeed.mul(97.3);
    const nz = (p, f, o) => mx_noise_float(vec3(p.mul(f), sd.add(o)));
    // ---- a footprint: heel, sole and three splayed toes, its outline crumbled by noise ----
    const ell = (c, r) => length(q0.sub(c).div(r));
    const heel = ell(vec2(-0.48, 0), vec2(0.42, 0.44)), sole = ell(vec2(0.12, 0), vec2(0.55, 0.52));
    const toe = (y) => ell(vec2(0.74, y), vec2(0.2, 0.17));
    const toes = min(min(toe(-0.32), toe(0.0)), toe(0.32));
    const boot = min(heel, ell(vec2(0.18, 0), vec2(0.72, 0.5)));
    const dFoot = select(u.uMode.greaterThan(2.5), boot, min(min(heel, sole), toes.mul(1.05))).add(nz(q0, 3.5, 1).mul(0.14)).add(nz(q0, 9, 2).mul(0.05));
    const inFoot = float(1).sub(smoothstep(0.78, 1.0, dFoot));
    // Walking sinks the heel; running digs in the toes. Packed snow is clumpy, not smooth.
    const heelT = smoothstep(0.3, -0.6, q0.x), toeT = smoothstep(0.2, 0.8, q0.x);
    const dig = mix3(float(0.82), float(1), heelT.mul(float(1).sub(u.uKick)).add(toeT.mul(u.uKick)));
    const press = inFoot.mul(dig).mul(nz(q0, 6, 3).mul(0.12).add(0.94)).mul(u.uPress);
    // Snow shoved up round the print, unevenly: mostly ahead and to the outside, in lumps.
    const ring = smoothstep(0.86, 1.05, dFoot).mul(float(1).sub(smoothstep(1.05, 1.75, dFoot)));
    const bias = clamp(q0.x.mul(u.uKick.mul(0.5).add(0.25)).add(q0.y.mul(u.uSide).mul(0.35)).add(0.75), 0.2, 1.6);
    const lumps = smoothstep(-0.25, 0.5, nz(q0, 5, 4)).mul(0.8).add(0.3);
    // Running flings a few clumps ahead.
    const clump = (k) => {
      const h1 = hash(sd.add(k * 13.1)), h2 = hash(sd.add(k * 7.7));
      const c = vec2(h1.mul(0.5).add(1.05), h2.sub(0.5).mul(0.9));
      return max(float(1).sub(length(q0.sub(c)).div(h2.mul(0.08).add(0.08))), 0).mul(u.uKick);
    };
    const flung = max(max(clump(1), clump(2)), clump(3)).mul(1.4);
    const rim = max(ring.mul(bias).mul(lumps), flung).mul(u.uRim);
    // ---- a stretch of furrow: a trench with lumpy walls, open at both ends ----
    // Its lumps are fixed to the ground, not to the stretch: a trench is drawn as many short
    // overlapping stretches, and lumps of their own put a step in its wall at every joint (a
    // sawtooth down the trench's side). The map repeats, so the noise is blended across its edge.
    const S = this.size, wpos = positionWorld.xy.mul(S);
    const wn = (f, o) => {
      const at = (dx, dy) => mx_noise_float(vec3(wpos.sub(vec2(dx, dy)).mul(f), o));
      const ax = smoothstep(S - 2, S, wpos.x), ay = smoothstep(S - 2, S, wpos.y);
      return mix3(mix3(at(0, 0), at(S, 0), ax), mix3(at(0, S), at(S, S), ax), ay);
    };
    const across = abs(q0.y), wall = wn(8, 5).mul(0.12);
    const ends = smoothstep(1.7, 1.25, abs(q0.x));
    // (The wall slopes over ~2.5 map texels: over one, a wall at a slant to the texels was stored as
    // a row of steps.)
    const trench = float(1).sub(smoothstep(0.45, 0.95, across.add(wall))).mul(ends);
    const fPress = trench.mul(wn(13, 6).mul(0.15).add(0.9)).mul(u.uPress);
    const fRim = smoothstep(0.8, 1.0, across.add(wall)).mul(float(1).sub(smoothstep(1.05, 1.6, across.add(wall)))).mul(ends)
      .mul(smoothstep(-0.3, 0.4, wn(10, 7)).mul(0.9).add(0.3)).mul(u.uRim);
    // ---- a mound (a clump that fell from a roof or branch) ----
    const mound = float(1).sub(smoothstep(0, 1, length(q0).div(1.6).add(nz(q0, 3, 8).mul(0.15)))).mul(u.uRim);
    // B: how fresh the snow is (just stirred up: loose and quick to slide, see gpusnow.js makeSlump),
    // 1 wherever anything was pressed or heaped. A: moving, 1 where snow was shoved up or thrown.
    const on = (a) => clamp(a.mul(12), 0, 1);
    const isPrint = u.uMode.lessThan(0.5).or(u.uMode.greaterThan(2.5));
    mat.colorNode = select(isPrint, vec4(press, rim, on(max(press, rim)), on(rim)), select(u.uMode.lessThan(1.5), vec4(0, mound, on(mound), on(mound)), vec4(fPress, fRim, on(max(fPress, fRim)), on(fRim))));
    mat.uniforms = u;   // same shape as the GLSL version: .uniforms.uPress.value etc.
    m.material = mat; m.geometry = geo;
  }
  this.needsClear = true;
  this.gpu = true;
};
