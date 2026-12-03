// Game mode: levels to beat, one after another. Each level resets the town (nothing pilfered,
// no sacks, the sled empty), puts the Grinch at its start, marks the houses that count, and
// runs a clock. Win: meet every goal before the clock runs out.
//
// Goals:
//   pilfer   pilfer this many of the level's target houses
//   deliver  get this many sacks into the sled
//   trip     deliver at least this many sacks in a single trip (a heavy, wobbly load)
//
// Later levels will add townsfolk and guards (with snowballs); `soon` levels show as locked.
import * as THREE from 'three';
import { V } from './util3d.js';

export const LEVELS = [
  { id: 1, name: 'Warm-Up', street: 'oak', blurb: 'Sneak down Oak Street and pilfer 3 houses.', goals: { pilfer: 3 }, time: 90 },
  { id: 2, name: 'Special Delivery', street: 'oak', blurb: 'Pilfer every house on Oak Street, then get the sacks into your sled.', goals: { pilfer: 4, deliver: 4 }, time: 180 },
  { id: 3, name: 'Heavy Load', street: 'hem', blurb: 'Pilfer Hem Lane and deliver 8 sacks, at least 5 in one wobbly trip.', goals: { pilfer: 8, deliver: 8, trip: 5 }, time: 360 },
  { id: 4, name: 'Long Night', street: 's10', blurb: 'Clean out all of Twiddle Row and deliver every sack before dawn.', goals: { pilfer: 10, deliver: 10 }, time: 480 },
  { id: 5, name: 'Night Watch', soon: true, blurb: 'Townsfolk on night patrol, and snowballs to fend them off.' },
];

const SAVE = 'hooville.levels';
// (Progress saved before the town was renamed is kept.)
export const bestLevel = () => { try { return +(localStorage.getItem(SAVE) ?? localStorage.getItem('whoville.levels') ?? 0); } catch { return 0; } };
const saveBest = (n) => { try { if (n > bestLevel()) localStorage.setItem(SAVE, String(n)); } catch { /* private mode */ } };

export class Game {
  constructor({ L, scene, player, heist, houses, onReset }) {
    Object.assign(this, { L, scene, player, heist, houses, onReset });
    this.level = null;
    // The biggest single delivery this level (for the 'trip' goal).
    const prev = heist.onDeliver;
    heist.onDeliver = (n) => { prev?.(n); if (this.level) this.bestTrip = Math.max(this.bestTrip, n); };
  }

  // Houses that count for a level: its street (or anywhere, if none), not the hand-designed marquees.
  targetsFor(lv) { return this.L.houses.filter((h) => !h.marquee && h.door && (!lv.street || h.street === lv.street)); }

  start(lv) {
    this.onReset();
    this.level = lv; this.timeLeft = lv.time; this.bestTrip = 0; this.done = null;
    this.targets = this.targetsFor(lv);
    this.safe0 = this.heist.safe;
    // Start at the end of the street, facing along it.
    const st = this.L.streetById[lv.street], p = st.pts[0], q = st.pts[Math.min(4, st.pts.length - 1)];
    this.player.spawn(p[0], p[1], (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI);
  }
  stop() { this.level = null; }

  progress() {
    const lv = this.level, G = lv.goals, out = [];
    const pil = this.targets.filter((h) => h.stolen).length, del = this.heist.safe - this.safe0;
    if (G.pilfer) out.push({ label: 'Pilfered', have: Math.min(pil, G.pilfer), need: G.pilfer });
    if (G.deliver) out.push({ label: 'In the sled', have: Math.min(del, G.deliver), need: G.deliver });
    if (G.trip) out.push({ label: 'Biggest trip', have: Math.min(this.bestTrip, G.trip), need: G.trip });
    return out;
  }

  // Each frame: the clock, the markers, and whether the level is won or lost.
  update(dt, t) {
    if (!this.level || this.done) return null;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.progress().every((p) => p.have >= p.need)) { this.done = 'won'; saveBest(this.level.id); return 'won'; }
    if (this.timeLeft <= 0) { this.done = 'lost'; return 'lost'; }
    return null;
  }

  // Only the level's own houses can be pilfered.
  canPilfer(h) { return !this.level || this.targets.includes(h); }
}
