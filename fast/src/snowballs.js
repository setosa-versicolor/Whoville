import * as THREE from 'three';

// Snowballs: Chuck scoops one up and lets fly. Facing roughly toward a townsperson or a
// constable, he aims at them (leading a runner); otherwise it just goes where he's facing.
// A hit knocks them flat (see Townsfolk.hit); anything else, it bursts on.

const G = 11, SPEED = 21, R = 0.13, LIFE = 4;

export class Snowballs {
  constructor({ scene, L, heist, puffs, folk, player }) {
    Object.assign(this, { scene, L, heist, puffs, folk, player });
    const geo = new THREE.IcosahedronGeometry(R, 2), mat = new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.85 });
    this.pool = [];
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(geo, mat); m.visible = false; scene.add(m); this.pool.push({ mesh: m, live: false, p: new THREE.Vector3(), v: new THREE.Vector3(), t: 0 }); }
    this.target = null; this.tmp = new THREE.Vector3();
    this.onHit = null;   // (agent) => …
  }

  // Who's he facing? The best townsperson within ~32 m and ~45° of his heading, in clear view;
  // a constable on his tail first of all. Returns the heading to turn to, or null.
  aim() {
    const P = this.player.pos, h = this.player.heading;
    let best = null, bs = 1e9;
    for (const a of this.folk.agents) {
      if (!a.active || a.stun > 0) continue;
      const dx = a.x - P.x, dy = a.y - P.y, d = Math.hypot(dx, dy);
      if (d > 32 || d < 0.8) continue;
      let off = Math.atan2(dy, dx) - h; off = Math.atan2(Math.sin(off), Math.cos(off));
      if (Math.abs(off) > (d < 6 ? 1.1 : 0.8)) continue;
      const score = Math.abs(off) * 14 + d * 0.25 - (a.officer && a.alarm?.kind === 'pursue' ? 6 : 0);
      if (score >= bs) continue;
      const b = this.folk.body(a);
      if (!this.folk.clear(P.x, P.y, P.z + 1.6, a.x, a.y, b.chest)) continue;
      bs = score; best = a;
    }
    this.target = best;
    return best ? Math.atan2(best.y - P.y, best.x - P.x) : null;
  }

  // Let fly, from his hand (at the moment of release).
  launch() {
    const s = this.pool.find((b) => !b.live) ?? this.pool[0];
    const hp = this.player.rig.handBall(this.tmp);
    const x0 = hp.x, y0 = -hp.z, z0 = hp.y;   // world coordinates
    const a = this.target?.active && !(this.target.stun > 0) ? this.target : null;
    let vx, vy, vz;
    if (a) {
      // Lead the target: where they'll be when it arrives.
      const c = this.folk.body(a).chest;
      let tx = a.x, ty = a.y, t = 0;
      for (let k = 0; k < 3; k++) { t = Math.hypot(tx - x0, ty - y0) / SPEED; tx = a.x + (a.vx ?? 0) * t; ty = a.y + (a.vy ?? 0) * t; }
      t = Math.max(0.05, t);
      vx = (tx - x0) / t; vy = (ty - y0) / t; vz = (c - z0 + 0.5 * G * t * t) / t;
    } else {
      const h = this.player.heading;
      vx = Math.cos(h) * 17; vy = Math.sin(h) * 17; vz = 4.5;
    }
    s.live = true; s.t = 0; s.p.set(x0, y0, z0); s.v.set(vx, vy, vz); s.mesh.visible = true;
    this.target = null;
  }

  splat(s, n = 16, k = 0.4) {
    this.puffs.burst(s.p.x, -s.p.y, s.p.z, n, k);
    s.live = false; s.mesh.visible = false;
    this.onSplat?.(s.p.x, s.p.y, s.p.z);
  }

  update(dt) {
    const L = this.L;
    for (const s of this.pool) {
      if (!s.live) continue;
      s.t += dt;
      if (s.t > LIFE) { s.live = false; s.mesh.visible = false; continue; }
      const steps = 3, h = dt / steps;
      for (let i = 0; i < steps && s.live; i++) {
        const ox = s.p.x, oy = s.p.y;
        s.v.z -= G * h;
        s.p.addScaledVector(s.v, h);
        const { x, y, z } = s.p;
        // A townsperson?
        let hitA = null;
        for (const a of this.folk.agents) {
          if (!a.active || a.stun > 0 || Math.abs(a.x - x) > 1.2 || Math.abs(a.y - y) > 1.2) continue;
          const b = this.folk.body(a);
          if (z > a.z && z < b.top && Math.hypot(a.x - x, a.y - y) < b.r + R) { hitA = a; break; }
        }
        if (hitA) { this.splat(s, 30, 0.6); if (this.folk.hit(hitA)) this.onHit?.(hitA); break; }
        // The ground, a wall, a tree trunk.
        if (z < L.topSurface(x, y) + L.snowDepthAt(x, y) * 0.5) { this.onGround?.(x, y, Math.atan2(s.v.y, s.v.x), Math.hypot(s.v.x, s.v.y, s.v.z)); this.splat(s); break; }
        if (this.heist.blocked(x, y, z, ox, oy)) { this.splat(s); break; }
      }
      if (s.live) s.mesh.position.set(s.p.x, s.p.z, -s.p.y);
    }
  }

  reset() { for (const s of this.pool) { s.live = false; s.mesh.visible = false; } this.target = null; }
}
