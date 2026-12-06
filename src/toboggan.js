import * as THREE from 'three';
import { V, tint } from './util3d.js';
import { TAU, clamp, wrap, geo } from './missionkit.js';

// =====================================================================================
// Toboggan Getaway: the big houses up on the hilltop, round the top of the Zig-Zag. Pilfer them,
// pile the sacks onto the toboggan parked at the top of the road, then ride it all the way down
// the Zig-Zag's hairpins to the sled waiting at the bottom.
//
// Riding: steer left and right, brake (back), push off (forward) from a standstill; the hill does
// the rest, and the toboggan gets fast. Take the hairpins too fast and you fly off the edge: a
// short drop to the leg below is a shortcut, a long one (or a wall, a tree, a house) is a
// crash, and the sacks go flying across the snow. Constables stand at two of the bends:
// bowl them over! (They won't be pleased.) Hop off when you've stopped; the sacks stay on the
// toboggan until you hop back on.
// =====================================================================================
const G = 20, FRICTION = 0.03, DRAG = 0.0032, BRAKE = 0.45, MAX = 26, AIR_G = 16, CRASH_VZ = -15, LEN = 2.4, DEEP = 0.22;

function tobogganGeometry() {
  const p = [], wood = '#b9773c', dark = '#7a4a22';
  for (let i = 0; i < 5; i++) { const s = new THREE.BoxGeometry(0.15, 0.05, LEN); s.translate(-0.32 + i * 0.16, 0.18, 0); p.push(tint(s, i % 2 ? wood : '#c98a4c')); }
  for (const z of [-0.9, -0.2, 0.5]) { const c = new THREE.BoxGeometry(0.8, 0.06, 0.08); c.translate(0, 0.13, z); p.push(tint(c, dark)); }
  // The curled-up front.
  for (let k = 0; k < 7; k++) {
    const a = (k / 6) * Math.PI * 0.85, r = 0.3;
    const s = new THREE.BoxGeometry(0.78, 0.05, 0.16); s.rotateX(-a); s.translate(0, 0.18 + r - Math.cos(a) * r, LEN / 2 + Math.sin(a) * r); p.push(tint(s, k % 2 ? wood : '#c98a4c'));
  }
  // Side rails and a rope.
  for (const x of [-0.42, 0.42]) { const r = new THREE.BoxGeometry(0.05, 0.12, LEN * 0.85); r.translate(x, 0.27, -0.05); p.push(tint(r, dark)); }
  const rope = new THREE.TorusGeometry(0.32, 0.02, 6, 16, Math.PI); rope.rotateX(Math.PI / 2); rope.translate(0, 0.62, LEN / 2 + 0.25); p.push(tint(rope, '#d8c08a'));
  return geo(p);
}

export class Toboggan {
  constructor(ctx) {
    this.ctx = ctx;
    const { L, scene } = ctx;
    this.road = L.streetById.zigzag;
    const pts = this.road.pts, n = pts.length;
    // Parked near the top of the road, nose down it.
    const a = pts[n - 28], b = pts[n - 34];
    this.home = { x: a[0], y: a[1], h: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    // The bends where constables stand.
    this.bends = [240, 96].map((i) => { const q = pts[i], up = pts[Math.min(n - 1, i + 6)]; return { x: q[0], y: q[1], face: Math.atan2(up[1] - q[1], up[0] - q[0]) }; });
    // The bottom, and the sled just past it.
    const e0 = pts[0], e1 = pts[10], dx = e0[0] - e1[0], dy = e0[1] - e1[1], dl = Math.hypot(dx, dy);
    this.sledSpot = { x: e0[0] + (dx / dl) * 9, y: e0[1] + (dy / dl) * 9, face: -Math.atan2(dy, dx) + Math.PI / 2 };
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    const sled = new THREE.Mesh(tobogganGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
    sled.castShadow = true; sled.receiveShadow = true; this.group.add(sled);
    this.pile = new THREE.Group(); this.group.add(this.pile); this.pileMeshes = [];
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.05, 6, 40).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.8 }));
    scene.add(this.ring); this.ring.visible = false;
  }

  // ---------- the level ----------
  start() {
    const { player, heist, folk, L } = this.ctx;
    this.t = 0; this.tip = {}; this.stash = 0; this.riding = false; this.crashes = 0;
    this.s = { x: this.home.x, y: this.home.y, z: L.topSurface(this.home.x, this.home.y), h: this.home.h, vx: 0, vy: 0, vz: 0, air: false, pitch: 0, roll: 0, steer: 0 };
    this.group.visible = true; this.setPile(0); this.place();
    heist.moveSled(this.sledSpot.x, this.sledSpot.y, this.sledSpot.face);
    // Start by the hilltop houses, the toboggan just up the road.
    const p = L.streetById.zigzag.pts.at(-1);
    player.spawn(p[0] + 4, p[1] - 6, (Math.atan2(-30, 20) * 180) / Math.PI);
    this.manned = this.bends.map(() => false);
    // The compass: the next house still to pilfer (carrying or not: the toboggan is the way down,
    // so it's best loaded once with the whole haul); once they're all done, the toboggan.
    const game = this.ctx.game;
    heist.guide = () => {
      if (this.riding) return null;
      const h = game?.nearestTarget();
      if (h) return { ...h, force: true };
      return player.load > 0 || this.stash ? { x: this.s.x, y: this.s.y, name: 'Toboggan', force: true } : null;
    };
    void folk;
  }
  stop() {
    const { player, heist } = this.ctx;
    if (player.ride) { player.ride = null; player.cargoView = null; player.showLoad(player.load); }
    this.riding = false; this.group.visible = false; this.ring.visible = false;
    heist.moveSled(); heist.guide = null;
  }
  progress() { return []; }
  meter() {
    if (!this.riding) return this.stash ? { label: `On the toboggan: ${this.stash} sack${this.stash > 1 ? 's' : ''}`, value: Math.min(1, this.stash / 6), warn: false } : null;
    const sp = Math.hypot(this.s.vx, this.s.vy);
    return { label: `Toboggan: ${Math.round(sp * 3.6)} km/h${this.s.air ? ' · AIRBORNE!' : ''}`, value: sp / MAX, warn: sp > 18 };
  }
  left() { return (this.ctx.game?.targets ?? []).filter((h) => !h.stolen).length; }
  // On the minimap: the toboggan (unless he's riding it: then he's the marker).
  markers() { return this.riding ? [] : [{ x: this.s.x, y: this.s.y, color: '#c98a4c', label: 'Toboggan' }]; }
  nearSled(r = 2.4) { const P = this.ctx.player.pos, s = this.s; return Math.hypot(P.x - (s.x + Math.cos(s.h) * 0.8), P.y - (s.y + Math.sin(s.h) * 0.8)) < r && Math.abs(P.z - s.z) < 2; }
  prompt() {
    const { player } = this.ctx;
    if (this.riding) return Math.hypot(this.s.vx, this.s.vy) < 2.5 ? { text: player.load ? 'hop off (and take the sacks)' : 'hop off', btn: 'Hop off' } : null;
    if (player.tumble || !this.nearSled()) return null;
    if (player.load > 0) return { text: `pile your sack${player.load > 1 ? 's' : ''} on the toboggan`, btn: 'Stash' };
    const left = this.left();
    if (left && this.stash) return { text: `ride down with ${this.stash}? (${left} house${left > 1 ? 's' : ''} still to pilfer up here!)`, btn: 'Ride!' };
    return { text: this.stash ? `ride the toboggan down with ${this.stash} sack${this.stash > 1 ? 's' : ''}!` : 'ride the toboggan', btn: 'Ride!' };
  }
  interact() {
    const p = this.prompt(); if (!p) return false;
    const { player } = this.ctx;
    if (p.btn === 'Stash') { this.stash += player.load; player.clearSacks(); this.setPile(this.stash); const left = this.left(); this.ctx.toast(!left ? 'That’s the whole haul on the toboggan. Hop on and ride it down the Zig-Zag!' : `${this.stash} on the toboggan. ${left} more house${left > 1 ? 's' : ''} to go: follow the compass.`); }
    else if (p.btn === 'Ride!') this.hopOn();
    else if (p.btn === 'Hop off') this.hopOff();
    return true;
  }

  hopOn() {
    const { player, folk } = this.ctx, s = this.s;
    this.riding = true;
    player.load = this.stash; this.stash = 0;
    player.cargoView = (n) => this.setPile(n); player.showLoad(player.load);
    player.ride = { step: (dt) => this.step(dt), thrown: (why) => this.thrown(why) };
    player.heading = s.h; player.yaw = s.h; player.hv.x = player.hv.y = 0; player.balance = 0;
    s.vx = s.vy = 0; s.vz = 0; s.air = false;
    if (!this.tip.ride) { this.tip.ride = true; this.ctx.toast('Wheee! Steer left and right, back to brake. Slow down for the hairpins, or you’ll fly off the edge!'); }
  }
  hopOff() {
    const { player } = this.ctx, s = this.s;
    this.riding = false;
    // He takes the sacks with him (to stash again, or carry, if the toboggan's stuck in a drift).
    player.ride = null; player.cargoView = null; this.setPile(0); player.showLoad(player.load);
    const side = s.h + Math.PI / 2;
    player.spawn(s.x + Math.cos(side) * 1.2, s.y + Math.sin(side) * 1.2, (s.h * 180) / Math.PI);
  }
  // Thrown off (a crash, or collared): the toboggan stops where it is; the sacks have gone flying.
  thrown() {
    const { player } = this.ctx;
    this.riding = false; this.s.vx = this.s.vy = this.s.vz = 0; this.s.air = false;
    player.cargoView = null; this.setPile(0); this.stash = 0;
    this.s.z = this.ground(this.s.x, this.s.y, this.s.z + 1);
    this.place();
  }

  setPile(n) {
    while (this.pileMeshes.length < n) {
      const i = this.pileMeshes.length, m = this.ctx.heist.cargoMesh();
      const layer = Math.floor(i / 3), col = i % 3;
      m.position.set((col - 1) * 0.24, 0.3 + layer * 0.36, 0.75 - layer * 0.12 - (col % 2) * 0.08);   // (piled at the front: he lies behind them) m.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * 6, (Math.random() - 0.5) * 0.4);
      m.scale.setScalar(0.85); m.castShadow = true;
      this.pile.add(m); this.pileMeshes.push(m);
    }
    while (this.pileMeshes.length > n) this.pile.remove(this.pileMeshes.pop());
  }
  // The highest surface under (x, y) that isn't above z + 1.1 (what he'd be sliding on).
  ground(x, y, z) { const ok = this.ctx.player.surf(x, y).filter((h) => h <= z + 1.1); return ok.length ? Math.max(...ok) : null; }
  place() {
    const s = this.s;
    s.lift = this.ctx.L.snowDepthAt(s.x, s.y) * 0.8;   // (riding on top of the snow, not in it)
    this.group.position.copy(V(s.x, s.y, s.z + s.lift));
    this.group.rotation.set(0, 0, 0); this.group.rotation.order = 'YXZ';
    this.group.rotation.y = s.h + Math.PI / 2; this.group.rotation.x = s.pitch; this.group.rotation.z = s.roll;
    // (local +z is the nose: s.h in world terms)
  }

  // ---------- riding ----------
  step(dt) {
    const { player, heist, folk, puffs } = this.ctx, s = this.s, k = player.keys;
    let steer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let brake = k.has('KeyS') || k.has('ArrowDown'), push = k.has('KeyW') || k.has('ArrowUp');
    if (Math.hypot(player.stick.x, player.stick.y) > 0.15) { steer = clamp(player.stick.x * 1.3, -1, 1); brake = player.stick.y < -0.45; push = player.stick.y > 0.45; }
    s.steer += (steer - s.steer) * Math.min(1, dt * 8);
    // Pulling up at the getaway sled: he digs his heels in (no crashing into it).
    const sl = this.ctx.heist.sled, ds = Math.hypot(sl.x - s.x, sl.y - s.y);
    if (ds < 9) { brake = true; if (ds < 5) steer = 0; }
    const n = 3, h = dt / n;
    for (let i = 0; i < n && player.ride; i++) this.sub(h, brake, push);
    if (!player.ride) return;
    // Bowl over anyone in the way.
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > 4) for (const a of folk.agents) {
      if (!a.active || a.stun > 0) continue;
      if (Math.hypot(a.x - s.x, a.y - s.y) < 1.5 && Math.abs(a.z - s.z) < 2) {
        folk.hit(a);
        this.ctx.toast(a.officer ? (this.tip.bowl ? 'STRIKE! Another constable down!' : 'STRIKE! You bowled the constable clean over! (He’ll be after you…)') : 'Whoops! Bowled them right over!');
        this.tip.bowl = true; s.vx *= 0.8; s.vy *= 0.8;
      }
    }
    // Snow spraying from the runners.
    this.sprayT = (this.sprayT ?? 0) - dt;
    if (!s.air && sp > 5 && this.sprayT < 0) { this.sprayT = 0.06; puffs.kick(s.x - Math.cos(s.h) * 0.4, -(s.y - Math.sin(s.h) * 0.4), s.z + 0.1, s.h + Math.PI + s.steer * 0.6, true, 3 + Math.round(sp / 6)); }
    this.place();
    // Chuck, belly-down on top, his feet at the back of the toboggan.
    const back = -LEN / 2 + 0.2, rz = s.z + s.lift + 0.22, fx = s.x + Math.cos(s.h) * back, fy = s.y + Math.sin(s.h) * back;
    player.pos = { x: fx, y: fy, z: rz };
    player.heading = s.h; player.hv.x = s.vx; player.hv.y = s.vy; player.vz = s.vz; player.onGround = !s.air;
    const m = player.model; m.rotation.order = 'YXZ';
    m.position.copy(V(fx, fy, rz)); m.rotation.set(s.pitch, s.h + Math.PI / 2, s.roll);
    player.yaw += wrap(s.h - player.yaw) * Math.min(1, dt * 2.2);
    player.rig.animate(dt, {
      moving: false, run: false, onGround: !s.air, slide: 1, speed: sp, vx: s.vx, vy: s.vy, vz: s.vz, heading: s.h, pos: player.pos, rootZ: rz, depth: 0,
      look: s.steer * 0.5, accF: 0, accL: -s.steer * sp * 0.4, crouch: 0, ground: player.footGround, mood: {}, belly: 1, grip: 1, onIce: false, throwT: -1,
    });
    player.vel.set(s.vx, s.vz, -s.vy);
    if (player.wind) player.rig.updateWind(dt, player.wind.vec, player.vel, player.wind.gust, s.z);
    player.rig.updateStack(dt, 0, 0, 0);
    player.updateCamera(dt);
  }
  sub(dt, brake, push) {
    const { player, heist } = this.ctx, s = this.s;
    const fx = Math.cos(s.h), fy = Math.sin(s.h);
    let v = s.vx * fx + s.vy * fy, u = -s.vx * fy + s.vy * fx;   // along the nose, and sideways
    // Steering: turns more slowly the faster he goes (and not at all in the air).
    // (Braking digs a heel in: he turns much tighter, which is how the hairpins are done.)
    if (!s.air) s.h -= s.steer * dt * ((brake ? 3.4 : 2.3) - Math.min(1.2, Math.abs(v) / 14));
    if (!s.air) {
      const g0 = this.ground(s.x, s.y, s.z) ?? s.z;
      const ga = this.ground(s.x + fx * 0.8, s.y + fy * 0.8, s.z) ?? g0, gb = this.ground(s.x - fx * 0.8, s.y - fy * 0.8, s.z) ?? g0;
      const gl = this.ground(s.x - fy * 0.6, s.y + fx * 0.6, s.z) ?? g0, gr = this.ground(s.x + fy * 0.6, s.y - fx * 0.6, s.z) ?? g0;
      const along = clamp((ga - gb) / 1.6, -0.8, 0.8), side = clamp((gl - gr) / 1.2, -0.6, 0.6);
      s.pitch += (Math.atan(-along) - s.pitch) * Math.min(1, dt * 10);
      s.roll += (Math.atan(side) * 0.6 + s.steer * Math.min(1, Math.abs(v) / 15) * 0.18 - s.roll) * Math.min(1, dt * 8);
      // Off the road the snow is deep and soft: he bogs down (the road's the only fast way down).
      const deep = this.ctx.L.snowDepthAt(s.x, s.y) > 0.3, fr = FRICTION + (deep ? DEEP : 0) + (brake ? BRAKE : 0);
      if (deep && Math.abs(v) > 3 && !this.tip.deep) { this.tip.deep = true; this.ctx.toast('Deep snow! It bogs the toboggan down. Stick to the road!'); }
      let a = -G * along - Math.sign(v) * G * fr - DRAG * v * Math.abs(v);
      if (push && Math.abs(v) < 5) a += deep ? 6 : 4;
      if (brake && !push && v < 0.6 && v > -1.2) a = -2.5;   // stopped: shuffling backwards (off a bank)
      else if (Math.abs(v) < 0.3 && !push && Math.abs(along) < fr) { v = 0; a = 0; }
      v = clamp(v + a * dt, -4, MAX);
      // The runners grip: sideways sliding dies away (less so at speed: it drifts in the bends).
      u = u * Math.exp(-dt * (7 - Math.min(4, Math.abs(v) / 5))) - G * side * 0.5 * dt;
    }
    s.vx = v * fx - u * fy; s.vy = v * fy + u * fx;
    const nx = s.x + s.vx * dt, ny = s.y + s.vy * dt;
    // Into something: a wall, a fence, a tree, a house.
    if (heist.blocked(nx, ny, s.z + 0.5, s.x, s.y)) {
      const sp = Math.hypot(s.vx, s.vy);
      if (sp > 7) { this.crash('wall'); return; }
      // A glancing knock: slide along it, slowed.
      if (!heist.blocked(nx, s.y, s.z + 0.5, s.x, s.y)) { s.vy *= -0.2; s.vx *= 0.7; s.x = nx; }
      else if (!heist.blocked(s.x, ny, s.z + 0.5, s.x, s.y)) { s.vx *= -0.2; s.vy *= 0.7; s.y = ny; }
      else { s.vx *= -0.2; s.vy *= -0.2; }
      return;
    }
    s.x = nx; s.y = ny;
    const g = this.ground(s.x, s.y, s.z);
    if (g === null) { this.crash('wall'); return; }
    if (s.air) {
      s.vz -= AIR_G * dt; s.z += s.vz * dt;
      if (s.z <= g) {
        if (s.vz < CRASH_VZ) { s.z = g; this.crash('fall'); return; }
        player.rig.land(-s.vz); player.camShake = Math.max(player.camShake ?? 0, Math.min(1, -s.vz / 15));
        if (s.vz < -6) this.ctx.puffs.burst(s.x, -s.y, g + 0.2, 30, 1.0);
        s.z = g; s.vz = 0; s.air = false;
        if (!this.tip.jump) { this.tip.jump = true; this.ctx.toast('Big air! A little drop is fine, but a long one will throw you off.'); }
      }
    } else {
      const dz = g - s.z;
      if (dz < -Math.max(0.06, Math.hypot(s.vx, s.vy) * dt * 0.5)) { s.air = true; s.vz = (s.vz ?? 0) * 0.5 + Math.min(0, Math.tan(-s.pitch) * Math.hypot(s.vx, s.vy)); }
      else { s.vz = dz / dt; s.z = g; }
    }
  }
  crash(why) {
    const { player } = this.ctx, s = this.s, sp = Math.hypot(s.vx, s.vy);
    this.crashes++;
    player.hv.x = s.vx * 0.8; player.hv.y = s.vy * 0.8;
    const n = player.load;
    this.ctx.toast(n ? `CRASH! ${n} sack${n > 1 ? 's' : ''} go flying! Gather them up and get back on.` : 'CRASH!');
    s.vx = s.vy = 0;
    player.stumble(why === 'fall' || sp > 14 ? 'fall' : 'trip');
  }

  update(dt) {
    this.t += dt;
    const { player } = this.ctx;
    // A glowing ring round the parked toboggan (when there's something to do with it).
    this.ring.visible = !this.riding && (player.load > 0 || this.stash > 0 || !this.tip.ride);
    if (this.ring.visible) { const s = this.s; this.ring.position.copy(V(s.x + Math.cos(s.h) * 0.3, s.y + Math.sin(s.h) * 0.3, s.z + 0.1)); this.ring.scale.setScalar(1 + 0.06 * Math.sin(this.t * 4)); }
    // Constables take up their posts at the bends as he comes down the hill.
    if (this.riding) this.bends.forEach((b, k) => {
      if (this.manned[k] || Math.hypot(b.x - player.pos.x, b.y - player.pos.y) > 70) return;
      const { folk } = this.ctx, a = folk.agents.find((g) => g.officer && !g.active);
      this.manned[k] = true; if (!a) return;
      folk.activate(a, b.x, b.y, b.face);
      a.post = { kind: 'post', x: b.x, y: b.y, face: b.face, arc: 0.6, period: 6 + k, phase: k };
      a.task = { ...a.post, t: 0 }; a.person.play('idle');
      if (!this.tip.cops) { this.tip.cops = true; this.ctx.toast('A constable at the bend! Bowl him over, or swerve round him.'); }
    });
    void TAU;
  }
}
