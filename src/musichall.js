import * as THREE from 'three';
import { V } from './util3d.js';
import { Townsperson, CHARACTERS, randomVillager } from './townsperson.js';
import { TAU, clamp, wrap, presentGeometry, LOOT_MAT, glyphTex, signTex, billboard, Room, LootSet } from './missionkit.js';

// =====================================================================================
// The Music Hall: the Hooville Holiday Concert is on, and everyone has brought a present for the
// gift swap afterwards. Chuck slips in and swipes them, from the box office, the stalls, the
// opera box, the wings and right off the stage behind the band, then carries them out to his sled.
//
// In step with the band: the song goes LOUD (everyone's lost in the music: move!) and then
// hushes (a quiet bit: freeze, or they'll hear you). Moving in the hush, landing with a thump,
// or getting caught in the follow spot that roams the stage raises the hall's suspicion; when it
// fills, someone shrieks THIEF!, the usher bundles Chuck out the door and the presents he's
// holding go back. Three times and the concert's ruined (the level is lost).
// =====================================================================================
const W = 18, D = 15, H = 8, STAGE = 1.1;
const PAPERS = [['#d8344a', '#ffd166'], ['#2f7dd1', '#f4f1e8'], ['#3aa35b', '#e8434b'], ['#8e44ad', '#ffd166'], ['#f39c12', '#2f7dd1'], ['#e8f0ff', '#d8344a']];

export class MusicHall extends Room {
  constructor(ctx) {
    super(ctx, 'music-hall', { W, D, H, cam: [4.8, 0.45] });
    // The stage across the north end (with the wings either side), steps up at both ends,
    // the piano and the drum on it; benches in the stalls; the box office by the door; an opera
    // box up on the east wall, reached by a stack of crates and a shelf.
    this.cols.push(
      { x0: -W / 2, x1: W / 2, y0: 2.5, y1: D / 2, top: STAGE, name: 'stage' },
      { x0: -8.8, x1: -7.2, y0: 1.3, y1: 2.5, top: 0.55, name: 'west steps' },
      { x0: 7.2, x1: 8.8, y0: 1.3, y1: 2.5, top: 0.55, name: 'east steps' },
      { x0: -5.8, x1: -3.6, y0: 4.4, y1: 5.5, top: STAGE + 1.05, name: 'piano' },
      { x0: -8.9, x1: -6.4, y0: -7.4, y1: -6.2, top: 1.15, name: 'box office' },
      { x0: 7.6, x1: 8.9, y0: -6.6, y1: -5.2, top: 0.9, name: 'crates' },
      { x0: 7.9, x1: 8.9, y0: -5.2, y1: -4.2, top: 1.85, name: 'tall crate' },
      { x0: 6.2, x1: 8.9, y0: -4.2, y1: -0.4, top: 2.8, z0: 2.45, name: 'opera box' },
    );
    for (const y of [-4.6, -2.6, -0.6]) for (const [x0, x1] of [[-6.5, -1.2], [1.2, 5.6]]) this.cols.push({ x0, x1, y0: y, y1: y + 0.45, top: 0.5, name: 'bench' });
    this.discs.push({ x: 0.6, y: 5.7, r: 0.62, top: STAGE + 0.85, name: 'bass drum' });
    // The follow spot hangs over the back of the stalls.
    this.spotFrom = { x: 0, y: -6.5, z: H - 0.6 };
    this.lights = [
      { pos: V(this.cx, this.cy - 6.5, this.Z + H - 0.6), target: V(this.cx, this.cy + 5, this.Z + STAGE), angle: 0.17, penumbra: 0.35, color: '#fff3d6', intensity: 260, distance: 30, decay: 1.2 },
      { pos: V(this.cx, this.cy + 4.5, this.Z + 5.5), color: '#ffc78a', intensity: 30, distance: 16, decay: 1.4 },
      { pos: V(this.cx, this.cy - 3, this.Z + 6), color: '#c9a2ff', intensity: 14, distance: 18, decay: 1.4 },
      { pos: V(this.cx, this.cy + 2.2, this.Z + 0.6), color: '#ffb35c', intensity: 10, distance: 9, decay: 1.6 },
    ];
    this.build();
    // The presents.
    const spots = [
      { x: -7.6, y: -6.8, z: 1.15, rot: 0.3, where: 'box office' },
      { x: -5.6, y: -1.6, z: 0, rot: 1.1, where: 'stalls' },
      { x: 7.6, y: -2.2, z: 2.8, rot: 0.7, where: 'opera box' },
      { x: -8.2, y: 6.6, z: STAGE, rot: 0.2, where: 'west wing' },
      { x: -4.7, y: 5.0, z: STAGE + 1.05, rot: 0.9, where: 'piano' },
      { x: 2.4, y: 6.9, z: STAGE, rot: 1.6, where: 'behind the band' },
    ];
    this.loot = new LootSet(this, spots, (i) => presentGeometry(0.5, 0.36, 0.42, ...PAPERS[i % PAPERS.length]));
    this.lootLook = { geo: presentGeometry(0.5, 0.36, 0.42, ...PAPERS[0]), mat: LOOT_MAT };
    // Notes rising from the band while it plays; a ! over the hall when it's rumbled; a ? when it's wondering.
    this.notes = [0, 1, 2, 3].map((i) => { const b = billboard(glyphTex(i % 2 ? '♫' : '♪', i % 2 ? '#ffd166' : '#9fe3ff'), 0.55); this.group.add(b); return b; });
    this.bang = billboard(glyphTex('!', '#ff5a4a'), 0.9); this.group.add(this.bang);
    // The follow spot's pool on the stage (the real light does the lighting; this makes it read).
    this.pool = new THREE.Mesh(new THREE.CircleGeometry(1.9, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#fff6d8', transparent: true, opacity: 0.28, depthWrite: false }));
    this.pool.renderOrder = 4; this.group.add(this.pool);
    const cone = new THREE.ConeGeometry(1, 1, 24, 1, true); cone.translate(0, -0.5, 0); cone.rotateX(-Math.PI / 2);
    this.beam = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({ color: '#fff3cf', transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }));
    this.beam.renderOrder = 5; this.group.add(this.beam);
    this.people = null;   // (the band and the audience are made the first time the level starts)
  }

  build() {
    const { box, cyl, done } = this.kit();
    // Floor, walls, ceiling: plum walls with gold pilasters, a dark red carpet.
    box(-W / 2, W / 2, -D / 2, D / 2, -0.2, 0, '#5a1f2c');
    box(-W / 2 - 0.3, -W / 2, -D / 2, D / 2, 0, H, '#5d2c5c'); box(W / 2, W / 2 + 0.3, -D / 2, D / 2, 0, H, '#5d2c5c');
    box(-W / 2, W / 2, D / 2, D / 2 + 0.3, 0, H, '#3b1d3d');
    box(-W / 2, -0.9, -D / 2 - 0.3, -D / 2, 0, H, '#5d2c5c'); box(0.9, W / 2, -D / 2 - 0.3, -D / 2, 0, H, '#5d2c5c'); box(-0.9, 0.9, -D / 2 - 0.3, -D / 2, 2.4, H, '#5d2c5c');
    box(-W / 2, W / 2, -D / 2, D / 2, H, H + 0.2, '#2b1630');
    for (let x = -8; x <= 8; x += 4) { box(x - 0.15, x + 0.15, -D / 2 + 0.02, -D / 2 + 0.25, 0, H, '#d9a441'); }
    for (const sx of [-1, 1]) for (let y = -6; y <= 1; y += 3.5) box(sx * W / 2 - sx * 0.25 - 0.12, sx * W / 2 - sx * 0.25 + 0.12, y - 0.15, y + 0.15, 0, H, '#d9a441');
    // The stage: boards, a gold lip, footlights; the proscenium arch and swagged curtains.
    box(-W / 2, W / 2, 2.5, D / 2, 0, STAGE, '#7a4a2a'); box(-W / 2, W / 2, 2.42, 2.55, 0, STAGE + 0.05, '#d9a441');
    for (let x = -6.5; x <= 6.5; x += 1.3) box(x - 0.12, x + 0.12, 2.6, 2.8, STAGE, STAGE + 0.12, '#fff1b8', 'glow');
    for (const sx of [-1, 1]) {
      box(sx * 7 - 0.35, sx * 7 + 0.35, 2.5, 3.0, STAGE, H, '#d9a441');
      for (let k = 0; k < 5; k++) box(sx * (6.65 - k * 0.22) - 0.12, sx * (6.65 - k * 0.22) + 0.12, 2.7, 2.95, STAGE + 1.2 + k * 0.5, H, k % 2 ? '#a3122a' : '#b8182f');
      box(sx * 7.4 - 0.9, sx * 7.4 + 0.9, 3.2, 3.4, STAGE + 2.4, H, '#8e1024');   // the wing curtain (you can slip behind its foot)
    }
    box(-7, 7, 2.55, 3.0, H - 1.1, H, '#a3122a');
    // Steps up to the stage.
    for (const sx of [-1, 1]) box(sx * 8 - 0.8, sx * 8 + 0.8, 1.3, 2.5, 0, 0.55, '#7a4a2a');
    // The piano (a little upright), the bass drum, the tuba, the music stands.
    box(-5.8, -3.6, 4.4, 5.5, STAGE, STAGE + 1.05, '#1d1416'); box(-5.7, -3.7, 4.3, 4.45, STAGE + 0.7, STAGE + 0.78, '#f4f1e8');
    cyl(0.6, 5.7, STAGE, 0.85, 0.62, 0.62, '#c43c3c', 24); cyl(0.6, 5.7, STAGE + 0.85, 0.02, 0.6, 0.6, '#f4efe2', 24);
    cyl(-0.4, 5.3, STAGE, 0.75, 0.04, 0.04, '#cfd3da'); cyl(-0.4, 5.3, STAGE + 0.75, 0.03, 0.32, 0.32, '#e5c15a', 20);   // a cymbal
    for (const [x, y] of [[3.6, 4.0], [-2.0, 4.2], [5.8, 5.2]]) { cyl(x, y, STAGE, 1.0, 0.03, 0.03, '#2a2a2a', 6); box(x - 0.3, x + 0.3, y - 0.05, y + 0.05, STAGE + 0.95, STAGE + 1.35, '#2a2a2a'); }
    // The conductor's podium.
    box(-0.6, 0.6, 1.2, 2.2, 0, 0.3, '#7a4a2a');
    // Benches in the stalls.
    for (const c of this.cols) if (c.name === 'bench') { box(c.x0, c.x1, c.y0, c.y1, 0.3, 0.5, '#8a5a34'); box(c.x0, c.x0 + 0.12, c.y0, c.y1, 0, 0.3, '#5c3a20'); box(c.x1 - 0.12, c.x1, c.y0, c.y1, 0, 0.3, '#5c3a20'); box(c.x0, c.x1, c.y0 - 0.1, c.y0, 0.5, 1.1, '#8a5a34'); }
    // Box office: a counter with a little brass grille and a ticket roll.
    box(-8.9, -6.4, -7.4, -6.2, 0, 1.15, '#8a5a34'); box(-8.9, -6.4, -6.25, -6.15, 1.15, 2.1, '#d9a441');
    // The opera box: a balcony on the east wall, gold rail, plush drape; crates stacked under it.
    box(6.2, 8.9, -4.2, -0.4, 2.45, 2.8, '#7a2a3a'); box(6.15, 6.3, -4.2, -0.4, 2.8, 3.5, '#d9a441');
    box(7.6, 8.9, -6.6, -5.2, 0, 0.9, '#a77b4a'); box(7.9, 8.9, -5.2, -4.2, 0, 1.85, '#9a6e3e');
    // Chandelier: rings of bulbs.
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; box(Math.cos(a) * 1.2 - 0.08, Math.cos(a) * 1.2 + 0.08, -2 + Math.sin(a) * 1.2 - 0.08, -2 + Math.sin(a) * 1.2 + 0.08, H - 1.6, H - 1.44, '#fff1c2', 'glow'); }
    cyl(0, -2, H - 1.7, 0.12, 1.25, 1.25, '#d9a441', 24); cyl(0, -2, H - 1.58, 1.58, 0.03, 0.03, '#d9a441', 6);
    done();
    // The sign over the stage.
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.25), new THREE.MeshBasicMaterial({ map: signTex('HOLIDAY CONCERT', '#3b1d3d', '#ffd166') }));
    sign.position.set(0, H - 0.5, -2.52); sign.position.z = -2.49; this.group.add(sign);
  }

  // The band (drummer, pianist, tuba), the conductor and the audience: made once, kept.
  makePeople() {
    const add = (spec, x, y, z, h, role) => {
      const node = new THREE.Group(); node.scale.setScalar(1.35);
      const p = new Townsperson(spec).compact(); node.add(p.root); this.group.add(node);
      const o = { p, node, x, y, z, h, h0: h, role }; this.place(o); return o;
    };
    const band = [add(randomVillager(91), 0.6, 6.55, STAGE, -Math.PI / 2, 'drum'), add(randomVillager(57), -4.7, 6.1, STAGE, -Math.PI / 2, 'piano'), add(randomVillager(23), 3.6, 4.8, STAGE, -Math.PI / 2, 'tuba')];
    const conductor = add({ ...CHARACTERS.villager, outfit: { ...CHARACTERS.villager.outfit, headwear: 'none', hair: 'tuft' } }, 0, 1.7, 0.3, Math.PI / 2, 'conductor');
    const crowd = [[-4.6, -3.4], [-2.2, -3.4], [3.2, -3.4], [-3.4, -1.4], [1.9, -1.4], [4.6, -1.4]].map(([x, y], i) => add(randomVillager(200 + i * 13), x, y, 0, Math.PI / 2, 'crowd'));
    this.people = { band, conductor, crowd, all: [...band, conductor, ...crowd] };
  }
  place(o) { o.node.position.set(o.x, o.z, -o.y); o.node.rotation.y = o.h + Math.PI / 2; }

  // ---------- the level ----------
  start() {
    const { player, heist, L } = this.ctx;
    if (!this.people) this.makePeople();
    this.loot.reset();
    this.sus = 0; this.song = { loud: true, t: 0, len: 7 }; this.spot = { i: 0, t: 0, x: 0.6, y: 5.6, tx: 0.6, ty: 5.6 }; this.rumbled = 0; this.tip = {};
    this.t = 0;
    for (const o of this.people.all) { o.h = o.h0; this.place(o); o.p.replay('idle'); }
    player.rig.setStackLook(this.lootLook);
    heist.cargo = this.lootLook;
    this.prevStumble = player.onStumble;
    player.onStumble = (pos, load, heading, speed) => {
      if (player.indoors) { const { lx, ly } = this.where(); this.loot.drop(lx, ly); this.sus += 0.3; }
      else this.prevStumble?.(pos, load, heading, speed);
    };
    // The sled waits along Jingle Steps; he starts across the street from the hall.
    const st = L.streetById.s13, pick = (r) => st.pts.reduce((b, q) => (Math.abs(Math.hypot(q[0] - this.door.x, q[1] - this.door.y) - r) < Math.abs(Math.hypot(b[0] - this.door.x, b[1] - this.door.y) - r) ? q : b));
    const s = pick(42), s2 = st.pts[Math.min(st.pts.length - 1, st.pts.indexOf(s) + 3)];
    heist.moveSled(s[0], s[1], -Math.atan2(s2[1] - s[1], s2[0] - s[0]));
    const p = pick(16);
    player.spawn(p[0], p[1], (Math.atan2(this.door.y - p[1], this.door.x - p[0]) * 180) / Math.PI);
    // The compass: to the door while there's loot still inside (and he isn't in there).
    heist.guide = () => (!player.indoors && this.loot.count('home') + this.loot.count('floor') > 0 ? { x: this.door.x, y: this.door.y, name: 'Music Hall' } : null);
    this.safe0 = heist.safe;
  }
  stop() {
    const { player, heist } = this.ctx;
    if (player.indoors) this.leave();
    player.rig.setStackLook(null); heist.cargo = null; heist.guide = null;
    if (this.prevStumble) player.onStumble = this.prevStumble;
    this.prevStumble = null;
    heist.moveSled();
  }
  progress() { return [{ label: 'Presents swiped', have: this.loot.items.length - this.loot.count('home') - this.loot.count('floor'), need: this.loot.items.length }]; }
  meter() {
    if (!this.ctx.player.indoors) return null;
    const left = Math.ceil(this.song.len - this.song.t);
    if (this.song.loud) return { label: left <= 2 ? `♪ The music is fading… get still! (${left})` : `♪ The band plays LOUD: move! (${left})`, value: this.sus, warn: this.sus > 0.6 };
    return { label: `𝄐 Shh, a quiet bit: FREEZE! (${left})`, value: this.sus, warn: true };
  }
  prompt() {
    const { player } = this.ctx;
    if (!player.indoors) return this.outsideDoor() ? { text: 'slip into the concert', btn: 'Enter' } : null;
    const it = this.loot.near(); if (it) return { text: `swipe the present (${it.where})`, btn: 'Swipe' };
    if (this.nearDoor()) return { text: 'slip back out', btn: 'Leave' };
    return null;
  }
  interact() {
    const p = this.prompt(); if (!p) return false;
    if (p.btn === 'Enter') this.ctx.fade(() => this.enter());
    else if (p.btn === 'Swipe') this.swipe(this.loot.near());
    else if (p.btn === 'Leave') this.ctx.fade(() => this.leave());
    return true;
  }
  enter() {
    super.enter();
    if (!this.tip.enter) { this.tip.enter = true; this.ctx.toast('The Holiday Concert! Swipe the gift-swap presents. Move while the band plays LOUD, freeze in the quiet bits, and keep out of the spotlight.'); }
  }
  leave() {
    super.leave();
    // Out the door with presents: they're his now (as far as the hall's concerned).
    for (const it of this.loot.items) if (it.state === 'carried') it.state = 'gone';
  }
  swipe(it) {
    const { player } = this.ctx;
    this.loot.take(it); player.addSack(); player.rig.react('smug');
    // Grabbing makes a little rustle.
    if (!this.song.loud) this.sus += 0.2;
    const left = this.loot.count('home') + this.loot.count('floor');
    if (!this.tip.first) { this.tip.first = true; this.ctx.toast('Got one! Stack up as many as you dare, then out the door to your sled on Jingle Steps.'); }
    else if (!left) this.ctx.toast('That’s every present in the hall! Now get them to the sled.');
  }

  update(dt) {
    const { player } = this.ctx, inside = !!player.indoors;
    this.t += dt;
    // The song: loud and quiet in turns (the quiet bits get a little longer as it goes on).
    const S = this.song; S.t += dt;
    if (S.t >= S.len) {
      S.loud = !S.loud; S.t = 0;
      S.len = S.loud ? 5.5 + Math.random() * 3 : 2.6 + Math.random() * 1.6;
      if (inside && !S.loud && !this.tip.hush) { this.tip.hush = true; this.ctx.toast('Shh! A quiet bit. Freeze until the band strikes up again!'); }
    }
    this.followSpot(dt);
    if (inside) {
      this.listen(dt);
      this.doorCheck();
    } else this.sus = Math.max(0, this.sus - dt * 0.2);
    // Everyone in the hall: the band plays in the loud bits, the crowd sways and sings along;
    // in the quiet bits the band holds still and the crowd listens, and as the hall gets
    // suspicious, heads turn toward the noise.
    if (this.people && inside) {
      const { lx, ly } = this.where();
      for (const o of this.people.all) {
        const want = o.role === 'crowd' ? (S.loud ? 'carol' : 'idle') : o.role === 'conductor' ? 'wave' : S.loud ? 'dance' : 'idle';
        if (this.rumbleT > 0) o.p.play('startle'); else if (o.p.action !== want) o.p.play(want);
        if (o.role === 'crowd' || o.role === 'conductor') {
          const look = this.sus > 0.45 || this.rumbleT > 0 ? Math.atan2(ly - o.y, lx - o.x) : o.h0;
          o.h += wrap(look - o.h) * Math.min(1, dt * (this.sus > 0.45 ? 3 : 1.5));
          this.place(o);
        }
        o.p.update(dt);
      }
      // Notes float up from the band while it plays.
      this.notes.forEach((n, i) => {
        const b = this.people.band[i % 3], u = (this.t * 0.45 + i * 0.27) % 1;
        n.visible = S.loud;
        if (n.visible) { n.position.set(b.x + Math.sin(u * 6 + i) * 0.5, STAGE + 2.4 + u * 2.2, -b.y); n.material.opacity = 1 - u; this.face(n); }
      });
    }
    // Rumbled: a beat of uproar, then out he goes.
    if (this.rumbleT > 0) {
      this.rumbleT -= dt;
      const { lx, ly, lz } = this.where();
      this.bang.visible = true; this.bang.position.set(lx, lz + 3.0 + Math.abs(Math.sin(this.t * 7)) * 0.15, -ly); this.face(this.bang);
      if (this.rumbleT <= 0) { this.rumbleT = 0; this.bang.visible = false; this.throwOut(); }
    } else this.bang.visible = false;
    this.loot.spin(this.t);
    this.ctx.indoorLights(inside ? this.lights : null);
  }

  // The follow spot: from one musician to the next, now and then a slow sweep of the wings.
  followSpot(dt) {
    const sp = this.spot; sp.t += dt;
    if (sp.t > 4.5) {
      sp.t = 0; sp.i++;
      const stops = [[0.6, 5.9], [-4.7, 6.0], [3.6, 4.6], [-7.6, 5.6], [0, 4.0], [7.8, 5.0], [-2.4, 3.6], [5.2, 6.6]];
      [sp.tx, sp.ty] = stops[sp.i % stops.length];
    }
    sp.x += (sp.tx - sp.x) * Math.min(1, dt * 1.1); sp.y += (sp.ty - sp.y) * Math.min(1, dt * 1.1);
    const z = STAGE;
    this.lights[0].target = V(this.cx + sp.x, this.cy + sp.y, this.Z + z);
    this.pool.position.set(sp.x, z + 0.03, -sp.y);
    // The visible beam: from the lamp to the pool.
    const f = this.spotFrom, from = new THREE.Vector3(f.x, f.z, -f.y), to = new THREE.Vector3(sp.x, z, -sp.y), len = from.distanceTo(to);
    this.beam.position.copy(from); this.beam.lookAt(this.group.localToWorld(to.clone())); this.beam.scale.set(1.9, 1.9, len);
  }
  inSpot() {
    const { lx, ly, lz } = this.where();
    return lz > STAGE - 0.3 && Math.hypot(lx - this.spot.x, ly - this.spot.y) < 1.9;
  }

  // Inside: what the hall hears and sees.
  listen(dt) {
    if (this.rumbleT > 0) return;
    const { player } = this.ctx, hs = Math.hypot(player.hv.x, player.hv.y);
    const moving = hs > 0.4 || !player.onGround;
    // In a quiet bit the whole hall hears the least shuffle: a step or two and you're rumbled.
    // (A moment's grace as the music stops, to come to a halt.)
    const hushed = !this.song.loud && this.song.t > 0.35;
    if (hushed && moving) this.sus += dt * (1.6 + hs * 0.3);
    // A thump on landing: loud enough to hear in a quiet bit (and running about is never quiet).
    if (player.onGround && !this.wasGround && hushed) this.sus += 0.5;
    this.wasGround = player.onGround;
    if (this.inSpot()) { this.ctx.game?.note('spot'); this.sus += dt * 1.3; if (!this.tip.spot) { this.tip.spot = true; this.ctx.toast('You’re in the spotlight! Get out of it!'); } }
    else if (this.song.loud || !moving) this.sus -= dt * (this.song.loud ? 0.12 : 0.06);
    this.sus = clamp(this.sus, 0, 1);
    if (this.sus >= 1) this.rumble();
  }
  rumble() {
    this.rumbleT = 1.4;
    this.ctx.sound?.shriek();
    const n = this.ctx.game?.spotted() ?? 0, max = this.ctx.game?.level?.maxSeen ?? 3;
    this.ctx.toast(n >= max ? '“THIEF! THIEF!” The concert is ruined!' : `“THIEF!” A shriek from the stalls! The usher bundles you out. (${n} of ${max})`);
  }
  throwOut() {
    const { player } = this.ctx;
    // The presents he was holding go back where they were.
    player.clearSacks(); this.loot.restore();
    this.sus = 0; this.song = { loud: true, t: 0, len: 6 };
    this.ctx.fade(() => { this.leave(); player.stumble('caught'); });
  }
}
