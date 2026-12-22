import { V } from './util3d.js';
import { glyphTex, LANTERN, lanternFor } from './missionkit.js';

// =====================================================================================
// Night Watch: three far-flung corners of town, each with constables walking a beat by lantern
// light. Four homes to pilfer in each, and two sleds to choose between: one in the Town Square,
// one out on Marmalade Lane (the back way up to the Corkscrew).
//
//   Lanterns   a constable on his beat sees only what his lantern lights: go behind him, or
//              between the houses, or wait for him to turn round.
//   Snowballs  a splat near a constable makes him turn and stare at it for a few seconds. A hit
//              knocks him flat and leaves him seeing stars, whatever he was up to.
//   Nabbed     three times, and it's a night in the cells.
// =====================================================================================
const EACH = 4, DAZE = 9, HEAR_R = 14, LOOK_T = 4.5;
const pick = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, k) => list[Math.round((k * (list.length - 1)) / (n - 1))]));

export class NightWatch {
  constructor(ctx) {
    this.ctx = ctx;
    const { L } = ctx;
    const along = (s, h) => { let b = 0, bd = Infinity; s.pts.forEach((p, i) => { const d = Math.hypot(p[0] - h.x, p[1] - h.y); if (d < bd) { bd = d; b = i; } }); return b; };
    // Each district: a stretch of one street, four homes spread along it, two beats between them.
    this.districts = [
      { name: 'Jingle Steps', street: 's13' },
      { name: 'Flummox Lane', street: 's16' },
      { name: 'Corkscrew Way', street: 'corkscrew', where: (h) => h.y < -60 && h.z < 14 },   // (its south side, low down)
    ].map((d) => {
      const s = L.streetById[d.street];
      const all = L.houses.filter((h) => h.street === s.id && !h.marquee && h.door && (!d.where || d.where(h))).map((h) => ({ h, i: along(s, h) })).sort((a, b) => a.i - b.i);
      const four = pick(all, EACH), end = s.pts.length - 3;
      const lo = Math.max(2, four[0].i - 8), hi = Math.min(end, four.at(-1).i + 8), mid = (lo + hi) >> 1;
      return { ...d, homes: four.map((q) => q.h), beats: [[lo, mid + 6], [mid - 6, hi]].map(([a, b], k) => ({ s, lo: a, hi: b, side: k ? -1 : 1, agent: null })) };
    });
  }
  targets() { return this.districts.flatMap((d) => d.homes); }

  start() {
    const { L, player, heist, folk, balls, game, toast } = this.ctx;
    const sq = L.plazas.find((p) => p.id === 'townsquare');
    this.tip = {}; this.done = new Set(); this.t = 0;
    Object.assign(folk.rules, { villagers: 0, cops: true, beam: LANTERN, daze: DAZE });
    folk.onDazed = (a) => {
      this.ctx.game?.note('dazed', a.id);
      if (!this.tip.daze) { this.tip.daze = true; toast('Bullseye! He’s seeing stars. Off you go, before his head clears!'); }
    };
    if (balls) balls.onSplat = (x, y) => this.splat(x, y);
    const home = heist.freeSpots()[0], lane = game?.sledBeside({ street: 'marmalade' }, []);
    heist.moveSled(home.x, home.y, home.facing);
    heist.useSleds(lane ? [{ x: lane[0], y: lane[1], facing: lane[2], name: 'Sled on Marmalade Lane' }] : []);
    // In the square, beside the sled, looking west across it to the first lanes.
    player.spawn(home.x - 5, home.y - 4, 180);
  }
  stop() {
    const { folk, heist, balls } = this.ctx;
    for (const b of this.beats()) { if (b.agent) { this.dark(b.agent); if (b.agent.active) folk.deactivate(b.agent); } b.agent = null; }
    folk.onDazed = null; if (balls) balls.onSplat = null;
    folk.rules.beam = null; folk.rules.daze = 0;
    heist.useSleds(); heist.moveSled();
  }
  beats() { return this.districts.flatMap((d) => d.beats); }
  progress() { return []; }
  prompt() { return null; }
  interact() { return false; }

  // A snowball landed: any constable near enough to hear it turns to look.
  splat(x, y) {
    const { folk } = this.ctx;
    for (const { agent: a } of this.beats()) {
      if (!a?.active || a.stun > 0 || a.distract > 0 || a.alarm || Math.hypot(a.x - x, a.y - y) > HEAR_R) continue;
      folk.distract(a, x, y, LOOK_T);
      if (!this.tip.look) { this.tip.look = true; this.ctx.toast('“Who’s there?” He’s staring at the splat. Slip past behind him!'); }
    }
  }

  // The constables: only a few exist, so the beats near Chuck are walked and the rest wait.
  man(b) {
    const { folk, player } = this.ctx, P = player.pos;
    if (b.agent && (!b.agent.active || b.agent.post?.beat !== b)) { this.dark(b.agent); b.agent = null; }
    let far = b.lo, fd = -1, nd = Infinity;
    for (let i = b.lo; i <= b.hi; i++) { const d = Math.hypot(b.s.pts[i][0] - P.x, b.s.pts[i][1] - P.y); if (d < nd) nd = d; if (d > fd && d < 80) { fd = d; far = i; } }
    // (He keeps to his beat, however far along it he gets, until Chuck's well away from all of it.)
    if (b.agent) { if (nd > 100 && !b.agent.alarm) { this.dark(b.agent); folk.deactivate(b.agent); b.agent = null; } return; }
    if (nd > 70 || fd < 20) return;
    const a = folk.agents.find((q) => q.officer && !q.active); if (!a) return;
    const [x, y] = folk.pavePoint(b.s, far, b.side);
    if (folk.inView(x, y, this.ctx.L.topSurface(x, y)) && fd < 55 && this.t > 1) return;   // (never popping up before his eyes)
    if (!folk.free(x, y, x, y)) return;
    folk.activate(a, x, y, 0);
    a.post = { kind: 'patrol', beat: b, s: b.s, lo: b.lo, hi: b.hi, dir: far > (b.lo + b.hi) / 2 ? -1 : 1, side: b.side };
    a.planted = true; b.agent = a; folk.stroll(a);
    const q = b.s.pts[Math.max(b.lo, Math.min(b.hi, far + a.post.dir * 3))];
    a.heading = Math.atan2(q[1] - y, q[0] - x);
  }
  dark(a) { if (a.lantern) a.lantern.fan.visible = a.lantern.lamp.visible = a.lantern.tag.visible = false, a.lantern.fan.rotation.x = 0; }

  update(dt) {
    const { L, folk, camera, scene, toast, player } = this.ctx;
    this.t += dt;
    for (const b of this.beats()) {
      this.man(b);
      const a = b.agent; if (!a) continue;
      const lan = lanternFor(scene, a), up = !(a.stun > 0), after = !!a.alarm && a.alarm.kind !== 'scold';
      lan.fan.visible = lan.lamp.visible = up;
      // The light lies along the street, uphill or down.
      const c = Math.cos(a.heading), s = Math.sin(a.heading), rise = L.topSurface(a.x + c * 9, a.y + s * 9) - L.topSurface(a.x, a.y);
      const tilt = -Math.atan2(Math.max(-2.5, Math.min(2.5, rise)), 9);
      lan.fan.rotation.x += (tilt - lan.fan.rotation.x) * Math.min(1, dt * 6);
      lan.mat.color.setRGB(1, after ? 0.3 : 0.8, after ? 0.1 : 0.45); lan.mat.opacity = after ? 0.95 : 0.6;
      const look = !after && a.distract > 0; lan.tag.visible = up && (after || look);
      if (lan.tag.visible) {
        this.bang ??= glyphTex('!', '#ff5a4a'); this.ask ??= lan.tag.material.map;
        const want = after ? this.bang : this.ask;
        if (lan.tag.material.map !== want) { lan.tag.material.map = want; lan.tag.material.needsUpdate = true; }
        lan.tag.position.copy(V(a.x, a.y, folk.body(a).top + 0.55 + Math.sin(this.t * 6) * 0.06)); lan.tag.scale.setScalar(1);
        lan.tag.lookAt(camera.position.x, lan.tag.position.y, camera.position.z);
      }
    }
    if (!this.tip.near && this.beats().some((b) => b.agent && b.agent.dist < 32)) { this.tip.near = true; toast('A constable on his beat! He sees only what his lantern lights. A snowball will turn his head… or flatten him.'); }
    for (const d of this.districts) {
      const all = d.homes.every((h) => h.stolen);
      if (!all) { this.done.delete(d); continue; }   // (a sack taken back home: that corner isn't finished after all)
      if (this.done.has(d)) continue;
      this.done.add(d);
      const left = this.districts.filter((q) => !this.done.has(q)).map((q) => q.name);
      toast(left.length ? `${d.name}: cleaned out! Still to do: ${left.join(' and ')}.` : player.load ? 'That’s the last home! Now get those sacks to a sled.' : 'That’s every home!');
    }
  }
  // Nabbed: the sacks go flying (they can be picked up again), and it counts against him.
  onCaught() {
    const { game, toast } = this.ctx, n = game.spotted(), max = game.level.maxSeen;
    toast(n >= max ? 'Nabbed again! It’s off to the cells with you…' : `Nabbed! Your sacks go flying. (${n} of ${max})`);
    return true;
  }
}
