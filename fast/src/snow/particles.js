import * as THREE from 'three';
import { noise1 } from './wind.js';

// Loose snow in the air: kicked-up powder, roof plumes, and falling clumps.
// Simple CPU physics per particle: gravity, drag toward the wind's velocity,
// a little turbulence, and collision with the snow surface.
const VS = /* glsl */ `
attribute float aSize; attribute float aAlpha;
uniform float uScale;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = max(1.0, aSize * uScale / -mv.z);
  // (A puff fades away as it comes close enough to fill the view.)
  vAlpha = aAlpha * smoothstep(0.2, 1.0, -mv.z) * (1.0 - smoothstep(0.09, 0.25, aSize / max(-mv.z, 0.01)));
  gl_Position = projectionMatrix * mv;
}`;
const FS = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

export class Particles {
  constructor(L, wind, trail, max = 6000) {
    Object.assign(this, { L, wind, trail, max });
    this.n = 0;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.size = new Float32Array(max); this.alpha0 = new Float32Array(max);
    this.grav = new Float32Array(max); this.drag = new Float32Array(max);
    this.clump = new Uint8Array(max);
    this.gnd = new Float32Array(max); this.frame = 0;
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aSize', this.sizeAttr);
    this.geo.setAttribute('aAlpha', this.alphaAttr);
    this.uniforms = { uScale: { value: 800 }, uColor: { value: new THREE.Color('#f4f8ff') } };
    this.points = new THREE.Points(this.geo, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false }));
    this.points.frustumCulled = false;
    this.t = 0;
  }

  // three.js coordinates throughout.
  spawn(x, y, z, vx, vy, vz, life, size, alpha, grav, drag, clump = 0) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = this.maxLife[i] = life; this.size[i] = size; this.alpha0[i] = alpha;
    this.grav[i] = grav; this.drag[i] = drag; this.clump[i] = clump;
    this.gnd[i] = this.ground(x, z);
  }

  // Surface of the snow at a three.js point.
  ground(x, z) { return this.L.topSurface(x, -z) + this.L.snowDepthAt(x, -z) * 0.8; }

  // Powder thrown up by a footstep. heading is the world angle he walks along.
  kick(x, z, y, heading, run, n = run ? 12 : 6) {
    const fx = Math.cos(heading), fz = -Math.sin(heading);
    for (let k = 0; k < n; k++) {
      const s = (run ? 2.6 : 1.3) * Math.random();
      const fine = Math.random() < 0.45;
      this.spawn(x + (Math.random() - 0.5) * 0.3, y + 0.05, z + (Math.random() - 0.5) * 0.3,
        fx * s + (Math.random() - 0.5) * 1.2, 1.2 + Math.random() * (run ? 2.4 : 1.4), fz * s + (Math.random() - 0.5) * 1.2,
        fine ? 1.6 + Math.random() * 1.5 : 0.6 + Math.random() * 0.6,
        fine ? 0.12 + Math.random() * 0.12 : 0.05 + Math.random() * 0.05,
        fine ? 0.35 : 0.9, fine ? 0.8 : 7, fine ? 2.4 : 0.6);
    }
  }

  // A ring of powder when something heavy lands.
  burst(x, z, y, n, strength = 1) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, s = strength * (1 + Math.random() * 2.5);
      this.spawn(x, y + 0.05, z, Math.cos(a) * s, 1 + Math.random() * 2.5 * strength, Math.sin(a) * s,
        1.2 + Math.random() * 1.8, 0.12 + Math.random() * 0.2, 0.4, 1.2, 2);
    }
  }

  // Gusts shake clumps of snow off the trees, with a puff of powder.
  trees(spots, dt) {
    const g = this.wind.gust;
    if (g < 0.5) return;
    const p = 0.05 * ((g - 0.5) / 0.5);
    for (const [x, z, y, s] of spots) {
      if (Math.random() > p * dt) continue;
      const a = Math.random() * Math.PI * 2, rr = 1.2 * s, top = y + (3 + Math.random() * 4) * s;
      const cx = x + Math.cos(a) * rr, cz = z + Math.sin(a) * rr;
      this.spawn(cx, top, cz, this.wind.vec.x * 0.1, -0.2, this.wind.vec.z * 0.1, 6, 0.45 + Math.random() * 0.3, 0.95, 9.8, 0.15, 1);
      for (let k = 0; k < 14; k++) this.spawn(cx, top, cz, this.wind.vec.x * 0.35 + (Math.random() - 0.5) * 1.5, Math.random() * 0.8, this.wind.vec.z * 0.35 + (Math.random() - 0.5) * 1.5, 1.6 + Math.random(), 0.25 + Math.random() * 0.3, 0.35, 0.6, 1.8);
    }
  }

  // Strong wind streams powder off the tops of the retaining walls. pts: [x, z, y] (three.js)
  walls(pts, dt) {
    const g = this.wind.gust;
    if (g < 0.4) return;
    const rate = 3 * Math.pow((g - 0.4) / 0.6, 1.2);
    for (const q of pts) {
      q[3] = (q[3] ?? Math.random()) + rate * dt;
      while (q[3] >= 1) {
        q[3] -= 1;
        this.spawn(q[0] + (Math.random() - 0.5) * 2.5, q[2] + 0.2, q[1] + (Math.random() - 0.5) * 2.5,
          this.wind.vec.x * 0.3, 0.2 + Math.random() * 0.6, this.wind.vec.z * 0.3, 1.2 + Math.random() * 1.2, 0.25 + Math.random() * 0.35, 0.22 + 0.2 * g, 0.3, 1.0);
      }
    }
  }

  // Little whirls of snow that chase down the streets in gusts.
  whirls(dt, around) {
    this.whirlList ??= [];
    const g = this.wind.gust;
    if (around && g > 0.5 && this.whirlList.length < 2 && Math.random() < 0.5 * ((g - 0.5) / 0.5) * dt) {
      const a = Math.random() * Math.PI * 2, d = 10 + Math.random() * 22;
      const x = around.x + Math.cos(a) * d, z = around.z + Math.sin(a) * d, y = this.ground(x, z);
      if (this.L.snowDepthAt(x, -z) > 0) this.whirlList.push({ x, z, y, r: 0.6 + Math.random() * 0.8, life: 3 + Math.random() * 2.5, age: 0, spin: Math.random() < 0.5 ? 1 : -1, acc: 0 });
    }
    for (const w of this.whirlList) {
      w.age += dt;
      w.x += this.wind.vec.x * 0.7 * dt + Math.sin(w.age * 2.3) * 0.6 * dt;
      w.z += this.wind.vec.z * 0.7 * dt + Math.cos(w.age * 1.9) * 0.6 * dt;
      w.y = this.ground(w.x, w.z);
      const env = Math.sin(Math.PI * Math.min(1, w.age / w.life));
      w.acc += 60 * env * dt;
      while (w.acc >= 1) {
        w.acc -= 1;
        const th = Math.random() * Math.PI * 2, rr = w.r * (0.6 + Math.random() * 0.6), sp = 5 * w.spin;
        this.spawn(w.x + Math.cos(th) * rr, w.y + Math.random() * 0.4, w.z + Math.sin(th) * rr,
          -Math.sin(th) * sp * rr + this.wind.vec.x * 0.5, 1.2 + Math.random() * 2.2, Math.cos(th) * sp * rr + this.wind.vec.z * 0.5,
          0.8 + Math.random() * 0.8, 0.14 + Math.random() * 0.18, 0.45, 0.7, 0.5);
      }
    }
    this.whirlList = this.whirlList.filter((w) => w.age < w.life);
  }

  // A puff of breath, drifting out ahead of him and fading. mouth: three.js position.
  breath(mouth, heading, night) {
    const fx = Math.cos(heading), fz = -Math.sin(heading);
    for (let k = 0; k < 7; k++) {
      this.spawn(mouth.x, mouth.y, mouth.z, fx * (0.5 + Math.random() * 0.4) + (Math.random() - 0.5) * 0.2, 0.15 + Math.random() * 0.1, fz * (0.5 + Math.random() * 0.4) + (Math.random() - 0.5) * 0.2,
        1.0 + Math.random() * 0.6, 0.12 + Math.random() * 0.1, night ? 0.16 : 0.22, -0.05, 1.4);
    }
  }

  // Snow thrown off his fur when he shakes.
  shakeOff(x, z, y, amount) {
    const n = Math.round(30 + 60 * amount);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 2.5;
      this.spawn(x + Math.cos(a) * 0.4, y + 0.8 + Math.random() * 1.4, z + Math.sin(a) * 0.4, Math.cos(a) * s, 0.5 + Math.random() * 1.8, Math.sin(a) * s,
        0.8 + Math.random() * 1.0, 0.06 + Math.random() * 0.1, 0.8, 4, 1.2);
    }
  }

  // Wind stripping powder off the roofs, and the odd clump sliding off the eaves.
  roofs(houses, dt) {
    const w = this.wind, g = w.gust;
    // Particles per second per roof: more the harder it blows, levelling off in a gale (a veil of
    // powder, not a wall of it).
    const plume = 15 * (1 - Math.exp(-7 * Math.max(0, g - 0.3) ** 2));
    const clumpChance = g > 0.62 ? 0.06 * (g - 0.62) / 0.38 : 0;
    const wx = w.vec.x / (w.speed || 1), wz = w.vec.z / (w.speed || 1);
    const wAng = Math.atan2(wz, wx);
    for (const h of houses) {
      const c = h.cap; if (!c) continue;
      h._acc = (h._acc ?? Math.random()) + plume * dt;
      while (h._acc >= 1) {
        h._acc -= 1;
        // Powder is stripped off the top and peels away from the downwind edge as a veil.
        const a = wAng + (Math.random() - 0.5) * 2.4, rr = c.r * (0.35 + 0.65 * Math.sqrt(Math.random()));
        const x = c.x + Math.cos(a) * rr, z = c.z + Math.sin(a) * rr;
        const y = c.base + (c.top - c.base) * Math.sqrt(Math.max(0, 1 - (rr / c.r) ** 2)) + 0.1;
        this.spawn(x, y, z,
          w.vec.x * 0.25 + (Math.random() - 0.5) * 0.8, 0.3 + Math.random() * 0.7, w.vec.z * 0.25 + (Math.random() - 0.5) * 0.8,
          0.9 + Math.random() * 1.2, 0.3 + Math.random() * 0.45, 0.24 + 0.1 * g, 0.25, 0.9);
      }
      if (Math.random() < clumpChance * dt) {
        // A clump breaks off the downwind eave and drops.
        const x = c.x + wx * c.r * 1.02, z = c.z + wz * c.r * 1.02;
        this.spawn(x, c.base, z, w.vec.x * 0.12, -0.3, w.vec.z * 0.12, 6, 0.55 + Math.random() * 0.3, 0.95, 9.8, 0.15, 1);
        for (let k = 0; k < 8; k++) this.spawn(x, c.base, z, w.vec.x * 0.3, Math.random(), w.vec.z * 0.3, 1.5, 0.2, 0.35, 0.6, 2);
      }
    }
  }

  update(dt) {
    this.t += dt; this.frame++;
    const w = this.wind, t = this.t;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3;
      this.life[i] -= dt;
      let x = this.p[j], y = this.p[j + 1], z = this.p[j + 2];
      // Drag pulls each particle toward the wind's velocity; fine powder follows it closely.
      const k = Math.min(1, this.drag[i] * dt);
      this.v[j] += (w.vec.x - this.v[j]) * k;
      this.v[j + 2] += (w.vec.z - this.v[j + 2]) * k;
      this.v[j + 1] -= this.grav[i] * dt;
      if (this.grav[i] < 2) this.v[j + 1] += (-0.35 - this.v[j + 1]) * k * 0.5;   // powder settles slowly
      // Turbulent eddies, stronger in gusts.
      const turb = (0.6 + 2.4 * w.gust) * dt * (this.clump[i] ? 0.1 : 1);
      this.v[j] += (noise1(t * 1.7 + i * 0.37) - 0.5) * turb * 4;
      this.v[j + 1] += (noise1(t * 1.3 + i * 0.71 + 40) - 0.5) * turb * 3;
      this.v[j + 2] += (noise1(t * 1.9 + i * 0.53 + 80) - 0.5) * turb * 4;
      x += this.v[j] * dt; y += this.v[j + 1] * dt; z += this.v[j + 2] * dt;
      // Ground height is refreshed every 4th frame per particle (clumps every frame).
      if (this.clump[i] || ((i + this.frame) & 3) === 0) this.gnd[i] = this.ground(x, z);
      const gnd = this.gnd[i];
      if (y < gnd && this.v[j + 1] < 0) {
        if (this.clump[i]) {
          // Thump: a burst of powder and a mound left in the snow.
          this.burst(x, z, gnd, 22, 0.8);
          this.trail.mound(x, z, 0.5 + this.size[i] * 0.6, 1.1);
        }
        this.life[i] = 0;
      }
      this.p[j] = x; this.p[j + 1] = y; this.p[j + 2] = z;
      if (this.life[i] <= 0) { this.kill(i); i--; }
    }
    const sz = this.sizeAttr.array, al = this.alphaAttr.array;
    for (let i = 0; i < this.n; i++) {
      const f = this.life[i] / this.maxLife[i];
      sz[i] = this.size[i] * (this.clump[i] ? 1 : 1 + (1 - f) * 0.8);   // powder spreads as it drifts
      al[i] = this.alpha0[i] * Math.min(1, f * 3) * Math.min(1, (1 - f) * 12 + 0.2);
    }
    this.geo.setDrawRange(0, this.n);
    // Upload only the live particles, and nothing at all when there are none.
    if (this.n) for (const a of [this.posAttr, this.sizeAttr, this.alphaAttr]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }

  kill(i) {
    const last = --this.n;
    if (i === last) return;
    for (let c = 0; c < 3; c++) { this.p[i * 3 + c] = this.p[last * 3 + c]; this.v[i * 3 + c] = this.v[last * 3 + c]; }
    this.life[i] = this.life[last]; this.maxLife[i] = this.maxLife[last]; this.size[i] = this.size[last];
    this.alpha0[i] = this.alpha0[last]; this.grav[i] = this.grav[last]; this.drag[i] = this.drag[last]; this.clump[i] = this.clump[last]; this.gnd[i] = this.gnd[last];
  }

  setScale(camera, renderer, night) {
    this.uniforms.uScale.value = (renderer.domElement.height / 2) / Math.tan((camera.fov * Math.PI) / 360);
    this.uniforms.uColor.value.set(night ? '#dbe5ff' : '#f4f8ff');
  }
}
