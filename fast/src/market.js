import * as THREE from 'three';
import { TAU, wrap, presentGeometry, LOOT_MAT } from './missionkit.js';

// =====================================================================================
// Market Day: broad daylight, the Town Square and the streets round it full of shoppers, and
// some of them carrying the presents they've just bought. Snatch the presents and get them to the
// sled on Main Street.
//
//   Snatching   only from behind (or while they're looking the other way): face to face, they
//               clutch it tight. A moment later they notice it's gone and turn round: be well
//               away (or out of sight) by then, or it's "THIEF!" and everyone near looks.
//   Blending in in daylight one present in your arms looks like any other shopper's. Two or more
//               and people notice (and the constable too).
//   Distraction a snowball splatting nearby makes everyone close turn to stare at it for a few
//               seconds: a moment to slip past, or to snatch.
// Being seen counts against you, out on the street too.
// =====================================================================================
const PAPERS = [['#d7263d', '#f4d35e'], ['#2e86de', '#ffffff'], ['#3a9d5d', '#d7263d'], ['#8e44ad', '#f4d35e'], ['#f4d35e', '#d7263d'], ['#e67e22', '#2e86de']];
const TURN = 1.3, THIEF_R = 9, LOOK_R = 12, LOOK_T = 3.6;

export class Market {
  constructor(ctx) {
    this.ctx = ctx;
    this.geos = PAPERS.map(([p, r], i) => presentGeometry(0.42 + (i % 3) * 0.06, 0.3 + (i % 2) * 0.08, 0.34, p, r));
    this.lootGeo = presentGeometry(0.5, 0.4, 0.4, '#d7263d', '#f4d35e');
    this.meshes = [];
    for (let k = 0; k < 8; k++) {
      const m = new THREE.Mesh(this.geos[k % this.geos.length], LOOT_MAT);
      m.castShadow = true; m.visible = false; ctx.scene.add(m); this.meshes.push(m);
    }
    // A marker over the shopper you can snatch from.
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.85, depthTest: false }));
    this.ring.renderOrder = 5; this.ring.visible = false; ctx.scene.add(this.ring);
  }

  // ---------- the level ----------
  start() {
    const { player, heist, folk, L, game } = this.ctx;
    this.ctx.setDay?.(true);
    this.shoppers = []; this.robbed = []; this.t = 0; this.tagT = 0; this.said = {}; this.snatched = 0;
    folk.rules.blend = 1;   // (one present in his arms looks like anyone's)
    heist.cargo = { geo: this.lootGeo, mat: LOOT_MAT };
    const sq = L.plazas.find((p) => p.id === 'townsquare');
    this.sq = sq;
    player.spawn(sq.x + 30, sq.y - 6, 180);
    this.ctx.balls && (this.ctx.balls.onSplat = (x, y, z) => this.splat(x, y, z));
    // The compass: the nearest shopper with a present; with one, the sled.
    heist.guide = () => {
      if (player.load > 0) return null;
      const s = this.nearest(Infinity); return s ? { x: s.x, y: s.y, name: 'Shopper' } : null;
    };
    void game;
  }
  stop() {
    const { heist, folk } = this.ctx;
    for (const a of this.shoppers ?? []) this.drop(a);
    this.shoppers = []; this.robbed = [];
    this.ring.visible = false;
    heist.cargo = null; heist.guide = null;
    folk.rules.blend = 0;
    if (this.ctx.balls) this.ctx.balls.onSplat = null;
    this.ctx.setDay?.(false);
  }
  progress() { return []; }
  meter() {
    const n = this.ctx.player.load;
    if (!n) return null;
    return n > 1 ? { label: `${n} presents in your arms: you look suspicious!`, value: 1, warn: true } : { label: 'One present: you look like any other shopper', value: 0.35, warn: false };
  }

  // ---------- shoppers ----------
  drop(a) { if (a.gift) { a.gift.mesh.visible = false; a.gift = null; } }
  // Keep a few of the townsfolk about town carrying a present.
  tag() {
    const { folk, lite } = this.ctx;
    this.shoppers = this.shoppers.filter((a) => { if (a.active && a.gift && !a.alarm) return true; this.drop(a); return false; });
    const want = lite ? 4 : 6;
    if (this.shoppers.length >= want) return;
    const free = this.meshes.filter((m) => !this.shoppers.some((a) => a.gift.mesh === m));
    const cand = folk.agents.filter((a) => a.active && !a.officer && !a.alarm && !a.gift && !a.robbedAt && a.stun <= 0 && ['stroll', 'window', 'group'].includes(a.task?.kind) && a.task?.group?.kind !== 'dance' && a.task?.group?.kind !== 'carol'
      && (this.t < 1 || a.dist > 25 || !folk.inView(a.x, a.y, a.z)));
    while (this.shoppers.length < want && cand.length && free.length) {
      const a = cand.splice(Math.floor(Math.random() * cand.length), 1)[0], mesh = free.pop();
      a.gift = { mesh }; mesh.visible = true; this.shoppers.push(a);
    }
  }
  // Tucked under an arm, out at the side (so it shows from behind).
  place(a) {
    const b = this.ctx.folk.body(a), S = a.node.scale.x, m = a.gift.mesh, f = 0.08 * S, sd = 0.42 * S, c = Math.cos(a.heading), s = Math.sin(a.heading);
    m.position.set(a.x + c * f + s * sd, b.chest - 0.32 * S, -(a.y + s * f - c * sd));
    m.rotation.y = a.heading + Math.PI / 2;
    m.scale.setScalar(Math.min(1.1, S));
  }
  // Is Chuck behind shopper a (or is it looking elsewhere)?
  unseen(a) {
    const P = this.ctx.player.pos;
    if (a.distract > 0 || a.stun > 0) return true;
    return Math.cos(Math.atan2(P.y - a.y, P.x - a.x) - a.heading) < -0.2;
  }
  nearest(r) {
    const P = this.ctx.player.pos; let best = null, bd = r;
    for (const a of this.shoppers ?? []) { if (!a.gift) continue; const d = Math.hypot(a.x - P.x, a.y - P.y); if (d < bd && Math.abs(a.z - P.z) < 3) { bd = d; best = a; } }
    return best;
  }

  // A snowball landed: everyone near (and not already up in arms) turns to stare at it.
  splat(x, y) {
    const { folk } = this.ctx; let n = 0;
    for (const a of folk.agents) {
      if (!a.active || a.stun > 0 || (a.alarm && a.alarm.kind !== 'shaken') || Math.hypot(a.x - x, a.y - y) > LOOK_R) continue;
      folk.distract(a, x, y, LOOK_T); n++;
    }
    if (n >= 2 && !this.said.look) { this.said.look = true; this.ctx.toast('Everyone’s turned to look at the splat. Quick, while their backs are turned!'); }
  }

  update(dt) {
    const { player, folk, toast } = this.ctx;
    this.t += dt;
    if ((this.tagT -= dt) <= 0) { this.tagT = 0.5; this.tag(); }
    for (const a of this.shoppers) if (a.gift) this.place(a);
    // The snatch marker.
    const s = !player.tumble && player.load < 6 ? this.nearest(2.2) : null;
    this.ring.visible = !!s;
    if (s) {
      const b = folk.body(s), ok = this.unseen(s);
      this.ring.position.set(s.x, b.top + 0.35, -s.y);
      this.ring.material.color.set(ok ? '#ffd166' : '#ff6b6b');
      if (!ok && !this.said.front) { this.said.front = true; toast('Not to their face! Sneak round behind them (or get them looking the other way).'); }
    }
    // The robbed: a moment, then they notice, and turn round.
    for (const r of this.robbed) {
      r.t += dt; const a = r.a;
      if (!a.active) { r.done = true; continue; }
      if (r.t < TURN || r.done) continue;
      r.done = true;
      const P = player.pos;
      a.heading = Math.atan2(P.y - a.y, P.x - a.x);
      a.lookT = 0; a.distract = 0;
      const near = player.load > 0 && a.dist < THIEF_R && folk.sees(a, THIEF_R, 0, true);
      if (near && !a.alarm) {
        // The robbed one, and everyone near who can see him, raise the alarm.
        for (const b of folk.agents) {
          if (!b.active || b.officer || b.alarm || b.stun > 0) continue;
          if (b !== a) { b.lookT = 0; if (b.dist > THIEF_R + 3 || !folk.sees(b, THIEF_R + 3, 0, true)) continue; }
          folk.startle(b, 'thief');
        }
        folk.alarmCool = 12; folk.onAlarm?.('thief');
      } else {
        a.person.replay('startle');
        toast(['“My present! Where did it go?”', '“I’m sure I had a present just now…”', '“Has anyone seen a red parcel?”'][Math.floor(Math.random() * 3)]);
      }
    }
    this.robbed = this.robbed.filter((r) => !r.done || r.t < TURN + 3);
  }

  prompt() {
    const { player } = this.ctx;
    if (player.tumble || player.load >= 6) return null;
    const a = this.nearest(2.2); if (!a || !this.unseen(a)) return null;
    return { text: 'snatch the present', btn: 'Snatch' };
  }
  interact() {
    const p = this.prompt(); if (!p) return false;
    const { player, toast } = this.ctx, a = this.nearest(2.2);
    if (a.distract > 0) this.ctx.game?.note('sleight');   // (staring at a snowball's splat)
    this.drop(a); a.robbedAt = this.t;
    this.shoppers = this.shoppers.filter((b) => b !== a);
    this.robbed.push({ a, t: 0 });
    this.ctx.heist.origins.push('gift'); player.addSack(); this.snatched++;
    if (player.load === 2) toast('Two presents in your arms looks suspicious in broad daylight. Anyone who sees you will notice!');
    else if (this.snatched === 1) toast('Got it! Now walk away, casually, before they notice…');
    return true;
  }
  // Nabbed: the presents go flying (they can be picked up again).
  onCaught(why) { if (why === 'bother') return false; this.ctx.toast('Nabbed by the constable in front of the whole market! The presents go flying.'); return true; }
}
