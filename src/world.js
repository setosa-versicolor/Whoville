import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, rng, tint, clean, ribbon, brickTexture, canvasTexture } from './util3d.js';
import { singleHouse } from './houses.js';
import { applySnowLook } from './snow/look.js';
import { curlyLamp, topiary, candyCane, sweep, curlPoints } from './whimsy.js';
import { inLot, angDist } from './layout.js';

const SNOW = applySnowLook(new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.95 }));
// Streets are packed snow over cobbles, so they blend into the deformable snow layer.
const COBBLE = new THREE.MeshStandardMaterial({ color: '#dcdae3', roughness: 0.9 });

// Street-lamp positions, collected by the dressing functions; warm light pools go under them.
const LAMP_POOLS = [];
function lampPools(L) {
  const tex = canvasTexture(128, 128, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255, 214, 140, 0.85)'); g.addColorStop(0.45, 'rgba(255, 190, 110, 0.35)'); g.addColorStop(1, 'rgba(255, 170, 90, 0)');
    c.fillStyle = g; c.fillRect(0, 0, w, w);
  });
  const geo = new THREE.PlaneGeometry(9, 9); geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), LAMP_POOLS.length);
  const m = new THREE.Matrix4();
  LAMP_POOLS.forEach(([x, y], i) => mesh.setMatrixAt(i, m.makeTranslation(x, Math.max(0, L.topSurface(x, y)) + 0.45, -y)));
  mesh.renderOrder = 2;
  return mesh;
}

// Everything except the 223 houses and the Grinch.
export function buildWorld(L, { lite = false } = {}) {
  LAMP_POOLS.length = 0;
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
  // Built from the layout's height functions, so it undulates exactly like the physics:
  // a snowy top surface per terrace, a cobbled street on it, and a brick retaining wall at
  // each boundary whose height follows the gap between the two terraces (zero where they meet).
  const brick = brickTexture();
  brick.wrapS = brick.wrapT = THREE.RepeatWrapping;
  const wallMat = new THREE.MeshStandardMaterial({ map: brick, roughness: 0.95, side: THREE.DoubleSide });
  const ANG = 360;
  const annulus = (r0, r1, zFn, lift = 0, rings = 4) => {
    const pos = [], idx = [];
    for (let i = 0; i <= ANG; i++) {
      const a = (i / ANG) * Math.PI * 2, z = zFn(a) + lift;
      for (let j = 0; j <= rings; j++) { const r = r0 + ((r1 - r0) * j) / rings; pos.push(...V(r * Math.cos(a), r * Math.sin(a), z).toArray()); }
      if (i < ANG) for (let j = 0; j < rings; j++) { const q = i * (rings + 1) + j; idx.push(q, q + 1, q + rings + 1, q + 1, q + rings + 2, q + rings + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  for (let i = 0; i < L.levels.length; i++) {
    const lv = L.levels[i];
    const top = new THREE.Mesh(annulus(Math.max(0.01, lv.inner), lv.outer, lv.zAt, 0, lv.id === 'summit' ? 2 : 6), SNOW);
    top.receiveShadow = true; world.add(top);
    if (lv.id !== 'summit') {
      const st = new THREE.Mesh(annulus(lv.R - 4, lv.R + 4, lv.zAt, 0.04, 2), COBBLE);
      st.receiveShadow = true; world.add(st);
    } else {
      const plaza = new THREE.Mesh(annulus(0.01, lv.outer - 2, lv.zAt, 0.04, 2), COBBLE); plaza.receiveShadow = true; world.add(plaza);
    }
    if (i === 0) continue;
    // Retaining wall between this terrace and the one below it.
    const lo = L.levels[i - 1], rb = lv.outer, pos = [], uv = [], idx = [], lip = [];
    for (let k = 0; k <= ANG; k++) {
      const a = (k / ANG) * Math.PI * 2, zt = lv.zAt(a), zb = lo.zAt(a) - 0.2;
      pos.push(...V(rb * Math.cos(a), rb * Math.sin(a), zt).toArray(), ...V((rb + 0.5) * Math.cos(a), (rb + 0.5) * Math.sin(a), zb).toArray());
      uv.push((a * rb) / 7, zt / 3.5, (a * rb) / 7, zb / 3.5);
      if (k < ANG) { const q = k * 2; idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
      if (k % 3 === 0) lip.push(V(rb * Math.cos(a), rb * Math.sin(a), zt + 0.05));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const wall = new THREE.Mesh(g, wallMat); wall.castShadow = true; wall.receiveShadow = true; world.add(wall);
    // Snow lip along the wall top, thinning to nothing where the terraces meet.
    const gapAt = (t) => { const a = t * Math.PI * 2; return lv.zAt(a) - lo.zAt(a); };
    world.add(new THREE.Mesh(sweep(lip, (t) => 0.5 * Math.min(1, Math.max(0, gapAt(t) - 0.3) / 1.5) + 0.01, '#ffffff', { radial: 6, tubular: 240 }), SNOW));
  }
  world.add(wallFences(L));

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

  // Whimsical staircases between terraces.
  world.add(buildStairs(L, colliders));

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

  // Night-only: warm pools of lamplight on the snow.
  const nightLights = lampPools(L);
  world.add(nightLights);
  return { world, colliders, animated, nightLights };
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
    // Sit each ornament on the surface of whichever tier is widest at its height.
    const h = 4.5 + r() * 27.5, a = r() * Math.PI * 2;
    let rad = 0;
    for (const [tr, th, tb] of tiers) if (h >= tb && h <= tb + th) rad = Math.max(rad, tr * (1 - (h - tb) / th));
    rad *= 0.93;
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
  const g = new THREE.Group();
  const sign = canvasTexture(512, 128, (c, w, h) => {
    c.fillStyle = '#7a2d2a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff3c4'; c.font = 'bold 76px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('WHO FOODS', w / 2, h / 2 + 4);
  });
  // A big painted board on two posts in front of the shop, facing the street.
  const s = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.75), new THREE.MeshBasicMaterial({ map: sign, side: THREE.DoubleSide }));
  s.position.copy(V(x, y + 4.75, 4.6)); s.rotation.y = Math.PI;
  g.add(s);
  const back = new THREE.Mesh(new THREE.BoxGeometry(7.4, 2.1, 0.15), new THREE.MeshStandardMaterial({ color: '#4a2a1a' }));
  back.position.copy(V(x, y + 4.68, 4.6)); g.add(back);
  for (const dx of [-3.2, 3.2]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 3.6, 6), new THREE.MeshStandardMaterial({ color: '#4a2a1a' }));
    p.position.copy(V(x + dx, y + 4.7, 1.8)); g.add(p);
    colliders.push({ x: x + dx, y: y + 4.7, r: 0.3, zMin: -1, zMax: 6 });
  }
  const snowTop = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.25, 0.5), SNOW); snowTop.position.copy(V(x, y + 4.68, 5.75)); g.add(snowTop);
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
      LAMP_POOLS.push([px, py]);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), new THREE.MeshBasicMaterial({ color: '#fff1b8' }));
      lamp.position.copy(V(px, py, 5.2)); g.add(lamp);
      const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.15, 6, 14), new THREE.MeshStandardMaterial({ color: '#2f7d46' }));
      wreath.position.copy(V(px, py, 3.8)); wreath.rotation.y = Math.PI / 2; g.add(wreath);
      colliders.push({ x: px, y: py, r: 0.4, zMin: -1, zMax: 6 });
    }
    // Garland across the street with a sag.
    const pts = [];
    for (let k = 0; k <= 16; k++) { const s = k / 16; pts.push(V(x, y - 5.2 + 10.4 * s, 4.9 - 1.0 * Math.sin(Math.PI * s))); }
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
  const lampSpots = [];
  for (const sid of ['holly', 'fir']) {
    const path = L.streets[sid].path;
    let side = 1;
    for (let i = 1; i < path.length; i++) {
      const [x0, y0] = path[i - 1], [x1, y1] = path[i], len = Math.hypot(x1 - x0, y1 - y0);
      const tx = (x1 - x0) / len, ty = (y1 - y0) / len, nx = -ty, ny = tx;
      for (let d = 10; d < len - 6; d += 16) {
        // Lamps stand on the pavement between the street and the shop fronts (6 m out).
        const px = x0 + tx * d + nx * 4.6 * side, py = y0 + ty * d + ny * 4.6 * side;
        if (clearOfHouses(px, py, 0.3)) {
          // The lamp's arm curls out over the street.
          place(lamp.body, px, py, 0, Math.atan2(-ny * side, -nx * side), body);
          place(lamp.glow, px, py, 0, Math.atan2(-ny * side, -nx * side), glow);
          colliders.push({ x: px, y: py, r: 0.4, zMin: -1, zMax: 5 });
          lampSpots.push([px - nx * side * 1.5, py - ny * side * 1.5]);
        }
        // Holly Lane has potted spiral topiaries; Fir Lane has giant candy canes.
        const qx = x0 + tx * (d + 8) - nx * 4.8 * side, qy = y0 + ty * (d + 8) - ny * 4.8 * side;
        if (clearOfHouses(qx, qy, 0.4)) {
          place(sid === 'holly' ? topiary(r) : candyCane(r), qx, qy, 0, sid === 'holly' ? r() * 6 : Math.atan2(ny * side, nx * side), body);
          colliders.push({ x: qx, y: qy, r: 0.6, zMin: -1, zMax: 3.5 });
        }
        side = -side;
      }
    }
  }
  // Arches over Main Street, each with a hanging lantern.
  const archColors = ['#7b2d5e', '#2d6b7b'];
  [-291, -207].forEach((ax, k) => {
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
  LAMP_POOLS.push(...lampSpots);
  return g;
}

// Swoop stairs and spiral stair towers: stone treads with snow, curly iron railings,
// stone piers or a central column, lanterns at the top and bottom.
function buildStairs(L, colliders) {
  const body = [], glow = [], snow = [];
  const r = rng('stair-dressing');
  const STONE = ['#a19a95', '#8d8f98', '#b3aaa2'], IRON = '#2d2d2d';
  const lamp = curlyLamp();
  const putLamp = (x, y, z, face) => {
    const m = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face), new THREE.Vector3(1, 1, 1));
    for (const g of lamp.body) body.push(g.clone().applyMatrix4(m));
    for (const g of lamp.glow) glow.push(g.clone().applyMatrix4(m));
  };
  for (const st of L.stairPaths) {
    const P = st.pts, hw = st.w / 2;
    const rails = [[], []];
    let lastZ = -1e9;
    for (let j = 1; j < P.length; j++) {
      const [ax, ay, az] = P[j - 1], [bx, by, bz] = P[j];
      const mx = (ax + bx) / 2, my = (ay + by) / 2, len = Math.hypot(bx - ax, by - ay);
      const heading = Math.atan2(by - ay, bx - ax);
      const zTread = Math.max(az, bz);
      // A tread: deep stone slab, with a little snow on top.
      const tread = new THREE.BoxGeometry(len + 0.06, 0.32, st.w);
      tread.rotateY(heading); tread.translate(mx, zTread - 0.14, -my);
      body.push(clean(tint(tread, STONE[j % 3])));
      if (Math.abs(zTread - lastZ) > 0.05) {
        const sn = new THREE.BoxGeometry(len * 0.8, 0.06, st.w * 0.9); sn.rotateY(heading); sn.translate(mx, zTread + 0.04, -my);
        snow.push(clean(sn)); lastZ = zTread;
      }
      // Railings on both edges.
      for (const side of [0, 1]) {
        if (st.kind === 'swoop' && j === 1) continue;   // no rail across the top landing
        const s = side ? 1 : -1, nx = -Math.sin(heading) * s * (hw - 0.1), ny = Math.cos(heading) * s * (hw - 0.1);
        if (st.kind === 'spiral' && side === 0 && j > 1 && j < P.length - 2) continue;   // inner edge hugs the column
        rails[side].push(V(mx + nx, my + ny, zTread + 1.0));
        if (j % 4 === 0) { const post = new THREE.CylinderGeometry(0.04, 0.04, 1.0, 4); post.translate(mx + nx, zTread + 0.5, -(my + ny)); body.push(clean(tint(post, IRON))); }
      }
      // Swoop stairs stand on stone piers.
      if (st.kind === 'swoop' && j % 16 === 8) {
        const ground = L.terrainHeight(mx, my);
        const h = zTread - ground;
        if (h > 0.8) { const pier = new THREE.CylinderGeometry(0.28, 0.4, h, 8); pier.translate(mx, ground + h / 2 - 0.2, -my); body.push(clean(tint(pier, '#8d8f98'))); }
      }
    }
    for (const rail of rails) {
      if (rail.length < 4) continue;
      body.push(sweep(rail.filter((_, i) => i % 2 === 0 || i === rail.length - 1), 0.05, IRON, { radial: 5, tubular: Math.min(200, rail.length * 2) }));
      // Curly scroll where the railing ends at the bottom.
      const b = rail[st.kind === 'spiral' ? 0 : rail.length - 1];
      const curl = sweep(curlPoints(1.3, 0.3, 0, 20).map((p) => new THREE.Vector3(p.x, p.z * 0.2, p.z)), 0.045, IRON, { radial: 4, tubular: 24 });
      curl.rotateX(Math.PI / 2); curl.translate(b.x, b.y - 0.3, b.z);
      body.push(curl);
    }
    if (st.kind === 'spiral') {
      // The column: stone drum, a pointed snowy cap and a lantern.
      const [cx, cy] = st.col, h = st.zTop - st.zBot + 2.4;
      const col = new THREE.CylinderGeometry(0.5, 0.65, h, 10); col.translate(cx, st.zBot + h / 2, -cy);
      body.push(clean(tint(col, '#9a8f86')));
      const cone = new THREE.ConeGeometry(1.0, 2.2, 10); cone.translate(cx, st.zBot + h + 1.0, -cy);
      body.push(clean(tint(cone, pick(r, ['#c8423a', '#3f7f8c', '#8a5a9e', '#d9a441']))));
      const capSnow = new THREE.SphereGeometry(0.85, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5); capSnow.scale(1, 0.6, 1); capSnow.translate(cx, st.zBot + h + 0.15, -cy);
      snow.push(clean(capSnow));
      const lantern = new THREE.SphereGeometry(0.32, 10, 8); lantern.scale(1, 1.3, 1); lantern.translate(cx, st.zBot + h - 0.3, -cy);
      glow.push(clean(tint(lantern, '#ffd27a')));
      colliders.push({ x: cx, y: cy, r: 0.6, zMin: st.zBot - 1, zMax: st.zTop + 4 });
    } else {
      // Lanterns at the top and bottom of a swoop stair.
      const t = P[0], b = P.at(-1);
      putLamp(t[0] - Math.sin(Math.atan2(t[1], t[0])) * 1.6, t[1] + Math.cos(Math.atan2(t[1], t[0])) * 1.6, t[2], Math.atan2(t[1], t[0]) + Math.PI);
      putLamp(b[0] + Math.cos(Math.atan2(b[1], b[0])) * 2.7, b[1] + Math.sin(Math.atan2(b[1], b[0])) * 2.7, b[2], Math.atan2(b[1], b[0]));
    }
  }
  const g = new THREE.Group();
  const bodyMesh = new THREE.Mesh(mergeGeometries(body), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  g.add(bodyMesh, new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })), new THREE.Mesh(mergeGeometries(snow), SNOW));
  return g;
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

// A low iron fence along the top of each retaining wall where the drop is real, open at
// stair tops and Zig-Zag arrivals, with a lantern on every eighth post.
function wallFences(L) {
  const body = [], glow = [];
  const IRON = '#2d2d2d';
  const gaps = [];   // [level id, angle, half-width in metres] where the fence must stay open
  for (const st of L.stairPaths) {
    const top = st.kind === 'spiral' ? st.pts.at(-1) : st.pts[0];
    gaps.push([st.hi, Math.atan2(top[1], top[0]), 4.5]);
  }
  for (const rp of L.ramps) gaps.push([rp.hi.id, rp.a1, 9]);
  for (let i = 1; i < L.levels.length; i++) {
    const lv = L.levels[i], lo = L.levels[i - 1], rb = lv.outer - 0.35;
    const step = 2.4 / rb;
    let prev = null, n = 0;
    for (let a = -Math.PI; a < Math.PI; a += step) {
      const open = lv.zAt(a) - lo.zAt(a) < 1.4 || gaps.some(([id, ga, hw]) => id === lv.id && angDist(a, ga) < hw / rb);
      if (open) { prev = null; continue; }
      const z = lv.zAt(a), x = rb * Math.cos(a), y = rb * Math.sin(a);
      const post = new THREE.CylinderGeometry(0.06, 0.08, 1.0, 5); post.translate(x, z + 0.5, -y);
      body.push(clean(tint(post, IRON)));
      if (prev) {
        for (const h of [0.45, 0.95]) {
          const rail = sweep([V(prev[0], prev[1], prev[2] + h), V(x, y, z + h)], 0.035, IRON, { radial: 4, tubular: 1 });
          body.push(rail);
        }
      }
      if (n++ % 8 === 0) {
        const lan = new THREE.SphereGeometry(0.17, 8, 6); lan.scale(1, 1.3, 1); lan.translate(x, z + 1.22, -y);
        glow.push(clean(tint(lan, '#ffd27a')));
        const cap = new THREE.ConeGeometry(0.2, 0.22, 6); cap.translate(x, z + 1.5, -y);
        body.push(clean(tint(cap, IRON)));
      }
      prev = [x, y, z];
    }
  }
  const g = new THREE.Group();
  if (body.length) g.add(new THREE.Mesh(mergeGeometries(body), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })));
  if (glow.length) g.add(new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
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
  // Rooftop station on the clock tower: a little wheelhouse with a snowy cap and a pulley.
  const red = new THREE.MeshStandardMaterial({ color: '#7a2d2a' });
  const house = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.3, 3.2, 10), new THREE.MeshStandardMaterial({ color: '#d9a441' }));
  house.position.set(a.x, a.y + 1.6, a.z); house.castShadow = true; g.add(house);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(2.9, 2.2, 10), red); cap.position.set(a.x, a.y + 4.3, a.z); g.add(cap);
  const capSnow = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), SNOW);
  capSnow.scale.set(1, 0.45, 1); capSnow.position.set(a.x, a.y + 3.4, a.z); g.add(capSnow);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 4.5, 8), red);
  post.position.set(a.x + 1.5, a.y + 5.2, a.z); g.add(post);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.14, 6, 16), new THREE.MeshStandardMaterial({ color: '#2d2d2d' }));
  wheel.position.set(a.x + 1.5, a.y + 7.4, a.z); wheel.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x); g.add(wheel);
  const a2 = a.clone().add(new THREE.Vector3(1.5, 7.4, 0));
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
