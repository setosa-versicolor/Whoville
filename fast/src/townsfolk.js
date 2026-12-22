// The townsfolk, going about their day around Chuck.
//
// A fixed cast (villagers made from seeds, plus constables) is built once while the town loads.
// Townsfolk are placed in a ring around Chuck, out of sight where possible, and stood down once
// they're far behind, so wherever he goes the town around him is alive, at no cost elsewhere.
//
// What they do (day): stroll the pavements, stop and chat in twos and threes (taking turns to
// talk, gesturing), window-shop at shop fronts, dance in the squares, carol. At night only a
// few are about, milling and chatting, and a constable walks the beat.
//
// Chuck: nobody minds him, unless he's carrying sacks. A townsperson who sees him with a sack
// panics and runs for the nearest constable (if none is about, one turns up ahead of them); the
// constable blows his whistle and gives chase at a furious scurry. If he catches Chuck,
// the sacks go flying. Outrun him, or get rid of the sacks, and he gives up.
//
// Sight: a townsperson only notices what it can see: in front of it (or right beside it), with a clear
// line from its eyes to Chuck past buildings, the hillside and terrace walls, and for a
// moment (a glimpse isn't enough). Trees (hillside firs, the squares' trees) block the view;
// lamp posts and such don't. A chasing constable heads for where he last saw Chuck,
// searches about, and gives up if he's lost him: duck round a corner and creep away.
//
// The beacon: a constable who's after someone has the lamp on his helmet lit and spinning, red
// one side and blue the other, sweeping real light round him (two spotlights and a glow, given
// to the nearest such constable). It goes dark when he gives up.
//
// Drawing: the nearest few townsfolk are full rigs (merged to ~45 meshes each); the rest are a
// single vertex-coloured mesh each.
import * as THREE from 'three';
import { Townsperson, CHARACTERS, randomVillager, buildFar } from './townsperson.js';
import { inLot } from './layout.js';

const TAU = Math.PI * 2;
// Townsfolk in town are drawn a third bigger than in the studio (beside Chuck and the doors).
const SCALE = 1.35;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const rnd = (a, b) => a + Math.random() * (b - a);
const pickW = (opts) => { let s = 0; for (const [, w] of opts) s += w; let r = Math.random() * s; for (const [v, w] of opts) if ((r -= w) <= 0) return v; return opts[0][0]; };

export class Townsfolk {
  static async create(opts) {
    const f = new Townsfolk(opts);
    await f.build();
    return f;
  }
  constructor({ L, scene, player, heist, lite = false, trees = [], colliders = [] }) {
    Object.assign(this, { L, scene, player, heist, lite });
    this.sightBlockers(trees, colliders);
    // The beacon's light: two beams (red and blue, back to back) and a glow. Always in the scene
    // (switched by intensity, so no shaders are rebuilt when a chase starts).
    this.beams = ['#ff3030', '#3a6bff'].map((col) => { const l = new THREE.SpotLight(col, 0, 32, 0.42, 0.55, 1.2); scene.add(l, l.target); return l; });
    this.glow = lite ? null : new THREE.PointLight('#ff6a8a', 0, 12, 1.5);
    if (this.glow) scene.add(this.glow);
    this.agents = []; this.groups = [];
    this.night = true; this.enabled = false;
    // Who's about, set per level: villagers (how many out at night; null for the usual) and
    // cops (false: no constable walks the beat, and nobody can fetch one).
    this.rules = { villagers: null, cops: true };
    this.nFull = lite ? 5 : 10;
    this.spawnT = 0; this.first = true; this.alarmCool = 0; this.catchCool = 0;
    this.frustum = new THREE.Frustum(); this.m4 = new THREE.Matrix4(); this.v = new THREE.Vector3();
    // Callbacks: onAlarm (a townsperson saw his sacks), onCaught, onEscape.
    this.onAlarm = this.onCaught = this.onEscape = null;
    this.spots();
  }

  async build() {
    const nV = this.lite ? 12 : 20, nO = 4;   // (constables: one on patrol, more for guard duty in some levels)
    for (let i = 0; i < nV + nO; i++) {
      const officer = i >= nV, spec = officer ? CHARACTERS.officer : randomVillager(i * 7 + 3);
      const person = new Townsperson(spec).compact(), far = buildFar(spec), node = new THREE.Group();
      node.add(person.root, far); node.scale.setScalar(SCALE); node.visible = false;
      person.walkSpeed *= SCALE; person.runSpeed *= SCALE; this.scene.add(node);
      person.setShadows(false);
      // A constable's beacon, seen from afar: a little glowing bead on his far-off figure.
      let farBeacon = null;
      if (person.beacon) {
        person.beacon.external = true;
        const m = person.m, top = m.hipsY + m.T * 0.93 + m.neck + m.headR * 3.45;
        farBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3030', fog: false }));
        farBeacon.position.y = top; farBeacon.visible = false; far.add(farBeacon);
      }
      this.agents.push({ id: i, spec, person, far, farBeacon, beamA: Math.random() * TAU, beamOn: 0, node, officer, active: false, x: 0, y: 0, z: 0, heading: 0, speed: 0, dist: 1e9, task: null, alarm: null, waveCool: rnd(0, 20), phase: Math.random() });
      if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
    }
  }

  // What blocks a townsperson's view besides buildings and ground: trees, as cones (radius r at the
  // ground, narrowing to nothing at the top), in a 16 m grid.
  sightBlockers(trees, colliders) {
    const G = this.blockGrid = new Map(), add = (b) => {
      for (let i = Math.floor((b.x - b.r) / 16); i <= Math.floor((b.x + b.r) / 16); i++) for (let j = Math.floor((b.y - b.r) / 16); j <= Math.floor((b.y + b.r) / 16); j++) {
        const k = i + ',' + j; if (!G.has(k)) G.set(k, []); G.get(k).push(b);
      }
    };
    // Firs on the hillside and in the woods: [three x, three z, ground, scale].
    for (const [x3, z3, g, sc] of trees) add({ x: x3, y: -z3, z0: g, z1: g + 10 * sc, r: 3 * sc });
    // Trees among the colliders: the big ones (lamps, posts, benches and snowmen are small).
    for (const c of colliders) if (c.r >= 1.15 && c.zMax - c.zMin > 3.5) add({ x: c.x, y: c.y, z0: c.zMin + 1, z1: c.zMax, r: c.r * 1.15 });
  }
  blockersNear(x0, y0, x1, y1) {
    const out = new Set();
    for (let i = Math.floor(Math.min(x0, x1) / 16); i <= Math.floor(Math.max(x0, x1) / 16); i++) for (let j = Math.floor(Math.min(y0, y1) / 16); j <= Math.floor(Math.max(y0, y1) / 16); j++) for (const b of this.blockGrid.get(i + ',' + j) ?? []) out.add(b);
    return [...out];
  }

  // Places townsfolk can be: pavements, shop fronts, squares.
  spots() {
    const L = this.L;
    this.street = [];
    for (const s of L.streets) for (let i = 2; i < s.pts.length - 2; i += 3) this.street.push({ s, i, x: s.pts[i][0], y: s.pts[i][1] });
    this.shops = [];
    for (const lot of L.fillers) {
      if (lot.kind !== 'shop' || !lot.w) continue;
      const c = Math.cos(lot.facing), sn = Math.sin(lot.facing);
      for (const v of [-0.25, 0.25]) {
        const u = lot.d / 2 + 1.1, x = lot.x + u * c - v * lot.w * sn, y = lot.y + u * sn + v * lot.w * c;
        if (Math.abs(L.topSurface(x, y) - lot.z) < 0.6) this.shops.push({ x, y, face: lot.facing + Math.PI });
      }
    }
    this.plazas = L.plazas.filter((p) => p.kind === 'square' || p.kind === 'townsquare');
  }

  ground(x, y) { return this.L.topSurface(x, y) + this.L.snowDepthAt(x, y) * 0.1; }
  // Can a townsperson stand at (x, y), stepping there from (fx, fy)? Not in a building, tree or lamp, not
  // up a wall or off a drop, not on the river.
  free(x, y, fx, fy) {
    const L = this.L, z0 = L.topSurface(fx, fy), z1 = L.topSurface(x, y);
    if (z1 - z0 > 0.6 || z0 - z1 > 0.9) return false;
    if (L.inRiver(x, y) && !L.onBridge(x, y)) return false;
    return !this.heist.blocked(x, y, z1 + 0.6, fx, fy);
  }

  // Is the line from (ax, ay, az) to (bx, by, bz) clear of the ground and of buildings?
  clear(ax, ay, az, bx, by, bz) {
    const L = this.L, d = Math.hypot(bx - ax, by - ay), mx = (ax + bx) / 2, my = (ay + by) / 2, reach = d / 2 + 12;
    const near = this.heist.buildings.filter((h) => Math.abs(h.x - mx) < reach && Math.abs(h.y - my) < reach);
    const trees = this.blockersNear(ax, ay, bx, by);
    const n = Math.ceil(d / 0.6);
    for (let i = 1; i < n; i++) {
      const t = i / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
      if (L.topSurface(x, y) > z) return false;
      for (const b of trees) if (z > b.z0 && z < b.z1 && Math.hypot(x - b.x, y - b.y) < b.r * (1 - (z - b.z0) / (b.z1 - b.z0))) return false;
      for (const h of near) if (z > h.z - 1 && z < h.z + (h.height ?? 12) && (h.w ? inLot(h, x, y, 0) : Math.hypot(x - h.x, y - h.y) < (h.size ?? 8) / 2)) return false;
    }
    return true;
  }
  // Can townsperson `a` see Chuck? Within `range`, in front of it (or close enough to hear him, or
  // looking for him), with a clear line of sight. Checked a few times a second.
  sees(a, range, dt, looking = false) {
    a.lookT = (a.lookT ?? Math.random() * 0.15) - dt;
    if (a.lookT > 0) return a.seen;
    a.lookT = 0.15;
    if (this.player.hidden || a.distract > 0) return (a.seen = false);   // indoors, or inside a snowman; or staring at something else
    const P = this.player.pos, dx = P.x - a.x, dy = P.y - a.y, d = Math.hypot(dx, dy);
    // (rules.beam: a constable on guard duty sees only what his lantern lights, until he's after someone.)
    const beam = !looking && a.post && this.rules.beam;
    if (beam && d > 3.5 && (d > beam.r || Math.abs(wrap(Math.atan2(dy, dx) - a.heading)) > beam.half + 0.5 / d)) return (a.seen = false);
    a.seen = d < range && Math.abs(P.z - a.z) < 8 && (looking || d < 3.5 || Math.cos(Math.atan2(dy, dx) - a.heading) > -0.25)
      && this.clear(a.x, a.y, a.z + 1.5, P.x, P.y, P.z + 1.4);
    return a.seen;
  }
  // Seen for long enough to be sure (a glimpse isn't enough).
  noticed(a, range, dt) {
    a.seeT = this.sees(a, range, dt) ? (a.seeT ?? 0) + dt : 0;
    return a.seeT > 0.35;
  }

  setNight(n) { this.night = n; }
  target() {
    const v = this.rules.villagers;
    if (v != null) return this.lite ? Math.min(v, Math.ceil(v * 0.7)) : v;
    return this.night ? (this.lite ? 2 : 4) : (this.lite ? 10 : 18);
  }
  reset() { for (const a of this.agents) if (a.alarm?.carry) { for (const c of a.alarm.carry) c.mesh.parent?.remove(c.mesh); a.alarm.carry.length = 0; }
    for (const a of this.agents) this.deactivate(a); this.groups = []; this.first = true; }

  activate(a, x, y, heading) {
    Object.assign(a, { active: true, x, y, z: this.ground(x, y), heading, speed: 0, alarm: null, task: null, stuck: 0, stun: 0, wake: null, dazed: 0, vx: 0, vy: 0, distract: 0, robbedAt: 0 });
    a.node.visible = true; a.person.replay('idle');
  }
  deactivate(a) {
    if (a.alarm?.carry?.length) this.returnCarry(a);   // (off out of sight: they're back where they came from)
    a.post = null; a.planted = false;
    a.active = false; a.node.visible = false; a.alarm = null;
    if (a.task?.group) a.task.group.members = a.task.group.members.filter((m) => m !== a);
    a.task = null;
  }

  // ---------- spawning ----------
  inView(x, y, z) { return this.frustum.containsPoint(this.v.set(x, z + 0.7, -y)); }
  // A spot from `list` between r0 and r1 metres from Chuck, out of view if it can be.
  findSpot(list, r0, r1, hidden) {
    const P = this.player.pos, cand = [];
    for (const s of list) { const d = Math.hypot(s.x - P.x, s.y - P.y); if (d > r0 && d < r1) cand.push(s); }
    for (let k = 0; k < 12 && cand.length; k++) {
      const s = cand[Math.floor(Math.random() * cand.length)];
      if (hidden && this.inView(s.x, s.y, this.L.topSurface(s.x, s.y)) && Math.hypot(s.x - P.x, s.y - P.y) < 55) continue;
      return s;
    }
    return null;
  }
  // A level's planted townsfolk (rules.plant: { street, at: [fractions along it] }): out strolling
  // that street from the start, so there's always someone to run into. They stay out all night.
  plant() {
    const pl = this.rules.plant, st = pl && this.L.streetById[pl.street]; if (!st) return;
    for (const f of pl.at) {
      const a = this.agents.find((b) => !b.active && !b.officer); if (!a) return;
      const i = Math.max(2, Math.min(st.pts.length - 3, Math.round(f * (st.pts.length - 1))));
      const [x, y] = this.pavement(st, i); if (!this.free(x, y, x, y)) continue;
      this.activate(a, x, y, 0); a.planted = true; this.stroll(a, st, i);
    }
  }
  // A point on a street sample, out on the pavement on one side.
  pavement(s, i, side = Math.random() < 0.5 ? -1 : 1) {
    const p = s.pts[i], q = s.pts[Math.min(s.pts.length - 1, i + 1)], o = s.pts[Math.max(0, i - 1)];
    const tx = q[0] - o[0], ty = q[1] - o[1], tl = Math.hypot(tx, ty) || 1, off = side * Math.max(0.5, s.halfW - rnd(0.9, 1.6));
    return [p[0] + (ty / tl) * off, p[1] - (tx / tl) * off];
  }
  spawnGroup() {
    const idle = this.agents.filter((a) => !a.active && !a.officer);
    const activeV = this.agents.filter((a) => a.active && !a.officer).length, want = this.target() - activeV;
    // The constable on the beat.
    const cop = this.agents.find((a) => a.officer && !a.active);
    if (cop && this.rules.cops && !this.agents.some((a) => a.officer && a.active)) {
      const s = this.findSpot(this.street, this.first ? 12 : 35, 70, !this.first);
      if (s) { const [x, y] = this.pavement(s.s, s.i); if (this.free(x, y, x, y)) { this.activate(cop, x, y, rnd(0, TAU)); this.stroll(cop); } }
      return;
    }
    if (want <= 0 || !idle.length) return;
    const r0 = this.first ? 6 : 30, r1 = this.first ? 60 : 70, hidden = !this.first;
    const kind = this.night ? pickW([['stroll', 0.65], ['chat', 0.35]])
      : pickW([['stroll', 0.32], ['chat', 0.26], ['window', 0.18], ['dance', 0.12], ['carol', 0.12]]);
    const take = (n) => idle.splice(0, Math.min(n, want, idle.length));
    if (kind === 'window') {
      const s = this.findSpot(this.shops, r0, r1, hidden); if (!s || !this.free(s.x, s.y, s.x, s.y)) return;
      const [a] = take(1); this.activate(a, s.x, s.y, s.face);
      a.task = { kind: 'window', until: rnd(12, 30), t: 0 }; a.person.play('browse');
      return;
    }
    if (kind === 'stroll') {
      const s = this.findSpot(this.street, r0, r1, hidden); if (!s) return;
      const [x, y] = this.pavement(s.s, s.i); if (!this.free(x, y, x, y)) return;
      const [a] = take(1); this.activate(a, x, y, 0); this.stroll(a, s.s, s.i);
      return;
    }
    // Groups: chat on the pavement or in a square; dance and carol in the squares (or on a wide street).
    const inPlaza = kind !== 'chat' || Math.random() < 0.35;
    let cx, cy;
    if (inPlaza) {
      const p = this.findSpot(this.plazas, r0 - 10, r1 + 10, false); if (!p) return;
      const a = rnd(0, TAU), r = rnd(0.3, 0.7) * p.r; cx = p.x + Math.cos(a) * r; cy = p.y + Math.sin(a) * r;
      if (hidden && this.inView(cx, cy, this.L.topSurface(cx, cy)) && Math.hypot(cx - this.player.pos.x, cy - this.player.pos.y) < 55) return;
    } else {
      const s = this.findSpot(this.street, r0, r1, hidden); if (!s) return;
      [cx, cy] = this.pavement(s.s, s.i);
    }
    const n = kind === 'chat' ? (Math.random() < 0.6 ? 2 : 3) : kind === 'dance' ? 2 + Math.floor(Math.random() * 3) : 3 + Math.floor(Math.random() * 2);
    const R = kind === 'chat' ? (n === 2 ? 0.6 : 0.75) : kind === 'dance' ? 1.3 : 1.1;
    const a0 = rnd(0, TAU), spots = [];
    for (let k = 0; k < n; k++) {
      // Carollers stand in an arc, facing the same way; the rest face the middle.
      const ang = kind === 'carol' ? a0 + (k - (n - 1) / 2) * 0.55 : a0 + (k / n) * TAU;
      const x = cx + Math.cos(ang) * R, y = cy + Math.sin(ang) * R;
      if (!this.free(x, y, cx, cy) || Math.abs(this.L.topSurface(x, y) - this.L.topSurface(cx, cy)) > 0.4) continue;
      spots.push([x, y, kind === 'carol' ? a0 + Math.PI : ang + Math.PI]);
    }
    if (spots.length < 2) return;
    const members = take(spots.length);
    if (members.length < 2) { idle.push(...members); return; }
    const g = { kind, members, x: cx, y: cy, until: kind === 'chat' ? rnd(20, 45) : rnd(30, 60), t: 0, speaker: 0, turn: rnd(2, 4) };
    members.forEach((a, k) => {
      this.activate(a, spots[k][0], spots[k][1], spots[k][2]);
      a.task = { kind: 'group', group: g, face: spots[k][2] };
      a.person.play(kind === 'chat' ? 'talk' : kind);
    });
    this.groups.push(g);
  }

  // Walk along a street (the nearest one if none is given), on the pavement.
  stroll(a, s = null, i = 0) {
    if (a.post) {   // back to his post (or to the nearest bit of the street he patrols)
      a.task = { ...a.post, t: 0 }; a.person.play(a.post.kind === 'patrol' ? 'walk' : 'idle');
      if (a.post.kind === 'patrol') { const T = a.task, d = (k) => Math.hypot(T.s.pts[k][0] - a.x, T.s.pts[k][1] - a.y); T.pause = rnd(4, 9); T.i = T.lo; for (let k = T.lo; k <= T.hi; k++) if (d(k) < d(T.i)) T.i = k; }
      return;
    }
    if (!s) { const ns = this.L.nearestStreet(a.x, a.y, 40); if (!ns) { a.task = { kind: 'stand', until: 5, t: 0 }; return; } s = ns.s; i = ns.i; }
    // Keep to the side of the street it's on.
    const p = s.pts[i], q = s.pts[Math.min(s.pts.length - 1, i + 1)], o = s.pts[Math.max(0, i - 1)];
    const side = Math.sign((a.x - p[0]) * (q[1] - o[1]) - (a.y - p[1]) * (q[0] - o[0])) || 1;
    a.task = { kind: 'stroll', s, i, dir: Math.random() < 0.5 ? -1 : 1, side, until: rnd(25, 70), t: 0, pause: rnd(6, 16) };
    a.person.play('walk');
  }

  // ---------- moving ----------
  // Head toward (tx, ty) at `speed`, steering round whatever's in the way. Returns the distance left.
  steer(a, tx, ty, speed, dt) {
    const dx = tx - a.x, dy = ty - a.y, d = Math.hypot(dx, dy);
    if (d < 0.05) return d;
    const want = Math.atan2(dy, dx);
    let go = null;
    for (const off of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2]) {
      const h = want + off * (a.bias ?? 1), c = Math.cos(h), s = Math.sin(h);
      if (this.free(a.x + c * 0.6, a.y + s * 0.6, a.x, a.y) && this.free(a.x + c * 1.4, a.y + s * 1.4, a.x, a.y)) { go = h; break; }
    }
    if (go === null) { a.stuck += dt; a.bias = -(a.bias ?? 1); return d; }
    a.stuck = Math.max(0, a.stuck - dt);
    a.heading += wrap(go - a.heading) * Math.min(1, dt * 7);
    const step = Math.min(d, speed * dt) * Math.max(0, Math.cos(wrap(go - a.heading)));
    const nx = a.x + Math.cos(a.heading) * step, ny = a.y + Math.sin(a.heading) * step;
    if (this.free(nx, ny, a.x, a.y)) { a.x = nx; a.y = ny; }
    return d;
  }
  face(a, h, dt) { a.heading += wrap(h - a.heading) * Math.min(1, dt * 5); }
  // Keep out of each other's way (and Chuck's).
  separate(a, others) {
    const P = this.player.pos;
    const push = (ox, oy, r) => {
      const dx = a.x - ox, dy = a.y - oy, d = Math.hypot(dx, dy);
      if (d > 1e-3 && d < r) { const k = (r - d) * 0.5, nx = a.x + (dx / d) * k, ny = a.y + (dy / d) * k; if (this.free(nx, ny, a.x, a.y)) { a.x = nx; a.y = ny; } }
    };
    push(P.x, P.y, 1.3);
    for (const b of others) if (b !== a && Math.abs(b.x - a.x) < 1 && Math.abs(b.y - a.y) < 1) push(b.x, b.y, 0.75);
  }

  // ---------- each frame ----------
  update(dt, camera, playing) {
    dt = Math.min(dt, 0.05);
    camera.updateMatrixWorld();
    this.m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.m4);
    const P = this.player.pos, carrying = playing && this.player.load > (this.rules.blend ?? 0) && !this.player.tumble;   // (rules.blend: in daylight one present looks like anyone's)
    this.alarmCool -= dt; this.catchCool -= dt;
    // Top up the town around him (all at once the first time), stand down those far behind.
    this.spawnT -= dt;
    if (this.first) { this.plant(); for (let k = 0; k < 40; k++) this.spawnGroup(); this.first = false; }
    else if (this.spawnT <= 0) { this.spawnT = 0.4; this.spawnGroup(); }
    const active = this.agents.filter((a) => a.active);
    for (const a of active) {
      a.dist = Math.hypot(a.x - P.x, a.y - P.y);
      if (a.dist > 85 && a.alarm?.kind !== 'pursue' && !a.planted) this.deactivate(a);
    }
    // Nightfall: the extra townsfolk go home (quietly, out of sight).
    let excess = this.agents.filter((a) => a.active && !a.officer).length - this.target();
    for (const a of active) if (excess > 0 && a.active && !a.officer && !a.planted && !a.alarm && a.dist > 20 && !this.inView(a.x, a.y, a.z)) { this.deactivate(a); excess--; }
    for (const g of this.groups) { g.members = g.members.filter((m) => m.active && m.task?.group === g); g.t += dt; }
    this.groups = this.groups.filter((g) => g.members.length);
    for (const g of this.groups) {
      if (g.kind === 'chat') { g.turn -= dt; if (g.turn <= 0) { g.turn = rnd(1.8, 4.5); g.speaker = (g.speaker + 1 + Math.floor(Math.random() * (g.members.length - 1))) % g.members.length; } }
      if (g.t > g.until || g.members.length < 2) { for (const m of g.members) this.stroll(m); g.members = []; }
    }

    const live = this.agents.filter((a) => a.active);
    this.playing = playing;
    for (const a of live) {
      a.dist = Math.hypot(a.x - P.x, a.y - P.y);
      const ox = a.x, oy = a.y;
      if (a.stun > 0) { a.stun -= dt; if (a.stun <= 0) this.getUp(a); }   // flat on his back in the snow
      else if (a.distract > 0 && (!a.alarm || a.alarm.kind === 'shaken')) {   // staring at a snowball's splat
        a.distract -= dt; this.face(a, Math.atan2(a.lookAt.y - a.y, a.lookAt.x - a.x), dt);
        if (a.distract <= 0) { a.distract = 0; a.person.play(a.task?.kind === 'stroll' || a.task?.kind === 'beat' || a.task?.kind === 'patrol' ? 'walk' : 'idle'); }
      }
      else if (a.officer) this.officer(a, dt, carrying);
      else this.villager(a, dt, carrying);
      // (how fast they're going, so a snowball can lead them)
      const k = Math.min(1, dt * 8);
      a.vx = (a.vx ?? 0) + ((a.x - ox) / dt - (a.vx ?? 0)) * k; a.vy = (a.vy ?? 0) + ((a.y - oy) / dt - (a.vy ?? 0)) * k;
      if (a.person.action === 'walk' || a.person.action === 'run' || a.person.action === 'panic') this.separate(a, live);
      if (a.alarm?.carry?.length) this.placeCarry(a);
      a.z += (this.ground(a.x, a.y) - a.z) * Math.min(1, dt * 12);
      // Footprints: a boot every stride, left and right in turn. (Only near Chuck: the snow keeps
      // prints just round him, and a print farther off would land in the wrong place.)
      const moved = Math.hypot(a.x - ox, a.y - oy);
      if (this.onStep && moved > 0 && moved < 1 && a.stun <= 0) {
        a.stride = (a.stride ?? Math.random() * 0.6) + moved;
        const run = moved / dt > 3.2, len = run ? 0.95 : 0.66;
        if (a.stride > len) {
          a.stride -= len; a.foot = -(a.foot || 1);
          if (a.dist < 26) this.onStep(a.x - Math.sin(a.heading) * a.foot * 0.14, a.y + Math.cos(a.heading) * a.foot * 0.14, a.z, a.heading, a.foot, run, a.officer);
        }
      }
    }

    // Level of detail: the nearest few as full rigs, the rest as one mesh each.
    live.sort((a, b) => a.dist - b.dist);
    live.forEach((a, k) => {
      const full = k < this.nFull && a.dist < 34, show = a.dist < 130;
      a.node.visible = show;
      a.node.position.set(a.x, a.z, -a.y); a.node.rotation.y = a.heading + Math.PI / 2;
      a.person.root.visible = full; a.far.visible = show && !full;
      const shadow = full && a.dist < 22 && !this.lite;
      if (shadow !== a.shadow) { a.shadow = shadow; a.person.setShadows(shadow); }
      const moving = ['walk', 'run', 'panic'].includes(a.person.action);
      if (full) {
        if (a.task?.group?.kind === 'chat') a.person.speaking = a.task.group.members[a.task.group.speaker] === a;
        a.person.update(dt);
      } else {
        a.phase += dt * (a.person.action === 'walk' ? 1 / a.person.walkCycle : moving ? 1 / a.person.runCycle : a.person.action === 'dance' ? 1.8 : 0);
        a.far.position.y = moving ? Math.abs(Math.sin(a.phase * Math.PI)) * 0.05 : a.person.action === 'dance' ? Math.abs(Math.sin(a.phase * Math.PI)) * 0.08 : 0;
      }
    });
    this.beacons(dt, live);
  }

  // Beacons: lit while a constable is after Chuck (whistling, chasing or searching).
  beacons(dt, live) {
    let lit = null;
    for (const a of this.agents) {
      if (!a.officer) continue;
      const want = a.active && !!a.alarm && a.alarm.kind !== 'scold';
      a.beamOn += ((want ? 1 : 0) - a.beamOn) * Math.min(1, dt * 6);
      a.beamA += dt * 9 * a.beamOn;
      a.person.setBeacon(want);
      // The lamp's world angle is beamA: turn the spinner to match, whatever way he faces.
      a.person.beacon.spin.rotation.y = a.beamA - a.node.rotation.y;
      if (a.farBeacon) { a.farBeacon.visible = a.beamOn > 0.05; a.farBeacon.material.color.set(Math.sin(a.beamA) > 0 ? '#ff3030' : '#3a6bff'); }
      if (a.active && a.beamOn > 0.02 && (!lit || a.dist < lit.dist)) lit = a;
    }
    if (!lit) { for (const b of this.beams) b.intensity = 0; if (this.glow) this.glow.intensity = 0; return; }
    const m = lit.person.m, S = lit.node.scale.x, top = lit.z + (m.hipsY + m.T * 0.93 + m.neck + m.headR * 3.45) * S;
    const x = lit.x, y = lit.y, k = lit.beamOn;
    this.beams.forEach((b, i) => {
      const A = lit.beamA + i * Math.PI;   // red one way, blue the other
      b.position.set(x, top, -y);
      b.target.position.set(x + Math.sin(A) * 10, top - 3.2, -y + Math.cos(A) * 10);
      b.intensity = 70 * k;
    });
    if (this.glow) {
      this.glow.position.set(x, top + 0.2, -y);
      const red = 0.5 + 0.5 * Math.sin(lit.beamA);
      this.glow.color.setRGB(0.4 + red * 0.6, 0.25, 1 - red * 0.6);
      this.glow.intensity = 9 * k;
    }
  }

  villager(a, dt, carrying) {
    const P = this.player.pos, T = a.task, al = a.alarm;
    // Seeing Chuck with a sack on his back: panic, then run for a constable.
    if (!al && carrying && a.dist < 14 && this.noticed(a, 14, dt)) {
      a.alarm = { kind: 'startle', t: 0 };
      if (a.task?.group) a.task.group.members = a.task.group.members.filter((m) => m !== a);
      a.task = null;
      a.person.replay('startle');
      if (this.alarmCool <= 0) { this.alarmCool = 12; this.onAlarm?.(); }
      return;
    }
    if (al) {
      al.t += dt;
      if (al.kind === 'startle') {
        this.face(a, Math.atan2(P.y - a.y, P.x - a.x), dt);
        if (al.t > 0.8) { al.kind = 'flee'; al.t = 0; al.cop = this.findCop(a); a.person.play('panic'); }
        return;
      }
      if (al.kind === 'scared') {
        // Off as fast as their legs will carry them, away from Chuck, then a wary stand.
        this.steer(a, a.x + (a.x - P.x), a.y + (a.y - P.y), a.person.runSpeed, dt);
        if (a.stuck > 1.5) { a.heading += Math.PI * 0.5; a.stuck = 0; }
        if (al.t > 4.5 && a.dist > 14) { al.kind = 'shaken'; al.t = 0; a.person.play('idle'); }
        return;
      }
      if (al.kind === 'flee') {
        const cop = al.cop?.active ? al.cop : (al.cop = this.findCop(a));
        if (cop) {
          const d = this.steer(a, cop.x, cop.y, a.person.runSpeed, dt);
          if (d < 2.4 || al.t > 14) { this.alert(cop, al.reason ?? 'sacks'); al.kind = 'tell'; al.t = 0; a.person.play('talk'); a.person.speaking = true; }
        } else {
          // Away from Chuck.
          this.steer(a, a.x + (a.x - P.x), a.y + (a.y - P.y), a.person.runSpeed, dt);
        }
        if (a.stuck > 1.5) { a.heading += Math.PI * 0.5; a.stuck = 0; }
        return;
      }
      if (al.kind === 'tell') {
        // Telling the constable all about it, pointing the way.
        if (al.cop) this.face(a, Math.atan2(al.cop.y - a.y, al.cop.x - a.x), dt);
        if (al.t > 2.5) { al.kind = 'shaken'; al.t = 0; a.person.play('idle'); }
        return;
      }
      if (al.kind === 'shaken') {
        if (al.t > 4 && (!carrying || a.dist > 18)) { a.alarm = null; this.stroll(a); }
        return;
      }
    }
    // Friendly: a wave to Chuck as he passes (he isn't carrying anything).
    a.waveCool -= dt;
    if (!carrying && a.dist < 6 && a.waveCool <= 0 && T?.kind !== 'wave') {
      a.waveCool = rnd(25, 50);
      if (Math.random() < 0.6) { a.resume = T; a.task = { kind: 'wave', t: 0 }; a.person.replay('wave'); return; }
    }
    this.routine(a, dt);
  }

  routine(a, dt) {
    const T = a.task, P = this.player.pos;
    if (!T) { this.stroll(a); return; }
    T.t = (T.t ?? 0) + dt;
    if (T.kind === 'wave') {
      this.face(a, Math.atan2(P.y - a.y, P.x - a.x), dt);
      if (T.t > 2.8) {
        a.task = a.resume; a.resume = null;
        const k = a.task?.kind;
        a.person.play(!a.task ? 'idle' : k === 'stroll' ? 'walk' : k === 'window' ? 'browse' : k === 'group' ? (a.task.group.kind === 'chat' ? 'talk' : a.task.group.kind) : 'idle');
        if (!a.task) this.stroll(a);
      }
      return;
    }
    if (T.kind === 'group') { this.face(a, T.face, dt); return; }
    // On guard: standing at a post, sweeping his gaze to and fro across an arc...
    if (T.kind === 'post') {
      if (Math.hypot(T.x - a.x, T.y - a.y) > 0.5) { a.person.play('walk'); this.steer(a, T.x, T.y, a.person.walkSpeed, dt); return; }
      if (a.person.action === 'walk') a.person.play('idle');
      const sw = Math.sin((T.t / T.period) * TAU + T.phase), dwell = Math.sign(sw) * Math.pow(Math.abs(sw), 0.6);   // (lingering at each end)
      a.heading += wrap(T.face + T.arc * dwell - a.heading) * Math.min(1, dt * 5);
      return;
    }
    // ...or walking a beat round and round a spot.
    if (T.kind === 'beat') {
      T.ang = T.ang ?? Math.atan2(a.y - T.cy, a.x - T.cx);
      const aim = T.ang + T.dir * 0.35, d = this.steer(a, T.cx + Math.cos(aim) * T.r, T.cy + Math.sin(aim) * T.r, a.person.walkSpeed * 0.8, dt);
      if (a.person.action !== 'walk') a.person.play('walk');
      if (d < 2.5 || a.stuck > 0.5) T.ang += T.dir * dt * (a.person.walkSpeed * 0.8) / T.r;
      if (a.stuck > 2) { T.dir *= -1; a.stuck = 0; }
      return;
    }
    if (T.kind === 'window') { this.face(a, Math.atan2(Math.sin(T.face ?? a.heading), Math.cos(T.face ?? a.heading)), dt); if (T.t > T.until) this.stroll(a); return; }
    if (T.kind === 'stand') { if (T.t > T.until) this.stroll(a); return; }
    // Strolling along a street (or patrolling a stretch of one: post { kind: 'patrol', s, lo, hi, dir, side }).
    if (T.kind === 'stroll' || T.kind === 'patrol') {
      const lo = T.lo ?? 1, hi = T.hi ?? T.s.pts.length - 2;
      // Now and then a stop to look about.
      if (T.stop > 0) { T.stop -= dt; if (T.kind === 'patrol') a.heading += Math.cos(T.stop * 1.7) * 1.3 * dt; if (T.stop <= 0) a.person.play('walk'); return; }
      T.pause -= dt;
      if (T.pause <= 0) { T.pause = rnd(8, 20); T.stop = rnd(1.5, 4); a.person.play('idle'); return; }
      const s = T.s;
      const [tx, ty] = this.pavePoint(s, T.i, T.side);
      const d = this.steer(a, tx, ty, a.person.walkSpeed * (T.kind === 'patrol' ? 1.35 : a.officer ? 1 : rnd(0.95, 1.05)), dt);
      if (d < 1.0) {
        T.i += T.dir * 3;
        if (T.i < lo || T.i > hi) { T.dir *= -1; T.i = Math.max(lo, Math.min(hi, T.i)); T.side *= -1; }
      }
      if (a.stuck > 2) { T.dir *= -1; T.i += T.dir * 3; T.i = Math.max(lo, Math.min(hi, T.i)); a.stuck = 0; }
    }
  }
  pavePoint(s, i, side) {
    const p = s.pts[i], q = s.pts[Math.min(s.pts.length - 1, i + 1)], o = s.pts[Math.max(0, i - 1)];
    const tx = q[0] - o[0], ty = q[1] - o[1], tl = Math.hypot(tx, ty) || 1, off = side * Math.max(0.5, s.halfW - 1.2);
    return [p[0] + (ty / tl) * off, p[1] - (tx / tl) * off];
  }

  // The nearest constable about (within 90 m), or one who comes round the corner ahead.
  findCop(a) {
    if (!this.rules.cops) return null;
    let best = null, bd = 90;
    for (const c of this.agents) if (c.officer && c.active && !c.post && c.alarm?.kind !== 'pursue') { const d = Math.hypot(c.x - a.x, c.y - a.y); if (d < bd) { bd = d; best = c; } }
    if (best) return best;
    const cop = this.agents.find((c) => c.officer && !c.active && !c.post);
    if (!cop) return null;
    // Ahead of the townsperson, away from Chuck, 20-40 m off.
    const P = this.player.pos, away = Math.atan2(a.y - P.y, a.x - P.x);
    let bestS = null, bs = -1e9;
    for (const s of this.street) {
      const d = Math.hypot(s.x - a.x, s.y - a.y);
      if (d < 18 || d > 45) continue;
      const score = Math.cos(Math.atan2(s.y - a.y, s.x - a.x) - away) * 10 - Math.abs(d - 28) * 0.2 + Math.random();
      if (score > bs) { bs = score; bestS = s; }
    }
    if (!bestS) return null;
    const [x, y] = this.pavement(bestS.s, bestS.i);
    this.activate(cop, x, y, Math.atan2(a.y - y, a.x - x)); this.stroll(cop, bestS.s, bestS.i);
    return cop;
  }
  // A constable raised: he whistles, then makes for where Chuck was last seen. reason 'sacks'
  // (he's carrying loot: it's over once the sacks are gone) or 'bother' (snowballs at the
  // townsfolk: he's coming to knock Chuck down whatever he's carrying).
  alert(cop, reason = 'sacks') {
    const P = this.player.pos;
    if (cop.stun > 0) { cop.wake = reason; return; }
    if (cop.alarm && cop.alarm.kind !== 'scold') { if (reason === 'bother') cop.alarm.reason = 'bother'; return; }
    if (reason === 'sacks' && !(this.player.load > 0)) return;
    cop.alarm = { kind: 'whistle', reason, t: 0, last: { x: P.x, y: P.y }, lost: 0 }; cop.task = null; cop.person.replay('whistle');
    this.sound?.whistle();
  }

  // Something's caught their eye (a snowball splatting nearby): they stop and stare at it for t
  // seconds, seeing nothing else.
  distract(a, x, y, t) {
    a.distract = t; a.lookAt = { x, y }; a.seeT = 0;
    if (a.alarm?.kind === 'shaken') a.alarm = null;
    if (a.person.action === 'walk') a.person.play('idle');
  }
  // A shout of "Thief!": a fright, then off to tell the constable (who'll be after Chuck himself,
  // whatever he's carrying).
  startle(a, reason = 'thief') {
    if (a.task?.group) a.task.group.members = a.task.group.members.filter((m) => m !== a);
    a.task = null; a.distract = 0;
    a.alarm = { kind: 'startle', t: 0, reason };
    a.person.replay('startle');
  }

  // ---------- gathering up the sacks ----------
  // After a catch: the constable walks to each dropped sack in turn (the nearest first) and
  // stoops to pick it up, then carries the lot back where it came from. A snowball knocks him
  // flat and they all tumble off; if Chuck picks them up under his nose, he's after him again.
  nextSack(a) {
    let best = null, bd = 40;
    for (const s of this.heist.sacks) {
      if (s.from == null || s.age < 0.8 || s.noReach) continue;
      const d = Math.hypot(s.p.x - a.x, -s.p.z - a.y);
      if (d < bd && Math.abs(s.p.y - a.z) < 4) { bd = d; best = s; }
    }
    return best;
  }
  collect(a, al, dt, carrying) {
    const P = this.player.pos;
    if (carrying && a.dist < 14 && this.noticed(a, 14, dt)) { this.dropCarry(a); a.alarm = null; this.catchCool = 0; this.alert(a); return; }   // (taking them back under his nose: he's after him, even straight after a catch)
    if (al.pick > 0) {
      al.pick -= dt;
      if (al.pick <= 0) {
        const s = al.target, i = this.heist.sacks.indexOf(s); al.target = null;
        if (i >= 0) { this.heist.sacks.splice(i, 1); al.carry.push(s); s.mesh.rotation.set(0, 0, 0); this.onCollect?.(a, al.carry.length); }
        a.person.play('walk');
      }
      return;
    }
    if (al.kind === 'collect') {
      const s = this.nextSack(a);
      if (s) {
        const d = this.steer(a, s.p.x, -s.p.z, a.person.walkSpeed * 1.35, dt);
        if (a.person.action !== 'walk') a.person.play('walk');
        if (al.aim !== s) { al.aim = s; al.aimT = 0; }
        if ((al.aimT += dt) > 9) s.noReach = true;   // (fallen somewhere he can't get to: he leaves it)
        if (d < 1.3) { al.target = s; al.pick = 0.75; a.person.replay('stoop'); }
        if (a.stuck > 2) { a.heading += Math.PI * 0.5; a.stuck = 0; }
        if (al.t > 40) { al.kind = 'return'; al.t = 0; }
        return;
      }
      if (!al.carry.length) { a.alarm = null; this.stroll(a); return; }
      // All gathered: back to the house the top one came from (or just away, for a level's loot).
      al.kind = 'return'; al.t = 0;
      const h = al.carry.find((c) => c.from?.door)?.from;
      al.home = h ? { x: h.door.x, y: h.door.y } : { x: a.x + (a.x - P.x) * 3, y: a.y + (a.y - P.y) * 3 };
      this.onCollect?.(a, al.carry.length, true);
      return;
    }
    // Taking them back.
    if (!al.home) { const h = al.carry.find((c) => c.from?.door)?.from; al.home = h ? { x: h.door.x, y: h.door.y } : { x: a.x + (a.x - P.x) * 3, y: a.y + (a.y - P.y) * 3 }; }
    const d = this.steer(a, al.home.x, al.home.y, a.person.walkSpeed * 1.1, dt);
    if (a.person.action !== 'walk') a.person.play('walk');
    if (a.stuck > 2) { a.heading += Math.PI * 0.5; a.stuck = 0; }
    if (d < 1.8 || al.t > 28 || (a.dist > 45 && !this.inView(a.x, a.y, a.z))) {
      this.returnCarry(a); a.alarm = null; a.person.replay('salute'); a.task = { kind: 'stand', until: 2.5, t: 0 };
    }
  }
  // The sacks he's carrying, stacked on his back.
  placeCarry(a) {
    const c = a.alarm.carry, S = a.node.scale.x, b = this.body(a), ch = Math.cos(a.heading), sh = Math.sin(a.heading);
    c.forEach((s, i) => {
      const back = -0.42 * S - (i % 2) * 0.05, side = ((i % 3) - 1) * 0.08;
      s.p.set(a.x + ch * back + sh * side, b.chest - 0.1 + i * 0.36, -(a.y + sh * back - ch * side));
      s.mesh.position.copy(s.p); s.mesh.rotation.set(0, -a.heading + i * 0.5, (i % 2 ? 0.12 : -0.1));
    });
  }
  dropCarry(a) {
    const c = a.alarm?.carry; if (!c?.length) return;
    for (const s of c) {
      const ang = Math.random() * TAU, sp = 1.5 + Math.random() * 2.5;
      s.v.set(Math.cos(ang) * sp, 2.5 + Math.random() * 2.5, -Math.sin(ang) * sp);
      s.spin.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
      s.resting = false; s.age = 0; s.noReach = false; this.heist.sacks.push(s);
    }
    c.length = 0;
    if (a.alarm.kind === 'return') a.alarm.kind = 'collect';
  }
  returnCarry(a) {
    const c = a.alarm.carry; if (!c.length) return;
    for (const s of c) s.mesh.parent?.remove(s.mesh);
    this.onReturn?.(c.map((s) => s.from));
    c.length = 0;
  }

  // ---------- snowballs ----------
  // Chest and crown heights of a townsperson (for aiming and for hits).
  body(a) {
    const m = a.person.m, S = a.node.scale.x;
    return { chest: a.z + (m.hipsY + m.T * 0.55) * S, top: a.z + (m.hipsY + m.T * 0.93 + m.neck + m.headR * 2.2) * S, r: 0.42 * S };
  }
  // Splat! Knocked flat for a moment; then a fright, or (now and then) off in a huff to the constable.
  hit(a) {
    if (!a.active || a.stun > 0) return false;
    if (a.task?.group) a.task.group.members = a.task.group.members.filter((m) => m !== a);
    a.task = null; a.resume = null; a.seeT = 0;
    a.stun = 2.7; a.person.speaking = false; a.person.replay('knocked');
    if (a.officer && a.alarm?.carry) { this.dropCarry(a); if (a.alarm.pick) { a.alarm.pick = 0; a.alarm.target = null; } return true; }   // (gathering up sacks: down he goes, and down they go)
    // (rules.daze: a snowball leaves a constable seeing stars for that many seconds, chase and all forgotten.)
    if (a.officer && this.rules.daze) { a.alarm = null; a.wake = null; a.dazed = this.rules.daze; this.onDazed?.(a); return true; }
    if (a.officer) {
      // Mid-chase he just picks himself up and carries on; otherwise he's coming for Chuck.
      if (!a.alarm || a.alarm.kind === 'scold') { a.alarm = null; a.wake = 'bother'; }
    } else if (!a.alarm || a.alarm.kind === 'shaken' || a.alarm.kind === 'scared') {
      a.alarm = { kind: Math.random() < 0.3 ? 'cross' : 'scared', t: 0 };
    }
    return true;
  }
  getUp(a) {
    const P = this.player.pos, al = a.alarm;
    a.stun = 0;
    if (a.officer && a.dazed) { this.stroll(a); this.distract(a, a.x - Math.cos(a.heading) * 5, a.y - Math.sin(a.heading) * 5, a.dazed); a.person.play('idle'); a.dazed = 0; return; }
    if (a.officer) {
      if (a.wake) { const why = a.wake; a.wake = null; this.alert(a, why); this.onBothered?.(a, 'cop'); }
      else if (al?.kind === 'pursue') a.person.play(al.searching ? 'idle' : 'run');
      else if (al?.kind === 'whistle') a.person.replay('whistle');
      else { a.person.play('idle'); this.stroll(a); }
      return;
    }
    if (!al) { this.stroll(a); return; }
    if (al.kind === 'scared') { al.t = 0; a.person.play('panic'); return; }
    if (al.kind === 'cross') { al.kind = 'flee'; al.reason = 'bother'; al.t = 0; al.cop = this.findCop(a); a.person.play('run'); this.onBothered?.(a, al.cop ? 'complain' : 'cross'); return; }
    // (a fright already under way carries on)
    a.person.play(al.kind === 'flee' ? 'panic' : al.kind === 'tell' ? 'talk' : 'idle');
  }

  officer(a, dt, carrying) {
    const P = this.player.pos, al = a.alarm;
    // He sees the sacks himself.
    if (!al && carrying && a.dist < 18 && this.catchCool <= 0 && this.noticed(a, 18, dt)) this.alert(a);
    if (al) {
      al.t += dt;
      const toward = Math.atan2(P.y - a.y, P.x - a.x);
      if (al.kind === 'whistle') { this.face(a, Math.atan2(al.last.y - a.y, al.last.x - a.x), dt); if (al.t > 1.3) { al.kind = 'pursue'; al.t = 0; a.person.play('run'); } return; }
      if (al.kind === 'pursue') {
        const bother = al.reason && al.reason !== 'sacks';   // (snowball trouble, or a guard: it's Chuck himself he's after)
        if (bother ? !this.playing : (!carrying || this.catchCool > 0)) { al.kind = 'scold'; al.t = 0; a.person.replay('halt'); return; }   // the sacks are gone: that'll do
        if (al.t > 45 || a.dist > 70) { a.alarm = null; this.onEscape?.(); this.stroll(a); return; }
        // After him while he can see him; otherwise to where he last saw him, then a search.
        if (this.sees(a, 60, dt, true)) { al.last = { x: P.x, y: P.y }; al.lost = 0; if (al.searching) { al.searching = false; a.person.play('run'); } }
        else al.lost += dt;
        if (al.searching) {
          a.heading += dt * 1.6 * Math.sin(al.t * 1.3);   // looking this way and that
          if (al.lost > 7) { a.alarm = null; this.onEscape?.(); a.person.replay('idle'); this.stroll(a); }
          return;
        }
        const left = this.steer(a, al.last.x, al.last.y, a.person.runSpeed, dt);
        if (al.lost > 0 && (left < 1.2 || al.lost > 10)) { al.searching = true; a.person.play('idle'); }
        if (a.stuck > 1.5) { a.heading += Math.PI * 0.5; a.stuck = 0; }
        if (a.dist < 1.5 && Math.abs(P.z - a.z) < 2 && !this.player.tumble && !this.player.hidden) {
          if (al.carry?.length) this.dropCarry(a);
          // Nabbed! (Or, for the snowballs, knocked into the snow and told off.)
          this.player.stumble('caught');
          this.catchCool = 8;
          this.onCaught?.(al.reason);
          al.kind = 'scold'; al.t = 0; a.person.replay('halt');
        }
        return;
      }
      if (al.kind === 'scold') {
        this.face(a, toward, dt);
        if (al.t > 3) {
          if (!a.post && this.nextSack(a)) { a.alarm = { kind: 'collect', t: 0, carry: [] }; a.person.play('walk'); return; }   // the dropped sacks: he gathers them up
          a.alarm = null; a.person.replay('salute'); a.task = { kind: 'stand', until: 2.5, t: 0 };
        }
        return;
      }
      if (al.kind === 'collect' || al.kind === 'return') { this.collect(a, al, dt, carrying); return; }
    }
    if (a.task?.kind === 'stand') { a.task.t += dt; if (a.task.t > a.task.until) this.stroll(a); return; }
    this.routine(a, dt);
  }
}
