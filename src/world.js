import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, rng, tint, clean, ribbon, brickTexture, canvasTexture } from './util3d.js';
import { singleHouse } from './houses.js';
import { applySnowLook } from './snow/look.js';
import { curlyLamp, topiary } from './whimsy.js';
import { inLot } from './layout.js';

const SNOW = applySnowLook(new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.95 }));
// Streets are packed snow over cobbles, so they blend into the deformable snow layer.
const COBBLE = new THREE.MeshStandardMaterial({ color: '#dcdae3', roughness: 0.9 });

// Everything except the 223 houses and the Grinch.
export function buildWorld(L, { lite = false } = {}) {
  const world = new THREE.Group();
  const colliders = []; // {x, y, r, zMin, zMax}
  const animated = [];
  const rand = rng('whoville');

  // ---------- land ----------
  const size = 4600, segs = lite ? 300 : 460;
  const ground = new THREE.PlaneGeometry(size, size, segs, segs);
  ground.rotateX(-Math.PI / 2);
  const p = ground.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = -p.getZ(i);
    p.setY(i, Math.hypot(x, y) < L.hillRadius ? 0 : L.landHeight(x, y));
  }
  ground.computeVertexNormals();
  const groundMesh = new THREE.Mesh(ground, SNOW);
  groundMesh.receiveShadow = true;
  world.add(groundMesh);

  // River: icy water in its channel.
  const rv = L.river;
  const water = new THREE.RingGeometry(rv.r - rv.half - 3, rv.r + rv.half + 3, 96, 1, rv.a0, rv.a1 - rv.a0);
  water.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(water, new THREE.MeshStandardMaterial({ color: '#8fc4e6', roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.92 }));
  waterMesh.position.y = -0.7;
  world.add(waterMesh);

  // ---------- the terraced hill ----------
  const brick = brickTexture();
  for (const lv of L.levels) {
    if (lv.z <= 0) continue;
    const circ = 2 * Math.PI * lv.outer;
    const tex = brick.clone(); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(circ / 7, lv.z / 3.5); tex.needsUpdate = true;
    const wallMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
    const cyl = new THREE.CylinderGeometry(lv.outer, lv.outer + 0.6, lv.z, 160, 1, false);
    const mesh = new THREE.Mesh(cyl, [wallMat, SNOW, SNOW]);
    mesh.position.y = lv.z / 2;
    mesh.receiveShadow = true; mesh.castShadow = true;
    world.add(mesh);
    // Snow lip along the top of each wall.
    const lip = new THREE.TorusGeometry(lv.outer, 0.55, 6, 160);
    lip.rotateX(Math.PI / 2);
    const lipMesh = new THREE.Mesh(lip, SNOW); lipMesh.position.y = lv.z; world.add(lipMesh);
  }
  // Ring streets on every terrace.
  for (const lv of L.levels) {
    if (lv.id === 'summit') {
      const plaza = new THREE.CircleGeometry(lv.outer - 2, 64); plaza.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(plaza, COBBLE); m.position.y = lv.z + 0.04; m.receiveShadow = true; world.add(m);
      continue;
    }
    const ring = new THREE.RingGeometry(lv.R - 4, lv.R + 4, 160); ring.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(ring, COBBLE); m.position.y = lv.z + 0.04; m.receiveShadow = true; world.add(m);
  }

  // Zig-zag ramps: a deck on brick arches, climbing along each wall.
  const deckParts = [], wallParts = [], parapetParts = [];
  for (const rp of L.ramps) {
    const n = 60;
    const deck = [], face = [], para = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, a = rp.a0 + (rp.a1 - rp.a0) * t, h = rp.z0 + (rp.z1 - rp.z0) * t;
      const ri = rp.r - rp.width / 2, ro = rp.r + rp.width / 2;
      deck.push([V(ri * Math.cos(a), ri * Math.sin(a), h + 0.02), V(ro * Math.cos(a), ro * Math.sin(a), h + 0.02)]);
      face.push([V(ro * Math.cos(a), ro * Math.sin(a), h), V(ro * Math.cos(a), ro * Math.sin(a), rp.z0 - 0.1)]);
      para.push([V(ro * Math.cos(a), ro * Math.sin(a), h + 1.1), V(ro * Math.cos(a), ro * Math.sin(a), h)]);
    }
    deckParts.push(strip(deck)); wallParts.push(strip(face, true)); parapetParts.push(strip(para, true));
    // Arches: dark openings under the deck.
    for (let i = 4; i < n - 2; i += 6) {
      const t = i / n, a = rp.a0 + (rp.a1 - rp.a0) * t, h = rp.z0 + (rp.z1 - rp.z0) * t;
      if (h - rp.z0 < 4) continue;
      const archH = Math.min(h - rp.z0 - 1.5, 9);
      const arch = new THREE.PlaneGeometry(3.2, archH);
      const o = new THREE.Object3D();
      const ro = rp.r + rp.width / 2 + 0.05;
      o.position.copy(V(ro * Math.cos(a), ro * Math.sin(a), rp.z0 + archH / 2));
      o.lookAt(V((ro + 10) * Math.cos(a), (ro + 10) * Math.sin(a), rp.z0 + archH / 2));
      o.updateMatrix();
      parapetParts.push(clean(tint(arch, '#5a2b24')).applyMatrix4(o.matrix));
    }
  }
  world.add(new THREE.Mesh(mergeGeometries(deckParts.map((g) => clean(tint(g, '#d9d2d6')))), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  world.add(new THREE.Mesh(mergeGeometries(wallParts), new THREE.MeshStandardMaterial({ color: '#a8584a', roughness: 0.95, side: THREE.DoubleSide })));
  world.add(new THREE.Mesh(mergeGeometries(parapetParts.map((g) => g.attributes.color ? g : clean(tint(g, '#f6f2ef')))), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide })));

  // Stairs: solid steps down the face of each wall.
  const steps = [];
  for (const s of L.stairs) {
    const n = Math.round((s.zTop - s.zBot) / 0.5);
    for (let i = 0; i < n; i++) {
      const d0 = s.rIn + ((s.rOut - s.rIn) * i) / n, d1 = s.rIn + ((s.rOut - s.rIn) * (i + 1)) / n;
      const top = s.zTop - ((s.zTop - s.zBot) * i) / n;
      const g = new THREE.BoxGeometry(d1 - d0 + 0.02, top - s.zBot, s.width);
      const mid = (d0 + d1) / 2;
      g.translate(mid, s.zBot + (top - s.zBot) / 2, 0);
      g.rotateY(s.a);
      steps.push(clean(tint(g, i % 2 ? '#cfc6c6' : '#ddd6d6')));
    }
  }
  const stairMesh = new THREE.Mesh(mergeGeometries(steps), new THREE.MeshStandardMaterial({ vertexColors: true }));
  stairMesh.castShadow = true; stairMesh.receiveShadow = true;
  world.add(stairMesh);

  // ---------- flat streets ----------
  const flat = (x, y) => Math.max(0, L.landHeight(x, y));
  for (const s of L.town.streets.filter((s) => s.path)) {
    const m = new THREE.Mesh(ribbon(s.path.map((q) => [q[0], q[1]]), 9, flat, 0.06), COBBLE);
    m.receiveShadow = true; world.add(m);
  }
  // Trail: bridge -> Overlook -> Crumpit.
  const trail = L.cave.trail.map((q) => [q[0], q[1]]).reverse();
  world.add(new THREE.Mesh(ribbon(trail, 5, (x, y) => L.landHeight(x, y), 0.15), new THREE.MeshStandardMaterial({ color: '#e3dccf' })));

  // ---------- bridge ----------
  const b = L.bridge, bparts = [];
  for (let i = 0; i < 24; i++) {
    const y0 = b.y0 + ((b.y1 - b.y0) * i) / 24, y1 = b.y0 + ((b.y1 - b.y0) * (i + 1)) / 24;
    const ym = (y0 + y1) / 2;
    const h = Math.max(...L.surfaces(b.x, ym).filter((z) => z > 0.1));
    const deck = new THREE.BoxGeometry(b.half * 2, 0.8, y1 - y0 + 0.05); deck.translate(b.x, h - 0.4, -ym);
    bparts.push(clean(tint(deck, '#ffffff')));
    for (const side of [-1, 1]) {
      const rail = new THREE.BoxGeometry(0.5, 1.0, y1 - y0 + 0.05); rail.translate(b.x + side * (b.half - 0.25), h + 0.5, -ym);
      bparts.push(clean(tint(rail, '#f3eee8')));
    }
  }
  const bridge = new THREE.Mesh(mergeGeometries(bparts), new THREE.MeshStandardMaterial({ vertexColors: true }));
  bridge.castShadow = true; world.add(bridge);

  // ---------- landmarks ----------
  world.add(clockTower(L, colliders));
  world.add(giantTree(L, colliders, animated));
  world.add(whoFoods(L, colliders));
  world.add(mainStreetDressing(L, colliders));
  world.add(whimsyDressing(L, colliders));
  const bk = L.landmarks.bricklebaum;
  world.add(singleHouse('bricklebaum', 8, bk.pos[0], bk.pos[1], 0, -Math.PI / 2 + 0.3, { color: '#3f8f7a', segments: 2 }));
  colliders.push({ x: bk.pos[0], y: bk.pos[1], r: 5, zMin: -1, zMax: 20 });
  world.add(caveMouth(L));
  world.add(cableCar(L, animated));

  // ---------- forest and mountains ----------
  world.add(forest(L, rand, lite ? 2800 : 6500));
  world.add(mountains(rand));

  return { world, colliders, animated };
}

// Quad strip from pairs of points.
function strip(pairs, double = false) {
  const pos = [];
  for (let i = 0; i < pairs.length - 1; i++) {
    const [a, b] = pairs[i], [c, d] = pairs[i + 1];
    pos.push(...a.toArray(), ...b.toArray(), ...c.toArray(), ...b.toArray(), ...d.toArray(), ...c.toArray());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function clockTower(L, colliders) {
  const z = L.levelById.summit.z;
  const g = new THREE.Group();
  const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
  const add = (geom, color, y, x = 0) => { const m = new THREE.Mesh(geom, mat(color)); m.position.set(x, z + y, 0); m.castShadow = true; g.add(m); return m; };
  add(new THREE.CylinderGeometry(15, 17, 12, 24), '#e56b6f', 6);
  add(new THREE.TorusGeometry(15.2, 0.6, 6, 32).rotateX(Math.PI / 2), '#fff3e6', 12);
  add(new THREE.CylinderGeometry(6.5, 9, 26, 16), '#f08a7e', 25);
  add(new THREE.CylinderGeometry(8.5, 6.5, 6, 16), '#e56b6f', 41);
  add(new THREE.SphereGeometry(7.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.4, 1), '#d94f5c', 44);
  add(new THREE.ConeGeometry(1.2, 9, 8), '#f4c542', 58);
  // Clock faces on four sides.
  const face = canvasTexture(256, 256, (c, w) => {
    c.fillStyle = '#fffaf0'; c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 4, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#7a2d2a'; c.lineWidth = 10; c.stroke();
    c.fillStyle = '#7a2d2a';
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; c.beginPath(); c.arc(w / 2 + Math.cos(a) * 100, w / 2 + Math.sin(a) * 100, 8, 0, 7); c.fill(); }
    c.lineWidth = 12; c.lineCap = 'round';
    c.beginPath(); c.moveTo(w / 2, w / 2); c.lineTo(w / 2, 50); c.stroke();
    c.beginPath(); c.moveTo(w / 2, w / 2); c.lineTo(w / 2 + 60, w / 2 + 20); c.stroke();
  });
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(4.2, 32), new THREE.MeshBasicMaterial({ map: face }));
    const a = (i / 4) * Math.PI * 2;
    m.position.set(Math.cos(a) * 8.4, z + 40, Math.sin(a) * 8.4);
    m.lookAt(Math.cos(a) * 20, z + 40, Math.sin(a) * 20);
    g.add(m);
  }
  // Colonnade of tall arches on the west side.
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * 0.72 + (i / 6) * Math.PI * 0.56;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 22, 10), mat('#f5d9c8'));
    col.position.copy(V(Math.cos(a) * 30, Math.sin(a) * 30, z + 11)); col.castShadow = true; g.add(col);
    colliders.push({ x: Math.cos(a) * 30, y: Math.sin(a) * 30, r: 1.4, zMin: z - 1, zMax: z + 22 });
  }
  const beam = new THREE.Mesh(new THREE.TorusGeometry(30, 1.0, 6, 40, Math.PI * 0.56), mat('#f5d9c8'));
  beam.rotation.set(-Math.PI / 2, 0, Math.PI * 0.72);
  beam.position.y = z + 22; g.add(beam);
  colliders.push({ x: 0, y: 0, r: 17.5, zMin: z - 1, zMax: z + 60 });
  return g;
}

function giantTree(L, colliders, animated) {
  const [x, y] = L.landmarks.tree.pos;
  const g = new THREE.Group();
  const plaza = new THREE.CircleGeometry(L.square.radius, 64); plaza.rotateX(-Math.PI / 2);
  const pm = new THREE.Mesh(plaza, COBBLE); pm.position.copy(V(x, y, 0.05)); pm.receiveShadow = true; g.add(pm);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(12, 0.6, 6, 40).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#b9505a' }));
  ring.position.copy(V(x, y, 0.4)); g.add(ring);
  const tiers = [[11, 10, 4], [9, 9, 11], [7, 8, 17.5], [5, 7, 23.5], [3, 5, 28.5]];
  for (const [r, h, base] of tiers) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 14), new THREE.MeshStandardMaterial({ color: '#2f7d46', roughness: 0.9 }));
    c.position.copy(V(x, y, base + h / 2)); c.castShadow = true; g.add(c);
  }
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 5, 10), new THREE.MeshStandardMaterial({ color: '#6b4426' }));
  trunk.position.copy(V(x, y, 2.5)); g.add(trunk);
  // Ornaments.
  const colors = ['#e63946', '#f4d35e', '#4cc9f0', '#f72585', '#ffffff', '#ff9f1c'];
  const orn = new THREE.InstancedMesh(new THREE.SphereGeometry(0.38, 10, 8), new THREE.MeshBasicMaterial(), 160);
  const r = rng('ornaments'), m = new THREE.Matrix4();
  for (let i = 0; i < 160; i++) {
    const t = r(), h = 5 + t * 27, rad = 11 * (1 - t * 0.85) * (0.8 + r() * 0.2), a = r() * Math.PI * 2;
    orn.setMatrixAt(i, m.makeTranslation(x + Math.cos(a) * rad, h, -(y + Math.sin(a) * rad)));
    orn.setColorAt(i, new THREE.Color(colors[i % colors.length]));
  }
  g.add(orn);
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(1.8), new THREE.MeshBasicMaterial({ color: '#ffe066' }));
  star.position.copy(V(x, y, 34)); g.add(star);
  animated.push((t) => { star.rotation.y = t * 0.8; });
  colliders.push({ x, y, r: 11.5, zMin: -1, zMax: 35 });
  return g;
}

function whoFoods(L, colliders) {
  const [x, y] = L.landmarks.who_foods.pos;
  const g = singleHouse('who-foods', 18, x, y, 0, Math.PI / 2, { color: '#f2994a', segments: 2 });
  const sign = canvasTexture(512, 128, (c, w, h) => {
    c.fillStyle = '#7a2d2a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff3c4'; c.font = 'bold 76px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('WHO FOODS', w / 2, h / 2 + 4);
  });
  const s = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshBasicMaterial({ map: sign }));
  s.position.copy(V(x, y + 9.6, 6.5)); s.rotation.y = Math.PI;
  g.add(s);
  colliders.push({ x, y, r: 9, zMin: -1, zMax: 30 });
  return g;
}

// Lamp posts and garlands strung across Main Street (as in the film's street shot).
function mainStreetDressing(L, colliders) {
  const g = new THREE.Group();
  const path = L.streets.main.path;
  const [x0, y0] = path[0], [x1, y1] = path.at(-1);
  const len = Math.hypot(x1 - x0, y1 - y0);
  const bulbColors = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585'];
  const bulbs = [];
  for (let d = 12; d < len - 5; d += 14) {
    const t = d / len, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
    for (const side of [-1, 1]) {
      const px = x, py = y + side * 5.2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 5, 8), new THREE.MeshStandardMaterial({ color: '#2d3a2e' }));
      post.position.copy(V(px, py, 2.5)); g.add(post);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), new THREE.MeshBasicMaterial({ color: '#fff1b8' }));
      lamp.position.copy(V(px, py, 5.2)); g.add(lamp);
      const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.15, 6, 14), new THREE.MeshStandardMaterial({ color: '#2f7d46' }));
      wreath.position.copy(V(px, py, 3.8)); wreath.rotation.y = Math.PI / 2; g.add(wreath);
      colliders.push({ x: px, y: py, r: 0.4, zMin: -1, zMax: 6 });
    }
    // Garland across the street with a sag.
    const pts = [];
    for (let k = 0; k <= 16; k++) { const s = k / 16; pts.push(V(x, y - 5.2 + 10.4 * s, 6.2 - 1.4 * Math.sin(Math.PI * s))); }
    const curve = new THREE.CatmullRomCurve3(pts);
    const garland = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.22, 6), new THREE.MeshStandardMaterial({ color: '#2f7d46' }));
    g.add(garland);
    for (let k = 1; k < 8; k++) bulbs.push({ p: curve.getPoint(k / 8), c: bulbColors[k % bulbColors.length] });
    const bow = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshStandardMaterial({ color: '#d62828' }));
    bow.position.copy(curve.getPoint(0.5)); g.add(bow);
  }
  const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial(), bulbs.length);
  const m = new THREE.Matrix4();
  bulbs.forEach((b, i) => { inst.setMatrixAt(i, m.makeTranslation(b.p.x, b.p.y - 0.25, b.p.z)); inst.setColorAt(i, new THREE.Color(b.c)); });
  g.add(inst);
  return g;
}

// Curly lamp posts and spiral topiaries along Holly Lane, and arches over Main Street.
function whimsyDressing(L, colliders) {
  const r = rng('whimsy-dressing');
  const body = [], glow = [];
  const place = (geoms, x, y, z, facing, list) => {
    const m = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing), new THREE.Vector3(1, 1, 1));
    for (const g of geoms) list.push(g.clone().applyMatrix4(m));
  };
  const lamp = curlyLamp();
  const lots = [...L.houses.filter((h) => h.w), ...L.fillers];
  const clearOfHouses = (x, y, d) => lots.every((h) => !inLot(h, x, y, d)) && L.houses.every((h) => h.w || Math.hypot(h.x - x, h.y - y) > h.size / 2 + d);
  const holly = L.streets.holly.path;
  let side = 1;
  for (let i = 1; i < holly.length; i++) {
    const [x0, y0] = holly[i - 1], [x1, y1] = holly[i], len = Math.hypot(x1 - x0, y1 - y0);
    const tx = (x1 - x0) / len, ty = (y1 - y0) / len, nx = -ty, ny = tx;
    for (let d = 10; d < len - 6; d += 16) {
      const px = x0 + tx * d + nx * 5.3 * side, py = y0 + ty * d + ny * 5.3 * side;
      if (clearOfHouses(px, py, 1)) {
        // The lamp's arm curls out over the street.
        place(lamp.body, px, py, 0, Math.atan2(-ny * side, -nx * side), body);
        place(lamp.glow, px, py, 0, Math.atan2(-ny * side, -nx * side), glow);
        colliders.push({ x: px, y: py, r: 0.4, zMin: -1, zMax: 5 });
      }
      // Potted topiaries on the pavement between lamps.
      const qx = x0 + tx * (d + 8) - nx * 5.2 * side, qy = y0 + ty * (d + 8) - ny * 5.2 * side;
      if (clearOfHouses(qx, qy, 0.6)) { place(topiary(r), qx, qy, 0, r() * 6, body); colliders.push({ x: qx, y: qy, r: 0.7, zMin: -1, zMax: 3.5 }); }
      side = -side;
    }
  }
  // Arches over Main Street, each with a hanging lantern.
  const archColors = ['#7b2d5e', '#2d6b7b'];
  [-285, -205].forEach((ax, k) => {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16, a = Math.PI * t;
      pts.push(V(ax + Math.sin(a * 3) * 0.4, -5.6 * Math.cos(a), 7.6 * Math.sin(a) + 0.2 * Math.sin(a * 5)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    body.push(clean(tint(new THREE.TubeGeometry(curve, 48, 0.38, 8), archColors[k])));
    const snowPts = pts.map((p) => p.clone().add(new THREE.Vector3(0, 0.32, 0))).slice(3, 14);
    glow.length; // keep glow list for the lantern below
    const snowGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(snowPts), 32, 0.26, 6);
    body.push(clean(tint(snowGeo, '#ffffff')));
    for (const s of [-1, 1]) colliders.push({ x: ax, y: s * 5.6, r: 0.5, zMin: -1, zMax: 8 });
    const top = curve.getPoint(0.5);
    const chain = new THREE.CylinderGeometry(0.03, 0.03, 1.2, 4); chain.translate(top.x, top.y - 0.9, top.z);
    body.push(clean(tint(chain, '#2d2d2d')));
    const lantern = new THREE.SphereGeometry(0.4, 10, 8); lantern.scale(1, 1.3, 1); lantern.translate(top.x, top.y - 1.9, top.z);
    glow.push(clean(tint(lantern, '#ffd27a')));
  });
  const g = new THREE.Group();
  const bodyMesh = new THREE.Mesh(mergeGeometries(body), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  g.add(bodyMesh, new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  return g;
}

function caveMouth(L) {
  const [x, y, z] = L.cave.pos;
  const g = new THREE.Group();
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(30, 0), new THREE.MeshStandardMaterial({ color: '#8b93a6', flatShading: true }));
  rock.position.copy(V(x, y + 25, z + 5)); rock.scale.set(1.4, 1.2, 1); g.add(rock);
  const mouth = new THREE.Mesh(new THREE.CircleGeometry(9, 20, 0, Math.PI), new THREE.MeshBasicMaterial({ color: '#141821' }));
  mouth.position.copy(V(x, y - 4, z - 2)); g.add(mouth);
  return g;
}

function cableCar(L, animated) {
  const cc = L.landmarks.cable_car;
  const a = V(...cc.from), b = V(cc.to[0], cc.to[1], L.landHeight(cc.to[0], cc.to[1]) + cc.to[2]);
  const g = new THREE.Group();
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 2, cc.to[2], 8), new THREE.MeshStandardMaterial({ color: '#7a2d2a' }));
  tower.position.set(b.x, b.y - cc.to[2] / 2, b.z); g.add(tower);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 14, 8), new THREE.MeshStandardMaterial({ color: '#7a2d2a' }));
  post.position.set(a.x, a.y + 7, a.z); g.add(post);
  const a2 = a.clone().add(new THREE.Vector3(0, 14, 0));
  const sag = a2.clone().lerp(b, 0.5).add(new THREE.Vector3(0, -18, 0));
  const curve = new THREE.QuadraticBezierCurve3(a2, sag, b);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.12, 4), new THREE.MeshBasicMaterial({ color: '#333' })));
  const colors = ['#f4d35e', '#e63946', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
  const cabins = colors.map((c) => {
    const cab = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 10), new THREE.MeshStandardMaterial({ color: c }));
    cab.scale.set(1, 1.2, 1); g.add(cab); return cab;
  });
  animated.push((t) => cabins.forEach((cab, i) => {
    const u = ((t * 0.012 + i / cabins.length) % 1);
    const p = curve.getPoint(u); cab.position.set(p.x, p.y - 2.2, p.z);
  }));
  return g;
}

function forest(L, rand, count) {
  // One tree shape: three snowy tiers.
  const parts = [];
  [[3.2, 5, 1.5], [2.5, 4.4, 4.5], [1.7, 3.6, 7.2]].forEach(([r, h, y], i) => {
    const c = new THREE.ConeGeometry(r, h, 8); c.translate(0, y + h / 2 - 1, 0);
    parts.push(clean(tint(c, i === 2 ? '#f6fbff' : '#e9f1f4')));
    const under = new THREE.ConeGeometry(r * 0.92, h * 0.6, 8); under.translate(0, y + h * 0.2 - 1.2, 0);
    parts.push(clean(tint(under, '#3e6b52')));
  });
  const trunk = new THREE.CylinderGeometry(0.3, 0.4, 2, 6); trunk.translate(0, 0.5, 0);
  parts.push(clean(tint(trunk, '#5b3d27')));
  const geom = mergeGeometries(parts);
  const trail = L.cave.trail;
  const nearTrail = (x, y) => {
    for (let i = 1; i < trail.length; i++) {
      const [ax, ay] = trail[i - 1], [bx, by] = trail[i];
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      if (Math.hypot(x - (ax + (bx - ax) * t), y - (ay + (by - ay) * t)) < 22) return true;
    }
    return false;
  };
  const rf = L.landmarks.reindeer_field.pos;
  const keep = [];
  for (let i = 0; i < 16000 && keep.length < count; i++) {
    const a = rand() * Math.PI * 2, r = 225 + Math.pow(rand(), 0.9) * 1600;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (x < -140 && x > -480 && Math.abs(y) < 250) continue;      // Lower Town
    if (y > 205 && y < 270 && x > -60 && x < 200) continue;       // Oak Street
    if (L.inRiver(x, y) || Math.abs(Math.hypot(x, y) - L.river.r) < 28) continue;
    if (Math.hypot(x - rf[0], y - rf[1]) < 80) continue;
    if (Math.hypot(x - L.cave.pos[0], y - L.cave.pos[1]) < 120) continue;
    if (nearTrail(x, y)) continue;
    keep.push([x, y, 1.1 + rand() * 1.3]);
  }
  const mesh = new THREE.InstancedMesh(geom, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), keep.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  keep.forEach(([x, y, s], i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6.28);
    m.compose(V(x, y, L.landHeight(x, y) - 0.2), q, new THREE.Vector3(s, s * (1 + rand() * 0.5), s));
    mesh.setMatrixAt(i, m);
  });
  mesh.castShadow = true;
  return mesh;
}

function mountains(rand) {
  const parts = [];
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2, r = 2300 + rand() * 900;
    const h = 400 + rand() * 700, w = h * (0.5 + rand() * 0.4);
    const c = new THREE.ConeGeometry(w, h, 5 + Math.floor(rand() * 3));
    c.rotateY(rand() * 6.28);
    c.translate(Math.cos(a) * r, h / 2 - 20, -Math.sin(a) * r);
    parts.push(clean(tint(c, rand() < 0.3 ? '#e7eef8' : '#ffffff')));
  }
  return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
}
