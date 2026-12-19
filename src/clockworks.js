import * as THREE from 'three';
import { V, tint, canvasTexture } from './util3d.js';
import { TAU, clamp, geo, LOOT_MAT, glyphTex, billboard, Room, LootSet } from './missionkit.js';

// =====================================================================================
// The Clockworks: the clockmaker's tower, full of treasures (a jewelled pocket watch, a golden
// music box, a silver chronometer, a ruby cuckoo egg and, right at the top, the Golden
// Timepiece). Chuck climbs a spiral of shelves and gear platforms up the inside of the tower.
//
// Between the chimes: every so often the great clock strikes and the cuckoo bursts out and
// looks round the whole tower. When the works start to whirr (the warning), get into a nook
// (the dark curtained alcoves) before it strikes, or the cuckoo screeches THIEF!: Chuck jumps out
// of his skin and drops what he's holding (it clatters to the floor). Three times and the
// clockmaker is woken (the level is lost). The clock strikes more often as the treasures go,
// and the great pendulum swings across the shelves under the clock face: time your crossing.
// =====================================================================================
const W = 10, D = 9, H = 15;
const PIVOT = { x: 0, y: 2.95, z: 9.8 }, ROD = 2.4, SWING = 0.5, PERIOD = 2.6;

function gearGeometry(r, teeth, thick, color) {
  const p = [];
  const hub = new THREE.CylinderGeometry(r * 0.86, r * 0.86, thick, 32); p.push(tint(hub, color));
  for (let i = 0; i < teeth; i++) { const t = new THREE.BoxGeometry(r * 0.22, thick, r * 0.2); t.translate(r * 0.9, 0, 0); t.rotateY((i / teeth) * TAU); p.push(tint(t, color)); }
  const axle = new THREE.CylinderGeometry(r * 0.16, r * 0.16, thick * 1.6, 12); p.push(tint(axle, '#5a4632'));
  for (let i = 0; i < 4; i++) { const s = new THREE.BoxGeometry(r * 0.7, thick * 1.1, r * 0.09); s.translate(r * 0.4, 0, 0); s.rotateY((i / 4) * TAU + 0.4); p.push(tint(s, '#8a6a2a')); }
  return geo(p);
}
// The treasures.
function watchGeometry() {
  const p = [], c = new THREE.CylinderGeometry(0.2, 0.2, 0.07, 24); c.rotateX(Math.PI / 2); c.translate(0, 0.24, 0); p.push(tint(c, '#e5c15a'));
  const f = new THREE.CylinderGeometry(0.17, 0.17, 0.02, 24); f.rotateX(Math.PI / 2); f.translate(0, 0.24, 0.04); p.push(tint(f, '#fbf6e6'));
  const k = new THREE.TorusGeometry(0.06, 0.018, 6, 12); k.translate(0, 0.49, 0); p.push(tint(k, '#e5c15a'));
  const s = new THREE.BoxGeometry(0.3, 0.06, 0.25); s.translate(0, 0.03, 0); p.push(tint(s, '#7a2a3a'));
  return geo(p);
}
function musicBoxGeometry() {
  const p = [], b = new THREE.BoxGeometry(0.46, 0.26, 0.34); b.translate(0, 0.13, 0); p.push(tint(b, '#d9a441'));
  const l = new THREE.BoxGeometry(0.48, 0.05, 0.36); l.translate(0, 0.29, 0); p.push(tint(l, '#b5302f'));
  const d = new THREE.CylinderGeometry(0.07, 0.09, 0.14, 12); d.translate(0, 0.38, 0); p.push(tint(d, '#f4f1e8'));
  return geo(p);
}
function eggGeometry(color) {
  const p = [], e = new THREE.SphereGeometry(0.18, 18, 14); e.scale(1, 1.3, 1); e.translate(0, 0.34, 0); p.push(tint(e, color));
  const band = new THREE.TorusGeometry(0.175, 0.02, 6, 24); band.rotateX(Math.PI / 2); band.translate(0, 0.34, 0); p.push(tint(band, '#e5c15a'));
  const st = new THREE.CylinderGeometry(0.1, 0.14, 0.12, 12); st.translate(0, 0.06, 0); p.push(tint(st, '#e5c15a'));
  return geo(p);
}
function timepieceGeometry() {
  const p = [], c = new THREE.CylinderGeometry(0.34, 0.34, 0.12, 28); c.rotateX(Math.PI / 2); c.translate(0, 0.42, 0); p.push(tint(c, '#f2c94c'));
  const f = new THREE.CylinderGeometry(0.29, 0.29, 0.02, 28); f.rotateX(Math.PI / 2); f.translate(0, 0.42, 0.065); p.push(tint(f, '#fffaf0'));
  for (const s of [-1, 1]) { const leg = new THREE.CylinderGeometry(0.04, 0.05, 0.2, 8); leg.translate(s * 0.2, 0.1, 0); p.push(tint(leg, '#f2c94c')); }
  const bell = new THREE.SphereGeometry(0.1, 12, 8, 0, TAU, 0, Math.PI / 2); bell.translate(0, 0.78, 0); p.push(tint(bell, '#f2c94c'));
  return geo(p);
}
const faceTex = () => canvasTexture(512, 512, (c, w, h) => {
  c.fillStyle = '#f7efd8'; c.beginPath(); c.arc(w / 2, h / 2, w / 2 - 4, 0, TAU); c.fill();
  c.strokeStyle = '#5a3d22'; c.lineWidth = 14; c.stroke();
  c.fillStyle = '#3b2a1a'; c.font = 'bold 54px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => { const a = (i / 12) * TAU - Math.PI / 2; c.fillText(n, w / 2 + Math.cos(a) * 190, h / 2 + Math.sin(a) * 190); });
  for (let i = 0; i < 60; i++) { const a = (i / 60) * TAU; c.fillRect(w / 2 + Math.cos(a) * 236 - 2, h / 2 + Math.sin(a) * 236 - 2, 4, 4); }
});

export class Clockworks extends Room {
  constructor(ctx) {
    super(ctx, 'clockworks', { W, D, H, cam: [4.2, 0.4] });
    const E = W / 2 - 0.28, N = D / 2 - 0.28;   // (how far the shelves reach to the walls)
    // A spiral of shelves up the walls (each a jump higher than the last), plus the workbench.
    const shelf = (x0, x1, y0, y1, top, name) => this.cols.push({ x0, x1, y0, y1, top, z0: top - 0.3, name });
    this.cols.push({ x0: 2.2, x1: 4.6, y0: -4.2, y1: -3.0, top: 1.0, name: 'workbench' });
    shelf(3.6, E, -3.0, -1.2, 2.0, 'shelf 1'); shelf(3.6, E, -1.2, 0.6, 3.0, 'shelf 2'); shelf(3.6, E, 0.6, 2.4, 4.0, 'shelf 3');
    shelf(2.6, E, 2.4, N, 5.0, 'shelf 4'); shelf(0.8, 2.6, 3.1, N, 6.0, 'shelf 5'); shelf(-1.0, 0.8, 3.1, N, 7.0, 'shelf 6');
    shelf(-E, -1.0, 2.4, N, 8.0, 'shelf 7'); shelf(-E, -3.6, 0.6, 2.4, 9.0, 'shelf 8'); shelf(-E, -3.6, -1.2, 0.6, 10.0, 'shelf 9');
    shelf(-E, -3.6, -3.0, -1.2, 11.0, 'shelf 10'); shelf(-E, -2.6, -N, -3.0, 12.0, 'the loft');
    // A big turning gear in the middle, a short cut from shelf 3 to shelf 5 (and a long way down).
    this.discs.push({ x: 1.5, y: 0.6, r: 1.25, top: 5.0, z0: 4.7, name: 'gear' });
    // Nooks: dark curtained alcoves to hide in when the clock strikes.
    this.nooks = [
      { x: -4.0, y: -3.6, z: 0, r: 0.95 }, { x: 4.3, y: -2.4, z: 2.0, r: 0.75 }, { x: 4.3, y: 2.0, z: 4.0, r: 0.75 },
      { x: 3.9, y: 3.7, z: 5.0, r: 0.75 }, { x: -3.9, y: 3.7, z: 8.0, r: 0.75 }, { x: -4.3, y: -0.4, z: 10.0, r: 0.75 }, { x: -4.1, y: -3.7, z: 12.0, r: 0.75 },
    ];
    this.lights = [
      { pos: V(this.cx, this.cy, this.Z + H - 0.6), color: '#ffd9a8', intensity: 70, distance: 26, decay: 1.2, angle: 1.25 },
      { pos: V(this.cx, this.cy + 2.5, this.Z + 10.5), color: '#ffc16b', intensity: 26, distance: 12, decay: 1.4 },
      { pos: V(this.cx + 3, this.cy - 3, this.Z + 2.2), color: '#ffb35c', intensity: 14, distance: 9, decay: 1.6 },
      { pos: V(this.cx - 3, this.cy, this.Z + 6), color: '#9fb8ff', intensity: 16, distance: 14, decay: 1.4 },
    ];
    this.build();
    const spots = [
      { x: 3.4, y: -3.6, z: 1.0, what: 'a jewelled pocket watch' },
      { x: 4.2, y: 1.0, z: 4.0, what: 'a golden music box' },
      { x: 0, y: 3.75, z: 7.0, what: 'the silver chronometer' },
      { x: -4.2, y: 1.6, z: 9.0, what: 'a ruby cuckoo egg' },
      { x: -3.0, y: -3.6, z: 12.0, what: 'the Golden Timepiece' },
    ];
    const geos = [watchGeometry(), musicBoxGeometry(), (() => { const g = watchGeometry(); g.scale(1.3, 1.3, 1.3); return g; })(), eggGeometry('#c0203a'), timepieceGeometry()];
    this.loot = new LootSet(this, spots, (i) => geos[i]);
    this.lootLook = { geo: musicBoxGeometry(), mat: LOOT_MAT };
    this.bang = billboard(glyphTex('!', '#ff5a4a'), 0.9); this.group.add(this.bang);
  }

  build() {
    const { box, done } = this.kit();
    // Stone floor, panelled walls (dark oak low down, plaster above), a beamed ceiling.
    box(-W / 2, W / 2, -D / 2, D / 2, -0.2, 0, '#6b6258');
    box(-W / 2 - 0.3, -W / 2, -D / 2, D / 2, 0, H, '#6a4a32'); box(W / 2, W / 2 + 0.3, -D / 2, D / 2, 0, H, '#6a4a32');
    box(-W / 2, W / 2, D / 2, D / 2 + 0.3, 0, H, '#5d4230');
    box(-W / 2, -0.9, -D / 2 - 0.3, -D / 2, 0, H, '#6a4a32'); box(0.9, W / 2, -D / 2 - 0.3, -D / 2, 0, H, '#6a4a32'); box(-0.9, 0.9, -D / 2 - 0.3, -D / 2, 2.4, H, '#6a4a32');
    box(-W / 2, W / 2, -D / 2, D / 2, H, H + 0.2, '#3d2a1c');
    for (let z = 3; z < H; z += 3) for (const [x0, x1, y0, y1] of [[-W / 2, -W / 2 + 0.12, -D / 2, D / 2], [W / 2 - 0.12, W / 2, -D / 2, D / 2], [-W / 2, W / 2, D / 2 - 0.12, D / 2]]) box(x0, x1, y0, y1, z, z + 0.18, '#4a3222');
    // The shelves: planks with brass brackets underneath, trinkets along the back.
    for (const c of this.cols) {
      if (c.name === 'workbench') { box(c.x0, c.x1, c.y0, c.y1, 0.85, 1.0, '#8a5a34'); for (const x of [c.x0 + 0.1, c.x1 - 0.2]) box(x, x + 0.1, c.y0 + 0.1, c.y1 - 0.1, 0, 0.85, '#5c3a20'); continue; }
      box(c.x0, c.x1, c.y0, c.y1, c.z0, c.top, '#9a6a3c');
      box(c.x0 + 0.05, c.x1 - 0.05, c.y0 + 0.05, c.y1 - 0.05, c.z0 - 0.06, c.z0, '#d9a441');
      const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
      box(cx - 0.05, cx + 0.05, cy - 0.05, cy + 0.05, c.z0 - 0.7, c.z0, '#b08a3a');
    }
    // Nooks: an arched recess (dark) with a curtain half drawn, and a brass plate on the floor.
    for (const n of this.nooks) {
      const wx = Math.abs(n.x) > 3.5 ? Math.sign(n.x) * (W / 2 - 0.02) : n.x, wy = Math.abs(n.x) > 3.5 ? n.y : Math.sign(n.y) * (D / 2 - 0.02);
      const alongY = Math.abs(n.x) > 3.5;
      if (alongY) box(wx - 0.05, wx + 0.05, n.y - 0.7, n.y + 0.7, n.z, n.z + 2.3, '#1a1220'); else box(n.x - 0.7, n.x + 0.7, wy - 0.05, wy + 0.05, n.z, n.z + 2.3, '#1a1220');
      if (alongY) box(wx - Math.sign(wx) * 0.25, wx - Math.sign(wx) * 0.15, n.y + 0.35, n.y + 0.75, n.z, n.z + 2.4, '#4b2a6a'); else box(n.x + 0.35, n.x + 0.75, wy - Math.sign(wy) * 0.25, wy - Math.sign(wy) * 0.15, n.z, n.z + 2.4, '#4b2a6a');
    }
    // The great clock on the north wall, with the cuckoo's house over it.
    box(-0.75, 0.75, D / 2 - 0.6, D / 2, 13.0, 14.1, '#7a4a2a'); box(-0.9, 0.9, D / 2 - 0.75, D / 2, 14.1, 14.25, '#5a3418');
    box(-0.32, 0.32, D / 2 - 0.62, D / 2 - 0.58, 13.15, 13.85, '#2a1a10');   // the cuckoo's door (open: the dark doorway)
    done();
    const face = new THREE.Mesh(new THREE.CircleGeometry(2.0, 48), new THREE.MeshStandardMaterial({ map: faceTex(), roughness: 0.6 }));
    face.position.set(0, 11, -(D / 2 - 0.06)); this.group.add(face);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.12, 8, 48), new THREE.MeshStandardMaterial({ color: '#d9a441', roughness: 0.4, metalness: 0.4 }));
    rim.position.copy(face.position); this.group.add(rim);
    const hand = (len, w, c) => { const g = new THREE.BoxGeometry(w, len, 0.04); g.translate(0, len / 2, 0); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: c })); m.position.set(0, 11, -(D / 2 - 0.12)); this.group.add(m); return m; };
    this.hourHand = hand(1.1, 0.12, '#2a1a10'); this.minHand = hand(1.6, 0.08, '#2a1a10');
    // The pendulum: a brass rod and a big disc bob, hung from a bracket under the face, swinging out
    // over the room and back in across the shelf below the clock (so it's a dash past, timed right).
    { const { box: bx, done: dn } = this.kit(); bx(-0.12, 0.12, PIVOT.y - 0.1, D / 2, PIVOT.z - 0.12, PIVOT.z + 0.12, '#8a6a2a'); dn(); }
    this.pendulum = new THREE.Group(); this.pendulum.position.set(PIVOT.x, PIVOT.z, -PIVOT.y); this.group.add(this.pendulum);
    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.07, ROD, 0.07).translate(0, -ROD / 2, 0), new THREE.MeshStandardMaterial({ color: '#c9a24a', metalness: 0.5, roughness: 0.4 }));
    const bob = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.12, 32).rotateZ(Math.PI / 2).translate(0, -ROD, 0), new THREE.MeshStandardMaterial({ color: '#e5c15a', metalness: 0.6, roughness: 0.3 }));
    rod.castShadow = bob.castShadow = true; this.pendulum.add(rod, bob);
    // Gears turning on the walls, and the big platform gear.
    this.gears = [];
    const gear = (r, x, z, y, axis, color, spin) => { const m = new THREE.Mesh(gearGeometry(r, Math.round(r * 14), 0.18, color), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.45 })); m.position.set(x, z, -y); if (axis === 'x') m.rotation.z = Math.PI / 2; else if (axis === 'y') m.rotation.x = Math.PI / 2; m.castShadow = true; m.receiveShadow = true; this.group.add(m); this.gears.push({ m, spin, axis }); };
    gear(1.25, 1.5, 4.85, 0.6, 'z', '#c9a24a', 0.25);
    gear(1.6, W / 2 - 0.12, 7.5, -2.5, 'x', '#b8862e', -0.18); gear(0.9, W / 2 - 0.12, 9.3, -0.6, 'x', '#c9a24a', 0.32);
    gear(1.3, -W / 2 + 0.12, 4.0, -1.5, 'x', '#a87a2e', 0.2); gear(0.8, -W / 2 + 0.12, 5.6, 0.2, 'x', '#c9a24a', -0.33);
    gear(1.1, -2.6, 12.6, D / 2 - 0.12, 'y', '#b8862e', 0.22); gear(0.7, 2.7, 12.4, D / 2 - 0.12, 'y', '#c9a24a', -0.35);
    // The cuckoo: a little carved bird that slides out of its door.
    const bird = this.bird = new THREE.Group();
    const bmat = new THREE.MeshStandardMaterial({ color: '#8a5a34', roughness: 0.6 }), wmat = new THREE.MeshStandardMaterial({ color: '#f4e4c1' });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12).scale(1, 0.9, 1.3), bmat); bird.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 10), bmat); head.position.set(0, 0.25, 0.25); bird.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.2, 8).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#f2b233' })); beak.position.set(0, 0.24, 0.48); bird.add(beak);
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshBasicMaterial({ color: '#111' })); e.position.set(s * 0.1, 0.31, 0.38); bird.add(e); const wg = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8).scale(0.4, 0.8, 1.2), wmat); wg.position.set(s * 0.25, 0.02, -0.02); bird.add(wg); }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.35), bmat); tail.position.set(0, 0.08, -0.4); tail.rotation.x = -0.4; bird.add(tail);
    bird.position.set(0, 13.4, -(D / 2 - 0.4)); this.group.add(bird);
    // The nook plates: brass rings that glow when the clock is about to strike.
    this.plates = this.nooks.map((n) => { const m = new THREE.Mesh(new THREE.RingGeometry(n.r - 0.1, n.r, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#7fd0ff', transparent: true, opacity: 0.35, depthWrite: false })); m.position.set(n.x, n.z + 0.03, -n.y); m.renderOrder = 4; this.group.add(m); return m; });
  }

  // ---------- the level ----------
  start() {
    const { player, heist, L } = this.ctx;
    this.loot.reset(); this.tip = {}; this.t = 0;
    this.clock = { phase: 'tick', t: 0, len: 15 };
    this.caughtThis = false; this.startleT = 0;
    player.rig.setStackLook(this.lootLook); heist.cargo = this.lootLook;
    this.prevStumble = player.onStumble;
    player.onStumble = (pos, load, heading, speed) => {
      if (player.indoors) { const { lx, ly } = this.where(); this.loot.drop(lx, ly); if (!this.tip.drop) { this.tip.drop = true; this.ctx.toast('Your loot clattered down to the floor! Go and pick it back up.'); } }
      else this.prevStumble?.(pos, load, heading, speed);
    };
    // The sled waits down Main Street; he starts across the street from the door.
    const st = L.streetById.main, pick = (r) => st.pts.reduce((b, q) => (Math.abs(Math.hypot(q[0] - this.door.x, q[1] - this.door.y) - r) < Math.abs(Math.hypot(b[0] - this.door.x, b[1] - this.door.y) - r) ? q : b));
    const s = pick(40), s2 = st.pts[Math.min(st.pts.length - 1, st.pts.indexOf(s) + 3)];
    heist.moveSled(s[0], s[1], -Math.atan2(s2[1] - s[1], s2[0] - s[0]));
    const p = pick(14);
    player.spawn(p[0], p[1], (Math.atan2(this.door.y - p[1], this.door.x - p[0]) * 180) / Math.PI);
    // The compass: to the door while there's loot still inside (and he isn't in there).
    heist.guide = () => (!player.indoors && this.loot.count('home') + this.loot.count('floor') > 0 ? { x: this.door.x, y: this.door.y, name: 'Clockworks' } : null);
  }
  stop() {
    const { player, heist } = this.ctx;
    if (player.indoors) this.leave();
    player.rig.setStackLook(null); heist.cargo = null; heist.guide = null;
    if (this.prevStumble) player.onStumble = this.prevStumble;
    this.prevStumble = null;
    heist.moveSled();
  }
  progress() { return [{ label: 'Treasures', have: this.loot.items.length - this.loot.count('home') - this.loot.count('floor'), need: this.loot.items.length }]; }
  meter() {
    if (!this.ctx.player.indoors) return null;
    const c = this.clock, left = Math.max(0, c.len - c.t);
    if (c.phase === 'tick') return { label: `Tick… tock… (the clock strikes in ${Math.ceil(left + 3.2)})`, value: c.t / (c.len + 3.2), warn: false };
    if (c.phase === 'whirr') return { label: `WHIRRR! It’s about to strike: get in a nook! (${Math.ceil(left)})`, value: (15 + c.t) / (15 + c.len), warn: true };
    return { label: this.hidden() ? 'CUCKOO! CUCKOO! (stay hidden…)' : 'CUCKOO! It sees you!', value: 1, warn: true };
  }
  prompt() {
    const { player } = this.ctx;
    if (!player.indoors) return this.outsideDoor() ? { text: 'pick the lock and creep in', btn: 'Enter' } : null;
    const it = this.loot.near(); if (it) return { text: `pinch ${it.what}`, btn: 'Pinch' };
    if (this.nearDoor()) return { text: 'slip back out', btn: 'Leave' };
    return null;
  }
  interact() {
    const p = this.prompt(); if (!p) return false;
    if (p.btn === 'Enter') this.ctx.fade(() => this.enter());
    else if (p.btn === 'Pinch') this.pinch(this.loot.near());
    else if (p.btn === 'Leave') this.ctx.fade(() => this.leave());
    return true;
  }
  enter() {
    super.enter();
    if (!this.tip.enter) { this.tip.enter = true; this.ctx.toast('The Clockworks! Climb the shelves and pinch the treasures. When the works start to WHIRR, hide in a nook (the curtained alcoves) before the cuckoo pops out!'); }
  }
  leave() { super.leave(); for (const it of this.loot.items) if (it.state === 'carried') it.state = 'gone'; }
  pinch(it) {
    const { player } = this.ctx;
    this.loot.take(it); player.addSack(); player.rig.react('smug');
    const left = this.loot.count('home') + this.loot.count('floor');
    this.ctx.toast(left ? `You pinched ${it.what}!${this.tip.pinch ? '' : ' Careful climbing down with it: a big drop and you’ll fumble it.'}` : `${it.what[0].toUpperCase() + it.what.slice(1)}! That’s the lot: get it all out to the sled!`);
    this.tip.pinch = true;
  }
  hidden() {
    const { lx, ly, lz } = this.where();
    return this.nooks.some((n) => Math.hypot(lx - n.x, ly - n.y) < n.r && Math.abs(lz - n.z) < 0.4);
  }

  update(dt) {
    const { player } = this.ctx, inside = !!player.indoors;
    this.t += dt;
    // The clock: ticking, then the warning whirr, then it strikes and the cuckoo looks out.
    // It strikes sooner the more treasures are gone.
    const c = this.clock; c.t += dt;
    const taken = this.loot.items.length - this.loot.count('home');
    const snd = inside ? this.ctx.sound : null;
    if (c.t >= c.len) {
      c.t = 0;
      if (c.phase === 'tick') { c.phase = 'whirr'; c.len = 3.2; snd?.clockWhirr(c.len); if (inside && !this.tip.whirr) { this.tip.whirr = true; this.ctx.toast('WHIRRR! The clock is about to strike. Into a nook, quick!'); } }
      else if (c.phase === 'whirr') { c.phase = 'cuckoo'; c.len = 2.6; this.caughtThis = false; snd?.clockStrike(); snd?.cuckooCall(0.4); snd?.cuckooCall(1.2); }
      else { c.phase = 'tick'; c.len = Math.max(8, 15 - taken * 1.6); }
    }
    // The cuckoo: out, looking round, back in.
    const out = c.phase === 'cuckoo' ? clamp(Math.min(c.t / 0.35, (c.len - c.t) / 0.35), 0, 1) : 0;
    this.bird.position.z = -(D / 2 - 0.4) + out * 0.9;
    this.bird.rotation.y = (c.phase === 'cuckoo' ? Math.sin(c.t * 3.2) * 0.9 : 0);
    this.bird.rotation.x = c.phase === 'cuckoo' ? Math.abs(Math.sin(c.t * 9)) * -0.25 : 0;
    if (inside && c.phase === 'cuckoo' && out > 0.8 && !this.caughtThis && !this.hidden() && !player.tumble) this.spotted();
    // The hands go round; the gears turn in ticks; the pendulum swings.
    this.minHand.rotation.z = -this.t * 0.4; this.hourHand.rotation.z = -this.t * 0.4 / 12 - 1;
    const tick = Math.floor(this.t * 2) + smoothstep((this.t * 2) % 1 * 4);
    if (Math.floor(this.t * 2) !== this.lastTick) { this.lastTick = Math.floor(this.t * 2); if (c.phase !== 'cuckoo') snd?.clockTick(this.lastTick % 2); }
    for (const g of this.gears) { const a = tick * g.spin * 0.5; if (g.axis === 'z') g.m.rotation.y = a; else if (g.axis === 'x') g.m.rotation.x = a; else g.m.rotation.y = a; }
    const th = Math.sin((this.t / PERIOD) * TAU) * SWING;
    this.pendulum.rotation.x = th;
    if (inside) this.pendulumHit(th);
    // The nook plates glow and pulse when it's about to strike.
    const warn = c.phase !== 'tick';
    for (const p of this.plates) { p.material.opacity = warn ? 0.55 + 0.35 * Math.sin(this.t * 10) : 0.22; p.material.color.set(warn ? '#ffd166' : '#7fd0ff'); }
    if (this.startleT > 0) {
      this.startleT -= dt;
      const { lx, ly, lz } = this.where();
      this.bang.visible = true; this.bang.position.set(lx, lz + 3.0 + Math.abs(Math.sin(this.t * 7)) * 0.15, -ly); this.face(this.bang);
    } else this.bang.visible = false;
    if (inside) this.doorCheck();
    this.loot.spin(this.t);
    this.ctx.indoorLights(inside ? this.lights : null);
  }
  // The bob: if it sweeps through where Chuck is standing, it knocks him flying.
  pendulumHit(th) {
    const { player } = this.ctx; if (player.tumble) return;
    const by = PIVOT.y + Math.sin(th) * ROD, bz = PIVOT.z - Math.cos(th) * ROD;
    const { lx, ly, lz } = this.where();
    if (Math.abs(lx - PIVOT.x) < 0.55 && Math.abs(ly - by) < 0.65 && bz > lz + 0.2 && bz < lz + 2.1) {
      player.hv.y = Math.sign(Math.cos((this.t / PERIOD) * TAU)) * 6; player.hv.x = (lx < 0 ? -1 : 1) * 3;
      this.ctx.game?.note('bong'); this.ctx.toast('BONG! The pendulum knocked you flat!'); this.ctx.sound?.bong();
      player.stumble('trip');
    }
  }
  spotted() {
    this.caughtThis = true; this.startleT = 1.6; this.ctx.sound?.cuckooSquawk();
    const { player } = this.ctx, n = this.ctx.game?.spotted() ?? 0, max = this.ctx.game?.level?.maxSeen ?? 3;
    this.ctx.toast(n >= max ? 'CUCKOO! CUCKOO! THIEF! The clockmaker is awake!' : `CUCKOO! CUCKOO! THIEF! The cuckoo saw you, and you jumped out of your skin. (${n} of ${max})`);
    player.stumble('trip');
  }
}
const smoothstep = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
