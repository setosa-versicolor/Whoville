import * as THREE from 'three';
import { V } from './util3d.js';
import { CharacterRig } from './character.js';
import { inLot } from './layout.js';
import { Ragdoll } from './ragdoll.js';

const UP = new THREE.Vector3(0, 1, 0), TILT = new THREE.Quaternion();

// Inside a building's ground-floor walls (rounded boxes in its lot's frame; see townhouse.js)?
function inCore(h, x, y, pad) {
  const c = Math.cos(h.facing), s = Math.sin(h.facing), dx = x - h.x, dy = y - h.y, u = dx * c + dy * s, v = -dx * s + dy * c;
  for (const [cx, cz, B, A] of h.core) { const p = Math.abs(u - cx) / (B + pad), q = Math.abs(v + cz) / (A + pad); if (p < 1 && q < 1 && p ** 4.5 + q ** 4.5 < 1) return true; }
  return false;
}

// Third-person controller: walking on the layout's surfaces, collisions, camera.
export class Player {
  // fur: his coat's density (see CharacterRig; the realistic look's is denser).
  constructor(L, colliders, houses, camera, dom, { lite = false, fur = null } = {}) {
    Object.assign(this, { L, colliders, houses, camera, dom });
    this.rig = new CharacterRig({ lite, fur });
    this.model = this.rig.root;
    this.wind = null;               // set by main: drives fur and scarf
    this.vel = new THREE.Vector3();  // three.js m/s, for the scarf's apparent wind
    this.pos = { x: 0, y: 0, z: 0 };
    this.vz = 0; this.onGround = true;
    this.heading = 0;         // world angle Chuck faces
    this.yaw = 0; this.pitch = 0.35; this.dist = 11;
    this.keys = new Set();
    this.camPos = new THREE.Vector3();
    this.onStep = null;   // (x, y, z, heading, side, running) when a foot plants
    this.onLand = null;   // (x, y, z, impactSpeed) after a jump or fall
    this.onMove = null;   // (x, y, z, heading, dist) every frame he moves
    this.load = 0; this.maxLoad = 20; this.balance = 0; this.tumble = null;
    this.hv = { x: 0, y: 0 }; this.skidT = 0; this.sliding = false;
    this.stick = { x: 0, y: 0 };   // analog input from the touch thumbstick (y = forward)
    this.touchMode = false;          // camera swings behind him as he walks
    this.lastLook = 0; this.jumpQueued = false;
    this.pressJump = false; this.holdBlock = false;
    this.dive = null;               // a belly slide he chose: { ground, t } (see slideStep)
    this.crouchT = 0;
    // Where a foot rests at (x, y): the walkable surface near his own height (never down a
    // drop he's standing at the edge of), sunk to the bottom of its print.
    this.footGround = (x, y) => {
      let g = -Infinity;
      for (const h of this.surf(x, y)) if (h <= this.pos.z + 1.1 && h > g) g = h;
      if (g < this.pos.z - 0.7) g = this.pos.z;
      return g + this.snowAt(x, y) * 0.15;
    };               // winding up a jump
    this.turnLook = 0;              // how far the way he wants to go is from where he faces (look() is the camera)
    this.prevHv = { x: 0, y: 0 }; this.acc = { f: 0, l: 0 };
    // Footprints come from the gait, where each foot actually lands.
    this.rig.gait.onFootDown = (x, y, z, heading, side, run) => {
      if (!this.tumble && !this.sliding) this.onStep?.(x + Math.cos(heading) * 0.12, y + Math.sin(heading) * 0.12, z, heading, side, run);
    };
    this.bindInput();
  }

  spawn(x, y, facingDeg) {
    const s = this.surf(x, y);
    this.pos = { x, y, z: Math.max(...s) };
    this.vz = 0; if (this.hv) { this.hv.x = this.hv.y = 0; }
    this.dive = null;
    this.heading = (facingDeg * Math.PI) / 180;
    this.yaw = this.heading;
    this.snapCamera = true;
    for (const t of this.rig.tails) t.ready = false;   // re-hang the scarf, don't drag it across town
  }

  bindInput() {
    addEventListener('keydown', (e) => { this.keys.add(e.code); if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) this.jump(); } });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); if (e.code === 'Space') this.holdBlock = false; });
    addEventListener('blur', () => this.keys.clear());
    // Mouse look (touch is handled in touch.js). Pointer events, so taps on a phone
    // don't also arrive here as mouse drags.
    let dragging = false, lx = 0, ly = 0;
    this.dom.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') { dragging = true; lx = e.clientX; ly = e.clientY; } });
    addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') dragging = false; });
    this.dom.addEventListener('dblclick', () => { if (!this.touchMode) this.dom.requestPointerLock?.(); });
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const locked = document.pointerLockElement === this.dom;
      if (!locked && !dragging) return;
      const dx = locked ? e.movementX : e.clientX - lx, dy = locked ? e.movementY : e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      this.look(dx * 0.004, dy * 0.004);
    });
    this.dom.addEventListener('wheel', (e) => { this.zoom(1 + Math.sign(e.deltaY) * 0.1); e.preventDefault(); }, { passive: false });
  }

  look(dYaw, dPitch) {
    this.yaw -= dYaw;
    this.pitch = Math.max(-0.2, Math.min(1.35, this.pitch + dPitch));
    this.lastLook = performance.now();
  }
  zoom(factor) { this.dist = Math.max(4, Math.min(60, this.dist * factor)); }
  // The jump button: on the ground, a jump; in the air, a dive into a belly slide; while sliding, get up.
  jump() { if (this.ride?.jump) { this.ride.jump(); return; } if (!this.throwing && !this.disguise) this.pressJump = true; }
  // What the jump button would do now (its label).
  get jumpAction() { return this.dive ? 'up' : !this.onGround && !this.tumble && !this.ride && !this.load && !this.disguise ? 'slide' : 'jump'; }
  startDive() {
    this.dive = { ground: false, t: 0 };
    // A little lunge forward, along the way he's going (or facing, if he went straight up).
    const sp = Math.hypot(this.hv.x, this.hv.y), dir = sp > 1 ? Math.atan2(this.hv.y, this.hv.x) : this.heading;
    this.hv.x += Math.cos(dir) * 2.2; this.hv.y += Math.sin(dir) * 2.2; this.heading = dir;
    this.vz = Math.max(this.vz, 0) + 1.2;
    this.rig.react?.('smug');
  }
  endDive() { if (!this.dive) return; this.dive = null; this.skidT = Math.max(this.skidT, 0.25); }
  // On his tummy: gravity pulls him down any slope; snow rubs him to a stop on the flat (a short
  // way) but not down a real slope, so he rides it to the bottom. Steering only bends his course.
  // Returns false when the slide is over.
  slideStep(dt, fwd, strafe, onIce, depth) {
    const D = this.dive; D.t += dt;
    const P = this.pos, z = P.z, e = 0.6;
    const h = (x, y) => { let g = -Infinity; for (const v of this.surf(x, y)) if (v <= z + 1.1 && v > g) g = v; return g > -Infinity ? g : z; };
    const gx = (h(P.x + e, P.y) - h(P.x - e, P.y)) / (2 * e), gy = (h(P.x, P.y + e) - h(P.x, P.y - e)) / (2 * e);
    let sp = Math.hypot(this.hv.x, this.hv.y);
    if (sp < 0.05) return false;
    let ux = this.hv.x / sp, uy = this.hv.y / sp;
    // Steering: lean to bend his path (slowly: he's a toboggan, not a car).
    if (fwd || strafe) {
      const want = Math.atan2(fwd * Math.sin(this.yaw) - strafe * Math.cos(this.yaw), fwd * Math.cos(this.yaw) + strafe * Math.sin(this.yaw));
      const cur = Math.atan2(uy, ux), d = Math.atan2(Math.sin(want - cur), Math.cos(want - cur));
      // Pulling right round, back up the hill (or back on the flat): he digs in and gets up.
      if (Math.abs(d) > 2.1 && Math.cos(want) * gx + Math.sin(want) * gy > -0.03 && D.t > 0.25) return false;
      const a = cur + Math.max(-1.8 * dt, Math.min(1.8 * dt, d));
      ux = Math.cos(a); uy = Math.sin(a);
    }
    const down = -(gx * ux + gy * uy);                 // how steeply his way goes downhill (rise per metre, + = down)
    if (D.t > 0.4 && down < -0.12) return false;      // turned back uphill: he stops and gets up
    // Gravity along the slope (all of it, so a slope can also turn him), and the rub of the snow.
    const ax = -gx * 13, ay = -gy * 13;
    const flat = 1 - Math.max(0, Math.min(1, (down - 0.04) / 0.11));
    const rub = onIce ? 0.7 : 1.8 + flat * 3.5 + Math.max(0, depth - 0.3) * 3;
    let vx = ux * sp + ax * dt, vy = uy * sp + ay * dt;
    sp = Math.hypot(vx, vy);
    const ns = Math.min(19, Math.max(0, sp - rub * dt));
    if (sp > 1e-4) { vx *= ns / sp; vy *= ns / sp; }
    this.hv.x = vx; this.hv.y = vy;
    if (ns < 1.3) return false;
    const hd = Math.atan2(vy, vx), dh = Math.atan2(Math.sin(hd - this.heading), Math.cos(hd - this.heading));
    this.heading += dh * Math.min(1, dt * 8);
    return true;
  }

  // A snowball: he stops, reaches down into the snow, packs it, winds up and lets fly. It takes a
  // second and a bit, and he can't move meanwhile (so a charging constable may get to him first).
  // onThrowStart() may return a heading to turn to (a target); onThrow() fires at the release.
  static THROW = { release: 1.0, end: 1.4 };
  static RAGDOLL = true;   // (tumbles: a physical ragdoll; false: the old scripted tumble)
  throwSnowball() {
    if (this.tumble || !this.onGround || this.belly || this.throwing || this.crouchT > 0 || this.disguise) return false;
    if (this.indoors) { this.onNoSnow?.(); return false; }   // (no snow to scoop up in here)
    this.throwing = { t: 0, released: false, aim: this.onThrowStart?.() ?? null };
    return true;
  }

  // The ground under him: indoors (a level's shop interior, `indoors` = { surfaces, blocks }) its
  // floor and furniture; outdoors, the town. No snow indoors.
  surf(x, y) { return this.indoors ? this.indoors.surfaces(x, y) : this.L.surfaces(x, y); }
  snowAt(x, y) { return this.indoors ? 0 : this.L.snowDepthAt(x, y); }

  // Can Chuck stand at (x, y) when his feet are at height z?
  groundAt(x, y, z) {
    const L = this.L;
    const ok = this.surf(x, y).filter((h) => h <= z + 1.1);
    if (!ok.length) return null;          // a wall in the way
    const g = Math.max(...ok);
    for (const c of this.colliders) if (z + 1 > c.zMin && z < c.zMax && Math.hypot(x - c.x, y - c.y) < c.r + 0.5) return null;
    // (Standing on a building's own step or stair, which may tuck in against its wall.)
    const onStep = !this.indoors && this.L.solidsAt(x, y)?.some((b) => b.kind === 'house' && !b.wall && Math.abs(b.top - g) < 0.01);
    for (const h of this.houses) {
      if (Math.abs(h.z - g) > 6 && Math.abs(h.z - z) > 6) continue;
      if (Math.abs(h.x - x) > 9 || Math.abs(h.y - y) > 9) continue;
      if (z >= h.z + (h.height ?? 12)) continue;
      // Row buildings collide as their lot's rectangle; detached houses as a circle.
      if (h.core) { if (!onStep && inCore(h, x, y, 0.3)) return null; continue; }
      if (h.w ? inLot(h, x, y, 0.3) : Math.hypot(x - h.x, y - h.y) < h.size / 2 * 0.95 + 0.4) return null;
    }
    return g;
  }

  blocksCamera(x, y, z) {
    if (this.indoors) return this.indoors.blocks(x, y, z);
    if (z < this.L.terrainHeight(x, y) + 0.5) return true;
    if (this.L.lairRock?.(x, y, z)) return true;
    const sb = this.L.solidsAt(x, y); if (sb) for (const b of sb) if (b.overhead && z > b.low - 0.4 && z < b.top + 0.3) return true;   // (a rock roof)
    for (const c of this.colliders) if (z > c.zMin && z < c.zMax && Math.hypot(x - c.x, y - c.y) < c.r) return true;
    for (const h of this.houses) {
      if (Math.abs(h.x - x) > 9 || Math.abs(h.y - y) > 9) continue;
      if (z > h.z && z < h.z + (h.height ?? 12) + 2 && (h.w ? inLot(h, x, y, 0.4) : Math.hypot(x - h.x, y - h.y) < h.size / 2 + 0.5)) return true;
    }
    return false;
  }

  // ---------- lying on the snow ----------
  // Lying on his front (belly-sliding, or tumbled), his body follows the ground under it rather
  // than lying level: tipped down a slope and across it, resting on the snow all along its length
  // (pushed up over a bump and dropping back onto it after), ploughing a little way into powder, with
  // a faint judder as it scrapes along. reach: how far his body stretches ahead of his feet (m);
  // rest: how high his feet's end rides above the snow. Returns { q } the tilt from upright
  // (three.js), { n } the ground's normal, { up } how far to lift him along it.
  lieOnGround(dt, reach, rest, speed) {
    const P = this.pos, ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    const g = (d, s = 0) => {
      const x = P.x + ch * d - sh * s, y = P.y + sh * d + ch * s, top = P.z + 0.9 + Math.max(0, d) * 0.3;
      let best = -Infinity; for (const v of this.surf(x, y)) if (v <= top && v > best) best = v;
      return (best > -Infinity ? best : P.z) + this.snowAt(x, y) * 0.6;   // (on the snow, ploughed a little way into it)
    };
    const ds = [0, reach * 0.35, reach * 0.7, reach], hs = ds.map((d) => g(d));
    // The slope along him (a best fit through the samples) and across him.
    let fwd = 0;
    if (reach > 0.2) { const md = ds.reduce((a, b) => a + b) / 4, mh = hs.reduce((a, b) => a + b) / 4; let cv = 0, vr = 0; ds.forEach((d, i) => { cv += (d - md) * (hs[i] - mh); vr += (d - md) ** 2; }); fwd = cv / vr; }
    const across = (g(reach * 0.5, 0.35) - g(reach * 0.5, -0.35)) / 0.7;
    const clampS = (v) => Math.max(-1.2, Math.min(1.2, v));
    const G = this.lay ??= { f: clampS(fwd), l: clampS(across), fv: 0, lv: 0, up: rest, uv: 0, q: new THREE.Quaternion(), n: new THREE.Vector3() };
    const k = 170, c = 24;
    G.fv += (k * (clampS(fwd) - G.f) - c * G.fv) * dt; G.f += G.fv * dt;
    G.lv += (k * (clampS(across) - G.l) - c * G.lv) * dt; G.l += G.lv * dt;
    // The ground's tilt under him: its gradient (world) to a normal (three.js: x, up, -y).
    const gx = G.f * ch - G.l * sh, gy = G.f * sh + G.l * ch;
    G.n.set(-gx, 1, gy).normalize();
    G.q.setFromUnitVectors(UP, G.n);
    // Bumps: where the snow under him rises above the tilted plane through his feet, he rides up.
    let bump = 0; ds.forEach((d, i) => { bump = Math.max(bump, hs[i] - (hs[0] + G.f * d)); });
    const want = rest + (hs[0] - P.z) + Math.min(0.6, bump);
    // Held up by the snow, dropping back onto it under gravity.
    G.uv -= 16 * dt; G.up += G.uv * dt;
    if (G.up <= want) { G.up = want; G.uv = Math.max(0, G.uv); }
    const jud = Math.sin(this.rig.t * 23) * Math.sin(this.rig.t * 9.7) * 0.012 * Math.min(1, speed / 6);
    G.out = { q: G.q, n: G.n, up: G.up + jud };
    return G.out;
  }

  // Belly-sliding: his body (tipped forward about his feet, which ride at the snow) on the ground.
  // (Relative to where the model stands: his feet sink a little into powder, see rootZ.)
  bellyLay(dt, speed, depth) {
    const L = this.lieOnGround(dt, 1.25, 0.24, speed);
    return { q: L.q, n: L.n, up: L.up - depth * 0.15 };
  }

  update(dt) {
    if (this.tumble || this.ride) this.pressJump = false;
    if (this.tumble) { this.updateTumble(dt); return; }
    // Riding something (a level's toboggan): it moves him, poses him and drives the camera.
    if (this.ride) { this.dive = null; this.ride.step(dt); return; }
    if (this.model.quaternion.x || this.model.quaternion.z) this.model.quaternion.set(0, 0, 0, 1);
    if (!this.belly && !(this.rig.S?.belly.v > 0.01)) this.lay = null;
    const k = this.keys;
    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    // Thumbstick: how far you push sets the pace; all the way out is a run.
    const mag = Math.min(1, Math.hypot(this.stick.x, this.stick.y));
    const usingStick = mag > 0.12;
    if (usingStick) { fwd = this.stick.y; strafe = this.stick.x; }
    let run = k.has('ShiftLeft') || k.has('ShiftRight') || mag > 0.92;
    if (this.disguise) run = false;   // (snowmen don't run)
    // Throwing a snowball: rooted to the spot, turning to face the target.
    if (this.throwing) {
      const T = this.throwing;
      T.t += dt; fwd = 0; strafe = 0; run = false;
      if (T.aim !== null) { const d = Math.atan2(Math.sin(T.aim - this.heading), Math.cos(T.aim - this.heading)); this.heading += d * Math.min(1, dt * 8); }
      if (!T.released && T.t >= Player.THROW.release) { T.released = true; this.onThrow?.(); }
      if (T.t >= Player.THROW.end) this.throwing = null;
    }
    // Deep powder slows him down; packed streets don't.
    const depth = this.snowAt(this.pos.x, this.pos.y);
    let speed = (run ? 11 : 2.5 * (1 - 0.3 * (this.mood?.sneak ?? 0))) * (1 - 0.32 * Math.max(0, Math.min(1, (depth - 0.2) / 0.2))) * (1 - 0.45 * Math.max(0, Math.min(1, (depth - 0.55) / 0.5))) * (usingStick && !run ? Math.max(0.35, mag / 0.92) : 1);   // (creeping, sneaking up on a house)
    if (this.disguise) speed = Math.min(speed, this.disguise.speed);
    this.running = run && !!(fwd || strafe);   // (breaking into a run: some stars care)
    const wasOnGround = this.onGround, vzBefore = this.vz;
    const x0 = this.pos.x, y0 = this.pos.y;
    // Momentum: he has a horizontal velocity that steers toward where you push, with a grip
    // that depends on the surface. Snow grips well, ice barely; in the air there's only a
    // little control, and for a moment after landing the grip is weak, so he skids.
    const onIce = this.onGround && this.L.onIce(this.pos.x, this.pos.y);
    let tx = 0, ty = 0;
    if (fwd || strafe) {
      const dir = Math.atan2(fwd * Math.sin(this.yaw) - strafe * Math.cos(this.yaw), fwd * Math.cos(this.yaw) + strafe * Math.sin(this.yaw));
      tx = Math.cos(dir) * speed; ty = Math.sin(dir) * speed;
      let d = dir - this.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * Math.min(1, dt * (onIce ? 5 : 12));
      this.turnLook = d;
    } else this.turnLook = 0;
    this.skidT = Math.max(0, (this.skidT ?? 0) - dt);
    if (this.dive && (this.indoors || this.throwing || this.disguise || this.load)) this.endDive();
    if (this.dive?.ground && this.onGround) {
      // Belly-sliding: his own momentum, not his feet.
      if (!this.slideStep(dt, fwd, strafe, onIce, depth)) this.endDive();
    } else {
      let grip = !this.onGround ? 0.8 : onIce ? 1.3 : 12 - Math.min(5, depth * 14);
      if (this.onGround && this.skidT > 0) grip *= onIce ? 0.35 : 0.16;
      if (this.dive) grip = 0.3;   // (diving: committed to it)
      const kGrip = 1 - Math.exp(-grip * dt);
      this.hv.x += (tx - this.hv.x) * kGrip;
      this.hv.y += (ty - this.hv.y) * kGrip;
    }
    let moving = false;
    const hsp = Math.hypot(this.hv.x, this.hv.y);
    if (hsp > 0.02) {
      const nx = this.pos.x + this.hv.x * dt, ny = this.pos.y + this.hv.y * dt;
      // Try the full move, then slide along each axis (dropping the blocked component).
      let done = false;
      for (const [mx, my, kx, ky] of [[nx, ny, 1, 1], [nx, this.pos.y, 1, 0], [this.pos.x, ny, 0, 1]]) {
        const gNext = this.groundAt(mx, my, this.pos.z);
        if (gNext === null) continue;
        const stepLen = Math.hypot(mx - this.pos.x, my - this.pos.y) || 1e-6;
        // Too steep to climb (banks and walls), unless he's on stairs.
        // (Steps and stoops are climbed like stairs, whatever the frame rate.)
        if (this.onGround && gNext - this.pos.z > 0.12 + stepLen * 1.25 && !this.L.onStair(mx, my) && !(gNext - this.pos.z < 0.5 && !this.indoors && this.L.solidsAt(mx, my))) continue;
        // Ledge guard: walking won't take you off a big drop (look a little ahead); jumping will.
        if (this.onGround) {
          const ux = (mx - this.pos.x) / stepLen, uy = (my - this.pos.y) / stepLen;
          const ok = this.surf(mx + ux * 0.9, my + uy * 0.9).filter((h) => h <= this.pos.z + 1.1);
          const ahead = ok.length || !this.indoors ? Math.max(...ok, -50) : this.pos.z;   // (indoors, furniture ahead is a wall, not a drop)
          if (this.dive) { if (gNext < this.pos.z - 4) continue; }   // (belly-sliding: down steep slopes, but not off a cliff)
          else if (gNext < this.pos.z - 2.5 || ahead < this.pos.z - 2.5) continue;
        }
        {
          this.pos.x = mx; this.pos.y = my; this.hv.x *= kx; this.hv.y *= ky; done = true; break;
        }
      }
      if (!done) { this.hv.x *= 0.2; this.hv.y *= 0.2; if (this.dive?.ground) this.endDive(); }   // (a slide ends against a wall)
      moving = done && (fwd !== 0 || strafe !== 0);
    }
    if (this.onGround && !onIce && depth > 0.3 && hsp > 7.5 && Math.random() < dt * 0.12) { this.tripNext = true; }
    // Sliding: carried along faster than his feet are going (after a landing, or on ice).
    const sliding = this.onGround && hsp > 1.4 && (this.skidT > 0 || !!this.dive || (onIce && Math.hypot(tx - this.hv.x, ty - this.hv.y) > 1.5));
    this.sliding = sliding;
    // Belly-slide: going fast enough on ice, or skidding fast down a steep snowy slope, he flops
    // onto his tummy and toboggans; he pops back up when he slows.
    {
      const fast = Math.hypot(this.hv.x, this.hv.y);
      const steep = this.L.slopeAt ? this.L.slopeAt(this.pos.x, this.pos.y) : 0;
      const want = sliding && (onIce ? fast > 5.5 : fast > 7 && steep > 0.3);
      this.belly = want || !!this.dive ? true : this.belly && sliding && fast > 2.2;
    }
    this.onIceNow = onIce;
    if (sliding) {
      this.slideDist = (this.slideDist ?? 0) + hsp * dt;
      if (this.slideDist > 0.3) { this.slideDist = 0; this.onSlide?.(this.pos.x, this.pos.y, this.pos.z, Math.atan2(this.hv.y, this.hv.x), hsp, onIce); }
    }
    // Vertical: gravity toward the highest surface underfoot.
    const g = Math.max(-5, ...this.surf(this.pos.x, this.pos.y).filter((h) => h <= this.pos.z + 1.1));
    // The jump button: get up from a slide, dive from the air, or jump.
    if (this.pressJump) {
      this.pressJump = false;
      if (this.dive) { this.endDive(); this.holdBlock = true; }
      else if (this.jumpAction === 'slide' && this.crouchT === 0) this.startDive();
      else this.jumpQueued = true;
    }
    // Jumping: a quick crouch to wind up (under a tenth of a second), then the spring.
    if (((k.has('Space') && !this.holdBlock) || this.jumpQueued) && this.onGround && this.crouchT === 0 && !this.disguise && !this.dive) this.crouchT = 0.075;
    this.jumpQueued = false;
    if (this.crouchT > 0) {
      this.crouchT = Math.max(0, this.crouchT - dt);
      if (this.crouchT === 0 && this.onGround) { this.vz = 7.5; this.onGround = false; this.onJump?.(); }
    }
    // On touch, the camera drifts round behind him while he walks forward.
    if (this.touchMode && moving && fwd > 0.2 && performance.now() - this.lastLook > 700) {
      const d = Math.atan2(Math.sin(this.heading - this.yaw), Math.cos(this.heading - this.yaw));
      this.yaw += d * Math.min(1, dt * 1.4 * fwd);
    }
    this.vz -= 22 * dt;
    this.pos.z += this.vz * dt;
    let hardLanding = false;
    if (this.pos.z <= g) {
      this.pos.z = g; this.vz = 0; this.onGround = true;
      if (!wasOnGround && vzBefore < -4) this.onLand?.(this.pos.x, this.pos.y, g, -vzBefore);
      if (!wasOnGround && vzBefore < -2) { this.rig.land(-vzBefore); this.camShake = Math.max(this.camShake ?? 0, Math.min(1, (-vzBefore - 4) / 10)); }
      if (!wasOnGround && this.dive) {
        // Landing a dive: onto his tummy and away, never slower than a good shove.
        this.dive.ground = true; this.dive.t = 0;
        const hs = Math.hypot(this.hv.x, this.hv.y), dir = hs > 0.5 ? Math.atan2(this.hv.y, this.hv.x) : this.heading, ns = Math.max(hs, 6.5);
        this.hv.x = Math.cos(dir) * ns; this.hv.y = Math.sin(dir) * ns;
        this.onLand?.(this.pos.x, this.pos.y, g, Math.max(4.5, -vzBefore));
      } else if (!wasOnGround) {
        const ice = this.L.onIce(this.pos.x, this.pos.y), hs = Math.hypot(this.hv.x, this.hv.y), dd = this.snowAt(this.pos.x, this.pos.y);
        this.skidT = ice ? 0.8 + hs * 0.08 : Math.min(0.7, 0.15 + hs * 0.035);
        // In snow, speed and depth decide: packed streets skid; deep powder at speed trips him.
        if (!ice && dd > 0.15 && hs > 4.5 && Math.random() < Math.min(0.95, (hs - 4.5) / 4 + (dd - 0.15) * 2.5)) hardLanding = true;
      }
      // Falling too fast always knocks him over; with sacks on, even a modest drop does.
      // (A dive lands on his tummy, which takes a much bigger drop.)
      if (!wasOnGround && (vzBefore < (this.dive ? -17 : -11) || (this.load > 0 && vzBefore < -8.5))) hardLanding = true;
    }
    else if (this.onGround && this.vz <= 0 && this.pos.z - g < (this.dive?.ground ? 0.7 + Math.hypot(this.hv.x, this.hv.y) * dt * 3 : 0.7)) { this.pos.z = g; this.vz = 0; } // walking down slopes and stairs (and belly-sliding down steep ones)
    else this.onGround = false;

    const moved = Math.hypot(this.pos.x - x0, this.pos.y - y0);
    if (moved > 0) this.onMove?.(this.pos.x, this.pos.y, this.pos.z, this.heading, moved);
    if (hardLanding) { this.endDive(); this.vzLanding = vzBefore; this.stumble(vzBefore < -11 ? 'fall' : 'trip'); this.vzLanding = 0; return; }
    if (this.tripNext) { this.tripNext = false; this.stumble('trip'); return; }

    // Model: its face points along three.js +z, so turn it to the heading.
    // His feet sink to the bottom of his own footprints.
    const rootZ = this.pos.z + depth * 0.15;
    this.model.position.copy(V(this.pos.x, this.pos.y, rootZ));
    this.model.rotation.y = this.heading + Math.PI / 2;
    // His acceleration, along his heading and to his left (lightly smoothed): he leans into it.
    if (dt > 0) {
      const ax = (this.hv.x - this.prevHv.x) / dt, ay = (this.hv.y - this.prevHv.y) / dt, ch = Math.cos(this.heading), sh = Math.sin(this.heading);
      const kA = Math.min(1, dt * 12);
      this.acc.f += (ax * ch + ay * sh - this.acc.f) * kA;
      this.acc.l += (-ax * sh + ay * ch - this.acc.l) * kA;
    }
    this.prevHv.x = this.hv.x; this.prevHv.y = this.hv.y;
    // Snow settles on him while he stands still; when he sets off, he shakes it off.
    const snowfall = this.wind?.snowfall ?? 0.5;
    if (!moving) this.rig.snow = Math.min(1, this.rig.snow + dt * (0.01 + 0.05 * snowfall));
    else if (this.rig.snow > 0.18 && this.rig.shakeT === 0) { this.rig.shakeT = 0.7; this.onShake?.(this.pos.x, this.pos.y, this.pos.z, this.rig.snow); }
    if (this.rig.shakeT > 0) this.rig.snow = Math.max(0, this.rig.snow - dt * 2.2);
    else if (moving) this.rig.snow = Math.max(0, this.rig.snow - dt * 0.05);
    if (this.rig.cover > 0) this.rig.setCover(this.rig.cover - dt / 16);
    // Snow clumps on his feet in powder (shed on packed streets); slush soaks the fur on his legs.
    const ns = this.L.nearestStreet?.(this.pos.x, this.pos.y, 8), across = ns ? ns.d / ns.s.halfW : 9;
    const inSlush = this.onGround && across > 0.6 && across < 0.95 && moving;
    this.rig.footSnow = Math.max(0, Math.min(1, (this.rig.footSnow ?? 0) + dt * (moving && depth > 0.3 ? 0.25 * depth : -0.12)));
    this.rig.wet = Math.max(0, Math.min(1, (this.rig.wet ?? 0) + dt * (inSlush ? 0.3 : -0.015)));
    this.breathT = (this.breathT ?? 1) - dt;
    if (this.breathT <= 0) { this.breathT = 2.2 + Math.random() * 1.2; this.onBreath?.(this.rig.mouthWorld(), this.heading); }
    this.rig.animate(dt, {
      moving: hsp > 0.4 && !this.sliding, run, onGround: this.onGround, slide: this.sliding ? Math.min(1, hsp / 6) : 0,
      speed: hsp, vx: this.hv.x, vy: this.hv.y, vz: this.vz, heading: this.heading, pos: this.pos, rootZ, depth, look: this.turnLook,
      accF: this.acc.f, accL: this.acc.l, crouch: this.crouchT > 0 ? 1 : 0, ground: this.footGround, mood: this.mood, belly: this.belly ? 1 : 0, onIce: this.onIceNow,
      throwT: this.throwing ? this.throwing.t : -1,
      quirks: !this.disguise,
      lay: this.belly || this.rig.S?.belly.v > 0.01 ? this.bellyLay(dt, hsp, depth) : null,
    });
    this.vel.set(this.hv.x, this.vz, -this.hv.y);
    if (this.wind) this.rig.updateWind(dt, this.wind.vec, this.vel, this.wind.gust, rootZ);

    // Balance: carrying sacks makes him wobbly. Running, sharp turns, deep snow and rushing
    // down stairs tip him toward a tumble; walking gently or standing still steadies him.
    const turnRate = dt > 0 ? Math.abs(Math.atan2(Math.sin(this.heading - (this.prevHeading ?? this.heading)), Math.cos(this.heading - (this.prevHeading ?? this.heading)))) / dt : 0;
    this.prevHeading = this.heading;
    if (this.load > 0) {
      let gain = (moving && run ? 0.55 : moving ? 0.1 : 0) + Math.min(4, turnRate) * 0.07;
      if (moving && depth > 0.3) gain += 0.12;
      if (onIce && hsp > 1) gain += 0.3;
      if (this.sliding) gain += 0.35;
      if (moving && this.L.onStair(this.pos.x, this.pos.y)) gain += run ? 0.4 : 0.15;
      gain *= 0.25 + 0.11 * this.load;
      const recover = !moving ? 0.5 : run ? 0 : 0.2;
      this.balance = Math.max(0, this.balance + (gain - recover) * dt);
      if (this.balance >= 1 && this.onGround) { this.stumble('balance'); }
    } else this.balance = Math.max(0, this.balance - dt);
    this.rig.updateStack(dt, this.acc.f, this.acc.l, this.balance);
    this.updateCamera(dt);
  }

  // ---------- sacks and tumbles ----------
  // What's on his back: sacks, or a level's own loot (cargoView, e.g. a pie balanced on his head).
  showLoad(n) { if (this.cargoView) { this.rig.setSacks(0); this.cargoView(n); } else this.rig.setSacks(n); }
  addSack() { this.load++; this.showLoad(this.load); this.balance = Math.min(0.95, this.balance + 0.08); }
  clearSacks() { this.load = 0; this.showLoad(0); this.balance = 0; }

  stumble(reason) {
    if (this.tumble) return;
    this.dive = null;
    if (this.ride) { const r = this.ride; this.ride = null; r.thrown?.(reason); }
    this.throwing = null;   // (a snowball in the making is dropped)
    const sp = Math.hypot(this.hv.x, this.hv.y), had = this.load;
    const v = Math.max(4.5, sp * 0.95), dirT = sp > 0.5 ? Math.atan2(this.hv.y, this.hv.x) : this.heading;
    this.heading = dirT;
    if (Player.RAGDOLL) {
      // A physical fall (ragdoll.js): his body carries on as a body does. Tripped, a foot catches
      // and he pitches over it; from too high, his legs fold under him; toppled by his sacks, the
      // pile drags him over backward, arms wheeling.
      const vz = this.onGround ? Math.min(0, this.vzLanding ?? 0) : Math.min(0, this.vz);
      const hard = reason === 'fall' && vz < -8;
      const topple = reason === 'balance';
      const ch = Math.cos(dirT), sh = Math.sin(dirT);
      const vh = topple ? sp : v;
      const vel = new THREE.Vector3(ch * vh, hard ? vz : 0, -sh * vh);
      let push = null;
      if (topple) {
        // (Back, and to one side: the way the pile was leaning, or either.)
        const side = Math.sign(this.rig.sway?.z || (Math.random() - 0.5)) || 1;
        push = new THREE.Vector3(-ch * 0.85 + sh * 0.5 * side, 0, sh * 0.85 + ch * 0.5 * side).normalize().multiplyScalar(2.4);
      }
      this.rig.quirk = null; this.rig.shakeT = 0;
      this.rag ??= new Ragdoll(this.rig);
      const ice = !this.indoors && this.L.onIce(this.pos.x, this.pos.y), depth = this.snowAt(this.pos.x, this.pos.y);
      this.rag.mu = ice ? 0.2 : 1 + Math.min(0.6, depth);
      this.ragGround(true);
      this.model.position.copy(V(this.pos.x, this.pos.y, this.pos.z)); this.model.updateMatrixWorld(true);
      this.tumble = { rag: true, t: 0, reason, furrow: 0, rested: false, ice };
      this.rag.start({ vel, ground: this.ragGround(), trip: reason !== 'balance' && !hard, push, pose: topple ? 'flail' : 'brace',
        fromGravity: 22, give: hard ? 0.15 : null,
        onImpact: (c, speed) => {
          if (!this.indoors) this.rig.setCover(topple ? 0.45 : 0.88);
          this.onTumbleImpact?.(c.x, -c.z, this.pos.z, speed, this.tumble?.ice);
        } });
    } else {
      // A fall from height goes straight into the dive; anything else staggers first.
      this.tumble = { stage: reason === 'fall' ? 'dive' : 'stagger', t: 0, vx: Math.cos(dirT) * v, vy: Math.sin(dirT) * v,
        pitch: 0, pitchV: reason === 'fall' ? 5 : 0, roll: 0, rollV: (Math.random() - 0.5) * 3, landed: false, furrow: 0, reason };
      this.rig.joints(); this.rig.pickFall();
    }
    if (this.load > 0) this.onStumble?.(this.pos, this.load, this.heading, sp);
    this.load = 0; this.showLoad(0); this.balance = 0;
    this.onTumble?.(reason, had);
  }

  // The ground for the ragdoll (three.js coordinates: (x, z) -> height): the town's surfaces
  // within reach of where he is (not the roofs above him), into the powder a little way. Looked
  // up once per 10 cm square per frame. fresh: start a new frame's lookups.
  ragGround(fresh = false) {
    if (fresh || !this.ragG) {
      const cache = new Map(), ref = this.pos.z + 1.1;
      this.ragG = (x, z) => {
        const k = Math.round(x * 10) * 100003 + Math.round(z * 10);
        let h = cache.get(k);
        if (h === undefined) {
          const y = -z, ok = this.surf(x, y).filter((g) => g <= ref);
          h = (ok.length ? Math.max(...ok) : this.pos.z) + this.snowAt(x, y) * 0.5;
          cache.set(k, h);
        }
        return h;
      };
    }
    return this.ragG;
  }

  // A ragdoll tumble, each frame: the simulation, his model posed from it, and the game's view of
  // him (where he is, the trail he ploughs, the print he leaves) until he's back on his feet.
  updateRagdoll(dt) {
    const T = this.tumble, R = this.rag;
    T.t += dt;
    const before = R.c.clone();
    this.ragGround(true); R.ground = this.ragGround();
    R.step(dt);
    // Walls: the town's buildings, fences and trees stop him (the ragdoll knows only the ground).
    // If his middle has gone into something, the whole of him goes back, his slide stopped.
    const cx = R.c.x, cy = -R.c.z;
    if (this.groundAt(cx, cy, this.pos.z) === null && this.groundAt(before.x, -before.z, this.pos.z) !== null) {
      const dx = before.x - R.c.x, dz = before.z - R.c.z;
      for (let i = 0; i < R.p.length; i++) { R.p[i].x += dx; R.p[i].z += dz; R.q[i].x = R.p[i].x; R.q[i].z = R.p[i].z; }
      R.c.x += dx; R.c.z += dz;
    }
    R.apply();
    // Where he is: over his middle (the camera, the townsfolk, the sacks follow that).
    const { up } = R.axes();
    const hd = new THREE.Vector3(up.x, 0, up.z);
    if (hd.lengthSq() > 1e-4) hd.normalize();
    const px = R.c.x, py = -R.c.z, g = this.ragGround()(R.c.x, R.c.z);
    this.pos.x = px; this.pos.y = py; this.pos.z = Math.max(-5, ...this.surf(px, py).filter((h) => h <= this.pos.z + 1.1));
    const sp = Math.hypot(R.c.x - before.x, R.c.z - before.z) / Math.max(dt, 1e-3);
    // The groove he ploughs sliding on his front, and the print where he stops. (The game's
    // trail hooks take his feet and heading, his body lying 1.1 m ahead of them.)
    const lying = R.stage === 'down' || R.stage === 'lie';
    const heading = Math.atan2(-hd.z, hd.x), fx = px - Math.cos(heading) * 1.1, fy = py - Math.sin(heading) * 1.1;
    if (lying && R.bodyTouch && sp > 0.3) {
      T.furrow += sp * dt;
      if (T.furrow > 0.15) { T.furrow = 0; this.onTumbleSlide?.(fx, fy, this.pos.z, heading, sp, T.ice); }
    }
    if (!T.rested && R.stage === 'lie') { T.rested = true; this.onTumbleRest?.(fx, fy, this.pos.z, heading, T.ice); }
    void g;
    if (!R.active) {
      // Up again: back to his own feet, facing the way he got up facing.
      const st = R.standing();
      R.handBack(); this.rig.endFlop();
      this.pos.x = st.x; this.pos.y = -st.z;
      this.pos.z = Math.max(-5, ...this.surf(this.pos.x, this.pos.y).filter((h) => h <= this.pos.z + 1.1));
      this.heading = Math.atan2(-Math.cos(st.yaw), Math.sin(st.yaw));
      this.hv.x = this.hv.y = 0; this.vz = 0; this.tumble = null; this.lay = null;
      this.model.quaternion.set(0, 0, 0, 1);
      this.model.position.copy(V(this.pos.x, this.pos.y, this.pos.z));
      this.model.rotation.y = this.heading + Math.PI / 2;
      const r = Math.random();
      if (r < 0.45) { this.rig.shakeT = 0.7; this.onShake?.(this.pos.x, this.pos.y, this.pos.z, 0.8); }
      else this.rig.startQuirk(r < 0.75 ? 'brush' : 'dizzy');
      this.rig.setCover(this.rig.cover * 0.65);
      this.onGetUp?.();
    }
    this.lay = null;
    this.onGround = true;
    this.vel.set(sp * hd.x, 0, sp * hd.z);
    if (this.wind) this.rig.updateWind(dt, this.wind.vec, this.vel, this.wind.gust, this.pos.z);
    this.updateCamera(dt);
  }

  updateTumble(dt) {
    if (this.tumble.rag) { this.updateRagdoll(dt); return; }
    const T = this.tumble, L = this.L;
    T.t += dt;
    const next = (stage) => { T.stage = stage; T.t = 0; };
    const move = (fr) => {
      // Carry on along the ground, slowed by friction (ice barely, deep powder hard).
      const f = Math.exp(-dt * fr);
      T.vx *= f; T.vy *= f;
      const nx = this.pos.x + T.vx * dt, ny = this.pos.y + T.vy * dt;
      const g = this.groundAt(nx, ny, this.pos.z);
      if (g !== null && g > this.pos.z - 2.5) { this.pos.x = nx; this.pos.y = ny; } else { T.vx *= -0.3; T.vy *= -0.3; }
    };
    const ice = L.onIce(this.pos.x, this.pos.y), depth = this.snowAt(this.pos.x, this.pos.y);
    const ease = (u) => u * u * (3 - 2 * u);
    switch (T.stage) {
      case 'stagger': {   // arms windmilling, lurching forward, trying to catch himself
        move(ice ? 0.4 : 2.5);
        T.pitch += (0.28 + Math.sin(T.t * 14) * 0.1 - T.pitch) * Math.min(1, dt * 10);
        T.roll = Math.sin(T.t * 12) * 0.18;
        if (T.t > 0.42) { next('dive'); T.pitchV = 6.5; }
        break;
      }
      case 'dive':
      case 'slide': {     // dive forward, belly-flop (heels kicking up behind), slide
        move(ice ? 0.45 : 1.25 + depth * 3);
        T.pitchV += (-(T.pitch - Math.PI / 2) * (T.landed ? 30 : 16) - T.pitchV * (T.landed ? 3.2 : 1.5)) * dt;
        T.pitch += T.pitchV * dt;
        T.rollV += (-T.roll * 14 - T.rollV * 3) * dt; T.roll += T.rollV * dt;
        if (!T.landed && T.pitch > 1.25) {
          T.landed = true; T.pitchV *= 1.25;          // overshoot: heels flip up behind him
          this.rig.setCover(0.88); this.rig.kickFlop(1.2);
          this.onTumbleImpact?.(this.pos.x, this.pos.y, this.pos.z, Math.hypot(T.vx, T.vy), ice);
          next('slide');
        }
        const sp = Math.hypot(T.vx, T.vy);
        T.furrow += sp * dt;
        if (T.landed && T.furrow > 0.15) { T.furrow = 0; this.onTumbleSlide?.(this.pos.x, this.pos.y, this.pos.z, this.heading, sp, ice); }
        if (T.landed && T.t > 0.5 && sp < 0.35) { next('lie'); this.rig.lieTurn = Math.random() < 0.5 ? 1.05 : -1.05; this.onTumbleRest?.(this.pos.x, this.pos.y, this.pos.z, this.heading, ice); }
        break;
      }
      case 'lie': {       // lies there, then lifts his head and shakes the snow off his face
        move(6);
        T.pitch += (Math.PI / 2 - T.pitch) * Math.min(1, dt * 6); T.roll *= 1 - Math.min(1, dt * 4);
        if (T.t > (this.rig.lieDur ?? 0.95)) { next('push'); T.p0 = T.pitch; }
        break;
      }
      case 'push': {      // push up on his arms
        const u = ease(Math.min(1, T.t / 0.5));
        T.pitch = T.p0 + (1.0 - T.p0) * u; T.roll *= 1 - Math.min(1, dt * 6);
        if (T.t > 0.5) { next('kneel'); T.p0 = T.pitch; }
        break;
      }
      case 'kneel': {     // up onto one knee
        const u = ease(Math.min(1, T.t / 0.55));
        T.pitch = T.p0 + (0.28 - T.p0) * u;
        if (T.t > 0.6) { next('rise'); T.p0 = T.pitch; }
        break;
      }
      case 'rise': {      // stand, wobble, then a big shake to throw off some of the snow
        const u = ease(Math.min(1, T.t / 0.5));
        T.pitch = T.p0 * (1 - u);
        if (T.t > 0.55) {
          this.hv.x = this.hv.y = 0; this.tumble = null; this.vz = 0;
          this.rig.endFlop();
          // Back on his feet: a big dog-like shake, or brushing himself off, or a dizzy moment.
          const r = Math.random();
          if (r < 0.45) { this.rig.shakeT = 0.7; this.onShake?.(this.pos.x, this.pos.y, this.pos.z, 0.8); }
          else this.rig.startQuirk(r < 0.75 ? 'brush' : 'dizzy');
          this.rig.setCover(this.rig.cover * 0.65);
          this.onGetUp?.();
        }
        break;
      }
    }
    const stage = this.tumble ? T.stage : 'rise';
    this.rig.tumblePose(dt, stage, T.t, T.pitch);
    const g = Math.max(-5, ...this.surf(this.pos.x, this.pos.y).filter((h) => h <= this.pos.z + 1.1));
    this.pos.z = g; this.vz = 0; this.onGround = true;
    // Body orientation: heading, then pitched onto his front, with a little roll.
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.heading + Math.PI / 2)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), T.pitch))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), T.roll));
    const lie = Math.sin(Math.min(Math.PI / 2, Math.max(0, T.pitch)));
    // Lying, his body rests on the snow (following its slope and bumps); pushing up, his chest
    // rises off it.
    const lift = stage === 'push' ? 0.24 + 0.2 * Math.min(1, T.t / 0.5) : stage === 'lie' ? 0.2 : 0.26;
    const lay = this.lieOnGround(dt, 1.3 * lie, lift, Math.hypot(T.vx ?? 0, T.vy ?? 0));
    q.premultiply(TILT.identity().slerp(lay.q, lie));
    this.model.quaternion.copy(q);
    this.model.position.copy(V(this.pos.x, this.pos.y, this.pos.z)).addScaledVector(lay.n, lay.up * lie);
    if (!this.tumble) this.lay = null;
    this.vel.set(this.tumble ? T.vx : 0, 0, this.tumble ? -T.vy : 0);
    if (this.wind) this.rig.updateWind(dt, this.wind.vec, this.vel, this.wind.gust, this.pos.z + depth * 0.15);
    this.updateCamera(dt);
  }

  updateCamera(dt) {
    // Camera: behind and above, kept above the ground. It looks a little ahead of him the way
    // he's going, comes in lower and closer when he's sneaking, eases out into a wider, lower
    // framing when he's been standing a while, and gives a little shake on hard landings.
    const k = Math.min(1, dt * 2.5), cs = (this.camS ??= { lx: 0, ly: 0, sneak: 0, rest: 0 });
    const hs = Math.hypot(this.hv.x, this.hv.y), lead = Math.min(2.4, hs * 0.3);
    cs.lx += ((hs > 0.3 ? (this.hv.x / hs) * lead : 0) - cs.lx) * k;
    cs.ly += ((hs > 0.3 ? (this.hv.y / hs) * lead : 0) - cs.ly) * k;
    cs.sneak += ((this.mood?.sneak ?? 0) - cs.sneak) * Math.min(1, dt * 1.5);
    this.stillT = hs < 0.3 && this.onGround ? (this.stillT ?? 0) + dt : 0;
    cs.rest += ((this.stillT > 3 ? 1 : 0) - cs.rest) * Math.min(1, dt * 0.6);
    const lookH = 2.2 - 0.6 * cs.sneak - 0.3 * cs.rest;
    const baseDist = this.dist, basePitch = this.pitch;
    // On skis: in closer and lower, chasing him down the hill.
    cs.ski = (cs.ski ?? 0) + ((this.ride?.ski ? 1 : 0) - (cs.ski ?? 0)) * Math.min(1, dt * 2);
    this.dist = baseDist * (1 - 0.22 * cs.sneak + 0.15 * cs.rest - 0.38 * cs.ski);
    this.pitch = basePitch - 0.12 * cs.sneak - 0.08 * cs.rest - 0.1 * cs.ski;
    // In his lair: a close, low camera, so it stays under the rock ceiling.
    cs.lair = (cs.lair ?? 0) + ((this.L.inLair?.(this.pos.x, this.pos.y) || this.indoors ? 1 : 0) - (cs.lair ?? 0)) * Math.min(1, dt * 3);
    if (cs.lair > 0.01) { const [cd, cp] = this.indoors?.cam ?? [3.6, 0.18]; this.dist += (Math.min(this.dist, cd) - this.dist) * cs.lair; this.pitch += (Math.min(this.pitch, cp) - this.pitch) * cs.lair; }
    const target = V(this.pos.x + cs.lx, this.pos.y + cs.ly, this.pos.z + lookH);
    // Pull the camera in front of any building between it and Chuck. On narrow
    // streets, try swinging up over the rooftops first, so it doesn't end up in his fur.
    const tx0 = this.pos.x + cs.lx * 0.5, ty0 = this.pos.y + cs.ly * 0.5, tz0 = this.pos.z + lookH;
    const clearFrac = (pitch) => {
      const cx = this.pos.x - Math.cos(this.yaw) * Math.cos(pitch) * this.dist;
      const cy = this.pos.y - Math.sin(this.yaw) * Math.cos(pitch) * this.dist;
      const cz = tz0 + Math.sin(pitch) * this.dist;
      let f = 1;
      for (let s = 1; s <= 24; s++) {
        const u = s / 24, x = tx0 + (cx - tx0) * u, y = ty0 + (cy - ty0) * u, z = tz0 + (cz - tz0) * u;
        if (this.blocksCamera(x, y, z)) { f = Math.max(0.12, (s - 1.5) / 24); break; }
      }
      return { f, cx, cy, cz };
    };
    let best = clearFrac(this.pitch);
    for (const lift of [0.35, 0.7, 1.1]) {
      if (best.f > 0.6 || this.indoors) break;   // (indoors there's no going over the roof)
      const alt = clearFrac(Math.min(1.35, this.pitch + lift));
      if (alt.f > best.f + 0.15) best = alt;
    }
    const { f, cx, cy, cz } = best;
    const fx = tx0 + (cx - tx0) * f, fy = ty0 + (cy - ty0) * f;
    let fz = tz0 + (cz - tz0) * f;
    fz = Math.max(fz, this.L.terrainHeight(fx, fy) + 1.2);
    const want = V(fx, fy, fz);
    if (this.snapCamera) { this.camPos.copy(want); this.snapCamera = false; }
    this.camPos.lerp(want, Math.min(1, dt * 10));
    this.dist = baseDist; this.pitch = basePitch;       // (the player's own zoom and tilt stay theirs)
    this.camera.position.copy(this.camPos);
    if (this.camShake > 0) {
      const a = this.camShake * 0.12, t = performance.now() / 1000;
      this.camera.position.x += Math.sin(t * 47) * a; this.camera.position.y += Math.sin(t * 61 + 1) * a;
      this.camShake = Math.max(0, this.camShake - dt * 3);
    }
    this.camera.lookAt(target);
  }
}
