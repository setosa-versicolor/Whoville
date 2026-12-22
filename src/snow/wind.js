import * as THREE from 'three';

// Smooth 1D value noise in [0, 1].
function hash(n) { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }
export function noise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return hash(i) * (1 - u) + hash(i + 1) * u; }
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Weather off Mount Crumpit. Everything snowy reads from this.
// Mostly a light wind with small gusts; every few minutes a gale builds, blows hard
// for half a minute or so, then dies away.
//   gust   0..1   how hard it's blowing right now
//   vec    three.js velocity (m/s), horizontal
//   offset integral of vec over time (lets GPU particles follow gusts smoothly)
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export class Wind {
  constructor() {
    this.t = 0; this.gust = 0; this.speed = 0; this.dir = 0;
    this.vec = new THREE.Vector3(); this.offset = new THREE.Vector3();
    this.override = null;                      // set 0..1 to pin the strength (testing)
    this.gale = null;                          // { start, rise, hold, fall } while one is due or blowing
    this.scheduleGale(60 + Math.random() * 60);  // first gale a minute or two in
  }

  scheduleGale(delay) {
    this.gale = { start: this.t + delay, rise: 8 + Math.random() * 5, hold: 25 + Math.random() * 25, fall: 9 + Math.random() * 6 };
  }
  startGale() { this.scheduleGale(0); }
  get galeLevel() {
    const g = this.gale; if (!g) return 0;
    const t = this.t - g.start;
    return smooth(0, g.rise, t) * (1 - smooth(g.rise + g.hold, g.rise + g.hold + g.fall, t));
  }

  update(dt) {
    this.t += dt;
    const t = this.t;
    // Light wind: 8-20 km/h, with small gusts every so often.
    const light = 0.27 + 0.13 * noise1(t * 0.04) + 0.16 * Math.pow(noise1(t * 0.3 + 7.3), 3) + 0.05 * (noise1(t * 1.3 + 2.1) - 0.5);
    // Gale: hard and ragged.
    const hard = 0.84 + 0.12 * noise1(t * 0.7 + 3.7) + 0.06 * (noise1(t * 2.1) - 0.5);
    const env = this.galeLevel;
    this.gust = this.override ?? clamp01(light + (hard - light) * env);
    const g = this.gale;
    if (g && t > g.start + g.rise + g.hold + g.fall) this.scheduleGale(240 + Math.random() * 240);
    this.speed = 1.5 + 16 * this.gust * this.gust;          // ~5 km/h calm to ~63 km/h
    // Snowfall: light flurries and heavier spells over minutes, heaviest in a gale (but never so
    // thick that it hides the town).
    this.snowfall = this.snowOverride ?? Math.min(0.75, 0.18 + 0.62 * Math.pow(noise1(t * 0.006 + 11.3), 1.5) + 0.25 * noise1(t * 0.05 + 5.0) + 0.25 * env);
    // Blows toward the south-southwest (down off Crumpit), swinging slowly; veers in gales.
    this.dir = ((200 + 30 * Math.sin(t * 0.021) + 14 * (noise1(t * 0.4) - 0.5) + 15 * env * (noise1(t * 0.15 + 9) - 0.5)) * Math.PI) / 180;
    this.vec.set(Math.cos(this.dir) * this.speed, 0, -Math.sin(this.dir) * this.speed);
    this.offset.addScaledVector(this.vec, dt);
  }

  describe() {
    const kmh = Math.round(this.speed * 3.6);
    const word = kmh >= 45 ? 'gale' : kmh >= 30 ? 'strong' : kmh >= 18 ? 'breezy' : 'light';
    const s = this.snowfall ?? 0, snow = s > 0.65 ? 'heavy snow' : s > 0.45 ? 'snowing' : 'flurries';
    return `Wind ${kmh} km/h · ${word} · ${snow}`;
  }
}
