// Game mode: levels to beat, one after another. Each level resets the town (nothing pilfered,
// no sacks, the sled empty), puts Chuck at its start, marks the houses that count, and
// runs a clock. Win: meet every goal before the clock runs out.
//
// Goals:
//   pilfer   pilfer this many of the level's target houses
//   deliver  get this many sacks into the sled
//   trip     deliver at least this many sacks in a single trip (a heavy, wobbly load)
//
// A level with a `mission` (missions.js) has its own scene, goals and goings-on on top.
// `soon` levels show as locked.
import * as THREE from 'three';
import { V } from './util3d.js';

// The levels ramp up who's about: first nobody (just pilfering, then the sled), then nosy
// neighbours with no constable to fetch, then the constable alone, then everyone.
// villagers: how many townsfolk are out (0: tucked up in bed; omitted: the usual); cops: false
// for no constable on the beat; maxSeen: spotted this many times and the level's lost.
export const LEVELS = [
  { id: 1, name: 'Warm-Up', street: 'oak', villagers: 0, cops: false, blurb: 'Everyone on Oak Street is fast asleep. Sneak down it and pilfer 3 houses.', goals: { pilfer: 3 }, time: 90 },
  { id: 2, name: 'Special Delivery', street: 'oak', villagers: 0, cops: false, blurb: 'Pilfer every house on Oak Street, then get the sacks into your sled.', goals: { pilfer: 4, deliver: 4 }, time: 180 },
  { id: 3, name: 'Nosy Neighbours', street: 's4', villagers: 7, plant: [0.3, 0.55, 0.8], cops: false, maxSeen: 3, sled: (L) => L.grotto?.sled, blurb: 'A few night owls are out on Wobble Way. No constable tonight, but if they spot your sacks 3 times the whole street wakes up. Keep out of sight! Your sled is waiting in Wobble Hollow, the cave halfway along. And remember: the townsfolk of Hooville do so hate being hit with snowballs.', goals: { pilfer: 5, deliver: 5 }, time: 360 },
  { id: 4, name: 'Heavy Load', street: 'hem', villagers: 0, blurb: 'Pilfer Hem Lane and deliver 8 sacks, at least 5 in one wobbly trip. The streets are empty, but a constable walks the beat: don’t let him see your sacks!', goals: { pilfer: 8, deliver: 8, trip: 5 }, time: 360 },
  { id: 5, name: 'Long Night', street: 's10', blurb: 'Townsfolk and the constable both. Clean out all of Twiddle Row and deliver every sack before dawn.', goals: { pilfer: 10, deliver: 10 }, time: 480 },
  { id: 6, name: 'The Pie Heist', mission: 'bakery', blurb: 'Creep into the Tiered Bakery, swipe the Grand Holiday Pie from under the dozing baker’s nose, and get it to your getaway sled.', goals: { deliver: 1 }, time: 300 },
  { id: 7, name: 'Snowman Shuffle', mission: 'snowman', blurb: 'Constables with lanterns guard the presents under the giant tree. Hide inside the snowman and shuffle in, but only move while no lantern is on you!', goals: { deliver: 3 }, time: 360 },
  { id: 8, name: 'The Music Hall', mission: 'musichall', maxSeen: 3, seenText: 'Thrown out of the Music Hall one time too many, and now the whole audience is watching the door. Try again, and only move while the band plays loud?', blurb: 'The Holiday Concert is on, and everyone’s brought a present for the gift swap. Swipe all 6 and get them to your sled. Move while the band plays loud, freeze in the quiet bits, and keep out of the spotlight!', goals: { deliver: 6 }, time: 420 },
  { id: 9, name: 'The Clockworks', mission: 'clockworks', maxSeen: 3, seenText: 'The cuckoo caught you out in the open one time too many, and the clockmaker’s awake. Try again, and get into a nook before it chimes?', blurb: 'Climb the clockmaker’s tower and pinch its 5 treasures, right up to the Golden Timepiece at the top. When the works start to whirr, hide in a nook before the cuckoo pops out!', goals: { deliver: 5 }, time: 420 },
  { id: 10, name: 'Toboggan Getaway', mission: 'toboggan', near: { x: 40, y: 40, r: 48, zMin: 50 }, blurb: 'Pilfer the 6 grand houses at the top of the hill and pile the sacks on your toboggan. Then ride it down the Zig-Zag to the sled at the bottom. Mind the hairpins, and the constables at the bends!', goals: { pilfer: 6, deliver: 6 }, time: 420 },
  // Still to build:
  { id: 11, name: 'Night Watch', soon: true, blurb: 'Constables on patrol all over town, and snowballs to fend them off.' },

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
  targetsFor(lv) {
    if (lv.near) { const n = lv.near; return this.L.houses.filter((h) => !h.marquee && h.door && h.z >= (n.zMin ?? -1e9) && Math.hypot(h.x - n.x, h.y - n.y) < n.r); }
    if (lv.mission) return []; return this.L.houses.filter((h) => !h.marquee && h.door && (!lv.street || h.street === lv.street)); }

  start(lv) {
    this.mission?.stop(); this.mission = null;
    this.onReset();
    this.level = lv; this.timeLeft = lv.time; this.bestTrip = 0; this.done = null; this.seen = 0; this.why = null;
    if (this.folk) this.folk.rules = { villagers: lv.villagers ?? null, cops: lv.cops ?? true, plant: lv.plant ? { street: lv.street, at: lv.plant } : null };
    this.targets = this.targetsFor(lv);
    this.safe0 = this.heist.safe;
    this.mission = lv.mission ? this.missions?.get(lv.mission) : null;
    // The getaway sled: the level's own spot near its street, or back home (missions park their own).
    const sl = lv.sled?.(this.L); this.heist.moveSled(...(sl ?? []));
    if (this.mission) { this.mission.start(lv); return; }
    // Start at the end of the street, facing along it.
    const st = this.L.streetById[lv.street], p = st.pts[0], q = st.pts[Math.min(4, st.pts.length - 1)];
    this.player.spawn(p[0], p[1], (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI);
  }
  stop() { this.mission?.stop(); this.mission = null; if (this.level?.sled) this.heist.moveSled(); this.level = null; if (this.folk) this.folk.rules = { villagers: null, cops: true }; }
  // A townsperson saw the sacks: counts against maxSeen. Returns the count so far.
  spotted() { if (this.level && !this.done) this.seen++; return this.seen; }

  progress() {
    const lv = this.level, G = lv.goals, out = [];
    const pil = this.targets.filter((h) => h.stolen).length, del = this.heist.safe - this.safe0;
    if (G.pilfer) out.push({ label: 'Pilfered', have: Math.min(pil, G.pilfer), need: G.pilfer });
    if (G.deliver) out.push({ label: 'In the sled', have: Math.min(del, G.deliver), need: G.deliver });
    if (G.trip) out.push({ label: 'Biggest trip', have: Math.min(this.bestTrip, G.trip), need: G.trip });
    if (this.mission) out.unshift(...this.mission.progress());
    return out;
  }

  // Each frame: the clock, the markers, and whether the level is won or lost.
  update(dt, t) {
    if (!this.level || this.done) return null;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    this.mission?.update(dt);
    if (this.progress().every((p) => p.have >= p.need)) { this.done = 'won'; saveBest(this.level.id); return 'won'; }
    if (this.level.maxSeen && this.seen >= this.level.maxSeen) { this.done = 'lost'; this.why = 'seen'; return 'lost'; }
    if (this.timeLeft <= 0) { this.done = 'lost'; this.why = 'time'; return 'lost'; }
    return null;
  }

  // Only the level's own houses can be pilfered.
  canPilfer(h) { return !this.level || this.targets.includes(h); }
}
