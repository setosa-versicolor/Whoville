import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tint, clean, canvasTexture } from './util3d.js';

// Shared bits for the mission levels (missions.js and the levels in their own files): loot
// geometry, painted textures, floating glyphs.
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const smooth = (t) => t * t * (3 - 2 * t);
export const geo = (parts) => mergeGeometries(parts.map((g) => clean(g)));

// ---------- loot ----------
// The Grand Holiday Pie: a deep plum pie in a tin, a lattice crust, a crimped rim, and holly.
export function pieGeometry(s = 1) {
  const p = [];
  const tin = new THREE.CylinderGeometry(0.46, 0.38, 0.14, 28); tin.translate(0, 0.07, 0); p.push(tint(tin, '#c9ccd4'));
  const fill = new THREE.SphereGeometry(0.43, 28, 8, 0, TAU, 0, Math.PI / 2); fill.scale(1, 0.34, 1); fill.translate(0, 0.14, 0); p.push(tint(fill, '#8e2148'));
  for (const [rot, k] of [[0, 0], [Math.PI / 2, 1]]) for (const o of [-0.22, 0, 0.22]) {
    const h = 0.14 + 0.146 * Math.sqrt(Math.max(0, 1 - (o / 0.43) ** 2));
    const strip = new THREE.BoxGeometry(2 * Math.sqrt(Math.max(0.01, 0.43 ** 2 - o * o)), 0.035, 0.075); strip.translate(0, h - 0.005 + k * 0.012, o); strip.rotateY(rot); p.push(tint(strip, '#e5ae62'));
  }
  const rim = new THREE.TorusGeometry(0.44, 0.05, 6, 28); rim.rotateX(Math.PI / 2); rim.translate(0, 0.15, 0); p.push(tint(rim, '#e3a75a'));
  for (const s2 of [-1, 1]) { const leaf = new THREE.SphereGeometry(0.09, 8, 6); leaf.scale(1.6, 0.3, 0.7); leaf.rotateY(s2 * 0.5); leaf.translate(s2 * 0.08, 0.31, 0); p.push(tint(leaf, '#2f7d46')); }
  for (const [x, z] of [[0, 0.03], [0.05, -0.04], [-0.05, -0.04]]) { const b = new THREE.SphereGeometry(0.035, 8, 6); b.translate(x, 0.34, z); p.push(tint(b, '#d62828')); }
  const g = geo(p); g.scale(s, s, s); return g;
}
// A wrapped present: a box, a ribbon both ways, a bow on top.
export function presentGeometry(w, h, d, paper, ribbon) {
  const p = [];
  const b = new THREE.BoxGeometry(w, h, d); b.translate(0, h / 2, 0); p.push(tint(b, paper));
  const r1 = new THREE.BoxGeometry(w + 0.02, h + 0.02, d * 0.16); r1.translate(0, h / 2, 0); p.push(tint(r1, ribbon));
  const r2 = new THREE.BoxGeometry(w * 0.16, h + 0.02, d + 0.02); r2.translate(0, h / 2, 0); p.push(tint(r2, ribbon));
  for (const s of [-1, 1]) { const loop = new THREE.TorusGeometry(Math.min(w, d) * 0.16, Math.min(w, d) * 0.05, 6, 12); loop.rotateY(Math.PI / 2); loop.rotateX(s * 0.6); loop.translate(0, h + Math.min(w, d) * 0.12, s * Math.min(w, d) * 0.12); p.push(tint(loop, ribbon)); }
  return geo(p);
}
export const LOOT_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });

// ---------- textures ----------
export const floorTex = (W, D, creaks) => canvasTexture(1024, Math.round((1024 * D) / W), (c, w, h) => {
  const px = w / W, plank = 0.24 * px;
  for (let y = 0, row = 0; y < h; y += plank, row++) {
    let x = -((row * 137) % 300);
    while (x < w) {
      const len = (1.6 + ((row * 31 + x) % 7) * 0.25) * px, t = ((row * 17 + Math.floor(x)) % 5) / 5;
      c.fillStyle = `rgb(${150 + t * 30}, ${96 + t * 18}, ${58 + t * 10})`; c.fillRect(x, y, len, plank);
      for (let k = 0; k < 4; k++) { c.strokeStyle = `rgba(60,30,12,${0.08 + 0.06 * Math.random()})`; c.lineWidth = 1; c.beginPath(); const yy = y + Math.random() * plank; c.moveTo(x, yy); c.lineTo(x + len, yy + (Math.random() - 0.5) * 3); c.stroke(); }
      c.fillStyle = 'rgba(40,20,8,0.6)'; c.fillRect(x, y, 2, plank);
      x += len;
    }
    c.fillStyle = 'rgba(40,20,8,0.5)'; c.fillRect(0, y, w, 1.5);
  }
  // The loose boards: grey, warped, gappy, with bent nails.
  for (const r of creaks) {
    const x0 = (r.x0 + W / 2) * px, x1 = (r.x1 + W / 2) * px, y0 = (D / 2 - r.y1) * px, y1 = (D / 2 - r.y0) * px;
    for (let y = y0; y < y1; y += plank) {
      c.fillStyle = '#8f7a66'; c.fillRect(x0, y + 1, x1 - x0, plank - 2);
      c.fillStyle = 'rgba(30,15,5,0.75)'; c.fillRect(x0, y, x1 - x0, 2.5);
      c.fillStyle = 'rgba(255,240,220,0.18)'; c.fillRect(x0, y + 3, x1 - x0, 2);
      for (const nx of [x0 + 6, x1 - 8]) { c.fillStyle = '#3a3a3a'; c.beginPath(); c.arc(nx, y + plank / 2, 2.5, 0, TAU); c.fill(); }
    }
  }
});
export const wallTex = () => canvasTexture(512, 512, (c, w, h) => {
  c.fillStyle = '#fbe3ea'; c.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 64) { c.fillStyle = '#f4bfd0'; c.fillRect(x, 0, 26, h); c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(x + 30, 0, 3, h); }
  for (let y = 24; y < h; y += 64) for (let x = 45; x < w; x += 64) { // little hearts between the stripes
    c.fillStyle = '#e2507a'; c.beginPath(); c.arc(x - 4, y, 5, 0, TAU); c.arc(x + 4, y, 5, 0, TAU); c.fill();
    c.beginPath(); c.moveTo(x - 9, y + 2); c.lineTo(x + 9, y + 2); c.lineTo(x, y + 12); c.fill();
  }
});
export const windowTex = () => canvasTexture(256, 256, (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0b1636'); g.addColorStop(1, '#2a3f73');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(255,255,255,${0.4 + Math.random() * 0.6})`; c.beginPath(); c.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.2, 0, TAU); c.fill(); }
  c.fillStyle = 'rgba(255,214,140,0.9)'; for (const [x, y] of [[40, 200], [70, 190], [190, 205], [220, 195]]) c.fillRect(x, y, 10, 14);   // lit windows across the square
  const fr = c.createRadialGradient(w / 2, h / 2, w * 0.3, w / 2, h / 2, w * 0.75); fr.addColorStop(0, 'rgba(230,240,255,0)'); fr.addColorStop(1, 'rgba(230,240,255,0.85)');
  c.fillStyle = fr; c.fillRect(0, 0, w, h);   // frost round the edges
  c.fillStyle = '#5b3d27'; c.fillRect(w / 2 - 5, 0, 10, h); c.fillRect(0, h / 2 - 5, w, 10);
});
export const signTex = (text, bg = '#5b2c1d', fg = '#ffe7b0') => canvasTexture(512, 128, (c, w, h) => {
  c.fillStyle = bg; c.fillRect(0, 0, w, h); c.strokeStyle = fg; c.lineWidth = 6; c.strokeRect(8, 8, w - 16, h - 16);
  // Fit the words inside the border: smaller type if need be, or two lines for a long one.
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = fg;
  const room = w - 48, fits = (lines, px) => { c.font = `bold ${px}px Georgia, serif`; return lines.every((l) => c.measureText(l).width <= room); };
  let lines = [text], px = 56;
  while (px > 40 && !fits(lines, px)) px -= 2;
  if (!fits(lines, px)) {
    const words = text.split(' ');
    let best = null;
    for (let k = 1; k < words.length; k++) { const a = words.slice(0, k).join(' '), b = words.slice(k).join(' '); c.font = 'bold 40px Georgia, serif'; const m = Math.max(c.measureText(a).width, c.measureText(b).width); if (!best || m < best.m) best = { m, l: [a, b] }; }
    lines = best?.l ?? lines; px = 44;
    while (px > 16 && !fits(lines, px)) px -= 2;
  }
  c.font = `bold ${px}px Georgia, serif`;
  lines.forEach((l, i) => c.fillText(l, w / 2, h / 2 + 4 + (i - (lines.length - 1) / 2) * px * 1.0));
});
export const glyphTex = (ch, col) => canvasTexture(128, 128, (c, w, h) => {
  c.font = 'bold 110px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineWidth = 12; c.strokeStyle = '#1b1b2a'; c.strokeText(ch, w / 2, h / 2 + 6); c.fillStyle = col; c.fillText(ch, w / 2, h / 2 + 6);
});
export const fanTex = () => canvasTexture(256, 256, (c, w, h) => {
  const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.6, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
});

// A floating billboard glyph (a ? or a !, Zzz, creak), turned to face the camera each frame.
// A bobbing marker over something to go to: a fat downward arrow, outlined so it reads on snow.
export const markTex = (col = '#ffd166') => canvasTexture(128, 128, (c, w, h) => {
  c.beginPath(); c.moveTo(w * 0.32, h * 0.1); c.lineTo(w * 0.68, h * 0.1); c.lineTo(w * 0.68, h * 0.45); c.lineTo(w * 0.88, h * 0.45);
  c.lineTo(w * 0.5, h * 0.9); c.lineTo(w * 0.12, h * 0.45); c.lineTo(w * 0.32, h * 0.45); c.closePath();
  c.lineJoin = 'round'; c.lineWidth = 12; c.strokeStyle = '#1b1b2a'; c.stroke(); c.fillStyle = col; c.fill();
});
export function billboard(tex, size) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
  m.renderOrder = 6; m.visible = false; return m;
}

// A constable's lantern: a fan of light on the snow in front of him (r metres, half radians either
// side), a lamp on his helmet, and a floating ? or ! for over his head. Made once per constable.
export const LANTERN = { r: 15, half: 0.42 };
let fanMap = null, askMap = null;
export function lanternFor(scene, a) {
  if (a.lantern) return a.lantern;
  fanMap ??= fanTex(); askMap ??= glyphTex('?', '#ffd166');
  const S = a.node.scale.x, sector = new THREE.CircleGeometry(LANTERN.r / S, 28, -LANTERN.half, LANTERN.half * 2);
  sector.rotateX(-Math.PI / 2); sector.rotateY(-Math.PI / 2); sector.translate(0, 0.42 / S, 0);   // (just above the snow)
  const mat = new THREE.MeshBasicMaterial({ map: fanMap, color: '#ffd98a', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const fan = new THREE.Mesh(sector, mat); fan.renderOrder = 3;
  const m = a.person.m, R = m.headR, lamp = new THREE.Mesh(new THREE.SphereGeometry(R * 0.22, 10, 8), new THREE.MeshBasicMaterial({ color: '#fff1b8' }));
  lamp.position.set(0, R * 1.05, R * 0.98); a.person.head.add(lamp);
  const tag = billboard(askMap, 1.3); scene.add(tag);
  a.node.add(fan);
  return (a.lantern = { fan, mat, lamp, tag });
}


// =====================================================================================
// An interior set: a room built up in the sky over a marquee building, entered by its door
// (Chuck is moved in behind a fade). Local coordinates: lx across (west-east), ly deep (the door
// in the middle of the south wall, at ly = -D/2), lz up from the floor.
//   cols   boxes you can't walk through and can stand on: { x0, x1, y0, y1, top, z0 = 0 }
//          (z0 above the floor: a floating platform or shelf you can walk under)
//   discs  round ones: { x, y, r, top, z0 = 0 } (gears, drums, pillars)
// Subclasses build the set into this.group and fill in the level (start, update…).
// =====================================================================================
export class Room {
  constructor(ctx, lotId, { W, D, H, cam = [4.4, 0.42] }) {
    this.ctx = ctx;
    const { L, scene } = ctx;
    const lot = this.lot = L.marquees.find((m) => m.id.includes(lotId));
    const f = lot.facing, out = lot.d / 2 + 1.4;
    this.door = { x: lot.x + Math.cos(f) * out, y: lot.y + Math.sin(f) * out, face: f };
    this.W = W; this.D = D; this.H = H;
    this.cx = lot.x; this.cy = lot.y; this.Z = L.topSurface(lot.x, lot.y) + 220;
    this.cols = []; this.discs = []; this.tip = {};
    this.group = new THREE.Group(); this.group.visible = false;
    this.group.position.set(this.cx, this.Z, -this.cy);
    scene.add(this.group);
    this.room = { surfaces: (x, y) => this.surfaces(x, y), blocks: (x, y, z) => this.blocks(x, y, z), cam };
  }
  local(x, y) { return [x - this.cx, y - this.cy]; }
  inCol(lx, ly, c, pad) { return lx > c.x0 - pad && lx < c.x1 + pad && ly > c.y0 - pad && ly < c.y1 + pad; }
  inDisc(lx, ly, d, pad) { return Math.hypot(lx - d.x, ly - d.y) < d.r + pad; }
  // Everything you could stand on at (x, y): the floor and every top over it. Outside the walls,
  // nothing (a wall). The doorway is open.
  surfaces(x, y) {
    const [lx, ly] = this.local(x, y), pad = 0.28, W = this.W, D = this.D;
    const inDoor = Math.abs(lx) < 0.75 && ly < -D / 2 + pad + 0.01 && ly > -D / 2 - 0.4;
    if (!inDoor && (Math.abs(lx) > W / 2 - pad || Math.abs(ly) > D / 2 - pad)) return [];
    const out = [this.Z];
    for (const c of this.cols) if (this.inCol(lx, ly, c, pad)) { if (!c.z0) out[0] = this.Z + c.top; else out.push(this.Z + c.top); }
    for (const d of this.discs) if (this.inDisc(lx, ly, d, pad)) { if (!d.z0) out[0] = Math.max(out[0], this.Z + d.top); else out.push(this.Z + d.top); }
    return out;
  }
  blocks(x, y, z) {
    const [lx, ly] = this.local(x, y), lz = z - this.Z;
    if (Math.abs(lx) > this.W / 2 - 0.15 || Math.abs(ly) > this.D / 2 - 0.15 || lz > this.H - 0.2 || lz < 0.1) return true;
    for (const c of this.cols) if (lz < c.top && lz > (c.z0 ?? 0) && this.inCol(lx, ly, c, 0)) return true;
    for (const d of this.discs) if (lz < d.top && lz > (d.z0 ?? 0) && this.inDisc(lx, ly, d, 0)) return true;
    return false;
  }
  // Is the floor clear at (lx, ly) (for someone walking about down there)?
  freeFloor(lx, ly, r = 0.4) {
    if (Math.abs(lx) > this.W / 2 - r || Math.abs(ly) > this.D / 2 - r) return false;
    for (const c of this.cols) if (!c.z0 && this.inCol(lx, ly, c, r)) return false;
    for (const d of this.discs) if (!d.z0 && this.inDisc(lx, ly, d, r)) return false;
    return true;
  }
  // Where Chuck is, in room terms.
  where() { const P = this.ctx.player.pos, [lx, ly] = this.local(P.x, P.y); return { lx, ly, lz: P.z - this.Z }; }
  nearDoor(r = 1.4) { const { lx, ly } = this.where(); return ly < -this.D / 2 + r && Math.abs(lx) < 1.5; }
  outsideDoor(r = 2.6) { const P = this.ctx.player.pos; return Math.hypot(P.x - this.door.x, P.y - this.door.y) < r; }

  enter() {
    const { player } = this.ctx;
    player.indoors = this.room; player.hidden = true;
    player.pos = { x: this.cx, y: this.cy - this.D / 2 + 2.4, z: this.Z };
    player.hv.x = player.hv.y = 0; player.vz = 0; player.onGround = true;
    player.heading = player.yaw = Math.PI / 2; player.pitch = Math.min(player.pitch, 0.3); player.snapCamera = true;
    for (const t of player.rig.tails) t.ready = false;
    this.group.visible = true;
    this.ctx.setIndoors(true, this.group);
  }
  leave() {
    const { player } = this.ctx, f = this.door.face;
    player.indoors = null; player.hidden = false;
    player.spawn(this.door.x + Math.cos(f) * 0.6, this.door.y + Math.sin(f) * 0.6, (f * 180) / Math.PI);
    this.group.visible = false;
    this.ctx.setIndoors(false); this.ctx.indoorLights(null);
  }
  // Walked into the doorway: out he goes.
  doorCheck() { const { lx, ly } = this.where(); if (ly < -this.D / 2 + 0.05 && Math.abs(lx) < 0.75 && !this.ctx.player.tumble) this.ctx.fade(() => this.leave()); }
  face(m) { const c = this.ctx.camera.position, w = m.getWorldPosition(new THREE.Vector3()); m.lookAt(w.clone().add(new THREE.Vector3(c.x - w.x, 0, c.z - w.z))); }
  // Set dressing helpers: boxes and cylinders in local coordinates, merged into one mesh per list.
  kit() {
    const lists = { body: [], glow: [] };
    const box = (x0, x1, y0, y1, z0, z1, c, list = 'body') => { const b = new THREE.BoxGeometry(x1 - x0, z1 - z0, y1 - y0); b.translate((x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2); lists[list].push(tint(b, c)); };
    const cyl = (x, y, z0, h, r0, r1, c, seg = 18, list = 'body') => { const b = new THREE.CylinderGeometry(r1, r0, h, seg); b.translate(x, z0 + h / 2, -y); lists[list].push(tint(b, c)); };
    const done = (mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })) => {
      if (lists.body.length) { const m = new THREE.Mesh(geo(lists.body), mat); m.receiveShadow = true; m.castShadow = true; this.group.add(m); }
      if (lists.glow.length) this.group.add(new THREE.Mesh(geo(lists.glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
    };
    return { box, cyl, done, lists };
  }
}

// Loot lying about a room: a mesh at each spot, a glowing ring under it, picked up with the
// action button. Each item: { x, y, z, state: 'home' | 'carried' | 'floor' | 'gone', mesh, ring }.
export class LootSet {
  constructor(room, spots, geoFor) {
    this.room = room;
    this.items = spots.map((s, i) => {
      const mesh = new THREE.Mesh(geoFor(i), LOOT_MAT); mesh.castShadow = true;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.03, 6, 28).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.8 }));
      room.group.add(mesh, ring);
      return { ...s, home: { ...s }, mesh, ring, state: 'home' };
    });
  }
  reset() { for (const it of this.items) { Object.assign(it, it.home); it.state = 'home'; this.place(it); } }
  place(it) {
    const show = it.state === 'home' || it.state === 'floor';
    it.mesh.visible = it.ring.visible = show;
    it.mesh.position.set(it.x, it.z, -it.y); it.mesh.rotation.y = it.rot ?? 0;
    it.ring.position.set(it.x, it.z + 0.04, -it.y);
  }
  // The nearest one he could take from where he is.
  near(r = 1.5) {
    const { lx, ly, lz } = this.room.where();
    let best = null, bd = r;
    for (const it of this.items) {
      if (it.state !== 'home' && it.state !== 'floor') continue;
      const d = Math.hypot(lx - it.x, ly - it.y);
      if (d < bd && lz > it.z - 1.3 && lz < it.z + 1.2) { bd = d; best = it; }
    }
    return best;
  }
  take(it) { it.state = 'carried'; this.place(it); }
  // Dropped (a tumble): everything carried lands on the floor near (lx, ly).
  drop(lx, ly) {
    let k = 0;
    for (const it of this.items) if (it.state === 'carried') {
      const a = k++ * 2.4;
      let x = lx + Math.cos(a) * 1.1, y = ly + Math.sin(a) * 1.1;
      for (let j = 0; j < 12 && !this.room.freeFloor(x, y, 0.45); j++) { x *= 0.85; y *= 0.85; }
      Object.assign(it, { x, y, z: 0.02, state: 'floor', rot: Math.random() * 3 }); this.place(it);
    }
  }
  // Back where they came from (caught: the owners put them back).
  restore() { for (const it of this.items) if (it.state === 'carried' || it.state === 'floor') { Object.assign(it, it.home); it.state = 'home'; this.place(it); } }
  delivered() { for (const it of this.items) if (it.state === 'carried') it.state = 'gone'; }
  count(state) { return this.items.filter((it) => it.state === state).length; }
  spin(t) { for (const it of this.items) if (it.ring.visible) { it.ring.scale.setScalar(1 + 0.08 * Math.sin(t * 4 + it.x)); } }
}
