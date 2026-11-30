import * as THREE from 'three';

// Smooth 1D value noise in [0, 1].
function hash(n) { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }
export function noise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i) * (1 - u) + hash(i + 1) * u; }
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// A gusty wind off Mount Crumpit. Everything snowy reads from this.
//   gust   0..1   how hard it's blowing right now
//   vec    three.js velocity (m/s), horizontal
//   offset integral of vec over time (lets GPU particles follow gusts smoothly)
export class Wind {
  constructor() {
    this.t = 0; this.gust = 0; this.speed = 0; this.dir = 0;
    this.vec = new THREE.Vector3(); this.offset = new THREE.Vector3();
    this.override = null; // set 0..1 to pin the gust strength (testing)
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    const base = 0.22 + 0.25 * noise1(t * 0.03);
    const burst = Math.pow(noise1(t * 0.17 + 7.3), 3) * 1.5;   // occasional strong gusts
    const flutter = 0.14 * (noise1(t * 1.3 + 2.1) - 0.5);
    this.gust = this.override ?? clamp01(base + burst + flutter);
    this.speed = 1.5 + 11 * this.gust * this.gust;
    // Blows toward the south-southwest (down off Crumpit), swinging slowly.
    this.dir = ((200 + 30 * Math.sin(t * 0.021) + 14 * (noise1(t * 0.4) - 0.5)) * Math.PI) / 180;
    this.vec.set(Math.cos(this.dir) * this.speed, 0, -Math.sin(this.dir) * this.speed);
    this.offset.addScaledVector(this.vec, dt);
  }

  describe() {
    const kmh = Math.round(this.speed * 3.6);
    return `Wind ${kmh} km/h${this.gust > 0.65 ? ' · gusting' : ''}`;
  }
}
