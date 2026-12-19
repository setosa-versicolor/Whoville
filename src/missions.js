import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, tint, clean, canvasTexture } from './util3d.js';
import { Townsperson, CHARACTERS } from './townsperson.js';
import { MusicHall } from './musichall.js';
import { Clockworks } from './clockworks.js';
import { Toboggan } from './toboggan.js';
import { Market } from './market.js';
import { buildMarquee } from './marquee.js';

// Missions: levels with their own goings-on, beyond pilfering houses. Each one sets the scene
// when its level starts (start), runs alongside it (update), answers the action button (interact)
// and tidies everything away again (stop).
//
//   bakery   The Pie Heist: inside the Tiered Bakery (a real interior), past the dozing baker and
//            the creaky floorboards, up onto the dresser for the Grand Holiday Pie.
//   snowman  Snowman Shuffle: the presents under the giant tree are guarded by lantern-lit
//            constables. Hide inside the square's snowman and shuffle in, moving only while no
//            lantern is on you.

import { TAU, clamp, wrap, smooth, geo, pieGeometry, presentGeometry, LOOT_MAT, floorTex, wallTex, windowTex, signTex, glyphTex, fanTex, markTex, billboard } from './missionkit.js';

// Make a camera's near plane the given world plane (Lengyel's oblique clipping): nothing on the
// camera's side of it is drawn. Works for either depth range (WebGL's -1..1, WebGPU's 0..1).
const _cp = new THREE.Plane(), _c = new THREE.Vector4(), _q = new THREE.Vector4();
function obliqueNear(cam, plane) {
  _cp.copy(plane).applyMatrix4(cam.matrixWorldInverse);
  if (_cp.constant >= 0) return;   // (the camera's on the far side: leave it)
  _c.set(_cp.normal.x, _cp.normal.y, _cp.normal.z, _cp.constant);
  const P = cam.projectionMatrix, e = P.elements;
  _q.set(Math.sign(_c.x), Math.sign(_c.y), 1, 1).applyMatrix4(cam.projectionMatrixInverse);
  const gl = cam.coordinateSystem !== THREE.WebGPUCoordinateSystem;
  _c.multiplyScalar((gl ? 2 : 1) / _c.dot(_q));
  e[2] = _c.x - (gl ? e[3] : 0); e[6] = _c.y - (gl ? e[7] : 0); e[10] = _c.z - (gl ? e[11] : 0); e[14] = _c.w - (gl ? e[15] : 0);
  cam.projectionMatrixInverse.copy(P).invert();
}

// =====================================================================================
// The Pie Heist: the Tiered Bakery, inside.
// =====================================================================================
const W = 14, D = 11, H = 4.6;   // the room: lx across (west-east), ly deep (south door to north oven)
class Bakery {
  constructor(ctx) {
    this.ctx = ctx;
    const { L, scene } = ctx;
    const lot = L.marquees.find((m) => m.id.includes('cake-bakery'));
    this.lot = lot;
    const f = lot.facing, out = lot.d / 2 + 1.4;
    this.door = { x: lot.x + Math.cos(f) * out, y: lot.y + Math.sin(f) * out, face: f };
    this.cx = lot.x; this.cy = lot.y; this.Z = L.topSurface(lot.x, lot.y) + 220;   // (the set is built up in the sky, out of sight)
    // Furniture you can't walk through (and can climb onto): local boxes and their tops.
    this.cols = [
      { x0: -6.0, x1: 0.6, y0: -1.9, y1: -1.0, top: 1.16, name: 'counter' },
      { x0: 3.0, x1: 6.8, y0: -1.9, y1: -1.0, top: 1.32, name: 'case' },
      { x0: -7, x1: -6.45, y0: -5.4, y1: -2.3, top: 2.2, name: 'rack' },
      { x0: -5.0, x1: -4.0, y0: -4.1, y1: -3.1, top: 0.8, name: 'table' },
      { x0: -1.2, x1: 2.6, y0: 3.9, y1: 5.5, top: 2.6, name: 'oven' },
      { x0: -7, x1: -5.0, y0: 3.6, y1: 5.5, top: 2.7, name: 'dresser' },
      { x0: -5.0, x1: -4.1, y0: 3.7, y1: 4.7, top: 1.55, name: 'crates' },
      { x0: -4.1, x1: -3.1, y0: 3.6, y1: 4.6, top: 0.75, name: 'flour' },
      { x0: -4.8, x1: -2.6, y0: 1.3, y1: 2.7, top: 0.95, name: 'worktable' },
      { x0: 4.6, x1: 6.8, y0: 3.6, y1: 5.3, top: 1.9, name: 'cooling rack' },
      { x0: 6.45, x1: 7, y0: -0.6, y1: 3.2, top: 2.3, name: 'shelves' },
    ];
    // Loose floorboards: they creak underfoot.
    this.creaks = [{ x0: -3.2, x1: 1.3, y0: 0.0, y1: 1.2 }, { x0: -3.0, x1: -1.4, y0: 2.9, y1: 4.1 }, { x0: 2.9, x1: 4.6, y0: 0.4, y1: 2.6 }];
    // The shop's two front windows, from its outside (the model's own glass): the room's windows
    // match them (same size, height and spacing), so through either one, the shop and the square
    // line up as one rigid move apart (see the portals below).
    const h = L.houses.find((b) => b.marquee === 'cake-bakery') ?? lot;
    this.house = h;
    const glass = buildMarquee('cake-bakery', h.id).glow.filter((gg) => gg.attributes.aWin).map((gg) => { gg.computeBoundingBox(); return gg; });
    const fx = Math.max(...glass.map((gg) => gg.boundingBox.max.x));
    const front = glass.filter((gg) => gg.boundingBox.max.x > fx - 0.05 && gg.boundingBox.min.y < 2);
    const b0 = front[0].boundingBox;
    this.win = { fx, y0: b0.min.y, top: b0.max.y, w: b0.max.z - b0.min.z, zs: front.map((gg) => (gg.boundingBox.min.z + gg.boundingBox.max.z) / 2), geos: front };
    this.pieAt = { x: -6.0, y: 4.55, z: 2.7 };
    this.spot = { x: 1.9, y: 2.3, face: -2.3 };   // where the baker dozes (by the oven, facing the pie corner)
    this.group = this.build();
    this.group.position.copy(V(this.cx, this.cy, this.Z)); this.group.visible = false;
    scene.add(this.group);
    // Its lights (borrowed from the street-lamp pool while he's inside, so no new lights: the
    // hanging lamp (the shadow-casting one), the oven's glow and a fill over the shop floor.
    this.lights = [
      { pos: V(this.cx + 0.5, this.cy - 1, this.Z + 3.75), color: '#ffd9a8', intensity: 40, distance: 18, decay: 1.5 },
      { pos: V(this.cx + 0.7, this.cy + 3.2, this.Z + 1.0), color: '#ff8a3a', intensity: 9, distance: 9, decay: 1.8 },
      { pos: V(this.cx - 1, this.cy - 3.8, this.Z + 3.2), color: '#ffe2c4', intensity: 18, distance: 14, decay: 1.3 },
      { pos: V(this.cx - 4.6, this.cy + 2.6, this.Z + 3.9), color: '#ffd9b0', intensity: 18, distance: 12, decay: 1.3 },
    ];
    // The baker.
    const node = new THREE.Group(); node.scale.setScalar(1.35);
    this.baker = new Townsperson(CHARACTERS.baker).compact(); node.add(this.baker.root); this.group.add(node);
    this.baker.walkSpeed *= 1.35; this.baker.runSpeed *= 1.35;
    this.bakerNode = node;
    node.position.set(this.spot.x, 0, -this.spot.y); node.rotation.y = this.spot.face + Math.PI / 2; this.baker.replay('doze');
    this.zzz = billboard(glyphTex('z', '#cfe3ff'), 0.45); this.group.add(this.zzz);
    this.bang = billboard(glyphTex('!', '#ff5a4a'), 0.8); this.group.add(this.bang);
    this.creakTag = billboard(glyphTex('~', '#ffe7b0'), 0.6); this.group.add(this.creakTag);
    // The pie: on the dresser, on Chuck's head, or dropped on the floor.
    this.pieGeo = pieGeometry();
    this.pieShelf = new THREE.Mesh(this.pieGeo, LOOT_MAT); this.pieShelf.position.set(this.pieAt.x, this.pieAt.z, -this.pieAt.y); this.group.add(this.pieShelf);
    this.pieFloor = new THREE.Mesh(this.pieGeo, LOOT_MAT); this.pieFloor.visible = false; this.group.add(this.pieFloor);
    this.pieHead = new THREE.Mesh(pieGeometry(0.75), LOOT_MAT); this.pieHead.visible = false;
    this.pieHead.position.set(0, 0.52, 0.02); ctx.player.rig.head.add(this.pieHead);
    this.pieGlow = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.8 }));
    this.pieGlow.position.set(this.pieAt.x, this.pieAt.z + 0.05, -this.pieAt.y); this.group.add(this.pieGlow);
    this.room = { surfaces: (x, y) => this.surfaces(x, y), blocks: (x, y, z) => this.blocks(x, y, z), cam: [4.4, 0.42] };
  }

  // ---------- the set ----------
  build() {
    const g = new THREE.Group(), body = [], glow = [];
    const box = (x0, x1, y0, y1, z0, z1, c, list = body) => { const b = new THREE.BoxGeometry(x1 - x0, z1 - z0, y1 - y0); b.translate((x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2); list.push(tint(b, c)); };
    const cyl = (x, y, z0, h, r0, r1, c, seg = 18, list = body) => { const b = new THREE.CylinderGeometry(r1, r0, h, seg); b.translate(x, z0 + h / 2, -y); list.push(tint(b, c)); };
    const ball = (x, y, z, r, c, sx = 1, sy = 1, sz = 1, list = body) => { const b = new THREE.SphereGeometry(r, 14, 10); b.scale(sx, sy, sz); b.translate(x, z, -y); list.push(tint(b, c)); };
    const BULB = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
    // Floor, walls, ceiling.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: floorTex(W, D, this.creaks), roughness: 0.8 }));
    floor.receiveShadow = true; g.add(floor);
    const wt = wallTex(); wt.wrapS = wt.wrapT = THREE.RepeatWrapping;
    const wall = (len, x, y, rot) => {
      const t = wt.clone(); t.needsUpdate = true; t.repeat.set(len / 2.2, H / 2.2);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, H), new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }));
      m.position.set(x, H / 2, -y); m.rotation.y = rot; m.receiveShadow = true; g.add(m);
    };
    wall(W, 0, D / 2, 0); wall(W, 0, -D / 2, Math.PI); wall(D, -W / 2, 0, Math.PI / 2); wall(D, W / 2, 0, -Math.PI / 2);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#fff3e6', roughness: 1 }));
    ceil.position.y = H; g.add(ceil);
    for (let x = -6; x <= 6; x += 3) box(x - 0.15, x + 0.15, -D / 2, D / 2, H - 0.3, H, '#7a4b2a');   // beams
    // Wainscot and skirting all round.
    const wains = '#c98a5a';
    box(-W / 2, W / 2, D / 2 - 0.06, D / 2, 0, 1.0, wains); box(-W / 2, W / 2, -D / 2, -D / 2 + 0.06, 0, 1.0, wains);
    box(-W / 2, -W / 2 + 0.06, -D / 2, D / 2, 0, 1.0, wains); box(W / 2 - 0.06, W / 2, -D / 2, D / 2, 0, 1.0, wains);
    for (const [a, b, c2, d2] of [[-W / 2, W / 2, D / 2 - 0.1, D / 2 - 0.04], [-W / 2, W / 2, -D / 2 + 0.04, -D / 2 + 0.1], [-W / 2 + 0.04, -W / 2 + 0.1, -D / 2, D / 2], [W / 2 - 0.1, W / 2 - 0.04, -D / 2, D / 2]]) box(a, b, c2, d2, 0.98, 1.06, '#fff3e6');
    // The front: the door (a wreath on it) and two frosty windows onto the snowy square.
    box(-0.8, 0.8, -D / 2, -D / 2 + 0.08, 0, 2.4, '#7a2d2a');
    box(-0.95, 0.95, -D / 2, -D / 2 + 0.12, 2.4, 2.55, '#fff3e6'); box(-0.95, -0.8, -D / 2, -D / 2 + 0.12, 0, 2.4, '#fff3e6'); box(0.8, 0.95, -D / 2, -D / 2 + 0.12, 0, 2.4, '#fff3e6');
    { const wr = new THREE.TorusGeometry(0.32, 0.11, 8, 20); wr.translate(0, 1.75, D / 2 - 0.15); body.push(tint(wr, '#2f7d46')); ball(0, -D / 2 + 0.17, 1.45, 0.08, '#d62828', 1.4, 1, 0.6); }
    ball(0.55, -D / 2 + 0.14, 1.1, 0.06, '#d8b04a');
    // The two windows, arched, in the shapes and places of the shop's outside ones (looking out,
    // the outside's right is the room's west). Their panes show the square (see portals).
    const Wn = this.win, rr = Wn.w / 2, yArc = Wn.top - rr;
    const paneShape = new THREE.Shape();
    paneShape.moveTo(-rr, Wn.y0); paneShape.lineTo(rr, Wn.y0); paneShape.lineTo(rr, yArc); paneShape.absarc(0, yArc, rr, 0, Math.PI, false); paneShape.lineTo(-rr, Wn.y0);
    const paneGeo = new THREE.ShapeGeometry(paneShape, 16);
    this.inPanes = [];
    for (const z of Wn.zs) {
      const x = -z, fz = -D / 2;
      const p = new THREE.Mesh(paneGeo, new THREE.MeshBasicMaterial({ map: windowTex(), side: THREE.DoubleSide }));
      p.position.set(x, 0, -(fz + 0.05)); p.rotation.y = Math.PI; g.add(p); this.inPanes.push(p);
      box(x - rr - 0.12, x + rr + 0.12, fz, fz + 0.18, Wn.y0 - 0.1, Wn.y0, '#fff3e6');                   // sill
      box(x - rr - 0.12, x - rr, fz, fz + 0.14, Wn.y0, yArc, '#fff3e6'); box(x + rr, x + rr + 0.12, fz, fz + 0.14, Wn.y0, yArc, '#fff3e6');
      { const arch = new THREE.TorusGeometry(rr + 0.06, 0.07, 6, 18, Math.PI); arch.translate(x, yArc, -(fz + 0.07)); body.push(tint(arch, '#fff3e6')); }
      box(x - 0.03, x + 0.03, fz, fz + 0.09, Wn.y0, yArc, '#fff3e6'); box(x - rr, x + rr, fz, fz + 0.09, yArc - 0.03, yArc + 0.03, '#fff3e6');   // glazing bars
      // a scalloped pink valance
      for (let k = 0; k < 6; k++) ball(x - rr + 0.1 + k * (rr * 2 - 0.2) / 5, fz + 0.2, Wn.top + 0.25, 0.2, '#ec6f8e', 1, 0.7, 0.5);
    }
    // Signs.
    const sign = (text, x, y, z, rot, w = 2.6) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), new THREE.MeshBasicMaterial({ map: signTex(text) })); m.position.set(x, z, -y); m.rotation.y = rot; g.add(m); };
    sign('BAKED WITH LOVE', 0, D / 2 - 0.05, 3.55, Math.PI, 3.2);
    sign('PLEASE DO NOT EAT THE DISPLAY', -6.95, -0.2, 3.3, Math.PI / 2, 3.4);
    // Counter: panelled, pink inlays, a marble top, a till, a bell, cake stands, a jar of candy canes.
    const C = this.cols[0];
    box(C.x0, C.x1, C.y0, C.y1, 0, 1.06, '#8a5a3a'); box(C.x0 - 0.05, C.x1 + 0.05, C.y0 - 0.05, C.y1 + 0.05, 1.06, 1.16, '#f7efe4');
    for (let x = C.x0 + 0.5; x < C.x1 - 0.3; x += 1.1) box(x - 0.4, x + 0.4, C.y0 - 0.03, C.y0, 0.2, 0.86, '#f0a6bf');
    box(-4.9, -4.2, -1.7, -1.2, 1.16, 1.5, '#d8b04a'); box(-4.85, -4.25, -1.75, -1.6, 1.4, 1.62, '#2d2d2d');   // the till
    ball(-3.4, -1.5, 1.2, 0.12, '#d8b04a', 1, 0.6, 1);
    for (const [x, c1, c2] of [[-2.4, '#f4a7c0', '#fff6ea'], [-1.2, '#7a4b2a', '#f4a7c0']]) {
      cyl(x, -1.45, 1.16, 0.25, 0.05, 0.05, '#e8e8ee'); cyl(x, -1.45, 1.4, 0.04, 0.32, 0.32, '#e8e8ee');
      cyl(x, -1.45, 1.44, 0.22, 0.26, 0.26, c1, 20); cyl(x, -1.45, 1.66, 0.16, 0.18, 0.18, c2, 20); ball(x, -1.45, 1.86, 0.06, '#d62828');
    }
    { const jar = new THREE.CylinderGeometry(0.15, 0.15, 0.32, 14, 1, true); jar.translate(0.1, 1.32, 1.45); body.push(tint(jar, '#cfe8ef')); for (let k = 0; k < 5; k++) cyl(0.03 + (k % 3) * 0.06, -1.45 + (k % 2) * 0.05, 1.2, 0.5, 0.025, 0.025, k % 2 ? '#d62828' : '#fff6ea', 6); }
    // The display case: cakes behind glass.
    const K = this.cols[1];
    box(K.x0, K.x1, K.y0, K.y1, 0, 0.62, '#8a5a3a'); box(K.x0, K.x1, K.y0, K.y1, 1.28, 1.32, '#d8b04a');
    for (let k = 0; k < 3; k++) {
      const x = K.x0 + 0.65 + k * 1.25, c = [['#f4a7c0', '#fff6ea'], ['#9fe0c0', '#fff6ea'], ['#7a4b2a', '#f2c14e']][k];
      cyl(x, -1.45, 0.62, 0.2, 0.34, 0.34, c[0], 20); cyl(x, -1.45, 0.82, 0.16, 0.24, 0.24, c[1], 20); ball(x, -1.45, 1.02, 0.07, '#d62828');
      for (let j = 0; j < 8; j++) ball(x + Math.cos((j / 8) * TAU) * 0.34, -1.45 + Math.sin((j / 8) * TAU) * 0.34, 0.66, 0.05, '#fff6ea');
    }
    const glass = new THREE.Mesh(new THREE.BoxGeometry(K.x1 - K.x0 - 0.04, 0.66, K.y1 - K.y0 - 0.04), new THREE.MeshStandardMaterial({ color: '#dff2ff', transparent: true, opacity: 0.18, roughness: 0.05, depthWrite: false }));
    glass.position.set((K.x0 + K.x1) / 2, 0.95, -(K.y0 + K.y1) / 2); g.add(glass);
    // Customer corner: a little round table with a striped cloth and two chairs, a bread rack.
    cyl(-4.5, -3.6, 0, 0.75, 0.08, 0.08, '#5b3d27'); cyl(-4.5, -3.6, 0.72, 0.08, 0.6, 0.62, '#ec6f8e', 20); cyl(-4.5, -3.6, 0.8, 0.12, 0.12, 0.1, '#fff6ea');
    for (const [x, y] of [[-5.5, -3.6], [-3.5, -3.6]]) { cyl(x, y, 0, 0.45, 0.25, 0.25, '#7a4b2a', 12); box(x - 0.05 + (x < -4.5 ? -0.2 : 0.2), x + 0.05 + (x < -4.5 ? -0.2 : 0.2), y - 0.25, y + 0.25, 0.45, 1.0, '#7a4b2a'); }
    const R = this.cols[2];
    box(R.x0, R.x1, R.y0, R.y1, 0, 0.05, '#7a4b2a'); for (const z of [0.6, 1.25, 1.9]) box(R.x0, R.x1, R.y0, R.y1, z, z + 0.05, '#7a4b2a');
    box(R.x0, R.x1, R.y0, R.y0 + 0.06, 0, 2.2, '#7a4b2a'); box(R.x0, R.x1, R.y1 - 0.06, R.y1, 0, 2.2, '#7a4b2a');
    for (const z of [0.65, 1.3, 1.95]) for (let y = R.y0 + 0.35; y < R.y1 - 0.2; y += 0.45) ball(-6.72, y, z + 0.12, 0.17, ['#c8873e', '#b06a2c', '#d9a25a'][Math.floor((y * 7 + z * 3) % 3)], 1.0, 0.7, 1.4);
    // The oven: a brick dome with a glowing mouth and a stovepipe.
    const O = this.cols[4], ox = (O.x0 + O.x1) / 2, oy = (O.y0 + O.y1) / 2;
    box(O.x0, O.x1, O.y0, O.y1, 0, 1.0, '#a4553a');
    { const d = new THREE.SphereGeometry(1.9, 20, 10, 0, TAU, 0, Math.PI / 2); d.scale(1, 0.85, 0.85); d.translate(ox, 1.0, -oy); body.push(tint(d, '#b5633f')); }
    for (let k = 0; k < 9; k++) { const a = Math.PI * (k / 8); box(ox + Math.cos(a) * 0.62 - 0.08, ox + Math.cos(a) * 0.62 + 0.08, O.y0 - 0.06, O.y0 + 0.02, 0.45 + Math.sin(a) * 0.62 - 0.08, 0.45 + Math.sin(a) * 0.62 + 0.08, '#d8a07a'); }
    { const mouth = new THREE.CircleGeometry(0.58, 20, 0, Math.PI); mouth.translate(ox, 0.45, -O.y0 + 0.03); glow.push(tint(mouth, '#ff9a3a')); const base = new THREE.PlaneGeometry(1.16, 0.12); base.translate(ox, 0.39, -O.y0 + 0.03); glow.push(tint(base, '#ff9a3a')); }
    this.fire = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffd166' }));
    this.fire.scale.set(1.2, 0.6, 0.5); this.fire.position.set(ox, 0.6, -(O.y0 - 0.05) - 0.25); g.add(this.fire);
    cyl(ox + 0.6, oy + 0.3, 2.5, H - 2.5, 0.18, 0.18, '#3a3a40', 12);
    box(O.x0 - 0.1, O.x1 + 0.1, O.y0 - 0.25, O.y0, 1.0, 1.06, '#7a4b2a');   // a ledge for the peel and tins
    cyl(ox - 1.2, O.y0 - 0.12, 1.06, 0.06, 0.22, 0.22, '#c9ccd4');
    // The dresser (the pie safe): duck-egg blue, two glazed doors full of jars, a cornice on top.
    const F = this.cols[5];
    box(F.x0, F.x1, F.y0, F.y1, 0, 2.6, '#8cc7d6'); box(F.x0 - 0.05, F.x1 + 0.08, F.y0 - 0.08, F.y1, 2.6, 2.7, '#6aa9bd');
    for (const x of [F.x0 + 0.5, F.x1 - 0.5]) { box(x - 0.42, x + 0.42, F.y0 - 0.03, F.y0, 0.15, 1.2, '#a8d8e4'); box(x - 0.42, x + 0.42, F.y0 - 0.03, F.y0, 1.35, 2.45, '#d6eef4'); ball(x + (x < -6 ? 0.32 : -0.32), F.y0 - 0.05, 0.9, 0.05, '#ec6f8e'); }
    for (let k = 0; k < 6; k++) cyl(F.x0 + 0.3 + (k % 3) * 0.55, F.y0 + 0.25, 1.45 + Math.floor(k / 3) * 0.5, 0.35, 0.12, 0.12, ['#f2c14e', '#d62828', '#8a5a9e'][k % 3], 10);
    // The steps up to it: crates, then flour sacks (and flour spilt on the floor).
    const Cr = this.cols[6];
    box(Cr.x0, Cr.x1, Cr.y0, Cr.y1, 0, 0.76, '#b98a55'); box(Cr.x0 + 0.03, Cr.x1 - 0.03, Cr.y0 + 0.03, Cr.y1 - 0.03, 0.78, 1.55, '#c99a62');
    for (const z of [0.25, 0.5, 1.05, 1.3]) box(Cr.x0 - 0.01, Cr.x1 + 0.01, Cr.y0 - 0.02, Cr.y0, z, z + 0.08, '#8a5a3a');
    const Fl = this.cols[7];
    ball(-3.85, 3.85, 0.38, 0.45, '#f1e6d0', 1, 0.85, 1); ball(-3.35, 4.3, 0.38, 0.45, '#ebdfc6', 1, 0.85, 1); ball(-3.6, 4.1, 0.62, 0.36, '#f1e6d0', 1.2, 0.5, 1.1);
    void Fl;
    { const sp = new THREE.CircleGeometry(0.8, 18); sp.rotateX(-Math.PI / 2); sp.scale(1, 1, 0.6); sp.translate(-2.7, 0.01, -3.5); body.push(tint(sp, '#fbf8f2')); }
    // The worktable: a butcher's block with a dough ball, a rolling pin, cutters and a bowl.
    const T = this.cols[8];
    box(T.x0, T.x1, T.y0, T.y1, 0.82, 0.95, '#d9b48a');
    for (const [x, y] of [[T.x0 + 0.1, T.y0 + 0.1], [T.x1 - 0.1, T.y0 + 0.1], [T.x0 + 0.1, T.y1 - 0.1], [T.x1 - 0.1, T.y1 - 0.1]]) box(x - 0.07, x + 0.07, y - 0.07, y + 0.07, 0, 0.82, '#8a5a3a');
    ball(-4.1, 2.0, 1.02, 0.22, '#f3dfb6', 1, 0.6, 1);
    { const pin = new THREE.CylinderGeometry(0.06, 0.06, 0.6, 10); pin.rotateZ(Math.PI / 2); pin.rotateY(0.4); pin.translate(-3.3, 1.02, -1.75); body.push(tint(pin, '#e0b783')); }
    cyl(-3.1, 2.35, 0.95, 0.18, 0.22, 0.3, '#3fa7a0', 16);
    // Cooling rack of pies, and shelves of loaves.
    const Q = this.cols[9];
    for (const [x, y] of [[Q.x0 + 0.05, Q.y0 + 0.05], [Q.x1 - 0.05, Q.y0 + 0.05], [Q.x0 + 0.05, Q.y1 - 0.05], [Q.x1 - 0.05, Q.y1 - 0.05]]) box(x - 0.03, x + 0.03, y - 0.03, y + 0.03, 0, 1.9, '#9aa0aa');
    const pies = [];
    for (const z of [0.5, 1.15, 1.85]) {
      box(Q.x0, Q.x1, Q.y0, Q.y1, z - 0.03, z, '#9aa0aa');
      for (const x of [Q.x0 + 0.55, Q.x1 - 0.55]) { const p = pieGeometry(0.7); p.translate(x, z, -(Q.y0 + Q.y1) / 2); pies.push(p); }
    }
    body.push(...pies.map((p) => { const t = p.clone(); return t; }));
    const S = this.cols[10];
    box(S.x0, S.x1, S.y0, S.y1, 0, 0.05, '#7a4b2a');
    for (const z of [0.7, 1.5, 2.25]) { box(S.x0, S.x1, S.y0, S.y1, z, z + 0.05, '#7a4b2a'); for (let y = S.y0 + 0.3; y < S.y1 - 0.2; y += 0.5) ball(6.72, y, z + 0.14, 0.18, z > 2 ? '#e8c27a' : '#b06a2c', 1, 0.75, z > 1 ? 1.5 : 1); }
    // Copper pans hanging over the worktable; a cuckoo clock; garland with bulbs round the room.
    for (let k = 0; k < 4; k++) { const x = -4.6 + k * 0.6; cyl(x, 2.0, 3.4, 0.9, 0.01, 0.01, '#3a3a3a', 4); cyl(x, 2.0, 3.15 - (k % 2) * 0.2, 0.22, 0.2 - k * 0.02, 0.26 - k * 0.02, '#c8743a', 14); }
    box(3.6, 4.4, D / 2 - 0.25, D / 2 - 0.05, 2.7, 3.6, '#7a4b2a'); { const r2 = new THREE.ConeGeometry(0.62, 0.4, 4); r2.rotateY(Math.PI / 4); r2.translate(4.0, 3.8, -(D / 2 - 0.15)); body.push(tint(r2, '#5b2c1d')); }
    { const face = new THREE.CircleGeometry(0.28, 20); face.rotateY(Math.PI); face.translate(4.0, 3.2, -(D / 2 - 0.26)); body.push(tint(face, '#fff6ea')); }
    for (const [x0, y0, x1, y1] of [[-W / 2 + 0.1, D / 2 - 0.1, W / 2 - 0.1, D / 2 - 0.1], [-W / 2 + 0.1, -D / 2 + 0.1, W / 2 - 0.1, -D / 2 + 0.1], [-W / 2 + 0.1, -D / 2 + 0.1, -W / 2 + 0.1, D / 2 - 0.1], [W / 2 - 0.1, -D / 2 + 0.1, W / 2 - 0.1, D / 2 - 0.1]]) {
      const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / 0.9);
      for (let k = 0; k <= n; k++) {
        const u = k / n, x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u, sag = Math.abs(Math.sin(u * n * Math.PI)) * 0.25;
        ball(x, y, H - 0.35 - sag, 0.12, '#2f7d46', 1.4, 0.8, 1.4);
        if (k % 2) ball(x, y, H - 0.5 - sag, 0.06, BULB[k % 6], 1, 1.3, 1, glow);
      }
    }
    const bm = new THREE.Mesh(geo(body), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
    bm.castShadow = bm.receiveShadow = true;
    g.add(bm, new THREE.Mesh(geo(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
    // The hanging lamp over the counter.
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.35, 16, 1, true), new THREE.MeshStandardMaterial({ color: '#ec6f8e', side: THREE.DoubleSide }));
    shade.position.set(0.5, 3.95, 1); g.add(shade);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshBasicMaterial({ color: '#fff1c2' })); bulb.position.set(0.5, 3.8, 1); g.add(bulb);
    return g;
  }

  // ---------- the windows: portals between the shop and the square ----------
  // The room is built up in the sky and is bigger than the shop looks from outside, but its two
  // front windows match the outside ones exactly. So one rigid move (M) takes the square side of
  // the shop's front to the room's front wall: a camera moved by M sees through the outside
  // windows into the room, and moved back (M⁻¹), out of the room's windows onto the square.
  // Each is rendered into a target the panes show, only while it can be seen.
  setupPortals() {
    const { portal, scene } = this.ctx;
    if (!portal || this.pt) return;
    const h = this.house, Wn = this.win;
    const place = new THREE.Matrix4().compose(V(h.x, h.y, h.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h.facing), new THREE.Vector3(1, 1, 1));
    const extRef = place.clone().multiply(new THREE.Matrix4().makeTranslation(Wn.fx, 0, 0));
    const intRef = new THREE.Matrix4().compose(V(this.cx, this.cy - D / 2 + 0.05, this.Z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2), new THREE.Vector3(1, 1, 1));
    const M = intRef.clone().multiply(extRef.clone().invert());
    const inRT = portal.target(4, 4), outRT = portal.target(4, 4);
    // Outside: the shop's own glass shapes, a hair in front of the glass.
    const ext = new THREE.Group(); ext.visible = false;
    const inMat = portal.material(inRT, [1, 0.96, 0.9]);
    for (const gg of Wn.geos) {
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', gg.attributes.position.clone()); if (gg.index) pg.setIndex(gg.index.clone());
      pg.applyMatrix4(new THREE.Matrix4().makeTranslation(0.03, 0, 0)).applyMatrix4(place);
      const m = new THREE.Mesh(pg, inMat); m.frustumCulled = false; ext.add(m);
    }
    ext.visible = true; scene.add(ext);
    { const sph = new THREE.Sphere(); new THREE.Box3().setFromObject(ext).getBoundingSphere(sph); this.extSphere = sph; }
    // Inside: the room's panes show the square.
    const outMat = portal.material(outRT, [0.93, 0.96, 1.0]);
    for (const p of this.inPanes) p.material = outMat;
    // The room seen from outside: drawn on its own layer, with its own lights (the lamp pool's
    // lights are out on the street then).
    const LAYER = 5;
    this.group.traverse((o) => { if (!this.inPanes.includes(o) && o !== this.zzz && o !== this.bang && o !== this.creakTag) o.layers.enable(LAYER); });
    const lights = this.lights.map((l) => { const pl = new THREE.PointLight(l.color, l.intensity, l.distance, l.decay); pl.position.copy(l.pos); pl.layers.set(LAYER); scene.add(pl); return pl; });
    const amb = new THREE.AmbientLight('#ffe6cc', 0.5); amb.layers.set(LAYER); scene.add(amb);
    const vcam = new THREE.PerspectiveCamera(); vcam.matrixAutoUpdate = false;
    // Looking out, the camera starts inside the shop's shell: clip away everything this side of
    // its front (the backs of its own glass, frames and door), just past the window trim.
    const out = new THREE.Vector3(Math.cos(h.facing), 0, -Math.sin(h.facing)), at = new THREE.Vector3().setFromMatrixPosition(extRef).addScaledVector(out, 0.22);
    const clipOut = new THREE.Plane().setFromNormalAndCoplanarPoint(out, at);
    this.pt = { M, Minv: M.clone().invert(), inRT, outRT, ext, vcam, LAYER, lights: [...lights, amb], clipOut, size: new THREE.Vector2(), frame: 0, frustum: new THREE.Frustum(), pm: new THREE.Matrix4(), live: false };
  }
  // Each frame, before the scene is drawn.
  // (Any time, not only on its level: the shop is always there to look into.)
  beforeRender(renderer, camera, dt = 0) {
    if (!this.pt) { this.setupPortals(); if (!this.pt) return; }
    const pt = this.pt;
    const { player, scene, lite } = this.ctx, inside = player.indoors === this.room;
    pt.frame++;
    camera.updateMatrixWorld();
    let rt = null;
    if (inside) {
      pt.live = false;
      if (lite && pt.frame % 2) return;
      rt = pt.outRT; pt.vcam.matrix.multiplyMatrices(pt.Minv, camera.matrixWorld); pt.vcam.layers.set(0); pt.vcam.far = 1500;
    } else {
      pt.frustum.setFromProjectionMatrix(pt.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      pt.live = camera.position.distanceTo(this.extSphere.center) < 60 && pt.frustum.intersectsSphere(this.extSphere);
      if (!pt.live) return;
      if (!this.active) this.baker.update(dt);   // (on its level, the level's update does this)
      rt = pt.inRT; pt.vcam.matrix.multiplyMatrices(pt.M, camera.matrixWorld); pt.vcam.layers.set(pt.LAYER); pt.vcam.far = 40;
    }
    renderer.getDrawingBufferSize(pt.size);
    const k = lite ? 0.4 : 0.5, w = Math.max(16, Math.round(pt.size.x * k)), hh = Math.max(16, Math.round(pt.size.y * k));
    if (rt.width !== w || rt.height !== hh) rt.setSize(w, hh);
    pt.vcam.fov = camera.fov; pt.vcam.aspect = camera.aspect; pt.vcam.near = camera.near;
    if (renderer.coordinateSystem) pt.vcam.coordinateSystem = renderer.coordinateSystem;
    pt.vcam.updateProjectionMatrix();
    pt.vcam.updateMatrixWorld(true);
    if (inside) obliqueNear(pt.vcam, pt.clipOut);
    const showExt = pt.ext.visible, showRoom = this.group.visible;
    pt.ext.visible = false; this.group.visible = true;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt); renderer.render(scene, pt.vcam); renderer.setRenderTarget(prev);
    pt.ext.visible = showExt; this.group.visible = showRoom;
    return inside;   // (looking out at the town: that drew this frame's shadow maps, which the main view can reuse)
  }

  // ---------- the room's physics ----------
  local(x, y) { return [x - this.cx, y - this.cy]; }
  inCol(lx, ly, c, pad) { return lx > c.x0 - pad && lx < c.x1 + pad && ly > c.y0 - pad && ly < c.y1 + pad; }
  // Floor and furniture tops under (x, y); outside the walls, nothing (a wall). The doorway is open.
  surfaces(x, y) {
    const [lx, ly] = this.local(x, y), pad = 0.28;
    const inDoor = Math.abs(lx) < 0.75 && ly < -D / 2 + pad + 0.01 && ly > -D / 2 - 0.4;
    if (!inDoor && (Math.abs(lx) > W / 2 - pad || Math.abs(ly) > D / 2 - pad)) return [];
    for (const c of this.cols) if (this.inCol(lx, ly, c, pad)) return [this.Z + c.top];
    const b = this.bakerL;
    if (b && Math.hypot(lx - b.x, ly - b.y) < 0.75) return [this.Z + 2.0];
    return [this.Z];
  }
  blocks(x, y, z) {
    const [lx, ly] = this.local(x, y), lz = z - this.Z;
    if (Math.abs(lx) > W / 2 - 0.15 || Math.abs(ly) > D / 2 - 0.15 || lz > H - 0.2 || lz < 0.1) return true;
    for (const c of this.cols) if (lz < c.top && this.inCol(lx, ly, c, 0)) return true;
    return false;
  }
  freeFloor(lx, ly, r = 0.4) {
    if (Math.abs(lx) > W / 2 - r || Math.abs(ly) > D / 2 - r) return false;
    for (const c of this.cols) if (this.inCol(lx, ly, c, r)) return false;
    return true;
  }

  // ---------- the level ----------
  start() {
    const { player, heist, L } = this.ctx;
    this.noise = 0; this.state = 'doze'; this.stateT = 0; this.pie = 'shelf'; this.tip = {};
    this.setupPortals(); this.active = true;
    this.bakerL = { x: this.spot.x, y: this.spot.y, h: this.spot.face };
    this.baker.replay('doze');
    this.pieShelf.visible = this.pieGlow.visible = true; this.pieFloor.visible = false;
    // He wears the pie on his head; dropped or delivered, it's a pie too.
    player.cargoView = (n) => { this.pieHead.visible = n > 0; };
    heist.cargo = { geo: this.pieGeo, mat: LOOT_MAT };
    this.prevStumble = player.onStumble;
    player.onStumble = (pos, load, heading, speed) => {
      if (player.indoors) { if (load > 0) this.dropPie(pos, heading); }
      else { if (load > 0) this.ctx.game?.note('pieDrop'); this.prevStumble?.(pos, load, heading, speed); }
    };
    // Getaway sled: down Main Street, across the square. Start round the side of the bakery.
    heist.moveSled(-281, -3, Math.PI * 0.5);
    // Until he has the pie, the compass points him to the bakery's door.
    heist.guide = () => (this.pie !== 'carried' && !player.indoors ? { x: this.door.x, y: this.door.y, name: 'Bakery' } : null);
    const st = L.streetById.s16, p = st.pts.reduce((b, q) => (Math.abs(Math.hypot(q[0] - this.door.x, q[1] - this.door.y) - 22) < Math.abs(Math.hypot(b[0] - this.door.x, b[1] - this.door.y) - 22) ? q : b));
    player.spawn(p[0], p[1], (Math.atan2(this.door.y - p[1], this.door.x - p[0]) * 180) / Math.PI);
    this.safe0 = heist.safe;
    // A constable strolls the square tonight.
    const { folk } = this.ctx, cop = folk.agents.find((a) => a.officer && !a.active);
    if (cop) { folk.activate(cop, L.square.pos[0] + 18, L.square.pos[1] + 14, 0); folk.stroll(cop); }
  }
  stop() {
    const { player, heist } = this.ctx;
    if (player.indoors) this.leave(true);
    player.cargoView = null; this.pieHead.visible = false; heist.cargo = null; heist.guide = null;
    this.active = false;
    // Off the level: the baker back dozing at his spot, as you'd see him through the window.
    this.bakerL = { x: this.spot.x, y: this.spot.y, h: this.spot.face }; this.baker.replay('doze'); this.zzz.visible = this.bang.visible = false;
    this.bakerNode.position.set(this.spot.x, 0, -this.spot.y); this.bakerNode.rotation.y = this.spot.face + Math.PI / 2;
    if (this.prevStumble) player.onStumble = this.prevStumble;
    this.prevStumble = null;
    heist.moveSled();
  }

  progress() {
    const taken = this.pie !== 'shelf';
    return [{ label: 'Grand Pie', have: taken ? 1 : 0, need: 1 }];
  }
  meter() {
    if (!this.ctx.player.indoors && this.state === 'doze') return null;
    const n = clamp(this.noise, 0, 1), awake = this.state !== 'doze';
    return { label: awake ? 'The baker is AWAKE!' : n > 0.55 ? 'The baker is stirring…' : 'The baker is snoring', value: awake ? 1 : n, warn: awake || n > 0.55 };
  }

  prompt() {
    const P = this.ctx.player.pos;
    if (!this.ctx.player.indoors) return Math.hypot(P.x - this.door.x, P.y - this.door.y) < 2.6 && !this.ctx.player.load ? { text: 'sneak into the bakery', btn: 'Enter' } : null;
    const [lx, ly] = this.local(P.x, P.y), lz = P.z - this.Z;
    // He can reach up for it from anything close by and high enough (the crates beside the dresser), not only from on top.
    if (this.pie === 'shelf' && Math.hypot(lx - this.pieAt.x, ly - this.pieAt.y) < 1.8 && lz > this.pieAt.z - 1.4) return { text: 'take the Grand Pie', btn: 'Take' };
    if (ly < -D / 2 + 1.4 && Math.abs(lx) < 1.5) return { text: 'slip back out', btn: 'Leave' };
    return null;
  }
  interact() {
    const p = this.prompt(); if (!p) return false;
    if (p.btn === 'Enter') this.ctx.fade(() => this.enter());
    else if (p.btn === 'Take') this.takePie();
    else if (p.btn === 'Leave') this.ctx.fade(() => this.leave());
    return true;
  }

  enter() {
    const { player, folk, wind } = this.ctx;
    player.indoors = this.room; player.hidden = true;
    player.pos = { x: this.cx, y: this.cy - D / 2 + 2.4, z: this.Z };
    player.hv.x = player.hv.y = 0; player.vz = 0; player.onGround = true;
    player.heading = player.yaw = Math.PI / 2; player.pitch = Math.min(player.pitch, 0.3); player.snapCamera = true;
    for (const t of player.rig.tails) t.ready = false;
    this.group.visible = true;
    this.ctx.setIndoors(true);
    if (!this.tip.enter) { this.tip.enter = true; this.ctx.toast('Shh! The baker is dozing by the oven. The pie is on top of the dresser. Mind the loose floorboards.'); }
    void folk; void wind;
  }
  // Out the door onto the square (thrown out, if he was caught).
  leave(quiet = false) {
    const { player, folk } = this.ctx, f = this.door.face;
    player.indoors = null; player.hidden = false;
    player.spawn(this.door.x + Math.cos(f) * 0.6, this.door.y + Math.sin(f) * 0.6, (f * 180) / Math.PI);
    this.group.visible = false;
    this.ctx.setIndoors(false); this.ctx.indoorLights(null);
    if (quiet) return;
    // Awake and after him: the baker hollers for the constable from his doorstep.
    if (this.state !== 'doze' && player.load > 0) {
      const cop = folk.findCop({ x: this.door.x, y: this.door.y });
      if (cop) { folk.alert(cop, 'sacks'); this.ctx.toast('“Stop, thief! CONSTABLE!” The baker is hollering from his doorstep!'); }
      this.state = 'return'; this.stateT = 0;
    }
  }
  takePie() {
    const { player } = this.ctx;
    this.pie = 'carried'; this.pieShelf.visible = this.pieGlow.visible = false;
    player.addSack(); player.rig.react('smug');
    this.ctx.toast('The Grand Holiday Pie! Balanced on your head. Climb down gently: a hard landing will send it flying.');
  }
  dropPie(pos, heading) {
    const [lx0, ly0] = this.local(pos.x, pos.y);
    let lx = lx0 + Math.cos(heading) * 1.0, ly = ly0 + Math.sin(heading) * 1.0;
    for (let k = 0; k < 12 && !this.freeFloor(lx, ly, 0.5); k++) { lx *= 0.85; ly *= 0.85; }   // (slide it toward the middle of the room till it's clear)
    if (!this.freeFloor(lx, ly, 0.3)) { lx = 0; ly = -1.0 + 0.3; }
    this.pie = 'floor'; this.pieFloorL = { x: lx, y: ly }; this.ctx.game?.note('pieDrop');
    this.pieFloor.position.set(lx, 0.02, -ly); this.pieFloor.rotation.z = 0.15; this.pieFloor.visible = true;
    this.noise += 0.35;
    this.ctx.toast('SPLAT… no, phew: the pie landed right side up. Grab it!');
  }

  update(dt) {
    const { player, heist } = this.ctx, P = player.pos, inside = !!player.indoors;
    this.stateT += dt;
    // The pie: picked up off the floor; scattered outdoors (lying in the snow); delivered.
    if (this.pie === 'floor' && inside && !player.tumble) {
      const [lx, ly] = this.local(P.x, P.y);
      if (Math.hypot(lx - this.pieFloorL.x, ly - this.pieFloorL.y) < 1.0 && P.z - this.Z < 0.4) { this.pie = 'carried'; this.pieFloor.visible = false; player.addSack(); }
    }
    if (inside) this.room1(dt); else this.noise = Math.max(0, this.noise - dt * 0.05);
    // The baker carries on even while Chuck's outside (back to his spot, back to sleep).
    this.bakerAI(dt);
    // Ambience: the oven flickers, the lamp glows (only while he's inside).
    const fl = 0.85 + 0.15 * Math.sin(this.stateT * 9) * Math.sin(this.stateT * 4.7 + 1);
    this.lights[1].intensity = 9 * fl;
    this.ctx.indoorLights(inside ? this.lights : null);
    this.fire.scale.y = 0.6 * fl;
    void heist;
  }

  // Inside: footsteps, creaks and thumps make noise; the noise wakes the baker.
  room1(dt) {
    const { player } = this.ctx, P = player.pos, [lx, ly] = this.local(P.x, P.y), lz = P.z - this.Z;
    const hs = Math.hypot(player.hv.x, player.hv.y);
    this.walked = (this.walked ?? 0) + hs * dt;
    const onCreak = lz < 0.2 && this.creaks.some((r) => lx > r.x0 && lx < r.x1 && ly > r.y0 && ly < r.y1);
    if (this.walked > 0.9) {
      this.walked = 0;
      const run = hs > 9;
      let n = run ? 0.09 : 0;
      if (onCreak) { n += run ? 0.4 : 0.26; this.creak(lx, ly); }
      this.noise += n;
    }
    // Landings (from a jump): a thump, louder the harder.
    if (player.onGround && !this.wasGround) {
      this.noise += 0.07 + Math.min(0.45, Math.max(0, -(this.lastVz ?? 0) - 3) * 0.04) + (onCreak ? 0.25 : 0);
      if (onCreak) this.creak(lx, ly);
    }
    this.wasGround = player.onGround; this.lastVz = player.vz < 0 ? player.vz : this.lastVz * 0.5;
    this.noise = Math.max(0, this.noise - dt * 0.075);
    // Out the door (walked straight into it).
    if (ly < -D / 2 + 0.05 && Math.abs(lx) < 0.75 && !player.tumble) this.ctx.fade(() => this.leave());
    if (this.creakTag.visible) { this.creakTag.position.y += dt * 0.6; this.creakT -= dt; if (this.creakT < 0) this.creakTag.visible = false; this.face(this.creakTag); }
  }
  creak(lx, ly) {
    this.ctx.game?.note('creak');
    this.creakTag.visible = true; this.creakT = 0.8; this.creakTag.position.set(lx, 0.8, -ly);
    if (!this.tip.creak) { this.tip.creak = true; this.ctx.toast('Creeeak! A loose floorboard. The grey ones are noisy.'); }
  }
  face(m) { const c = this.ctx.camera.position, w = m.getWorldPosition(new THREE.Vector3()); m.lookAt(w.clone().add(new THREE.Vector3(c.x - w.x, 0, c.z - w.z))); }

  // The baker: dozing, stirring, then awake, after Chuck with a rolling-pin glare; back to sleep later.
  bakerAI(dt) {
    const { player } = this.ctx, b = this.bakerL, B = this.baker, P = player.pos, inside = !!player.indoors;
    const [px, py] = this.local(P.x, P.y), onFloor = P.z - this.Z < 0.4;
    const go = (tx, ty, speed) => {
      const dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy);
      if (d < 0.05) return d;
      const want = Math.atan2(dy, dx);
      for (const off of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6]) {
        const h = want + off, nx = b.x + Math.cos(h) * speed * dt, ny = b.y + Math.sin(h) * speed * dt;
        if (this.freeFloor(nx, ny, 0.45)) { b.x = nx; b.y = ny; b.h += wrap(h - b.h) * Math.min(1, dt * 8); return d; }
      }
      return d;
    };
    if (this.state === 'doze') {
      B.stir = clamp((this.noise - 0.35) / 0.65, 0, 1);
      if (B.action !== 'doze') B.play('doze');
      if (this.noise >= 1 && inside) {
        this.state = 'wake'; this.stateT = 0; B.stir = 0; B.replay('startle'); this.ctx.game?.note('woke');
        this.ctx.toast('“Eh?! WHO’S THERE?!” The baker is awake!');
      }
    } else if (this.state === 'wake') {
      b.h += wrap(Math.atan2(py - b.y, px - b.x) - b.h) * Math.min(1, dt * 4);
      if (this.stateT > 1.1) { this.state = 'chase'; this.stateT = 0; B.play('run'); }
    } else if (this.state === 'chase') {
      if (!inside) { this.state = 'return'; this.stateT = 0; }
      else if (!onFloor) {   // up out of reach: he stands below, shaking his fist
        b.h += wrap(Math.atan2(py - b.y, px - b.x) - b.h) * Math.min(1, dt * 5);
        if (B.action !== 'halt' || B.actionT > 2.4) B.replay('halt');
        if (Math.hypot(px - b.x, py - b.y) > 1.6) { go(px, py, B.walkSpeed); }
      } else {
        if (B.action !== 'run') B.play('run');
        const d = go(px, py, B.runSpeed * 0.95);
        if (d < 1.15 && !player.tumble) this.caught();
      }
    } else if (this.state === 'return') {
      if (B.action !== 'walk') B.play('walk');
      const d = go(this.spot.x, this.spot.y, B.walkSpeed);
      if (d < 0.15 && this.stateT > 3) { this.state = 'doze'; this.noise = 0.3; b.h = this.spot.face; B.replay('doze'); }
    }
    this.bakerNode.position.set(b.x, 0, -b.y); this.bakerNode.rotation.y = b.h + Math.PI / 2;
    if (inside || this.pt?.live) B.update(dt);
    // Zzz floating up while he sleeps; ! when he wakes.
    const head = 2.6;
    this.zzz.visible = inside && this.state === 'doze' && B.stir < 0.6;
    if (this.zzz.visible) { const u = (this.stateT * 0.5) % 1; this.zzz.position.set(b.x + 0.3 + u * 0.4, head + u * 0.8, -b.y); this.zzz.material.opacity = 1 - u; this.zzz.scale.setScalar(0.6 + u * 0.8); this.face(this.zzz); }
    this.bang.visible = inside && (this.state === 'wake' || this.state === 'chase');
    if (this.bang.visible) { this.bang.position.set(b.x, head + 0.3 + Math.abs(Math.sin(this.stateT * 6)) * 0.1, -b.y); this.face(this.bang); }
  }
  caught() {
    const { player } = this.ctx;
    // The pie goes back on the dresser; Chuck goes out on his ear.
    if (player.load > 0 || this.pie === 'floor') { player.clearSacks(); this.pie = 'shelf'; this.pieShelf.visible = this.pieGlow.visible = true; this.pieFloor.visible = false; }
    this.state = 'return'; this.stateT = 0;
    this.ctx.toast('The baker chased you out with a rolling pin! The pie is back on the dresser.');
    this.ctx.fade(() => { this.leave(true); player.stumble('caught'); });
  }
}

// =====================================================================================
// Snowman Shuffle: the presents under the giant tree, guarded by lantern-carrying constables.
// =====================================================================================
const BEAM_R = 15, BEAM_HALF = 0.42;
class Snowman {
  constructor(ctx) {
    this.ctx = ctx;
    const { L, scene } = ctx;
    this.sm = L.squareSnowman;
    [this.tx, this.ty] = L.landmarks.tree.pos;
    this.home = { x: this.sm.x, y: this.sm.y, face: this.sm.face };
    // Three presents, big ones, under the tree on the snowman's side.
    const a0 = Math.atan2(this.home.y - this.ty, this.home.x - this.tx);
    this.a0 = a0;
    const papers = [['#d62828', '#f2c14e'], ['#3c6fa8', '#fff6ea'], ['#2f7d46', '#d62828']];
    this.giftGeo = presentGeometry(0.7, 0.55, 0.7, '#8a5a9e', '#f2c14e');
    this.gifts = [-0.42, 0, 0.42].map((da, k) => {
      const a = a0 + da, x = this.tx + Math.cos(a) * 13.2, y = this.ty + Math.sin(a) * 13.2;
      const s = [[0.9, 0.7, 0.9], [1.1, 0.9, 0.8], [0.8, 0.8, 1.0]][k];
      const m = new THREE.Mesh(presentGeometry(s[0], s[1], s[2], papers[k][0], papers[k][1]), LOOT_MAT);
      m.position.copy(V(x, y, L.topSurface(x, y))); m.rotation.y = a + k; m.castShadow = true; m.visible = false; scene.add(m);
      return { x, y, mesh: m, taken: false };
    });
    // Lantern beams (a pool of light on the snow) and ?/! above each guard's head.
    this.fan = fanTex();
    this.qTex = glyphTex('?', '#ffd166'); this.xTex = glyphTex('!', '#ff5a4a');
    this.guards = [];
    // Markers: over the snowman to hide in, and over each present still to swipe.
    this.smMark = billboard(markTex('#5ec8ff'), 1.5); scene.add(this.smMark);
    { const bb = new THREE.Box3().setFromObject(this.sm.mesh); this.smTop = bb.max.y - this.sm.mesh.position.y; }
    for (const g of this.gifts) { g.mark = billboard(markTex('#ffd166'), 1.2); scene.add(g.mark); }
  }

  beamFor(a) {
    if (a.lantern) return a.lantern;
    const S = a.node.scale.x, sector = new THREE.CircleGeometry(BEAM_R / S, 28, -BEAM_HALF, BEAM_HALF * 2);
    sector.rotateX(-Math.PI / 2); sector.rotateY(-Math.PI / 2); sector.translate(0, 0.42 / S, 0);   // (just above the snow)
    const mat = new THREE.MeshBasicMaterial({ map: this.fan, color: '#ffd98a', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const fan = new THREE.Mesh(sector, mat); fan.renderOrder = 3;
    const m = a.person.m, R = m.headR, lamp = new THREE.Mesh(new THREE.SphereGeometry(R * 0.22, 10, 8), new THREE.MeshBasicMaterial({ color: '#fff1b8' }));
    lamp.position.set(0, R * 1.05, R * 0.98); a.person.head.add(lamp);
    const tag = billboard(this.qTex, 1.3); this.ctx.scene.add(tag);
    a.node.add(fan);
    return (a.lantern = { fan, mat, lamp, tag });
  }

  start() {
    const { L, player, heist, folk } = this.ctx;
    for (const g of this.gifts) { g.taken = false; g.mesh.visible = true; }
    heist.cargo = { geo: this.giftGeo, mat: LOOT_MAT };
    // The guards: two at posts either side of the presents, sweeping their lanterns; one walking a beat.
    const cops = folk.agents.filter((a) => a.officer).slice(0, 3);
    const posts = [
      { kind: 'post', ang: this.a0 - 0.95, r: 15.5, turn: 1.2, arc: 0.9, period: 7.5, phase: 0 },
      { kind: 'post', ang: this.a0 + 0.95, r: 15.5, turn: -1.2, arc: 0.9, period: 9.0, phase: 2.2 },
      { kind: 'beat', r: 21, dir: 1, start: this.a0 + Math.PI * 0.8 },
    ];
    this.guards = cops.map((a, k) => {
      const p = posts[k];
      if (p.kind === 'post') {
        const x = this.tx + Math.cos(p.ang) * p.r, y = this.ty + Math.sin(p.ang) * p.r;
        folk.activate(a, x, y, p.ang + p.turn);
        a.post = { kind: 'post', x, y, face: p.ang + p.turn, arc: p.arc, period: p.period, phase: p.phase };   // (looking out, turned toward the presents' approach)
      } else {
        const x = this.tx + Math.cos(p.start) * p.r, y = this.ty + Math.sin(p.start) * p.r;
        folk.activate(a, x, y, p.start + Math.PI / 2);
        a.post = { kind: 'beat', cx: this.tx, cy: this.ty, r: p.r, dir: p.dir };
      }
      a.task = { ...a.post, t: 0 }; a.person.play('idle');
      const lan = this.beamFor(a); lan.fan.visible = true; lan.lamp.visible = true;
      a.sus = 0; a.inspect = false; a.doubt = null;
      return a;
    });
    // The getaway sled waits on Bramble Bend; Chuck starts beside it.
    heist.moveSled(-323, -58, 0.4);
    player.spawn(-326, -52, (Math.atan2(this.home.y + 52, this.home.x + 326) * 180) / Math.PI);
    this.inside = false; this.tip = {}; this.t = 0; this.grace = 0; this.wasDown = false; this.sureSaid = false;
    this.placeSnowman(this.home.x, this.home.y, this.home.face);
    // The compass: to the snowman, then (inside it) to the nearest present still under the tree.
    heist.guide = () => {
      const left = this.gifts.filter((g) => !g.taken);
      if (!left.length) return null;
      if (!this.inside) return { x: this.sm.x, y: this.sm.y, name: 'Snowman' };
      const P = player.pos, g = left.reduce((b, q) => (Math.hypot(q.x - P.x, q.y - P.y) < Math.hypot(b.x - P.x, b.y - P.y) ? q : b));
      return { x: g.x, y: g.y, name: 'Present' };
    };
    void L;
  }
  stop() {
    const { player, heist, folk } = this.ctx;
    if (this.inside) this.hopOut(true);
    this.placeSnowman(this.home.x, this.home.y, this.home.face);
    this.sm.mesh.scale.set(1, 1, 1);
    for (const g of this.gifts) g.mesh.visible = g.mark.visible = false;
    this.smMark.visible = false; heist.guide = null;
    for (const a of this.guards) { if (a.lantern) { a.lantern.fan.visible = a.lantern.lamp.visible = a.lantern.tag.visible = false; } a.post = null; if (a.active) folk.deactivate(a); }
    this.guards = [];
    heist.cargo = null; heist.moveSled();
    void player;
  }
  placeSnowman(x, y, face) {
    const { L } = this.ctx, sm = this.sm, z = L.topSurface(x, y);
    sm.x = x; sm.y = y; sm.face = face;
    sm.mesh.position.copy(V(x, y, z)); sm.mesh.rotation.set(0, face, 0);
    Object.assign(sm.collider, { x, y, zMin: z - 1, zMax: z + 3.5 });
  }

  progress() { return [{ label: 'Presents swiped', have: this.gifts.filter((g) => g.taken).length, need: 3 }]; }
  meter() {
    const s = Math.max(0, ...this.guards.map((a) => (a.inspect ? 1 : a.sus ?? 0)));
    if (!this.inside && s <= 0) return null;
    return { label: this.guards.some((a) => a.inspect) ? 'A guard is coming to look!' : this.inside ? (s > 0.05 ? 'Suspicion' : 'Disguised as a snowman') : 'Suspicion', value: s, warn: s > 0.5 };
  }

  nearGift(r = 2.0) {
    const P = this.ctx.player.pos;
    return this.gifts.find((g) => !g.taken && Math.hypot(g.x - P.x, g.y - P.y) < r);
  }
  prompt() {
    const { player } = this.ctx, P = player.pos;
    if (player.tumble) return null;
    if (this.nearGift()) return { text: this.inside ? 'stuff a present inside the snowman' : 'grab a present', btn: 'Grab' };
    if (this.inside) return { text: 'hop out of the snowman', btn: 'Hop out' };
    if (Math.hypot(this.sm.x - P.x, this.sm.y - P.y) < 2.4) return { text: 'hide inside the snowman', btn: 'Hide' };
    return null;
  }
  interact() {
    const p = this.prompt(); if (!p) return false;
    if (p.btn === 'Grab') this.grab(this.nearGift());
    else if (p.btn === 'Hop out') this.hopOut();
    else if (p.btn === 'Hide') this.hopIn();
    return true;
  }
  grab(g) {
    const { player } = this.ctx;
    g.taken = true; g.mesh.visible = false; player.addSack();
    if (this.inside) this.ctx.game?.note('stuffed');
    if (this.inside) this.ctx.puffs.burst(this.sm.x, -this.sm.y, player.pos.z + 0.6, 10, 0.3);
    const left = this.gifts.filter((x) => !x.taken).length;
    this.ctx.toast(left ? `Got one! ${left} to go.` : 'All three! Now get them to the sled on Bramble Bend.');
    if (this.inside && !this.tip.fat) { this.tip.fat = true; this.ctx.toast('The snowman is looking a little… lumpy. And heavier: it shuffles slower now.'); }
  }
  hopIn() {
    const { player, puffs } = this.ctx;
    this.inside = true;
    player.pos.x = this.sm.x; player.pos.y = this.sm.y; player.hv.x = player.hv.y = 0;
    player.heading = this.sm.face;
    player.hidden = 'snowman'; player.disguise = { speed: 2.4 };
    player.model.visible = false; player.rig.clothGroup.visible = false;
    this.sm.collider.zMax = -100;
    puffs.burst(this.sm.x, -this.sm.y, player.pos.z + 1.2, 25, 0.5);
    this.ctx.sound?.poof();
    // Climbing in where a guard can see: suspicious.
    for (const a of this.guards) if (this.inBeam(a)) a.sus = Math.max(a.sus, 0.7);
    if (!this.tip.in) { this.tip.in = true; this.ctx.toast('You’re a snowman! Shuffle only when no lantern light is on you. Snowmen don’t walk… do they?'); }
  }
  hopOut(quiet = false) {
    const { player, puffs } = this.ctx, P = player.pos;
    this.inside = false;
    player.hidden = false; player.disguise = null;
    player.model.visible = true; player.rig.clothGroup.visible = true;
    // The snowman stays where it is; Chuck pops out beside it.
    this.placeSnowman(P.x, P.y, player.heading);
    for (const off of [Math.PI / 2, -Math.PI / 2, Math.PI, 0]) {
      const x = P.x + Math.cos(player.heading + off) * 1.4, y = P.y + Math.sin(player.heading + off) * 1.4;
      if (player.groundAt(x, y, P.z) !== null) { P.x = x; P.y = y; break; }
    }
    if (!quiet) { puffs.burst(this.sm.x, -this.sm.y, P.z + 1.2, 30, 0.6); this.ctx.sound?.poof(); }
  }

  // Is Chuck (the snowman) in this guard's lantern light?
  inBeam(a) {
    const P = this.ctx.player.pos, dx = P.x - a.x, dy = P.y - a.y, d = Math.hypot(dx, dy);
    if (!a.active || a.stun > 0 || d > BEAM_R) return false;
    if (Math.abs(wrap(Math.atan2(dy, dx) - a.heading)) > BEAM_HALF + 0.5 / Math.max(1, d)) return false;
    return this.ctx.folk.clear(a.x, a.y, a.z + 1.6, P.x, P.y, P.z + 1.2);
  }

  update(dt) {
    const { player, folk, camera } = this.ctx, P = player.pos;
    this.t += dt;
    const hs = Math.hypot(player.hv.x, player.hv.y), moving = hs > 0.35;
    // The disguise: the snowman goes where he goes, with a little hop and wobble; fatter with presents.
    if (this.inside) {
      if (player.tumble) this.hopOut();
      else {
        player.disguise.speed = 2.4 - 0.35 * player.load;
        this.hop = (this.hop ?? 0) + hs * dt * 2.6;
        const z = this.ctx.L.topSurface(P.x, P.y), b = moving ? Math.abs(Math.sin(this.hop)) * 0.14 : 0;
        this.sm.x = P.x; this.sm.y = P.y; this.sm.face = player.heading;
        this.sm.mesh.position.copy(V(P.x, P.y, z + b)); this.sm.mesh.rotation.set(0, player.heading, moving ? Math.sin(this.hop * 2) * 0.07 : 0);
      }
    }
    // Markers bob over the snowman (while he's not in it) and the presents still to swipe.
    {
      const bob = Math.sin(this.t * 3) * 0.15, left = this.gifts.some((g) => !g.taken);
      this.smMark.visible = !this.inside && left;
      if (this.smMark.visible) { this.smMark.position.copy(V(this.sm.x, this.sm.y, this.ctx.L.topSurface(this.sm.x, this.sm.y) + this.smTop * this.sm.mesh.scale.y + 1.1 + bob)); this.smMark.lookAt(camera.position); }
      for (const g of this.gifts) {
        g.mark.visible = !g.taken;
        if (g.mark.visible) { g.mark.position.copy(V(g.x, g.y, g.mesh.position.y + 2.1 - bob)); g.mark.lookAt(camera.position); }
      }
    }
    // Knocked flat by a guard: they go back to their posts, and give him a few seconds once he's
    // up again before anyone can raise the alarm (else the other guard, whose lantern is on him
    // as he gets up, starts it all over again, and again).
    const down = !!player.tumble;
    if (down && !this.wasDown && this.guards.some((a) => a.alarm && a.alarm.kind !== 'scold')) {
      for (const a of this.guards) if (a.alarm && a.alarm.kind !== 'scold') { a.alarm = { kind: 'scold', t: 0 }; a.person.replay('halt'); }
      this.ctx.toast('Knocked flat! The guards go back to their posts. Catch your breath, then keep out of the light!');
      this.grace = 5;
    }
    this.wasDown = down;
    if (down) this.grace = Math.max(this.grace, 5); else if (this.grace > 0) this.grace -= dt;
    const k = 1 + 0.09 * (this.inside ? player.load : 0);
    this.sm.mesh.scale.set(k, 1 + (k - 1) * 0.3, k);
    // The guards.
    this.checkT = (this.checkT ?? 0) - dt;
    const check = this.checkT <= 0; if (check) this.checkT = 0.1;
    // One guard alone may decide he's seeing things; two who both saw the snowman move know better.
    const lookers = this.inside ? this.guards.filter((a) => a.inspect) : [];
    if (this.inside && lookers.length === 1) {
      // A guard who shrugged it off a moment ago remembers, once a colleague saw it too.
      for (const a of this.guards) if (a !== lookers[0] && a.doubt != null && this.t - a.doubt < 25 && !(a.stun > 0) && !(a.alarm && a.alarm.kind !== 'scold')) {
        a.inspect = true; a.calm = 0; a.doubt = null; a.task = { kind: 'post', x: P.x, y: P.y, face: a.heading, arc: 0, period: 1, phase: 0, t: 0 }; this.ctx.game?.note('looked');
        lookers.push(a); this.sureSaid = true;
        this.ctx.toast('“You saw it move too?! I KNEW it!” Two guards are coming for the snowman!');
      }
    }
    const sure = lookers.length >= 2;
    if (sure && !this.sureSaid) { this.sureSaid = true; if (!this.tip.sure) { this.tip.sure = true; this.ctx.toast('Two guards both saw that snowman move. Standing still won’t fool them now: run for it!'); } }
    if (!sure) this.sureSaid = false;
    for (const a of this.guards) {
      const lan = a.lantern;
      if (!a.active) { lan.fan.visible = lan.lamp.visible = lan.tag.visible = false; continue; }
      lan.fan.visible = lan.lamp.visible = !(a.stun > 0);
      if (check) a.seeing = this.inBeam(a);
      const alarmed = a.alarm && a.alarm.kind !== 'scold';
      if (!alarmed && !(a.stun > 0)) {
        if (!this.inside && a.seeing && !player.tumble && this.grace <= 0) {
          // There he is, bold as brass, under the tree!
          folk.alert(a, 'guard'); a.sus = 0; a.inspect = false; this.ctx.game?.note('looked');
          if (!this.tip.seen || this.t - this.tip.seen > 8) { this.tip.seen = this.t; this.ctx.toast('A guard spotted you! Run, or hide in the snowman!'); }
        } else if (this.inside) {
          const near = Math.hypot(P.x - a.x, P.y - a.y) < 3;
          if ((a.seeing || near) && moving) { a.sus = Math.min(1, a.sus + dt * (0.75 + 0.6 * (1 - Math.min(1, Math.hypot(P.x - a.x, P.y - a.y) / BEAM_R)))); a.calm = 0; }
          else if (!a.inspect) a.sus = Math.max(0, a.sus - dt * 0.22);
          else if (!moving && !sure) {
            // Coming to look, but the snowman just stands there, as snowmen do… and on his own he
            // talks himself out of it.
            a.calm = (a.calm ?? 0) + dt;
            if (a.calm > 4) { a.inspect = false; a.sus = 0.45; a.calm = 0; a.doubt = this.t; a.task = { ...a.post, t: 0 }; this.ctx.toast('“Hmph. Must have been the wind. I need more sleep.” The guard goes back to his post.'); }
          }
          if (a.sus >= 1 && !a.inspect) {
            a.inspect = true; a.calm = 0; a.task = { kind: 'post', x: P.x, y: P.y, face: a.heading, arc: 0, period: 1, phase: 0, t: 0 }; this.ctx.game?.note('looked');
            this.ctx.toast('“Hold on… did that snowman just MOVE?” A guard is coming to look!');
          }
          if (a.inspect) {
            a.task.x = P.x; a.task.y = P.y;
            if (Math.hypot(P.x - a.x, P.y - a.y) < 2.1) {
              // A poke with his truncheon: the snowman falls apart, and out pops Chuck.
              const pair = sure;
              this.hopOut();
              for (const b of pair ? lookers : [a]) { b.inspect = false; b.sus = 0; b.doubt = null; folk.alert(b, 'guard'); }
              this.ctx.toast(pair ? 'Rumbled! The guards hauled you out of the snowman!' : 'Rumbled! The guard poked the snowman, and out popped you!');
            }
          }
        } else a.sus = Math.max(0, a.sus - dt * 0.4);
      } else { a.sus = 0; if (a.inspect) a.inspect = false; }
      // The lantern pool: warm, then hotter as suspicion grows; red when he's after Chuck.
      const s = alarmed ? 1 : clamp(a.sus, 0, 1);
      lan.mat.color.setRGB(1, 0.8 - 0.5 * s, 0.45 - 0.35 * s);
      lan.mat.opacity = 0.6 + 0.35 * s;
      // ? over his head while suspicious, ! while he comes to look or gives chase.
      const tag = lan.tag, show = a.inspect || alarmed || a.sus > 0.08;
      tag.visible = show;
      if (show) {
        const want = a.inspect || alarmed ? this.xTex : this.qTex;
        if (tag.material.map !== want) { tag.material.map = want; tag.material.needsUpdate = true; }
        const b = folk.body(a);
        tag.position.copy(V(a.x, a.y, b.top + 0.55 + Math.sin(this.t * 6) * 0.06));
        tag.scale.setScalar(a.inspect || alarmed ? 1 : 0.5 + 0.6 * clamp(a.sus, 0, 1));
        tag.lookAt(camera.position.x, tag.position.y, camera.position.z);
      }
    }
  }
  // Caught by a guard: the presents go flying (they can be picked up again).
  onCaught() { if (this.inside) this.hopOut(); this.ctx.toast('Collared by a guard! The presents go flying.'); return true; }
}

export class Missions {
  constructor(ctx) {
    this.ctx = ctx;
    this.list = { bakery: new Bakery(ctx), snowman: new Snowman(ctx), musichall: new MusicHall(ctx), clockworks: new Clockworks(ctx), toboggan: new Toboggan(ctx), market: new Market(ctx) };
  }
  get(id) { return this.list[id] ?? null; }
  // Before each frame is drawn: the bakery's windows (see Bakery.beforeRender).
  beforeRender(renderer, camera, dt) { return this.list.bakery.beforeRender(renderer, camera, dt); }
}
