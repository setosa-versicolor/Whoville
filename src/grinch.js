import * as THREE from 'three';
import { V } from './util3d.js';

// An original, simple green grump: pear-shaped body, long limbs, striped scarf.
export function makeGrinch() {
  const fur = new THREE.MeshStandardMaterial({ color: '#7cc242', roughness: 1 });
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), fur);
  body.scale.set(1, 1.35, 0.9); body.position.y = 1.25; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), fur);
  head.scale.set(1, 1.1, 1); head.position.y = 2.15; g.add(head);
  const eyeMat = new THREE.MeshBasicMaterial({ color: '#ffe347' }), pupil = new THREE.MeshBasicMaterial({ color: '#c0392b' });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), eyeMat);
    eye.position.set(s * 0.14, 2.22, 0.33); g.add(eye);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), pupil);
    p.position.set(s * 0.14, 2.22, 0.41); g.add(p);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.04), new THREE.MeshStandardMaterial({ color: '#3d6b1f' }));
    brow.position.set(s * 0.14, 2.33, 0.36); brow.rotation.z = s * -0.35; g.add(brow);
  }
  // Tufts of fur on top.
  for (let i = 0; i < 3; i++) {
    const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.25, 6), fur);
    tuft.position.set((i - 1) * 0.08, 2.55, 0); tuft.rotation.z = (i - 1) * 0.5; g.add(tuft);
  }
  // Striped scarf.
  for (let i = 0; i < 4; i++) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.07, 6, 16), new THREE.MeshStandardMaterial({ color: i % 2 ? '#ffffff' : '#d62828' }));
    band.rotation.x = Math.PI / 2; band.position.y = 1.78 - i * 0.05; g.add(band);
  }
  const limb = (len, r) => { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 8), fur); m.geometry.translate(0, -len / 2, 0); return m; };
  const legs = [-1, 1].map((s) => { const l = limb(0.75, 0.09); l.position.set(s * 0.22, 0.85, 0); g.add(l); return l; });
  const arms = [-1, 1].map((s) => { const a = limb(0.85, 0.07); a.position.set(s * 0.5, 1.65, 0); a.rotation.z = s * 0.25; g.add(a); return a; });
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { legs, arms, fur };
  return g;
}

// Third-person controller: walking on the layout's surfaces, collisions, camera.
export class Player {
  constructor(L, colliders, houses, camera, dom) {
    Object.assign(this, { L, colliders, houses, camera, dom });
    this.model = makeGrinch();
    this.pos = { x: 0, y: 0, z: 0 };
    this.vz = 0; this.onGround = true;
    this.heading = 0;         // world angle the Grinch faces
    this.yaw = 0; this.pitch = 0.35; this.dist = 11;
    this.keys = new Set();
    this.phase = 0;
    this.camPos = new THREE.Vector3();
    this.onStep = null;   // (x, y, z, heading, side, running) when a foot plants
    this.onLand = null;   // (x, y, z, impactSpeed) after a jump or fall
    this.onMove = null;   // (x, y, z, heading, dist) every frame he moves
    this.lastSin = 0;
    this.stick = { x: 0, y: 0 };   // analog input from the touch thumbstick (y = forward)
    this.touchMode = false;          // camera swings behind him as he walks
    this.lastLook = 0; this.jumpQueued = false;
    this.bindInput();
  }

  spawn(x, y, facingDeg) {
    const s = this.L.surfaces(x, y);
    this.pos = { x, y, z: Math.max(...s) };
    this.vz = 0;
    this.heading = (facingDeg * Math.PI) / 180;
    this.yaw = this.heading;
    this.snapCamera = true;
  }

  bindInput() {
    addEventListener('keydown', (e) => { this.keys.add(e.code); if (e.code === 'Space') e.preventDefault(); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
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
  jump() { this.jumpQueued = true; }

  // Can the Grinch stand at (x, y) when his feet are at height z?
  groundAt(x, y, z) {
    const L = this.L;
    if (L.inRiver(x, y) && !L.onBridge(x, y)) return null;
    const ok = L.surfaces(x, y).filter((h) => h <= z + 1.1);
    if (!ok.length) return null;          // a wall in the way
    const g = Math.max(...ok);
    for (const c of this.colliders) if (z + 1 > c.zMin && z < c.zMax && Math.hypot(x - c.x, y - c.y) < c.r + 0.5) return null;
    for (const h of this.houses) {
      if (Math.abs(h.z - g) > 6 && Math.abs(h.z - z) > 6) continue;
      if (Math.abs(h.x - x) > 8 || Math.abs(h.y - y) > 8) continue;
      if (Math.hypot(x - h.x, y - h.y) < h.size / 2 * 0.95 + 0.4 && z < h.z + (h.height ?? 12)) return null;
    }
    return g;
  }

  blocksCamera(x, y, z) {
    if (z < this.L.terrainHeight(x, y) + 0.5) return true;
    for (const c of this.colliders) if (z > c.zMin && z < c.zMax && Math.hypot(x - c.x, y - c.y) < c.r) return true;
    for (const h of this.houses) {
      if (Math.abs(h.x - x) > 6 || Math.abs(h.y - y) > 6) continue;
      if (z > h.z && z < h.z + (h.height ?? 12) + 2 && Math.hypot(x - h.x, y - h.y) < h.size / 2 + 0.5) return true;
    }
    return false;
  }

  update(dt) {
    const k = this.keys;
    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    // Thumbstick: how far you push sets the pace; all the way out is a run.
    const mag = Math.min(1, Math.hypot(this.stick.x, this.stick.y));
    const usingStick = mag > 0.12;
    if (usingStick) { fwd = this.stick.y; strafe = this.stick.x; }
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || mag > 0.92;
    // Deep powder slows him down; packed streets don't.
    const depth = this.L.snowDepthAt(this.pos.x, this.pos.y);
    const speed = (run ? 16 : 7) * (1 - 0.32 * Math.max(0, Math.min(1, (depth - 0.1) / 0.24))) * (usingStick && !run ? Math.max(0.35, mag / 0.92) : 1);
    const wasOnGround = this.onGround, vzBefore = this.vz;
    const x0 = this.pos.x, y0 = this.pos.y;
    let moving = false;
    if (fwd || strafe) {
      // Camera yaw: the direction the camera looks, in world angle.
      const dir = Math.atan2(fwd * Math.sin(this.yaw) - strafe * Math.cos(this.yaw), fwd * Math.cos(this.yaw) + strafe * Math.sin(this.yaw));
      const step = speed * dt;
      const nx = this.pos.x + Math.cos(dir) * step, ny = this.pos.y + Math.sin(dir) * step;
      // Try the full move, then slide along each axis.
      for (const [tx, ty] of [[nx, ny], [nx, this.pos.y], [this.pos.x, ny]]) {
        const gNext = this.groundAt(tx, ty, this.pos.z);
        // Ledge guard: walking won't take you off a big drop; jumping will.
        if (gNext !== null && !(this.onGround && gNext < this.pos.z - 2.5)) { this.pos.x = tx; this.pos.y = ty; moving = true; break; }
      }
      let d = dir - this.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * Math.min(1, dt * 12);
    }
    // Vertical: gravity toward the highest surface underfoot.
    const g = Math.max(-5, ...this.L.surfaces(this.pos.x, this.pos.y).filter((h) => h <= this.pos.z + 1.1));
    if ((k.has('Space') || this.jumpQueued) && this.onGround) { this.vz = 7.5; this.onGround = false; }
    this.jumpQueued = false;
    // On touch, the camera drifts round behind him while he walks forward.
    if (this.touchMode && moving && fwd > 0.2 && performance.now() - this.lastLook > 700) {
      const d = Math.atan2(Math.sin(this.heading - this.yaw), Math.cos(this.heading - this.yaw));
      this.yaw += d * Math.min(1, dt * 1.4 * fwd);
    }
    this.vz -= 22 * dt;
    this.pos.z += this.vz * dt;
    if (this.pos.z <= g) { this.pos.z = g; this.vz = 0; this.onGround = true; if (!wasOnGround && vzBefore < -4) this.onLand?.(this.pos.x, this.pos.y, g, -vzBefore); }
    else if (this.onGround && this.vz <= 0 && this.pos.z - g < 0.7) { this.pos.z = g; this.vz = 0; } // walking down slopes and stairs
    else this.onGround = false;

    // Footsteps: a foot plants each time the stride swings through zero.
    const moved = Math.hypot(this.pos.x - x0, this.pos.y - y0);
    if (moved > 0) this.onMove?.(this.pos.x, this.pos.y, this.pos.z, this.heading, moved);
    const sinNow = Math.sin(this.phase + (moving ? dt * (run ? 14 : 9) : 0));
    if (moving && this.onGround && Math.sign(sinNow) !== Math.sign(this.lastSin) && this.lastSin !== 0) {
      const side = sinNow > 0 ? 1 : -1;
      const lx = -Math.sin(this.heading) * 0.24 * side, ly = Math.cos(this.heading) * 0.24 * side;
      this.onStep?.(this.pos.x + lx + Math.cos(this.heading) * 0.2, this.pos.y + ly + Math.sin(this.heading) * 0.2, this.pos.z, this.heading, side, run);
    }
    this.lastSin = sinNow;

    // Model: its face points along three.js +z, so turn it to the heading.
    // His feet sink to the bottom of his own footprints.
    this.model.position.copy(V(this.pos.x, this.pos.y, this.pos.z + depth * 0.15));
    this.model.rotation.y = this.heading + Math.PI / 2;
    this.phase += moving ? dt * (run ? 14 : 9) : 0;
    const sw = moving ? Math.sin(this.phase) * (run ? 0.9 : 0.6) : 0;
    const { legs, arms } = this.model.userData;
    legs[0].rotation.x = sw; legs[1].rotation.x = -sw;
    arms[0].rotation.x = -sw * 0.8; arms[1].rotation.x = sw * 0.8;
    this.model.position.y += moving ? Math.abs(Math.sin(this.phase)) * 0.08 : 0;

    // Camera: behind and above, kept above the ground.
    const target = V(this.pos.x, this.pos.y, this.pos.z + 2.2);
    const cx = this.pos.x - Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist;
    const cy = this.pos.y - Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist;
    let cz = this.pos.z + 2.2 + Math.sin(this.pitch) * this.dist;
    // Pull the camera in front of any building between it and the Grinch.
    const tx0 = this.pos.x, ty0 = this.pos.y, tz0 = this.pos.z + 2.2;
    let f = 1;
    for (let s = 1; s <= 24; s++) {
      const u = s / 24, x = tx0 + (cx - tx0) * u, y = ty0 + (cy - ty0) * u, z = tz0 + (cz - tz0) * u;
      if (this.blocksCamera(x, y, z)) { f = Math.max(0.12, (s - 1.5) / 24); break; }
    }
    const fx = tx0 + (cx - tx0) * f, fy = ty0 + (cy - ty0) * f;
    let fz = tz0 + (cz - tz0) * f;
    fz = Math.max(fz, this.L.terrainHeight(fx, fy) + 1.2);
    const want = V(fx, fy, fz);
    if (this.snapCamera) { this.camPos.copy(want); this.snapCamera = false; }
    this.camPos.lerp(want, Math.min(1, dt * 10));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(target);
  }
}
