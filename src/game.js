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
//
// Stars: each level has three challenges (`stars`), each a star of its own, earned by winning the
// level with it done. They're kept separately, so they can be earned over several runs. On every
// level with more than one present to get away with, one of them is the whole haul in one go
// (in the sled, or, on the Zig-Zag, down on the toboggan in one ride). The rest are about the
// level's own goings-on. What happened during the run (tumbles, shrieks, chases…) is noted in
// `stats` (see note()), by the game and by the missions.
// `soon` levels show as locked.
import * as THREE from 'three';
import { V } from './util3d.js';

// The levels ramp up who's about: first nobody (just pilfering, then the sled), then nosy
// neighbours with no constable to fetch, then the constable alone, then everyone.
// villagers: how many townsfolk are out (0: tucked up in bed; omitted: the usual); cops: false
// for no constable on the beat; maxSeen: spotted this many times and the level's lost.
// Star helpers: [what to do, did he do it? (given the game, at the win)].
const oneTrip = (n, what = 'sacks', where = 'the sled') => [`One trip: all ${n} ${what} into ${where} in one go`, (g) => g.bestTrip >= n];
const never = (key, text) => [text, (g) => !g.count(key)];
const within = (s, text) => [text, (g) => g.elapsed() <= s];
export const LEVELS = [
  { id: 1, name: 'Warm-Up', street: 'oak', villagers: 0, cops: false, blurb: 'Everyone on Oak Street is fast asleep. Sneak down it and pilfer 3 houses.', goals: { pilfer: 3 }, time: 100, stars: [never('ran', 'Tiptoe: never break into a run'), within(40, 'Quick fingers: done in 40 seconds or less'), never('tumble', 'Sure-footed: not a single tumble')] },
  { id: 2, name: 'Special Delivery', street: 'oak', villagers: 0, cops: false, sled: 'street', blurb: 'Pilfer 4 houses on Oak Street, then get the sacks into your sled.', goals: { pilfer: 4, deliver: 4 }, time: 180, stars: [oneTrip(4), never('spill', 'Not a sack dropped: no tumbles with a load on'), within(70, 'Express delivery: done in 1:10 or less')] },
  { id: 3, name: 'Nosy Neighbours', street: 's4', villagers: 7, plant: [0.3, 0.55, 0.8], cops: false, maxSeen: 3, sled: (L) => L.grotto?.sled, blurb: 'A few night owls are out on Wobble Way. No constable tonight, but if they spot your sacks 3 times the whole street wakes up. Keep out of sight! Your sled is waiting in Wobble Hollow, the cave halfway along. And remember: the townsfolk of Hooville do so hate being hit with snowballs.', goals: { pilfer: 5, deliver: 5 }, time: 300, stars: [oneTrip(5, 'sacks', 'the sled in Wobble Hollow'), [`Night owls never knew: not spotted once`, (g) => !g.seen && !g.count('alarm')], never('hit', 'Good neighbour: not one snowball hits a townsperson')] },
  { id: 4, name: 'Heavy Load', street: 'hem', villagers: 0, sled: 'street', blurb: 'Pilfer Hem Lane and deliver 8 sacks, at least 5 in one wobbly trip. The streets are empty, but a constable walks the beat: don’t let him see your sacks!', goals: { pilfer: 8, deliver: 8, trip: 5 }, time: 300, stars: [oneTrip(8), never('chase', 'Unseen: the constable never gives chase'), never('tumble', 'Steady as a rock: never topple, however wobbly')] },
  { id: 5, name: 'Long Night', street: 's10', sled: 'street', blurb: 'Townsfolk and the constable both. Pilfer 10 of the homes on Twiddle Row and deliver every sack before dawn.', goals: { pilfer: 10, deliver: 10 }, time: 420, stars: [oneTrip(10), [`Not a soul stirred: no shrieks, no whistles`, (g) => !g.count('alarm') && !g.count('chase')], within(240, 'Long before dawn: done in 4:00 or less')] },
  { id: 6, name: 'The Pie Heist', mission: 'bakery', blurb: 'Creep into the Tiered Bakery, swipe the Grand Holiday Pie from under the dozing baker’s nose, and get it to your getaway sled.', goals: { deliver: 1 }, time: 440, stars: [never('woke', 'Let him sleep: the baker never wakes'), never('creak', 'Light-footed: not a single creak'), never('pieDrop', 'Not a crumb: the pie never leaves your head till it’s in the sled')] },
  { id: 7, name: 'Snowman Shuffle', mission: 'snowman', blurb: 'Constables with lanterns guard the presents under the giant tree. Hide inside the snowman and shuffle in, but only move while no lantern is on you!', goals: { deliver: 3 }, time: 520, stars: [oneTrip(3, 'presents'), never('looked', 'Just a snowman: no guard ever comes to look'), [`Stuffed snowman: swipe all 3 from inside the snowman`, (g) => g.count('stuffed') >= 3]] },
  { id: 8, name: 'The Music Hall', mission: 'musichall', maxSeen: 3, seenText: 'Thrown out of the Music Hall one time too many, and now the whole audience is watching the door. Try again, and only move while the band plays loud?', blurb: 'The Holiday Concert is on, and everyone’s brought a present for the gift swap. Swipe all 6 and get them to your sled. Move while the band plays loud, freeze in the quiet bits, and keep out of the spotlight!', goals: { deliver: 6 }, time: 610, stars: [oneTrip(6, 'presents'), never('spot', 'Out of the limelight: never step into the follow spot'), [`Not a peep: not a single “THIEF!”`, (g) => !g.seen]] },
  { id: 9, name: 'The Clockworks', mission: 'clockworks', maxSeen: 3, seenText: 'The cuckoo caught you out in the open one time too many, and the clockmaker’s awake. Try again, and get into a nook before it chimes?', blurb: 'Climb the clockmaker’s tower and pinch its 5 treasures, right up to the Golden Timepiece at the top. When the works start to whirr, hide in a nook before the cuckoo pops out!', goals: { deliver: 5 }, time: 610, stars: [oneTrip(5, 'treasures'), [`Cuckoo who? The cuckoo never sees you`, (g) => !g.seen], never('bong', 'Mind the pendulum: never knocked flat by it')] },
  { id: 10, name: 'Toboggan Getaway', mission: 'toboggan', near: { x: 10, y: 55, n: 6, zMin: 50 }, blurb: 'Pilfer the 6 grand houses at the top of the hill and pile the sacks on your toboggan. Then ride it down the Zig-Zag to the sled at the bottom. Mind the hairpins, and the constables at the bends!', goals: { pilfer: 6, deliver: 6 }, time: 610, stars: [[`One ride: all 6 sacks down to the sled in a single ride, no crashes`, (g) => g.count('rideTrip') >= 6 && g.count('loadedRide') === 1], [`Strike! Bowl over both constables at the bends`, (g) => g.count('bowled') >= 2], [`Shortcut: fly off a hairpin and land on the road below`, (g) => g.count('shortcut') > 0]] },
  { id: 11, name: 'Market Day', mission: 'market', street: 'main', sled: 'street', maxSeen: 4, streetSpots: true,
    spotMsg: (n, why) => `${why === 'thief' ? '“THIEF!” They turned round and saw you with their present!' : 'A shopper saw you with an armful of presents!'} (${n} of 4)`,
    spotLast: '“THIEF!” The whole market has seen you now…',
    seenText: 'The whole market saw you at it, and now everyone’s clutching their parcels. Try again, and snatch from behind, one present at a time?',
    blurb: 'Broad daylight, and the market is packed with shoppers carrying their presents home. Snatch 6 from behind and walk them to the sled on Main Street. One present in your arms looks like anyone’s, but two looks suspicious! A snowball splatting nearby makes everyone turn and stare.', goals: { deliver: 6 }, time: 610, stars: [oneTrip(6, 'presents', 'the sled on Main Street'), [`Nobody the wiser: never spotted, not once`, (g) => !g.seen], [`Sleight of hand: snatch a present while its owner stares at a snowball splat`, (g) => g.count('sleight') > 0]] },
  { id: 12, name: 'Night Watch', mission: 'nightwatch', maxSeen: 3, seenLabel: 'Nabbed',
    seenText: 'Nabbed three times in one night: it’s the cells for you. Try again, and keep out of the lantern light?',
    blurb: 'Constables are on patrol by lantern light, all over town. Pilfer 4 marked homes each on Jingle Steps, Flummox Lane and the Corkscrew, and get all 12 sacks to a sled: one waits in the Town Square, another on Marmalade Lane. A snowball splat turns a constable’s head; a hit leaves him seeing stars. Get nabbed 3 times and it’s all over!', goals: { pilfer: 12, deliver: 12 }, time: 1080, stars: [oneTrip(12, 'sacks', 'a sled'), never('chase', 'Like a shadow: no constable ever gives chase'), [`Snowball fight: leave 3 different constables seeing stars`, (g) => g.count('dazed') >= 3]] },
];

const SAVE = 'hooville.levels';
// (Progress saved before the town was renamed is kept.)
export const bestLevel = () => { try { return +(localStorage.getItem(SAVE) ?? localStorage.getItem('whoville.levels') ?? 0); } catch { return 0; } };
// Stars earned so far: { level id: [true/false for each of its three] }.
const STARS = 'hooville.stars';
export const savedStars = () => { try { return JSON.parse(localStorage.getItem(STARS) ?? '{}') ?? {}; } catch { return {}; } };
export const starsFor = (id) => savedStars()[id] ?? [false, false, false];
const saveStars = (id, got) => { const all = savedStars(); all[id] = got; try { localStorage.setItem(STARS, JSON.stringify(all)); } catch { /* private mode */ } };
const saveBest = (n) => { try { if (n > bestLevel()) localStorage.setItem(SAVE, String(n)); } catch { /* private mode */ } };

export class Game {
  constructor({ L, scene, player, heist, houses, onReset }) {
    Object.assign(this, { L, scene, player, heist, houses, onReset });
    this.level = null;
    // The biggest single delivery this level (for the 'trip' goal).
    const prev = heist.onDeliver;
    heist.onDeliver = (n) => {
      prev?.(n); if (!this.level || this.done) return;
      this.bestTrip = Math.max(this.bestTrip, n);
      if (player.ride) this.note('rideTrip', null, n);   // (delivered straight off the toboggan)
    };
  }

  // Houses that count for a level: its street (or anywhere, if none), not the hand-designed marquees.
  targetsFor(lv) {
    // near: the n houses nearest a spot (above zMin), so a replanned district can't leave it short.
    if (lv.near) {
      const n = lv.near, d = (h) => Math.hypot(h.x - n.x, h.y - n.y);
      return this.L.houses.filter((h) => !h.marquee && h.door && h.z >= (n.zMin ?? -1e9) && (n.n || d(h) < n.r)).sort((a, b) => d(a) - d(b)).slice(0, n.n ?? Infinity);
    }
    if (lv.mission) return []; return this.L.houses.filter((h) => !h.marquee && h.door && (!lv.street || h.street === lv.street)); }

  start(lv) {
    this.mission?.stop(); this.mission = null;
    this.onReset();
    this.level = lv; this.timeLeft = lv.time; this.bestTrip = 0; this.done = null; this.seen = 0; this.why = null;
    this.stats = {}; this.starResult = null;
    if (this.folk) this.folk.rules = { villagers: lv.villagers ?? null, cops: lv.cops ?? true, plant: lv.plant ? { street: lv.street, at: lv.plant } : null };
    this.targets = (lv.mission && this.missions?.get(lv.mission)?.targets?.()) || this.targetsFor(lv);
    this.safe0 = this.heist.safe;
    this.mission = lv.mission ? this.missions?.get(lv.mission) : null;
    // The compass, when he isn't carrying: to the nearest house still to pilfer (a mission may
    // point it somewhere else instead).
    this.heist.guide = lv.goals.pilfer ? () => this.nearestTarget() : null;
    this.heist.useSleds();   // (the spare sleds are for roaming free, unless the mission sets them out)
    // The getaway sled: the level's own spot near its street, or back home (missions park their own).
    const sl = lv.sled === 'street' ? this.sledBeside(lv) : lv.sled?.(this.L); this.heist.moveSled(...(sl ?? []));
    if (this.mission) { this.mission.start(lv); return; }
    // Start at the end of the street, facing along it.
    const st = this.L.streetById[lv.street], p = st.pts[0], q = st.pts[Math.min(4, st.pts.length - 1)];
    this.player.spawn(p[0], p[1], (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI);
  }
  // A spot for the sled just off the level's street, in among its houses (by the middle one along
  // the street, or as near it as there's room): level with the road, clear of buildings, doors,
  // stairs, paths and props. [x, y, facing] along the street, or null (then it stays at home).
  sledBeside(lv, targets = this.targets) {
    const L = this.L, st = L.streetById[lv.street], P = st.pts;
    const along = (x, y) => { let bi = 0, bd = Infinity; P.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; bi = i; } }); return bi; };
    const idx = targets.map((h) => along(h.x, h.y)).sort((a, b) => a - b), mid = idx.length ? idx[idx.length >> 1] : P.length >> 1;
    const blds = this.heist.buildings, cols = this.heist.colliders;
    const doors = blds.map((b) => { const f = (b.d ?? b.size) / 2; return [b.x + Math.cos(b.facing) * f, b.y + Math.sin(b.facing) * f]; });
    const paths = (L.footpaths ?? []).flatMap((fp) => fp.pts);
    const ok = (x, y, z, dx, dy) => {
      for (const [u, v] of [[0, 0], [1.8, 1], [1.8, -1], [-1.8, 1], [-1.8, -1]]) {
        const px = x + dx * u - dy * v, py = y + dy * u + dx * v;
        if (Math.abs(L.groundSurface(px, py) - z) > 0.25 || Math.abs(L.topSurface(px, py) - z) > 0.25 || L.inRiver(px, py)) return false;
      }
      const ns = L.nearestStreet(x, y, 12);
      if (ns && ns.d < ns.s.halfW + 1.6) return false;                       // on a road
      if (L.nearStair(x, y, 3.5) || L.plazaAt(x, y, 2)) return false;
      if (blds.some((b) => Math.hypot(b.x - x, b.y - y) < Math.max(b.w ?? b.size ?? 8, b.d ?? b.size ?? 8) / 2 + 2.6)) return false;
      if (doors.some(([u, v]) => Math.hypot(u - x, v - y) < 4)) return false;
      if (paths.some(([u, v]) => Math.hypot(u - x, v - y) < 2.4)) return false;
      if (cols.some((c) => z < c.zMax && z + 2 > c.zMin && Math.hypot(c.x - x, c.y - y) < c.r + 2.4)) return false;
      return true;
    };
    for (let k = 0; k < P.length; k++) for (const i of [mid + k, mid - k]) {
      if (i < 1 || i >= P.length - 1 || (k && i === mid)) continue;
      const [x0, y0] = P[i - 1], [x1, y1] = P[i + 1], tl = Math.hypot(x1 - x0, y1 - y0) || 1, dx = (x1 - x0) / tl, dy = (y1 - y0) / tl;
      for (const side of [1, -1]) for (const o of [2.6, 3.4, 4.4]) {
        const x = P[i][0] - dy * side * (st.halfW + o), y = P[i][1] + dx * side * (st.halfW + o);
        if (ok(x, y, st.z[i], dx, dy)) return [x, y, -Math.atan2(dy, dx)];
      }
    }
    return null;
  }
  nearestTarget(from = this.player.pos) {
    let best = null, bd = Infinity;
    for (const h of this.targets) { if (h.stolen || !h.door) continue; const d = Math.hypot(h.door.x - from.x, h.door.y - from.y); if (d < bd) { bd = d; best = h; } }
    return best ? { x: best.door.x, y: best.door.y, name: 'House' } : null;
  }
  stop() { this.heist.guide = null; this.heist.useSleds(); this.mission?.stop(); this.mission = null; if (this.level?.sled) this.heist.moveSled(); this.level = null; if (this.folk) this.folk.rules = { villagers: null, cops: true }; }
  // Something happened that a star cares about (while the level's on): a tally, or, given who,
  // the number of different ones (constables bowled over…), or, given n, the most at once.
  note(key, who = null, n = null) {
    if (!this.level || this.done) return;
    const st = this.stats;
    if (n != null) st[key] = Math.max(st[key] ?? 0, n);
    else if (who != null) (st[key] ??= new Set()).add(who);
    else st[key] = (st[key] ?? 0) + 1;
  }
  count(key) { const v = this.stats?.[key]; return v instanceof Set ? v.size : v ?? 0; }
  elapsed() { return this.level ? this.level.time - this.timeLeft : 0; }
  // At the win: which of the level's stars this run earned, and which are new.
  awardStars() {
    const lv = this.level, list = lv.stars ?? [], had = starsFor(lv.id);
    const now = list.map(([, ok]) => { try { return !!ok(this); } catch { return false; } });
    const got = list.map((_, i) => !!had[i] || now[i]);
    saveStars(lv.id, got);
    this.starResult = { now, got, fresh: now.map((v, i) => v && !had[i]) };
  }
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
    if (this.player.running) this.note('ran');
    if (this.progress().every((p) => p.have >= p.need)) { this.awardStars(); this.done = 'won'; saveBest(this.level.id); return 'won'; }
    if (this.level.maxSeen && this.seen >= this.level.maxSeen) { this.done = 'lost'; this.why = 'seen'; return 'lost'; }
    if (this.timeLeft <= 0) { this.done = 'lost'; this.why = 'time'; return 'lost'; }
    return null;
  }

  // Only the level's own houses can be pilfered.
  canPilfer(h) { return !this.level || this.targets.includes(h); }
}
