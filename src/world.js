import { xmasTree, decoMaterial } from './xmastree.js';
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { lairTextures, texMat } from './lairmats.js';
import { V, rng, tint, clean, ribbon, brickTexture, canvasTexture } from './util3d.js';
import { singleHouse } from './houses.js';
import { applySnowLook, SNOW_UNIFORMS } from './snow/look.js';
import { curlyLamp, topiary, candyCane, sweep, curlPoints } from './whimsy.js';
import { placeLandmark } from './landmarks.js';
import { inLot, angDist } from './layout.js';
import { BUILD, setSurf, SURF, prepParts } from './buildmat.js';
import { chunkInstanced } from './chunks.js';

const SNOW = applySnowLook(new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.95 }));
// Streets are packed snow over cobbles: the stones show through in worn tracks (see look.js).
const STREET_MATS = new Map();
const streetMat = (kind, width) => {
  const key = kind + width;
  if (!STREET_MATS.has(key)) STREET_MATS.set(key, applySnowLook(new THREE.MeshStandardMaterial({ color: kind === 'lane' ? '#e9e7ee' : '#e2e0e8', roughness: 0.9 }), { street: true, halfW: width / 2, sparkle: '0.45', relief: '0.5' }));
  return STREET_MATS.get(key);
};
// Squares: cobbles laid across the whole disk (local x, y as the pattern coordinates).
const withPlazaUV = (g) => {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i); uv[i * 2 + 1] = p.getZ(i); }
  g.setAttribute('aStreetUV', new THREE.BufferAttribute(uv, 2));
  return g;
};
const HILL = applySnowLook(new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.95 }), { wall: true, cliffs: true });

// Street-lamp positions, collected by the dressing functions; warm light pools go under them.
const LAMP_POOLS = [];
const TREE_SPOTS = [];
// Trees beside the ski run down Mount Crumpit ([x, y, ground z, scale], layout coordinates): the
// skis crash into them. (The forest has no other colliders out there.)
const SKI_TREES = [];
const FENCE_TOPS = [];  // [x, y, z] along fences at the top of banks and walls   // [three x, three z, ground y, scale] for trees that shed snow
// Night lights. Pools of lamplight and the glow spilling from windows are baked into a top-down
// light map that every snow, street and hillside surface adds at night (so the light follows
// slopes and steps). The lamps themselves get soft halos.
function lampHeight(L, p) { return p[2] ?? Math.max(0, L.topSurface(p[0], p[1])); }
// Where a lamp's light comes from: its globe ([x, y, ground z?, globe height above ground?]).
function globeZ(L, p) { return lampHeight(L, p) + (p[3] ?? 3.9); }
function lampPools(L) {
  // A soft glow shell round every lamp globe: brightest facing you, fading smoothly to nothing
  // at the rim, so lamps bloom gently instead of looking like flat painted eggs.
  const geo = new THREE.SphereGeometry(1, 16, 12);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color('#ffb868') } },
    vertexShader: `varying float vF;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * normal), v = normalize(cameraPosition - wp.xyz);
        vF = max(dot(n, v), 0.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `uniform vec3 uColor; varying float vF;
      void main() { float a = pow(vF, 2.2) * 0.5; gl_FragColor = vec4(uColor * a, a); }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, LAMP_POOLS.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(2.0, 2.0, 2.0);
  LAMP_POOLS.forEach((p, i) => mesh.setMatrixAt(i, m.compose(V(p[0], p[1], globeZ(L, p)), q, sc)));
  mesh.renderOrder = 3; mesh.frustumCulled = false;
  const g = new THREE.Group(); g.add(mesh);
  return g;
}
function bakeNightLight(L) {
  const X0 = -640, X1 = 260, Y0 = -340, Y1 = 340;   // same box as the snow AO map
  const W = 1536, H = Math.round((W * (Y1 - Y0)) / (X1 - X0)), sc = W / (X1 - X0);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  const px = (x, y) => [(x - X0) * sc, (Y1 - y) * sc];
  const pool = (x, y, r, rgb, a) => {
    const [cx, cy] = px(x, y), R = r * sc, gr = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(0.35, `rgba(${rgb},${a * 0.55})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
  };
  for (const p of LAMP_POOLS) { pool(p[0], p[1], 6, '255,170,85', 0.55); pool(p[0], p[1], 16, '255,140,60', 0.3); }   // a bright heart and a wide soft fall-off
  // Window light spilling onto the snow in front of every building (shops and marquees brighter).
  // (The WebGPU renderer draws each window's own pool instead, in step with its light: gpuglass.js.)
  const gpuQ = new URLSearchParams(location.search), perWindow = gpuQ.get('gpu') !== '0';
  if (!perWindow) for (const b of [...L.houses, ...(L.fillers ?? [])]) {
    const f = (b.d ?? b.size) / 2 + 1.6, big = b.marquee ? 1.7 : 1;
    const fx = b.x + Math.cos(b.facing) * f, fy = b.y + Math.sin(b.facing) * f;
    pool(fx, fy, ((b.w ?? b.size) * 0.45 + 1.2) * big, b.kind === 'shop' ? '255,165,80' : '255,155,70', b.kind === 'shop' ? 0.2 : 0.12);
    pool(b.x, b.y, ((b.w ?? b.size) * 0.7 + 2) * big, '255,160,80', 0.05);
  }
  // Coloured twinkle round the plaza trees.
  for (const pz of L.plazas) if (pz.kind === 'square' || pz.kind === 'court' || pz.kind === 'townsquare') {
    const r = pz.kind === 'townsquare' ? 16 : 5;
    ['255,80,80', '80,200,255', '255,220,90', '120,255,150'].forEach((col, i) => { const a = i * 1.57 + 0.5; pool(pz.x + Math.cos(a) * r * 0.35, pz.y + Math.sin(a) * r * 0.35, r, col, 0.22); });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false; tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  SNOW_UNIFORMS.uLightMap.value = tex;
}

// Everything except the 223 houses and Chuck.
export function buildWorld(L, { lite = false } = {}) {
  LAMP_POOLS.length = 0; TREE_SPOTS.length = 0; FENCE_TOPS.length = 0; SKI_TREES.length = 0;
  const world = new THREE.Group();
  const colliders = []; // {x, y, r, zMin, zMax}
  const animated = [];
  const rand = rng('whoville');

  // ---------- land ----------
  // The hill and its carved shelves come from the layout's 1 m terrain grid: a fine mesh over
  // the hill (stone where it's steep, snow elsewhere). A coarse mesh covers the rest of the
  // world, tucked under the fine one inside the hill's box.
  const HB = 214, inHB = (x, y) => Math.abs(x) < HB && Math.abs(y) < HB;
  const size = 4600, segs = lite ? 300 : 460;
  const ground = new THREE.PlaneGeometry(size, size, segs, segs);
  ground.rotateX(-Math.PI / 2);
  const p = ground.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = -p.getZ(i);
    const rd = L.riverDist(x, y);
    // Inside the hill's box the fine mesh draws the ground; this coarse one (10 m squares) must stay
    // entirely beneath it. A square spans several terraces of the hill, so between its corners it
    // would rise above the lower ones (sloping white sheets you walk through): each corner sits
    // below the lowest ground within a square of it.
    let z;
    if (Math.abs(x) < HB + 12 && Math.abs(y) < HB + 12) {
      let lo = Infinity;
      for (let dy = -11; dy <= 11; dy += 2.75) for (let dx = -11; dx <= 11; dx += 2.75) lo = Math.min(lo, L.terrainHeight(x + dx, y + dy));
      z = Math.abs(x) < HB - 10 && Math.abs(y) < HB - 10 ? lo - 4 : Math.min(lo - 0.5, rd < L.river.half + 6 ? L.landHeight(x, y) - 1.5 : L.terrainHeight(x, y));
    } else z = rd < L.river.half + 6 ? L.landHeight(x, y) - 1.5 : L.terrainHeight(x, y) - L.skiRun.bump(x, y);   // (the ski jump has its own fine patch)
    p.setY(i, z);
  }
  ground.computeVertexNormals();
  const groundMesh = new THREE.Mesh(ground, SNOW);
  groundMesh.receiveShadow = true;
  world.add(groundMesh);
  {
    // (The layout's own grid on phones too: the snow and his feet go by it, and on a coarser one the
    // walls stood up to a metre from where the snow on them ended.)
    const st = 1, n = Math.round((2 * HB) / st), pos = new Float32Array((n + 1) * (n + 1) * 3), wall = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = -HB + i * st, y = -HB + j * st, k = j * (n + 1) + i;
      pos[k * 3] = x; pos[k * 3 + 1] = L.terrainHeight(x, y); pos[k * 3 + 2] = -y;
      // Stone on real walls: faces carved here or right beside here and steeper than ~48°, or anything
      // near vertical. Steep but walkable natural slopes stay snow (stone there read as tilted
      // paving). The shader draws a crisp line where this passes a half (`cliffs`): drawn as it is,
      // the stone faded in from corner to corner, and the snow looked see-through.
      let cut = 0; const sl = L.slopeAt(x, y);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) cut = Math.max(cut, L.cutAt(x + a, y + b));
      wall[k] = Math.max(Math.min(1, Math.max(0, (sl - 1.1) / 0.5)) * Math.min(1, Math.max(0, (cut - 0.5) / 1.0)), Math.min(1, Math.max(0, (sl - 2.0) / 0.8)));
    }
    // A cell straddling a carved step (a retaining wall, the drop between two legs of a hairpin)
    // would be drawn as one diagonal slope from the lower level to the upper: a sloping white
    // wedge you walk inside. Those cells are split instead: a flat upper part, a flat lower part
    // and a vertical stone face between them, where the step really is. Natural slopes stay smooth.
    const idx = new Uint32Array(n * n * 6);
    let q = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      // (Split the way the layout splits it.)
      const k = j * (n + 1) + i, G = L.grid, f = G.flip?.[Math.round((-HB + j - G.y0) / G.s) * G.nx + Math.round((-HB + i - G.x0) / G.s)];
      idx.set(f ? [k, k + 1, k + n + 2, k, k + n + 2, k + n + 1] : [k, k + 1, k + n + 1, k + 1, k + n + 2, k + n + 1], q); q += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aWall', new THREE.BufferAttribute(wall, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
    const hill = new THREE.Mesh(g, HILL);
    hill.receiveShadow = true; hill.castShadow = true;
    world.add(hill);
  }

  // River: icy water in its channel.
  // The coarse ground grid can't draw smooth banks, so the river gets its own fine mesh:
  // snowy banks sloping down to a frozen surface, with rounded pond-like ends.
  const rv = L.river, BANK = rv.half + 17;
  const fine = (zFn, keep, stepM = 2) => {
    const R = rv.r + BANK, n = Math.ceil((2 * R) / stepM), pos = [], idx = [], ok = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = -R + i * stepM, y = -R + j * stepM;
      pos.push(x, zFn(x, y), -y); ok.push(keep(x, y));
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = j * (n + 1) + i, quad = [q, q + 1, q + n + 1, q + n + 2];
      if (!quad.every((k) => ok[k])) continue;
      idx.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1);   // wound to face up
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  const banks = new THREE.Mesh(fine((x, y) => L.landHeight(x, y) + 0.01, (x, y) => L.riverDist(x, y) < BANK && !inHB(x - 1, y - 1) && !inHB(x + 1, y + 1)), SNOW);
  banks.receiveShadow = true; world.add(banks);
  const ice = canvasTexture(256, 256, (c, w) => {
    c.fillStyle = '#bfe0f2'; c.fillRect(0, 0, w, w);
    for (let k = 0; k < 40; k++) { c.strokeStyle = `rgba(255,255,255,${0.25 + Math.random() * 0.4})`; c.lineWidth = 1 + Math.random() * 1.5; c.beginPath(); let x = Math.random() * w, y = Math.random() * w; c.moveTo(x, y); for (let s = 0; s < 4; s++) { x += (Math.random() - 0.5) * 60; y += (Math.random() - 0.5) * 60; c.lineTo(x, y); } c.stroke(); }
  });
  ice.wrapS = ice.wrapT = THREE.RepeatWrapping; ice.repeat.set(30, 30);
  const iceGeo = fine(() => -0.7, (x, y) => L.riverDist(x, y) < rv.half + 3, 2);
  const uv = []; const ip = iceGeo.attributes.position;
  for (let i = 0; i < ip.count; i++) uv.push(ip.getX(i) / 400, ip.getZ(i) / 400);
  iceGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const waterMesh = new THREE.Mesh(iceGeo, new THREE.MeshStandardMaterial({ map: ice, color: '#ffffff', roughness: 0.15, metalness: 0.05 }));
  waterMesh.receiveShadow = true;
  world.add(waterMesh);

  // ---------- streets, squares and courts ----------
  // Packed snow over cobbles, laid on the carved shelves. Avenues a touch darker than lanes.
  for (const s of L.streets) {
    // Level across at the street's own height (never tipped up a bank beside it).
    const idx = s.pts.map((_, i) => i).filter((i) => i % 2 === 0 || i === s.len);
    // Level across at the street's height where the ground beside it rises (a bank, a wall: never
    // tipped up it), but where the ground falls away (the outside of a hairpin) the edge follows
    // it down, so the road never floats out over ground he walks on below.
    const edge = (x, y, zc) => { const t = L.topSurface(x, y); return t < zc - 0.05 ? t : zc; };
    const g = ribbon(idx.map((i) => [s.pts[i][0], s.pts[i][1], s.z[i]]), s.width, edge, 0.05);
    const m = new THREE.Mesh(g, streetMat(s.kind === 'lane' ? 'lane' : 'street', s.width));
    m.receiveShadow = true; world.add(m);
  }
  for (const pz of L.plazas) {
    if (pz.kind === 'townsquare') continue;     // drawn with the giant tree
    const disk = new THREE.CircleGeometry(pz.r, 48); disk.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(withPlazaUV(disk), streetMat('plaza', 2000)); m.position.copy(V(pz.x, pz.y, pz.z + 0.045)); m.receiveShadow = true; world.add(m);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(pz.r, 0.18, 5, 48).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#cfc6bd' }));
    rim.position.copy(V(pz.x, pz.y, pz.z + 0.06)); world.add(rim);
  }
  world.add(wallFences(L));

  // Stairs: long straight flights cut into the hillside, and spiral towers.
  world.add(buildStairs(L, colliders));

  // Stoops: steps from front doors that stand above the ground, down along the front.
  world.add(stoops(L));
  world.add(footpaths(L));

  // ---------- drifts and banks ----------
  world.add(driftsAndBanks(L));

  // (The trail from the bridge up to the Overlook and Crumpit has no ribbon of its own: it lies under the
  // snow like everything else out there, and shows as the clear lane through the trees.)

  // ---------- bridge ----------
  world.add(bridgeMesh(L));

  // ---------- landmarks ----------
  world.add(clockTower(L, colliders));
  world.add(giantTree(L, colliders, animated));
  world.add(hooFoods(L, colliders));
  world.add(mainStreetDressing(L, colliders));
  world.add(whimsyDressing(L, colliders));
  const lairGroup = caveMouth(L, colliders, animated); world.add(lairGroup); L.lairGroup = lairGroup;
  world.add(townProps(L, colliders, animated));
  {
    const lamp = curlyLamp(), sb = [], sg = [], sz = L.summit.z;
    for (let k = 0; k < 9; k++) {
      const ang = (k / 9) * Math.PI * 2 + 0.2, rr = 22.5, x = rr * Math.cos(ang), y = rr * Math.sin(ang);
      const m = new THREE.Matrix4().compose(V(x, y, sz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang), new THREE.Vector3(1, 1, 1));
      for (const gg of lamp.body) sb.push(gg.clone().applyMatrix4(m));
      for (const gg of lamp.glow) sg.push(gg.clone().applyMatrix4(m));
      colliders.push({ x, y, r: 0.4, zMin: sz - 1, zMax: sz + 5 });
      LAMP_POOLS.push([x + Math.cos(ang) * 1.5, y + Math.sin(ang) * 1.5]);
    }
    world.add(new THREE.Mesh(mergeGeometries(sb), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })));
    world.add(new THREE.Mesh(mergeGeometries(sg), new THREE.MeshBasicMaterial({ vertexColors: true })));
  }
  world.add(reindeerField(L, colliders, animated));
  world.add(cableCar(L, animated));

  // ---------- forest and mountains ----------
  world.add(forest(L, rand, lite ? 2800 : 6500));
  world.add(skiRunProps(L));
  world.add(mountains(rand));

  bakeSnowAO(L, colliders);
  // Night-only: warm pools of lamplight on the snow.
  const nightLights = lampPools(L);
  world.add(nightLights);
  // Lamp globes (for flakes catching their light): just above each pool, roughly lamp height.
  bakeNightLight(L);
  const lampGlobes = LAMP_POOLS.map((p) => V(p[0], p[1], globeZ(L, p)));
  // Points along the tops of walls and banks, for snow streaming off in strong wind.
  const wallTops = FENCE_TOPS.filter((_, i) => i % 2 === 0).map(([x, y, z]) => [x, -y, z]);
  return { world, colliders, animated, nightLights, lampGlobes, trees: TREE_SPOTS.slice(), wallTops, skiTrees: SKI_TREES.slice() };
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
  const z = L.summit.z;
  const g = new THREE.Group();
  // Built from the town's patterned building surfaces (brick drum, stucco shaft, shingled dome,
  // stone trim), merged into one mesh, with arched doors, lit windows and a gold finial.
  const body = [], glow = [];
  const B = (geom, color, surf, y, x = 0, zz = 0) => { geom.translate(x, z + y, zz); body.push(setSurf(clean(tint(geom, color)), surf)); return geom; };
  const G = (geom, color, y, x = 0, zz = 0) => { geom.translate(x, z + y, zz); glow.push(clean(tint(geom, color))); };
  B(new THREE.CylinderGeometry(15, 17, 12, 48, 4), '#c9575c', SURF.brick, 6);
  B(new THREE.CylinderGeometry(17.3, 17.6, 1.2, 48), '#b9b2aa', SURF.stone, 0.6);                 // plinth
  B(new THREE.TorusGeometry(15.2, 0.6, 8, 64).rotateX(Math.PI / 2), '#fff3e6', SURF.stone, 12);    // cornice
  B(new THREE.CylinderGeometry(6.5, 9, 26, 32, 8), '#f2a596', SURF.stucco, 25);
  for (const yy of [16, 24, 32]) B(new THREE.TorusGeometry(9 - ((yy - 12) / 26) * 2.5 + 0.1, 0.22, 6, 48).rotateX(Math.PI / 2), '#fff3e6', SURF.stone, yy);
  B(new THREE.CylinderGeometry(8.5, 6.5, 6, 32, 2), '#c9575c', SURF.brick, 41);
  B(new THREE.TorusGeometry(8.6, 0.35, 6, 48).rotateX(Math.PI / 2), '#fff3e6', SURF.stone, 44);
  B(new THREE.SphereGeometry(7.5, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.4, 1), '#b8434f', SURF.shingles, 44);
  B(new THREE.CylinderGeometry(0.9, 1.3, 1.6, 12), '#e8c25a', SURF.trim, 54.6);
  B(new THREE.ConeGeometry(1.2, 9, 12), '#f4c542', SURF.trim, 58);
  // Arched doors round the drum (dark, recessed), with stone surrounds, leaning with its wall.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6, R = 17 - (2 * 1.2) / 12 + 0.03;
    const dm = new THREE.Object3D(); dm.position.set(Math.cos(a) * R, 0, Math.sin(a) * R); dm.rotation.order = 'YXZ'; dm.rotation.y = -a + Math.PI / 2; dm.rotation.x = -Math.atan(2 / 12); dm.updateMatrix();
    const low = new THREE.BoxGeometry(2.6, 2.6, 0.1); low.translate(0, 1.3, 0);
    const top = new THREE.CircleGeometry(1.3, 20, 0, Math.PI); top.translate(0, 2.6, 0.05);
    for (const gg of [low, top]) B(gg.applyMatrix4(dm.matrix), '#4a2a22', SURF.door, 1.2);
    const arch = new THREE.TorusGeometry(1.45, 0.2, 6, 20, Math.PI); arch.translate(0, 2.6, 0.08); B(arch.applyMatrix4(dm.matrix), '#e7dfd6', SURF.stone, 1.2);
    for (const sd of [-1, 1]) { const jamb = new THREE.BoxGeometry(0.38, 2.6, 0.3); jamb.translate(sd * 1.45, 1.3, 0.08); B(jamb.applyMatrix4(dm.matrix), '#e7dfd6', SURF.stone, 1.2); }
  }
  // Lit windows up the shaft, in three rings.
  for (const [yy, n] of [[20, 8], [28, 8], [36, 6]]) for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + yy, R = 9 - ((yy - 12) / 26) * 2.5 - 0.05;
    const w = new THREE.BoxGeometry(0.9, 1.6, 0.2), dm = new THREE.Object3D(); dm.position.set(Math.cos(a) * R, 0, Math.sin(a) * R); dm.rotation.y = -a + Math.PI / 2; dm.updateMatrix();
    G(w.applyMatrix4(dm.matrix), '#ffcf7a', yy);
    const sill = new THREE.BoxGeometry(1.2, 0.16, 0.4); sill.translate(0, -0.9, 0.1); B(sill.applyMatrix4(dm.matrix), '#fff3e6', SURF.stone, yy);
  }
  prepParts({ body, glow: [] });
  const tm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }); tm.userData.building = 'body';
  const tower = new THREE.Mesh(mergeGeometries(body), tm); tower.castShadow = tower.receiveShadow = true; g.add(tower);
  g.add(new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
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
    m.position.set(Math.cos(a) * 8.9, z + 39.6, Math.sin(a) * 8.9);
    m.lookAt(Math.cos(a) * 20, z + 39.6, Math.sin(a) * 20);
    g.add(m);
  }
  // Colonnade of tall arches on the west side.
  const colBody = [];
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * 0.72 + (i / 6) * Math.PI * 0.56;
    const p = V(Math.cos(a) * 30, Math.sin(a) * 30, z);
    for (const [geo, y, c] of [[new THREE.CylinderGeometry(0.9, 1.1, 21, 20, 4), 11, '#f5d9c8'], [new THREE.BoxGeometry(2.6, 0.8, 2.6), 0.4, '#e7dfd6'], [new THREE.CylinderGeometry(1.35, 0.95, 0.9, 20), 21.6, '#e7dfd6']]) {
      geo.translate(p.x, p.y + y, p.z); colBody.push(setSurf(clean(tint(geo, c)), SURF.stone));
    }
    colliders.push({ x: Math.cos(a) * 30, y: Math.sin(a) * 30, r: 1.4, zMin: z - 1, zMax: z + 22 });
  }
  const beam = new THREE.TorusGeometry(30, 1.0, 10, 80, Math.PI * 0.56); beam.rotateZ(Math.PI * 0.72); beam.rotateX(-Math.PI / 2); beam.translate(0, z + 22, 0);
  colBody.push(setSurf(clean(tint(beam, '#f5d9c8')), SURF.stone));
  prepParts({ body: colBody, glow: [] });
  const cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }); cm.userData.building = 'body';
  const colonnade = new THREE.Mesh(mergeGeometries(colBody), cm); colonnade.castShadow = colonnade.receiveShadow = true; g.add(colonnade);
  colliders.push({ x: 0, y: 0, r: 17.5, zMin: z - 1, zMax: z + 60 });
  return g;
}

// The North Bridge: a stone arch with a plank deck, lantern posts and garlands (also shown in the
// design studio).
export function bridgeMesh(L) {
  const b = L.bridge, bparts = [], bglow = [], N = 30;
  const deckH = (y) => Math.max(0, ...L.surfaces(b.x, y).filter((z) => z > 0.1));
  for (let i = 0; i < N; i++) {
    const y0 = b.y0 + ((b.y1 - b.y0) * i) / N, y1 = b.y0 + ((b.y1 - b.y0) * (i + 1)) / N;
    const ym = (y0 + y1) / 2, h = deckH(ym);
    // An arch: the stone body reaches the banks at the ends and thins over the ice.
    const t = (ym - b.y0) / (b.y1 - b.y0), under = Math.max(0.7, (h - L.landHeight(b.x + b.half, ym)) * Math.pow(Math.abs(2 * t - 1), 3));
    const stone = new THREE.BoxGeometry(b.half * 2, under, y1 - y0 + 0.05); stone.translate(b.x, h - 0.2 - under / 2, -ym);
    bparts.push(setSurf(clean(tint(stone, i % 2 ? '#cfc6bd' : '#c4bab0')), SURF.stone));
    const deck = new THREE.BoxGeometry(b.half * 2 - 0.6, 0.12, y1 - y0 + 0.05); deck.translate(b.x, h - 0.06, -ym);
    bparts.push(setSurf(clean(tint(deck, '#9a6b47')), SURF.wood));
    for (const side of [-1, 1]) {
      const cap = new THREE.BoxGeometry(0.45, 0.85, y1 - y0 + 0.05); cap.translate(b.x + side * (b.half - 0.22), h + 0.42, -ym);
      bparts.push(setSurf(clean(tint(cap, '#e7dfd6')), SURF.stone));
      if (i % 6 === 0 || i === N - 1) {
        const post = new THREE.BoxGeometry(0.7, 1.5, 0.7); post.translate(b.x + side * (b.half - 0.22), h + 0.75, -ym);
        bparts.push(setSurf(clean(tint(post, '#d9cfc4')), SURF.stone));
        const lan = new THREE.SphereGeometry(0.22, 8, 6); lan.scale(1, 1.3, 1); lan.translate(b.x + side * (b.half - 0.22), h + 1.75, -ym);
        bglow.push(clean(tint(lan, '#ffd27a')));
        LAMP_POOLS.push([b.x + side * (b.half - 0.22), ym, h, 1.75]);
      }
    }
  }
  // Garlands draped along both parapets.
  for (const side of [-1, 1]) {
    const pts = [];
    for (let k = 0; k <= 40; k++) { const y = b.y0 + ((b.y1 - b.y0) * k) / 40; pts.push(V(b.x + side * (b.half + 0.02), y, deckH(y) + 0.75 - 0.25 * Math.abs(Math.sin(k * Math.PI / 6.67)))); }
    bparts.push(setSurf(sweep(pts, 0.09, '#2f6b33', { radial: 6, tubular: 120 }), SURF.garland));
  }
  // (Tagged with wall surfaces: on WebGPU the bridge gets the baked materials, stone and planks.)
  prepParts({ body: bparts, glow: [] });
  const bridgeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }); bridgeMat.userData.building = 'body';
  const bridge = new THREE.Mesh(mergeGeometries(bparts), bridgeMat);
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(mergeGeometries(bglow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  bridge.castShadow = true; bridge.receiveShadow = true; grp.add(bridge);
  return grp;
}

export function giantTree(L, colliders = [], animated = []) {
  const [x, y] = L.landmarks.tree.pos;
  const g = new THREE.Group();
  const plaza = new THREE.CircleGeometry(L.square.radius, 64); plaza.rotateX(-Math.PI / 2);
  const pm = new THREE.Mesh(withPlazaUV(plaza), streetMat('plaza', 2000)); pm.position.copy(V(x, y, 0.05)); pm.receiveShadow = true; g.add(pm);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(12, 0.6, 6, 40).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#b9505a' }));
  ring.position.copy(V(x, y, 0.4)); g.add(ring);
  // The tree: whorls of drooping, pointed boughs heaped with snow, round a twisted trunk, its top
  // curling over in a Seussian lean. Built in three.js coords about (0, 0, 0), then placed.
  const r = rng('giant-tree'), TAU2 = Math.PI * 2, TOP = 31.5;
  const env = (h) => Math.max(0.4, 11.5 * Math.pow(1 - (h - 3.5) / (TOP - 3.5), 0.92));     // bough reach at height h
  const lean = (h) => { const t = Math.max(0, (h - 18) / (TOP - 18)); return [2.6 * t * t * t, 0]; };   // the curl at the top
  const green = [], snowParts = [], tips = [];
  const C = new THREE.Color(), shades = ['#2b7343', '#2f7d46', '#27693e', '#34864c'];
  const bough = (h, ang, len, wid, droop, shade) => {
    const S = 9, A = 5, pos = [], col = [], uvs = [], idx = [], [lx, lz] = lean(h);
    const ca = Math.cos(ang), sa = Math.sin(ang), px = -sa, pz = ca;
    C.set(shade);
    const at = (s, t, lift = 0) => {
      const d = 0.6 + s * len, w = wid * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, s * 1.05))) * (1 - s * 0.55);
      const hh = h + 0.5 * (1 - s) - droop * s * s * len * 0.32 + (1 - t * t) * w * 0.28 + lift;
      return [lx + ca * d + px * t * w, hh, lz + sa * d + pz * t * w];
    };
    for (let i = 0; i <= S; i++) for (let j = 0; j <= A; j++) {
      const s = i / S, t = (j / A) * 2 - 1, p = at(s, t);
      pos.push(...p); const k = 0.75 + 0.35 * s; col.push(C.r * k, C.g * k, C.b * k); uvs.push(ang / TAU2, 1 - s);
    }
    for (let i = 0; i < S; i++) for (let j = 0; j < A; j++) { const q = i * (A + 1) + j; idx.push(q, q + A + 1, q + 1, q + 1, q + A + 1, q + A + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx); green.push(g.toNonIndexed());
    // Snow heaped along the top of the bough (a narrower ridge, lifted).
    const sp = [], su = [], sc = [], si = [], SS = 6;
    for (let i = 0; i <= SS; i++) for (let j = 0; j <= 2; j++) {
      const s = 0.2 + (i / SS) * 0.55, t = (j - 1) * 0.28, p = at(s, t, 0.06 + (j === 1 ? 0.1 : 0) * Math.sin(Math.PI * i / SS));
      sp.push(...p); su.push(ang / TAU2, 1); sc.push(0.96, 0.97, 1.0);
    }
    for (let i = 0; i < SS; i++) for (let j = 0; j < 2; j++) { const q = i * 3 + j; si.push(q, q + 3, q + 1, q + 1, q + 3, q + 4); }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2));
    sg.setIndex(si); snowParts.push(sg.toNonIndexed());
    tips.push(at(0.9, 0, -0.15));
  };
  const WH = 15;
  for (let k = 0; k < WH; k++) {
    const h = 3.6 + (k / (WH - 1)) * (TOP - 5.5) + (r() - 0.5) * 0.4, R = env(h), n = Math.max(5, Math.round(R * 1.9 + 4)), off = r() * TAU2;
    for (let b = 0; b < n; b++) {
      const ang = off + (b / n) * TAU2 + (r() - 0.5) * 0.2;
      bough(h, ang, R * (0.85 + r() * 0.25), Math.max(0.6, R * 0.42), 0.9 + r() * 0.4, shades[(k + b) % 4]);
    }
  }
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, userData: { tree: true } });
  const bg2 = mergeGeometries([...green, ...snowParts]); bg2.computeVertexNormals();
  const boughs = new THREE.Mesh(bg2, treeMat);
  boughs.castShadow = true; boughs.receiveShadow = true;
  boughs.position.copy(V(x, y, 0)); g.add(boughs);
  // A twisted trunk, flaring at the foot.
  const tg = new THREE.CylinderGeometry(0.9, 1.9, 7, 14, 8);
  { const P = tg.attributes.position; for (let i = 0; i < P.count; i++) { const yy = P.getY(i), a = 0.35 * (yy + 3.5); const xx = P.getX(i), zz = P.getZ(i); P.setXYZ(i, xx * Math.cos(a) - zz * Math.sin(a), yy, xx * Math.sin(a) + zz * Math.cos(a)); } tg.computeVertexNormals(); }
  const trunk = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ color: '#5e3b22', roughness: 0.95 }));
  trunk.position.copy(V(x, y, 3.5)); g.add(trunk);

  // ---- Ornaments: whimsical, every one hanging from a bough tip on a thread ----
  const orn = [], glow = [], tipsLeft = tips.filter(() => r() < 0.55);
  const PAL = ['#e63946', '#f4d35e', '#4cc9f0', '#f72585', '#ffffff', '#ff9f1c', '#8a5cf6', '#2ec4b6'];
  const pick2 = () => PAL[Math.floor(r() * PAL.length)];
  const stripy = (geo, c1, c2, turns, bands) => {   // spiral stripes, painted per vertex
    const P = geo.attributes.position, cols = new Float32Array(P.count * 3), a = new THREE.Color(c1), b2 = new THREE.Color(c2);
    geo.computeBoundingBox(); const y0 = geo.boundingBox.min.y, hgt = geo.boundingBox.max.y - y0 || 1;
    for (let i = 0; i < P.count; i++) { const u = Math.atan2(P.getZ(i), P.getX(i)) / TAU2 + ((P.getY(i) - y0) / hgt) * turns; const c = Math.floor(u * bands * 2) % 2 ? a : b2; cols.set([c.r, c.g, c.b], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3)); return geo;
  };
  const lathe = (prof, segs = 16) => new THREE.LatheGeometry(prof.map(([rr, yy]) => new THREE.Vector2(rr, yy)), segs);
  const kinds = [
    (s) => stripy(new THREE.SphereGeometry(0.42 * s, 16, 12), pick2(), '#ffffff', 1.5, 3),                               // spiral bauble
    (s) => stripy(lathe([[0, -0.9], [0.18, -0.7], [0.42, -0.3], [0.45, 0], [0.3, 0.3], [0.08, 0.55], [0, 0.6]].map(([a, b]) => [a * s, b * s])), pick2(), pick2(), 0, 4),   // onion dome
    (s) => stripy(lathe([[0, -1.1], [0.1, -0.8], [0.32, -0.25], [0.36, 0.05], [0.2, 0.32], [0, 0.4]].map(([a, b]) => [a * s, b * s])), pick2(), '#fff6ea', 2.5, 2),   // teardrop
    (s) => { const bx = new THREE.BoxGeometry(0.55 * s, 0.5 * s, 0.55 * s); const t = tint(bx, pick2()); return t; },         // a tiny present
    (s) => { const sh = new THREE.Shape(); for (let q = 0; q <= 10; q++) { const a = (q / 10) * TAU2 + Math.PI / 2, rr = q % 2 ? 0.22 * s : 0.55 * s; q ? sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); } return tint(new THREE.ExtrudeGeometry(sh, { depth: 0.12 * s, bevelEnabled: false }), '#ffd166'); },   // star
  ];
  for (const [tx, ty, tz] of tipsLeft) {
    const drop = 0.4 + r() * 0.6, kind = Math.floor(r() * (kinds.length + 1)), s = 1.3 + r() * 1.0;
    const thread = new THREE.CylinderGeometry(0.015, 0.015, drop, 3); thread.translate(tx, ty - drop / 2, tz); orn.push(clean(tint(thread, '#d8c69a')));
    let geo;
    if (kind === kinds.length) {   // a candy cane, hooked over the bough
      for (const cg of candyCane(r)) { cg.scale(0.45, 0.45, 0.45); cg.rotateY(r() * TAU2); cg.translate(tx, ty - drop - 0.9, tz); orn.push(clean(cg)); }
      continue;
    }
    geo = kinds[kind](s);
    geo.rotateY(r() * TAU2); geo.computeBoundingBox();
    geo.translate(tx, ty - drop - geo.boundingBox.max.y, tz);
    orn.push(clean(geo));
    const cap = new THREE.CylinderGeometry(0.07 * s, 0.09 * s, 0.12 * s, 8); cap.translate(tx, ty - drop, tz); orn.push(clean(tint(cap, '#d4a72c')));
  }
  if (orn.length) {
    const om = new THREE.Mesh(mergeGeometries(orn), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.25 }));
    om.position.copy(V(x, y, 0)); om.castShadow = true; g.add(om);
  }
  // A string of glowing bulbs spiralling up round the tree (each gets a twinkling halo at night).
  const bulbsAt = [];
  for (let t = 0; t < 1; t += 0.0045) {
    const h = 4 + t * (TOP - 7), a = t * TAU2 * 6.5, R = env(h) * 0.86, [lx, lz] = lean(h);
    bulbsAt.push([lx + Math.cos(a) * R, h - 0.35 * Math.abs(Math.sin(a * 7)), lz + Math.sin(a) * R]);
  }
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial(), bulbsAt.length);
  const mm = new THREE.Matrix4(), BUL = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
  bulbsAt.forEach(([bx, by, bz], i) => { bulbs.setMatrixAt(i, mm.makeTranslation(x + bx, by, -y + bz)); bulbs.setColorAt(i, new THREE.Color(BUL[i % 6])); });
  g.add(bulbs);
  // The topper: a big golden star on a corkscrew stem, spinning slowly.
  const [lx, lz] = lean(TOP);
  const helix = []; for (let q = 0; q <= 40; q++) { const t = q / 40; helix.push(new THREE.Vector3(x + lx + Math.cos(t * TAU2 * 3) * 0.25, TOP - 0.3 + t * 2.2, -y + lz + Math.sin(t * TAU2 * 3) * 0.25)); }
  g.add(new THREE.Mesh(sweep(helix, 0.08, '#d4a72c', { radial: 6, tubular: 60 }), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.3 })));
  const ss = new THREE.Shape(); for (let q = 0; q <= 10; q++) { const a = (q / 10) * TAU2 + Math.PI / 2, rr = q % 2 ? 0.75 : 1.9; q ? ss.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : ss.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  const sgeo = new THREE.ExtrudeGeometry(ss, { depth: 0.4, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.12, bevelSegments: 2 }); sgeo.translate(0, 0, -0.2);
  const star = new THREE.Mesh(sgeo, new THREE.MeshBasicMaterial({ color: '#ffe066' }));
  star.position.set(x + lx, TOP + 3.6, -y + lz); g.add(star);
  animated.push((t) => { star.rotation.y = t * 0.8; });
  colliders.push({ x, y, r: 11.5, zMin: -1, zMax: 37 });
  return g;
}

function hooFoods(L, colliders) {
  const lot = L.hooFoods, g = new THREE.Group();
  if (!lot) return g;
  const sign = canvasTexture(512, 128, (c, w, h) => {
    c.fillStyle = '#7a2d2a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff3c4'; c.font = 'bold 76px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('HOO FOODS', w / 2, h / 2 + 4);
  });
  // A big painted board on two posts in front of the shop, facing the street.
  const fx = Math.cos(lot.facing), fy = Math.sin(lot.facing), out = lot.d / 2 + 1.0;
  const cx = lot.x + fx * out, cy = lot.y + fy * out;
  const face = new THREE.Group(); face.position.copy(V(cx, cy, lot.z)); face.rotation.y = lot.facing + Math.PI / 2; g.add(face);
  const s = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.75), new THREE.MeshBasicMaterial({ map: sign, side: THREE.DoubleSide }));
  s.position.set(0, 4.6, 0.09); face.add(s);
  const back = new THREE.Mesh(new THREE.BoxGeometry(7.4, 2.1, 0.15), new THREE.MeshStandardMaterial({ color: '#4a2a1a' }));
  back.position.set(0, 4.6, 0); face.add(back);
  for (const dx of [-3.2, 3.2]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 3.6, 6), new THREE.MeshStandardMaterial({ color: '#4a2a1a' }));
    p.position.set(dx, 1.8, 0); face.add(p);
    colliders.push({ x: cx - fy * dx, y: cy + fx * dx, r: 0.3, zMin: lot.z - 1, zMax: lot.z + 6 });
  }
  const snowTop = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.25, 0.5), SNOW); snowTop.position.set(0, 5.75, 0); face.add(snowTop);
  return g;
}

// Lamp posts and garlands strung across Main Street (as in the film's street shot).
function mainStreetDressing(L, colliders) {
  const g = new THREE.Group();
  const st = L.streetById.main;
  if (!st) return g;
  const bulbColors = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585'];
  const bulbs = [], off = st.halfW + 1.2;
  for (let d = 10; d < st.len - 6; d += 14) {
    const [x, y] = st.pts[d], [px, py] = st.pts[d - 1], tl = Math.hypot(x - px, y - py) || 1, nx = -(y - py) / tl, ny = (x - px) / tl;
    const ends = [];
    for (const side of [-1, 1]) {
      const qx = x + nx * off * side, qy = y + ny * off * side;
      if ((L.lots ?? []).some((l) => inLot(l, qx, qy, 0.3))) { ends.push(null); continue; }
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 5, 8), new THREE.MeshStandardMaterial({ color: '#2d3a2e' }));
      post.position.copy(V(qx, qy, 2.5)); g.add(post);
      LAMP_POOLS.push([qx, qy, undefined, 5.2]);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffc77a' }));
      lamp.position.copy(V(qx, qy, 5.2)); g.add(lamp);
      const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.15, 8, 20), new THREE.MeshStandardMaterial({ color: '#2f7d46', userData: { garland: true } }));
      wreath.position.copy(V(qx, qy, 3.8)); wreath.rotation.y = Math.atan2(ny, nx); g.add(wreath);
      colliders.push({ x: qx, y: qy, r: 0.4, zMin: -1, zMax: 6 });
      ends.push([qx, qy]);
    }
    if (!ends[0] || !ends[1]) continue;
    // Garland across the street with a sag.
    const pts = [];
    for (let k = 0; k <= 16; k++) { const s = k / 16; pts.push(V(ends[0][0] + (ends[1][0] - ends[0][0]) * s, ends[0][1] + (ends[1][1] - ends[0][1]) * s, 4.9 - 1.0 * Math.sin(Math.PI * s))); }
    const curve = new THREE.CatmullRomCurve3(pts);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.22, 8), new THREE.MeshStandardMaterial({ color: '#2f7d46', userData: { garland: true } })));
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
  const clearSpot = (x, y, d) => clearOfHouses(x, y, d) && !L.plazaAt(x, y, 0.5) && !L.nearStair(x, y, 1.2) && !L.nearPath?.(x, y, 2.2) && (() => { const ns = L.nearestStreet(x, y, 9); return !ns || ns.d > ns.s.halfW + 0.4; })();
  L.streets.forEach((st, si) => {
    if (st.id === 'main') return;
    // Each street gets a theme: curly lamps everywhere; lanes add topiaries or candy canes.
    const theme = st.kind === 'lane' ? (si % 2 ? 'topiary' : 'candy') : 'lamps';
    let side = 1;
    for (let d = 8; d < st.len - 5; d += 17) {
      const [x, y] = st.pts[d], [px, py] = st.pts[d - 1], tl = Math.hypot(x - px, y - py) || 1, nx = -(y - py) / tl, ny = (x - px) / tl;
      const z = st.z[d], off = st.halfW + 0.9;
      const lx = x + nx * off * side, ly = y + ny * off * side;
      if (clearSpot(lx, ly, 0.3) && Math.abs(L.terrainHeight(lx, ly) - z) < 0.5) {
        place(lamp.body, lx, ly, z, Math.atan2(-ny * side, -nx * side), body);
        place(lamp.glow, lx, ly, z, Math.atan2(-ny * side, -nx * side), glow);
        colliders.push({ x: lx, y: ly, r: 0.4, zMin: z - 1, zMax: z + 5 });
        lampSpots.push([lx - nx * side * 1.5, ly - ny * side * 1.5]);
      }
      if (theme !== 'lamps') {
        const e = Math.min(st.len, d + 8), [qx0, qy0] = st.pts[e];
        const qx = qx0 - nx * (off + 0.2) * side, qy = qy0 - ny * (off + 0.2) * side, qz = st.z[e];
        if (clearSpot(qx, qy, 0.4) && Math.abs(L.terrainHeight(qx, qy) - qz) < 0.5) {
          place(theme === 'topiary' ? topiary(r) : candyCane(r), qx, qy, qz, theme === 'topiary' ? r() * 6 : Math.atan2(ny * side, nx * side), body);
          colliders.push({ x: qx, y: qy, r: 0.6, zMin: qz - 1, zMax: qz + 3.5 });
        }
      }
      side = -side;
    }
  });
  // Arches over Main Street, each with a hanging lantern.
  const archColors = ['#7b2d5e', '#2d6b7b'];
  const mst = L.streetById.main;
  if (mst) [0.25, 0.8].forEach((frac, k) => {
    const d = Math.floor(mst.len * frac), [ax, ay] = mst.pts[d], [px, py] = mst.pts[d - 1];
    const tl = Math.hypot(ax - px, ay - py) || 1, tx = (ax - px) / tl, ty = (ay - py) / tl, nx = -ty, ny = tx, half = mst.halfW + 1.6;
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16, a = Math.PI * t, w = Math.sin(a * 3) * 0.4;
      pts.push(V(ax - nx * half * Math.cos(a) + tx * w, ay - ny * half * Math.cos(a) + ty * w, 7.6 * Math.sin(a) + 0.2 * Math.sin(a * 5)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    body.push(clean(tint(new THREE.TubeGeometry(curve, 48, 0.38, 8), archColors[k])));
    const snowPts = pts.map((p) => p.clone().add(new THREE.Vector3(0, 0.32, 0))).slice(3, 14);
    body.push(clean(tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(snowPts), 32, 0.26, 6), '#ffffff')));
    for (const s of [-1, 1]) colliders.push({ x: ax + nx * half * s, y: ay + ny * half * s, r: 0.5, zMin: -1, zMax: 8 });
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
    LAMP_POOLS.push([x + Math.cos(face) * 1.5, y + Math.sin(face) * 1.5, z]);   // the globe, out on its curly arm
    const m = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face), new THREE.Vector3(1, 1, 1));
    for (const g of lamp.body) body.push(g.clone().applyMatrix4(m));
    for (const g of lamp.glow) glow.push(g.clone().applyMatrix4(m));
  };
  for (const st of L.stairPaths) {
    const P = st.pts, hw = st.w / 2;
    const rails = [[], []];
    if (st.fly?.some(Boolean)) {
      // The crown of the arch: the flying step with the most air beneath it.
      let best = -1;
      P.forEach(([x, y, z], k) => { if (st.fly[k] && z - L.terrainHeight(x, y) > best) { best = z - L.terrainHeight(x, y); st.flyMid = [x, y]; } });
    }
    let lastZ = -1e9;
    for (let j = 1; j < P.length; j++) {
      const [ax, ay, az] = P[j - 1], [bx, by, bz] = P[j];
      const mx = (ax + bx) / 2, my = (ay + by) / 2, len = Math.hypot(bx - ax, by - ay);
      const heading = Math.atan2(by - ay, bx - ax);
      const zTread = Math.max(az, bz);
      // A tread: deep stone slab, with a little snow on top.
      // (on a bend the outer edge needs a little more length to close the gap to the next one)
      const bend = st.wavy && j > 1 ? Math.abs(Math.atan2(Math.sin(heading - Math.atan2(ay - P[j - 2][1], ax - P[j - 2][0])), Math.cos(heading - Math.atan2(ay - P[j - 2][1], ax - P[j - 2][0])))) : 0;
      const tread = new THREE.BoxGeometry(len + 0.06 + 2 * hw * bend, 0.32, st.w);
      tread.rotateY(heading); tread.translate(mx, zTread - 0.14, -my);
      body.push(setSurf(clean(tint(tread, STONE[j % 3])), SURF.stone));
      // Where a stair leaps over another, its steps ride on a stone arch: thin over the stair
      // below, deepening into solid masonry down to the ground either side.
      if (st.fly?.[j] || st.fly?.[j - 1]) {
        const gap = zTread - L.terrainHeight(mx, my);
        if (gap > 0.35) {
          const d = Math.hypot(mx - st.flyMid[0], my - st.flyMid[1]);
          let depth = Math.min(gap + 0.3, 0.55 + 0.22 * d * d);
          // Never down into the stair passing underneath: keep 2.7 m of headroom over it.
          const ca = Math.cos(heading), sa = Math.sin(heading);
          for (const o of L.stairPaths) {
            if (o === st || o.kind !== 'straight') continue;
            for (const u of [-0.5, 0, 0.5]) for (const v of [-0.6, 0, 0.6]) {
              const qx = mx + ca * u * len - sa * v * st.w, qy = my + sa * u * len + ca * v * st.w;
              for (const e of o.pts) if (Math.abs(e[0] - qx) < 3 && Math.abs(e[1] - qy) < 3 && Math.hypot(e[0] - qx, e[1] - qy) < o.w / 2 + 0.6) depth = Math.min(depth, zTread - 0.28 - (e[2] + 2.7));
            }
          }
          depth = Math.max(0.4, depth);
          const under = new THREE.BoxGeometry(len + 0.06, depth, st.w + 0.3);
          under.rotateY(heading); under.translate(mx, zTread - 0.28 - depth / 2, -my);
          body.push(setSurf(clean(tint(under, '#9c938c')), SURF.stone));
        }
      }
      if (Math.abs(zTread - lastZ) > 0.05) {
        const sn = new THREE.BoxGeometry(len * 0.8, 0.06, st.w * 0.9); sn.rotateY(heading); sn.translate(mx, zTread + 0.04, -my);
        snow.push(clean(sn)); lastZ = zTread;
      }
      // Railings on both edges.
      for (const side of [0, 1]) {
        if (st.kind !== 'spiral' && j === 1) continue;   // no rail across the top landing
        const s = side ? 1 : -1, nx = -Math.sin(heading) * s * (hw - 0.1), ny = Math.cos(heading) * s * (hw - 0.1);
        if (st.kind === 'spiral' && side === 0 && j > 1 && j < P.length - 2) continue;   // inner edge hugs the column
        rails[side].push(V(mx + nx, my + ny, zTread + 1.0));
        if (j % 4 === 0) { const post = new THREE.CylinderGeometry(0.04, 0.04, 1.0, 4); post.translate(mx + nx, zTread + 0.5, -(my + ny)); body.push(clean(tint(post, IRON))); }
      }
      // Swoop stairs stand on stone piers.
      if (st.kind !== 'spiral' && j % 16 === 8 && !(st.fly?.[j] || st.fly?.[j - 1])) {
        const ground = L.terrainHeight(mx, my);
        const h = zTread - ground;
        if (h > 0.8) { const pier = new THREE.CylinderGeometry(0.28, 0.4, h, 8); pier.translate(mx, ground + h / 2 - 0.2, -my); body.push(setSurf(clean(tint(pier, '#8d8f98')), SURF.stone)); }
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
      body.push(setSurf(clean(tint(col, '#9a8f86')), SURF.stone));
      const cone = new THREE.ConeGeometry(1.0, 2.2, 10); cone.translate(cx, st.zBot + h + 1.0, -cy);
      body.push(setSurf(clean(tint(cone, pick(r, ['#c8423a', '#3f7f8c', '#8a5a9e', '#d9a441']))), SURF.shingles));
      const capSnow = new THREE.SphereGeometry(0.85, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5); capSnow.scale(1, 0.6, 1); capSnow.translate(cx, st.zBot + h + 0.15, -cy);
      snow.push(clean(capSnow));
      const lantern = new THREE.SphereGeometry(0.32, 10, 8); lantern.scale(1, 1.3, 1); lantern.translate(cx, st.zBot + h - 0.3, -cy);
      glow.push(clean(tint(lantern, '#ffd27a')));
      colliders.push({ x: cx, y: cy, r: 0.6, zMin: st.zBot - 1, zMax: st.zTop + 4 });
    } else {
      // Lanterns at the top and bottom of a swoop stair.
      // Lanterns beside the top and bottom of the flight.
      const t = P[0], b = P.at(-1), o = st.w / 2 + 0.9;
      // The way down the flight at one end (a curving stair's ends needn't line up with each other).
      const along = (atTop) => {
        const m = st.wavy ? Math.min(6, P.length - 1) : P.length - 1, a = atTop ? t : P.at(-1 - m), c = atTop ? P[m] : b;
        const dx = c[0] - a[0], dy = c[1] - a[1], dl = Math.hypot(dx, dy) || 1; return { dx, dy, dl, sx: -dy / dl, sy: dx / dl };
      };
      // Pushed a little way onto the flight (the stair's own bank) if the spot is out in a street.
      const offStreet = (p, side, into, { dx, dy, dl, sx, sy }) => {
        for (let push = 0; push < 4; push += 0.4) {
          const x = p[0] + sx * o * side + (dx / dl) * into * push, y = p[1] + sy * o * side + (dy / dl) * into * push, ns = L.nearestStreet(x, y, 12);
          if (!(ns && ns.d < ns.s.halfW + 0.4) && !L.plazaAt(x, y, -0.5)) return [x, y];
        }
        return null;
      };
      const at = along(true), ab = along(false), lt = offStreet(t, 1, 1, at), lb = offStreet(b, -1, -1, ab);
      if (lt) putLamp(lt[0], lt[1], L.terrainHeight(lt[0], lt[1]), Math.atan2(-at.sy, -at.sx));
      if (lb) putLamp(lb[0], lb[1], L.terrainHeight(lb[0], lb[1]), Math.atan2(ab.sy, ab.sx));
    }
  }
  const g = new THREE.Group();
  prepParts({ body, glow: [] });
  const smat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }); smat.userData.building = 'body';   // (patterned stone on WebGPU)
  const bodyMesh = new THREE.Mesh(mergeGeometries(body), smat);
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  g.add(bodyMesh, new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })), new THREE.Mesh(mergeGeometries(snow), SNOW));
  return g;
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

// A low iron fence along the top of each retaining wall where the drop is real, open at
// stair tops and Zig-Zag arrivals, with a lantern on every eighth post.
function wallFences(L) {
  const body = [], glow = [], fairy = [];
  const IRON = '#2d2d2d';
  const lots = L.lots ?? [];
  // Walk each side of each street, 2.4 m at a time, at the edge of its shelf (or of the
  // street itself where buildings don't line it). Fence wherever the ground beyond drops away.
  for (const st of [...L.streets, ...L.plazas.map((p) => ({ plaza: p }))]) {
    const runs = [];
    if (st.plaza) {
      const p = st.plaza, n = Math.ceil((2 * Math.PI * (p.r + 0.6)) / 2.4), run = [];
      for (let k = 0; k <= n; k++) { const a = (k / n) * Math.PI * 2; run.push([p.x + (p.r + 0.6) * Math.cos(a), p.y + (p.r + 0.6) * Math.sin(a), p.z, Math.cos(a), Math.sin(a)]); }
      runs.push(run);
    } else for (const side of [-1, 1]) {
      const run = [];
      for (let d = 1; d < st.len; d += 2.4) {
        const i = Math.round(d), [x, y] = st.pts[i], [px, py] = st.pts[Math.max(0, i - 1)], tl = Math.hypot(x - px, y - py) || 1;
        const nx = (-(y - py) / tl) * side, ny = ((x - px) / tl) * side;
        run.push([x + nx * (st.halfW + 0.5), y + ny * (st.halfW + 0.5), st.z[i], nx, ny]);
      }
      runs.push(run);
    }
    for (const run of runs) {
      let prev = null, n = 0;
      for (const [x, y, z, nx, ny] of run) {
        const drop = z - L.terrainHeight(x + nx * 2.2, y + ny * 2.2);
        const open = drop < 1.6 || lots.some((l) => Math.abs(l.x - x) < 9 && Math.abs(l.y - y) < 9 && inLot(l, x + nx, y + ny, 0.6)) ||
          L.nearStair(x, y, 2.2) || L.nearPath?.(x, y, 2.6) || L.onBridge(x, y) || L.inRiver(x + nx * 2, y + ny * 2) ||
          (!st.plaza && L.plazaAt(x, y, 0.5)) || (() => { const ns = L.nearestStreet(x + nx * 1.2, y + ny * 1.2, 8); return ns && ns.s !== st && ns.d < ns.s.halfW + 0.5; })() ||
          Math.abs(L.terrainHeight(x, y) - z) > 0.5;
        if (open) { prev = null; continue; }
        const post = new THREE.CylinderGeometry(0.06, 0.08, 1.0, 5); post.translate(x, z + 0.5, -y);
        body.push(clean(tint(post, IRON)));
        FENCE_TOPS.push([x, y, z]);
        if (prev) {
          // Solid: no walking through the railing (and off the drop behind it).
          L.addSolid({ x: (prev[0] + x) / 2, y: (prev[1] + y) / 2, facing: Math.atan2(y - prev[1], x - prev[0]), hu: Math.hypot(x - prev[0], y - prev[1]) / 2 + 0.08, hv: 0.12, low: Math.min(z, prev[2]) - 1.5, top: Math.max(z, prev[2]) + 1.05, wall: true, kind: 'fence' });
          body.push(sweep([V(prev[0], prev[1], prev[2] + 1.02), V(x, y, z + 1.02)], 0.07, '#ffffff', { radial: 5, tubular: 1 }));
          for (const h of [0.45, 0.95]) body.push(sweep([V(prev[0], prev[1], prev[2] + h), V(x, y, z + h)], 0.035, IRON, { radial: 4, tubular: 1 }));
          // Coloured fairy lights along the top rail, so the hill twinkles from afar at night.
          for (let q = 1; q <= 2; q++) { const u = q / 3; fairy.push([prev[0] + (x - prev[0]) * u, prev[1] + (y - prev[1]) * u, prev[2] + (z - prev[2]) * u + 0.98]); }
        }
        if (n++ % 5 === 0) {
          const lan = new THREE.SphereGeometry(0.17, 8, 6); lan.scale(1, 1.3, 1); lan.translate(x, z + 1.22, -y);
          glow.push(clean(tint(lan, '#ffd27a')));
          const cap = new THREE.ConeGeometry(0.2, 0.22, 6); cap.translate(x, z + 1.5, -y);
          body.push(clean(tint(cap, IRON)));
        }
        prev = [x, y, z];
      }
    }
  }
  const g = new THREE.Group();
  if (body.length) g.add(new THREE.Mesh(mergeGeometries(body), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 })));
  if (glow.length) g.add(new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  const bulbs = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.09), new THREE.MeshBasicMaterial(), Math.max(1, fairy.length));
  const BULB = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'], mm = new THREE.Matrix4();
  fairy.forEach(([x, y, z], i) => { bulbs.setMatrixAt(i, mm.makeTranslation(x, z, -y)); bulbs.setColorAt(i, new THREE.Color(BULB[i % 6])); });
  bulbs.count = fairy.length;
  g.add(bulbs);
  return g;
}

// The reindeer field: a split-rail fence, a hay trough and a small grazing herd.
function reindeerField(L, colliders, animated) {
  const [fx, fy] = L.landmarks.reindeer_field.pos, R = 32, r = rng('reindeer');
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#7a4b2a', roughness: 0.9 });
  const parts = [];
  for (let k = 0; k < 40; k++) {
    const a0 = (k / 40) * Math.PI * 2, a1 = ((k + 1) / 40) * Math.PI * 2;
    if (k === 0 || k === 1) continue;                     // a gap for the gate
    const x = fx + R * Math.cos(a0), y = fy + R * Math.sin(a0), z = L.landHeight(x, y);
    const post = new THREE.CylinderGeometry(0.12, 0.14, 1.4, 6); post.translate(x, z + 0.7, -y); parts.push(clean(tint(post, '#6b4426')));
    const x1 = fx + R * Math.cos(a1), y1 = fy + R * Math.sin(a1), z1 = L.landHeight(x1, y1);
    for (const h of [0.55, 1.1]) parts.push(sweep([V(x, y, z + h), V(x1, y1, z1 + h)], 0.07, '#7a4b2a', { radial: 4, tubular: 1 }));
    const cap = new THREE.SphereGeometry(0.2, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2); cap.translate(x, z + 1.4, -y); parts.push(clean(tint(cap, '#ffffff')));
  }
  // Hay trough.
  const tz = L.landHeight(fx, fy);
  const trough = new THREE.BoxGeometry(3.2, 0.8, 1.2); trough.translate(fx, tz + 0.6, -fy); parts.push(clean(tint(trough, '#6b4426')));
  const hay = new THREE.BoxGeometry(3.0, 0.35, 1.0); hay.translate(fx, tz + 1.05, -fy); parts.push(clean(tint(hay, '#d9b75a')));
  colliders.push({ x: fx, y: fy, r: 1.8, zMin: tz - 1, zMax: tz + 1.5 });
  g.add(new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })));

  const fur = new THREE.MeshStandardMaterial({ color: '#8a5a3a', roughness: 1 }), belly = new THREE.MeshStandardMaterial({ color: '#d8c2a3', roughness: 1 });
  const antler = new THREE.MeshStandardMaterial({ color: '#e9dcc2', roughness: 0.8 }), nose = new THREE.MeshStandardMaterial({ color: '#2b1d14' });
  const herd = [];
  for (let k = 0; k < 7; k++) {
    const deer = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 1.3, 4, 10), fur); body.rotation.z = Math.PI / 2; body.position.y = 1.45; deer.add(body);
    const tummy = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), belly); tummy.scale.set(1.6, 0.6, 0.9); tummy.position.y = 1.2; deer.add(tummy);
    for (const [lx, lz] of [[0.6, 0.25], [0.6, -0.25], [-0.6, 0.25], [-0.6, -0.25]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.2, 6), fur); leg.position.set(lx, 0.6, lz); deer.add(leg);
    }
    const neck = new THREE.Group(); neck.position.set(0.85, 1.6, 0); deer.add(neck);
    const nk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.8, 8), fur); nk.position.set(0.2, 0.3, 0); nk.rotation.z = -0.6; neck.add(nk);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), fur); head.scale.set(1.5, 1, 1); head.position.set(0.55, 0.62, 0); neck.add(head);
    const snout = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), nose); snout.position.set(0.88, 0.58, 0); neck.add(snout);
    for (const sd of [-1, 1]) {
      const pts = [new THREE.Vector3(0.45, 0.8, sd * 0.1), new THREE.Vector3(0.35, 1.2, sd * 0.3), new THREE.Vector3(0.15, 1.5, sd * 0.45)];
      const ant = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.035, 4), antler); neck.add(ant);
      const tine = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([pts[1], new THREE.Vector3(0.6, 1.4, sd * 0.35)]), 4, 0.03, 4), antler); neck.add(tine);
    }
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 5), belly); tail.position.set(-1.1, 1.6, 0); deer.add(tail);
    const a = r() * Math.PI * 2, d = 6 + r() * 20, x = fx + d * Math.cos(a), y = fy + d * Math.sin(a);
    deer.position.copy(V(x, y, L.landHeight(x, y)));
    deer.rotation.y = r() * Math.PI * 2;
    const s = 0.9 + r() * 0.25; deer.scale.setScalar(s);
    deer.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    g.add(deer);
    colliders.push({ x, y, r: 1.2 * s, zMin: -5, zMax: 50 });
    herd.push({ neck, phase: r() * 10, speed: 0.15 + r() * 0.1 });
  }
  // Graze: heads dip to the snow and lift to look around.
  animated.push((t) => { for (const h of herd) { const u = Math.sin(t * h.speed * 2 * Math.PI + h.phase); h.neck.rotation.z = u > 0 ? -0.9 * Math.min(1, u * 3) : 0.05 * Math.sin(t * 2 + h.phase); h.neck.rotation.y = u < 0 ? 0.4 * Math.sin(t * 0.7 + h.phase) : 0; } });
  return g;
}

// Props that make places feel lived in: the summit balcony and plaza furniture, the Town
// Square's stalls and light strings, benches and snowmen in the squares and courts, and
// signposts at the ends of stairs.
// A carved and gilded wooden sign: planks with grain, a bevelled border, and letters cut into
// the wood and laid with gold leaf (a dark recess, a gold gradient, a highlight on the edge).
function signTexture(text) {
  return canvasTexture(1024, 320, (c, w, h) => {
    const plank = h / 3;
    for (let k = 0; k < 3; k++) {
      const g = c.createLinearGradient(0, k * plank, 0, (k + 1) * plank);
      g.addColorStop(0, '#7a4e2c'); g.addColorStop(0.5, '#6b4426'); g.addColorStop(1, '#55341c');
      c.fillStyle = g; c.fillRect(0, k * plank, w, plank);
      for (let i = 0; i < 40; i++) {                       // grain
        c.strokeStyle = `rgba(40,22,10,${0.08 + Math.random() * 0.12})`; c.lineWidth = 1 + Math.random() * 2;
        const y = k * plank + Math.random() * plank; c.beginPath(); c.moveTo(0, y);
        for (let x = 0; x <= w; x += 64) c.lineTo(x, y + Math.sin(x * 0.01 + i) * 3 + (Math.random() - 0.5) * 2);
        c.stroke();
      }
      c.fillStyle = 'rgba(20,10,4,0.55)'; c.fillRect(0, (k + 1) * plank - 3, w, 3);   // seams
    }
    c.lineWidth = 16; c.strokeStyle = '#3f2615'; c.strokeRect(8, 8, w - 16, h - 16);
    c.lineWidth = 4; c.strokeStyle = 'rgba(255,210,140,0.35)'; c.strokeRect(20, 20, w - 40, h - 40);
    let px = 118; c.font = `bold ${px}px Georgia, serif`;
    while (px > 60 && c.measureText(text).width > w - 64) { px -= 4; c.font = `bold ${px}px Georgia, serif`; }   // (long names: smaller letters, inside the frame)
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const x = w / 2, y = h / 2 + 8;
    c.fillStyle = 'rgba(15,6,2,0.85)'; c.fillText(text, x + 3, y + 4);           // the cut
    const gold = c.createLinearGradient(0, y - 60, 0, y + 60);
    gold.addColorStop(0, '#fff0b8'); gold.addColorStop(0.45, '#e0b24a'); gold.addColorStop(0.55, '#b9852a'); gold.addColorStop(1, '#f6d67a');
    c.fillStyle = gold; c.fillText(text, x, y);
    c.lineWidth = 2; c.strokeStyle = 'rgba(255,250,220,0.6)'; c.strokeText(text, x - 1, y - 1);
  });
}
function snowman(r) {
  const out = [];
  [[0.75, 0.75], [0.55, 1.95], [0.38, 2.75]].forEach(([rad, y]) => { const b = new THREE.SphereGeometry(rad, 14, 10); b.translate(0, y, 0); out.push(clean(tint(b, '#ffffff'))); });
  const nose = new THREE.ConeGeometry(0.07, 0.4, 8); nose.rotateZ(-Math.PI / 2); nose.translate(0.52, 2.75, 0); out.push(clean(tint(nose, '#f08a24')));
  for (const s of [-1, 1]) { const e = new THREE.SphereGeometry(0.05, 6, 5); e.translate(0.33, 2.88, s * 0.13); out.push(clean(tint(e, '#222'))); }
  for (let k = 0; k < 3; k++) { const bt = new THREE.SphereGeometry(0.06, 6, 5); bt.translate(0.53, 1.75 + k * 0.25, 0); out.push(clean(tint(bt, '#222'))); }
  const scarf = new THREE.TorusGeometry(0.4, 0.09, 6, 16); scarf.rotateX(Math.PI / 2); scarf.translate(0, 2.42, 0);
  out.push(clean(tint(scarf, ['#d62828', '#3fa7a0', '#f2c14e'][Math.floor(r() * 3)])));
  const brim = new THREE.CylinderGeometry(0.42, 0.42, 0.05, 14); brim.translate(0, 3.08, 0); out.push(clean(tint(brim, '#2d2d2d')));
  const crown = new THREE.CylinderGeometry(0.26, 0.28, 0.5, 14); crown.rotateZ(0.15); crown.translate(0.03, 3.35, 0); out.push(clean(tint(crown, '#2d2d2d')));
  for (const s of [-1, 1]) out.push(sweep([new THREE.Vector3(0, 2.0, s * 0.45), new THREE.Vector3(0.1, 2.3, s * 0.95), new THREE.Vector3(0.05, 2.55, s * 1.25)], 0.035, '#5b3d27', { radial: 4, tubular: 6 }));
  return out;
}
function bench() {
  // Three wooden slats on curly iron ends, a back rail, and a cushion of snow.
  const out = [], W = (g, c) => out.push(setSurf(clean(tint(g, c)), SURF.wood));
  for (const k of [-1, 0, 1]) { const sl = new THREE.BoxGeometry(0.16, 0.07, 2.0); sl.translate(k * 0.18, 0.5, 0); W(sl, k ? '#7a4b2a' : '#86532f'); }
  for (const y of [0.72, 0.95]) { const bk = new THREE.BoxGeometry(0.06, 0.16, 2.0); bk.rotateZ(-0.12); bk.translate(-0.27 - (y - 0.72) * 0.12, y, 0); W(bk, '#7a4b2a'); }
  for (const z of [-0.85, 0.85]) {
    const P = (pts) => pts.map(([x, y]) => new THREE.Vector3(x, y, z));
    out.push(sweep(P([[0.24, 0], [0.17, 0.2], [0.2, 0.36], [0.12, 0.47], [-0.1, 0.47]]), 0.035, '#2d2d2d', { radial: 5, tubular: 12 }));   // front leg curling under the seat
    out.push(sweep(P([[-0.26, 0], [-0.2, 0.25], [-0.24, 0.5], [-0.3, 0.8], [-0.34, 1.06]]), 0.035, '#2d2d2d', { radial: 5, tubular: 12 }));   // back leg up into the back rest
  }
  const sn = new THREE.CapsuleGeometry(0.2, 1.6, 3, 8); sn.rotateX(Math.PI / 2); sn.scale(1.1, 0.35, 1); sn.translate(0, 0.57, 0); out.push(clean(tint(sn, '#ffffff')));
  return out;
}
function stall(r) {
  // A wooden market stall: a planked counter heaped with wares, posts, a striped awning with snow on it.
  const out = [], c = ['#c8423a', '#2f5e8c', '#3fa7a0', '#d9a441'][Math.floor(r() * 4)];
  const W = (g, col) => out.push(setSurf(clean(tint(g, col)), SURF.wood));
  const base = new THREE.BoxGeometry(2.2, 0.95, 3.0); base.translate(0, 0.475, 0); W(base, '#9a6b47');
  const top = new THREE.BoxGeometry(2.4, 0.08, 3.2); top.translate(0, 0.99, 0); W(top, '#7a4b2a');
  const plinth = new THREE.BoxGeometry(2.3, 0.12, 3.1); plinth.translate(0, 0.06, 0); W(plinth, '#6e4528');
  // Wares: rows of round, square and tall things in bright colours.
  const ware = ['#f4c542', '#e2504f', '#8cc152', '#f08a24', '#fff6ea', '#9b59b6', '#3fa7a0'];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) {
    const k = Math.floor(r() * 3), x = -0.75 + i * 0.45 + (r() - 0.5) * 0.08, z = -1.3 + j * 0.43 + (r() - 0.5) * 0.08, col = ware[Math.floor(r() * ware.length)];
    const g = k === 0 ? new THREE.SphereGeometry(0.13, 8, 6) : k === 1 ? new THREE.BoxGeometry(0.24, 0.18, 0.24) : new THREE.CylinderGeometry(0.07, 0.09, 0.34, 8);
    g.translate(x, 1.03 + (k === 0 ? 0.13 : k === 1 ? 0.09 : 0.17), z); out.push(clean(tint(g, col)));
  }
  for (const [x, z] of [[-1, -1.4], [-1, 1.4], [1, -1.4], [1, 1.4]]) { const p = new THREE.CylinderGeometry(0.07, 0.08, 2.6, 8); p.translate(x, 1.3, z); W(p, '#5b3d27'); }
  for (let k = 0; k < 6; k++) { const st = new THREE.BoxGeometry(2.6, 0.06, 0.53); st.rotateZ(0.3); st.translate(0.1, 2.75, -1.4 + 0.28 + k * 0.5); out.push(clean(tint(st, k % 2 ? '#fff6ea' : c))); }
  // A scalloped valance along the awning's front edge.
  for (let k = 0; k < 6; k++) { const v = new THREE.CircleGeometry(0.25, 12, Math.PI, Math.PI); v.rotateY(Math.PI / 2); v.translate(1.36, 2.4, -1.15 + k * 0.5); const v2 = new THREE.CircleGeometry(0.25, 12, Math.PI, Math.PI); v2.rotateY(-Math.PI / 2); v2.translate(1.35, 2.4, -1.15 + k * 0.5); out.push(clean(tint(v2, k % 2 ? '#fff6ea' : c))); out.push(clean(tint(v, k % 2 ? '#fff6ea' : c))); }
  const sn = new THREE.BoxGeometry(2.4, 0.12, 3.0); sn.rotateZ(0.3); sn.translate(0.1, 2.85, 0); out.push(clean(tint(sn, '#ffffff')));
  return out;
}
// The Town Square's market: a ring of stalls between the tree and the house fronts, so the square is
// a room round the tree with a walk behind it, not one wide white field. A cluster of stalls stands
// between each pair of streets, with a lit fir at one end and a topiary at the other, and a lit garland arch frames
// the way in from every street.
const RING = 36;
function squareRing(L, { put, glow, body, colliders, r, xmas }) {
  const [qx, qy] = L.square.pos, rr = rng('square-ring'), TAU2 = Math.PI * 2;
  const BULB = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
  const mouths = L.streets.flatMap((s) => [s.pts[0], s.pts.at(-1)]).map(([x, y]) => [Math.atan2(y - qy, x - qx), Math.hypot(x - qx, y - qy)]).filter(([, d]) => d < L.square.radius + 3).map(([a]) => (a + TAU2) % TAU2).sort((a, b) => a - b);
  const at = (a, d = RING) => [qx + Math.cos(a) * d, qy + Math.sin(a) * d];
  const solid = (x, y, rad, top) => colliders.push({ x, y, r: rad, zMin: -1, zMax: top });
  let n = 0;
  mouths.forEach((a0, k) => {
    const gap = ((mouths[(k + 1) % mouths.length] - a0 + TAU2) % TAU2) || TAU2, mid = a0 + gap / 2, STEP = 3.9 / RING;
    // The stalls, side by side, facing the tree.
    const count = gap * RING > 24 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const a = mid + (i - (count - 1) / 2) * STEP, [x, y] = at(a);
      put(stall(n++ < 6 ? r : rr), x, y, 0, a + Math.PI); solid(x, y, 1.7, 3);
      const [lx, ly] = at(a, RING - 1.25), lan = new THREE.SphereGeometry(0.16, 8, 6); lan.translate(lx, 2.3, -ly); glow.push(clean(tint(lan, '#ffcf7a')));
      // Bulbs along the front of its awning, and a light over the counter.
      const tx = -Math.sin(a), ty = Math.cos(a), [fx, fy] = at(a, RING - 1.42);
      for (let q = 0; q < 8; q++) { const v = -1.45 + q * 0.415, b = new THREE.OctahedronGeometry(0.09); b.translate(fx + tx * v, 2.36, -(fy + ty * v)); glow.push(clean(tint(b, BULB[(q + i) % 6]))); }
      if (i === (count - 1) >> 1) LAMP_POOLS.push([lx, ly, 0, 2.3]);
    }
    for (const s of [-1, 1]) {
      const a = mid + s * ((count / 2) * STEP + (s > 0 ? 1.1 : 0.6) / RING), [x, y] = at(a);
      if (s > 0) { xmas({ H: 4.6, seed: `ring-${k}`, tiers: 3, lights: 24 }, x, y, 0); solid(x, y, 1.1, 4); }
      else { put(topiary(rr), x, y, 0, rr() * 6); solid(x, y, 0.6, 3.5); }
    }
    // The arch over the way in: two striped posts, a garland between them, a star on top.
    const c = Math.cos(a0), sn = Math.sin(a0), HALF = 4.4, [mx, my] = at(a0), pts = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20, an = Math.PI * t; pts.push(V(mx + sn * HALF * Math.cos(an), my - c * HALF * Math.cos(an), 3.4 + 2.7 * Math.sin(an))); }
    const curve = new THREE.CatmullRomCurve3(pts);
    body.push(clean(tint(new THREE.TubeGeometry(curve, 40, 0.26, 7), '#2f7d46')));
    body.push(clean(tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(4, 17).map((p) => p.clone().add(new THREE.Vector3(0, 0.24, 0)))), 24, 0.16, 5), '#ffffff')));
    for (let i = 1; i < 18; i++) { const p = curve.getPointAt(i / 18), b = new THREE.OctahedronGeometry(0.15); b.translate(p.x, p.y - 0.28, p.z); glow.push(clean(tint(b, BULB[(i + k) % 6]))); }
    for (const s of [-1, 1]) {
      const x = mx + sn * HALF * s, y = my - c * HALF * s;
      for (let b = 0; b < 6; b++) { const p = new THREE.CylinderGeometry(0.2, 0.2, 0.6, 10); p.translate(x, 0.3 + b * 0.6, -y); body.push(clean(tint(p, b % 2 ? '#fff6ea' : '#d62828'))); }
      const lan = new THREE.SphereGeometry(0.3, 10, 8); lan.scale(1, 1.25, 1); lan.translate(x, 3.95, -y); glow.push(clean(tint(lan, '#ffcf7a')));
      solid(x, y, 0.35, 6);
      if (s === 1) LAMP_POOLS.push([x, y, 0, 3.95]);
    }
    const ss = new THREE.Shape(); for (let q = 0; q <= 10; q++) { const a = (q / 10) * TAU2 + Math.PI / 2, w = q % 2 ? 0.28 : 0.68; q ? ss.lineTo(Math.cos(a) * w, Math.sin(a) * w) : ss.moveTo(Math.cos(a) * w, Math.sin(a) * w); }
    const star = new THREE.ExtrudeGeometry(ss, { depth: 0.18, bevelEnabled: false }); star.translate(0, 0, -0.09); star.rotateY(a0 + Math.PI / 2); star.translate(mx, 6.75, -my); glow.push(clean(tint(star, '#ffe066')));
  });
}
function townProps(L, colliders, animated) {
  const body = [], glow = [], signs = [];
  const r = rng('props');
  const firs = [];
  const put = (geoms, x, y, z, face, list = body) => {
    const m = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face), new THREE.Vector3(1, 1, 1));
    for (const g of geoms) list.push(g.clone().applyMatrix4(m));
  };
  const BULB = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
  // A decorated Christmas tree (xmastree.js): boughs into the pine mesh, baubles and tinsel into the
  // shiny one, lights and star into the glow.
  const deco = [];
  const xmas = (opts, x, y, z) => { const t = xmasTree(opts); put(t.green, x, y, z, 0, firs); put(t.deco, x, y, z, 0, deco); put(t.glow, x, y, z, 0, glow); return t; };

  // --- Summit viewing balcony: a stone deck on curly brackets with a railing and a telescope.
  const B = L.balcony, ca = Math.cos(B.a), sa = Math.sin(B.a);
  const at = (u, v) => [u * ca - v * sa, u * sa + v * ca];
  const len = B.r1 - B.r0, [mx, my] = at((B.r0 + B.r1) / 2, 0);
  const deck = new THREE.BoxGeometry(len, 0.5, B.half * 2); deck.translate(0, -0.25, 0);
  put([setSurf(clean(tint(deck, '#cfc6bd')), SURF.stone)], mx, my, B.z, B.a);
  const snowDeck = new THREE.BoxGeometry(len - 0.2, 0.06, B.half * 2 - 0.2); put([clean(tint(snowDeck, '#ffffff'))], mx, my, B.z + 0.03, B.a);
  for (const v of [-B.half + 0.2, B.half - 0.2]) {
    const pts = [at(B.r0 + 1, v), at(B.r1 - 0.2, v)];
    body.push(sweep(pts.map(([x, y]) => V(x, y, B.z + 1.05)), 0.07, '#2d2d2d', { radial: 5, tubular: 2 }));
    for (let u = B.r0 + 1; u <= B.r1 - 0.1; u += 1.2) { const [x, y] = at(u, v); const p = new THREE.CylinderGeometry(0.05, 0.05, 1.05, 5); p.translate(x, B.z + 0.52, -y); body.push(clean(tint(p, '#2d2d2d'))); }
  }
  // The railing is solid: no walking off the sides or the end of the balcony.
  for (const v of [-B.half + 0.2, B.half - 0.2]) { const [x, y] = at((B.r0 + 1 + B.r1 - 0.2) / 2, v); L.addSolid({ x, y, facing: B.a, hu: (B.r1 - B.r0 - 1.2) / 2, hv: 0.12, low: B.z - 1, top: B.z + 1.05, wall: true, kind: 'rail' }); }
  { const [x, y] = at(B.r1 - 0.2, 0); L.addSolid({ x, y, facing: B.a, hu: 0.12, hv: B.half, low: B.z - 1, top: B.z + 1.05, wall: true, kind: 'rail' }); }
  { const pts = [at(B.r1 - 0.2, -B.half + 0.2), at(B.r1 - 0.2, B.half - 0.2)]; body.push(sweep(pts.map(([x, y]) => V(x, y, B.z + 1.05)), 0.07, '#2d2d2d', { radial: 5, tubular: 2 })); }
  for (const t of [0.25, 0.6, 0.9]) { // curly brackets under the deck
    const u = B.r0 + len * t;
    for (const v of [-B.half + 0.4, B.half - 0.4]) {
      const [x0, y0] = at(B.r0 - 0.5, v), [x1, y1] = at(u, v);
      body.push(sweep([V(x1, y1, B.z - 0.5), V((x0 + x1) / 2, (y0 + y1) / 2, B.z - 2.2), V(x0, y0, B.z - 4.5)], 0.18, '#8d8f98', { radial: 6, tubular: 10 }));
    }
  }
  { // telescope on a tripod, pointing down at the town
    const [tx, ty] = at(B.r1 - 1.4, 0.8), tel = [];
    for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2, leg = new THREE.CylinderGeometry(0.04, 0.04, 1.4, 4); leg.rotateZ(0.25); leg.rotateY(a); leg.translate(Math.cos(a) * 0.18, 0.65, Math.sin(a) * 0.18); tel.push(clean(tint(leg, '#5b3d27'))); }
    const tube = new THREE.CylinderGeometry(0.12, 0.18, 1.5, 10); tube.rotateZ(Math.PI / 2 - 0.35); tube.translate(0.2, 1.45, 0); tel.push(clean(tint(tube, '#c9a227')));
    put(tel, tx, ty, B.z, B.a);
    colliders.push({ x: tx, y: ty, r: 0.5, zMin: B.z - 1, zMax: B.z + 2 });
  }
  { const [lx, ly] = at(B.r1 - 0.25, 0); const lan = new THREE.SphereGeometry(0.25, 8, 6); lan.scale(1, 1.3, 1); lan.translate(lx, B.z + 1.5, -ly); glow.push(clean(tint(lan, '#ffd27a'))); LAMP_POOLS.push([...at(B.r1 - 0.25, 0), B.z, 1.5]); }

  // --- Summit plaza: benches facing out, a snowman, and a little decorated fir.
  const sz = L.summit.z;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.55, rr = 20;
    put(bench(), rr * Math.cos(a), rr * Math.sin(a), sz, a);   // (a bench's front is its +x: out to the view)
    colliders.push({ x: rr * Math.cos(a), y: rr * Math.sin(a), r: 1.0, zMin: sz - 1, zMax: sz + 1.2 });
  }
  put(snowman(r), 24 * Math.cos(-1.2), 24 * Math.sin(-1.2), sz, -1.2);   // (facing out, like the benches)
  colliders.push({ x: 24 * Math.cos(-1.2), y: 24 * Math.sin(-1.2), r: 0.8, zMin: sz - 1, zMax: sz + 3.5 });
  { const fx = 21 * Math.cos(2.1), fy = 21 * Math.sin(2.1);
    xmas({ H: 3.6, seed: 'summit', tiers: 3, lights: 20 }, fx, fy, sz);
    colliders.push({ x: fx, y: fy, r: 1.2, zMin: sz - 1, zMax: sz + 4 });
  }

  // --- Town Square: benches round the tree, market stalls, and strings of lights from the tree.
  const [qx, qy] = L.square.pos, QR = L.square.radius;
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + 0.2, rr = 17; put(bench(), qx + rr * Math.cos(a), qy + rr * Math.sin(a), 0, a + Math.PI); colliders.push({ x: qx + rr * Math.cos(a), y: qy + rr * Math.sin(a), r: 1.0, zMin: -1, zMax: 1.2 }); }
  squareRing(L, { put, glow, body, colliders, r, xmas });
  // The square's snowman is its own mesh (a level has Chuck hide inside it and shuffle about).
  const smMesh = new THREE.Mesh(mergeGeometries(snowman(r)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  smMesh.castShadow = true; smMesh.position.copy(V(qx + 26, qy - 14, 0)); smMesh.rotation.y = Math.PI;
  const smCol = { x: qx + 26, y: qy - 14, r: 0.8, zMin: -1, zMax: 3.5 };
  colliders.push(smCol);
  L.squareSnowman = { mesh: smMesh, collider: smCol, x: qx + 26, y: qy - 14, face: Math.PI };
  const top = V(qx, qy, 33.5), strands = 10;
  for (let k = 0; k < strands; k++) {
    const a = (k / strands) * Math.PI * 2 + 0.1, rr = QR - 3, px = qx + rr * Math.cos(a), py = qy + rr * Math.sin(a);
    const pole = new THREE.CylinderGeometry(0.1, 0.14, 8, 6); pole.translate(px, 4, -py); body.push(clean(tint(pole, '#2d3a2e')));
    colliders.push({ x: px, y: py, r: 0.3, zMin: -1, zMax: 8 });
    const end = V(px, py, 7.8), mid = top.clone().lerp(end, 0.5); mid.y -= 4;
    const curve = new THREE.QuadraticBezierCurve3(top, mid, end);
    body.push(clean(tint(new THREE.TubeGeometry(curve, 24, 0.03, 3), '#222')));
    for (let q = 1; q < 22; q++) { const p = curve.getPoint(q / 22); const b = new THREE.OctahedronGeometry(0.13); b.translate(p.x, p.y - 0.12, p.z); glow.push(clean(tint(b, BULB[(q + k) % 6]))); }
  }

  // --- Market squares on the hill: stalls round the edge, a big lit tree, and strings of lights
  // looping from poles round the rim up over the tree.
  for (const pz of L.plazas.filter((q) => q.market)) {
    const z = pz.z, rim = pz.r - 1.2, tx = pz.x, ty = pz.y;
    const clearOf = (x, y, d) => !(L.nearestStreet(x, y, d + 6)?.d < d + 3.5) && !L.nearStair(x, y, 1.5);
    // Stalls on the open stretches of the rim, facing in.
    let placed = 0;
    for (let k = 0; k < 14 && placed < 5; k++) {
      const a = (k / 14) * Math.PI * 2 + 0.3, rr = pz.r - 3.2, x = tx + rr * Math.cos(a), y = ty + rr * Math.sin(a);
      if (!clearOf(x, y, 1.6)) continue;
      put(stall(r), x, y, z, a + Math.PI); colliders.push({ x, y, r: 1.7, zMin: z - 1, zMax: z + 3 }); placed++;
      const lan = new THREE.SphereGeometry(0.16, 8, 6); lan.translate(x - Math.cos(a) * 1.1, z + 2.3, -(y - Math.sin(a) * 1.1)); glow.push(clean(tint(lan, '#ffcf7a')));
      LAMP_POOLS.push([x - Math.cos(a) * 1.1, y - Math.sin(a) * 1.1, z, 2.3]);
    }
    // Poles round the rim, wherever no street or stair comes in.
    const poles = [];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + 0.1, x = tx + rim * Math.cos(a), y = ty + rim * Math.sin(a);
      if (!clearOf(x, y, 0.6) || poles.some((q) => Math.hypot(q[0] - x, q[1] - y) < 4)) continue;
      poles.push([x, y]);
      const pole = new THREE.CylinderGeometry(0.08, 0.12, 6.5, 6); pole.translate(x, z + 3.25, -y); body.push(clean(tint(pole, '#2d3a2e')));
      const cap = new THREE.SphereGeometry(0.16, 8, 6); cap.translate(x, z + 6.6, -y); glow.push(clean(tint(cap, '#ffcf7a')));
      colliders.push({ x, y, r: 0.3, zMin: z - 1, zMax: z + 7 });
    }
    // Strings from each pole up to the tree's top, and from pole to pole round the rim.
    const top = V(tx, ty, z + 9.2);
    const string = (a, b, sagM, k) => {
      const mid = a.clone().lerp(b, 0.5); mid.y -= sagM;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b), n = Math.max(6, Math.round(a.distanceTo(b) / 0.7));
      body.push(clean(tint(new THREE.TubeGeometry(curve, n, 0.025, 3), '#222')));
      for (let q = 1; q < n; q++) { const p = curve.getPoint(q / n); const bb = new THREE.OctahedronGeometry(0.11); bb.translate(p.x, p.y - 0.1, p.z); glow.push(clean(tint(bb, BULB[(q + k) % 6]))); }
    };
    poles.forEach(([x, y], k) => {
      string(V(x, y, z + 6.3), top, 1.6, k);
      const [nx, ny] = poles[(k + 1) % poles.length];
      if (poles.length > 2 && Math.hypot(nx - x, ny - y) < 14) string(V(x, y, z + 6.0), V(nx, ny, z + 6.0), 1.0, k + 3);
    });
    // A bigger tree in the middle, hung with baubles.
    xmas({ H: 8.6, seed: `market-${Math.round(tx)}-${Math.round(ty)}`, tiers: 5, lights: 46 }, tx, ty, z);
    colliders.push({ x: tx, y: ty, r: 2.4, zMin: z - 1, zMax: z + 9 });
  }

  // --- Signposts at the ends of every stair, pointing where it leads.
  for (const st of L.stairPaths) {
    const top = st.kind === 'spiral' ? st.pts.at(-1) : st.pts[0], bot = st.kind === 'spiral' ? st.pts[0] : st.pts.at(-1);
    // (The way down the flight right at each end: a curving stair's ends needn't line up.)
    const P0 = st.pts, m = Math.min(6, P0.length - 1), sp = st.kind === 'spiral';
    const endDir = (atBot) => { const a = atBot ? (sp ? P0[m] : P0.at(-1 - m)) : top, b = atBot ? bot : (sp ? P0.at(-1 - m) : P0[m]); return [b[0] - a[0], b[1] - a[1]]; };
    for (const [p, text, dir, into] of [[bot, `↑ ${st.hiName ?? 'Up'}`, -1, -1], [top, `↓ ${st.loName ?? 'Down'}`, 1, 1]]) {
      const [dx, dy] = st.wavy ? endDir(p === bot) : [bot[0] - top[0], bot[1] - top[1]], dl = Math.hypot(dx, dy) || 1, sx = -dy / dl, sy = dx / dl;
      // Beside the stair's mouth, just off the street: never out in the roadway.
      const ix = (dx / dl) * into, iy = (dy / dl) * into;
      // The board is held between two posts at its ends (not bisected by one in the middle), so
      // both posts need to be off the roadway too.
      // The board squares up across the stair's mouth (read as you come to it), standing just to
      // one side of the flight: its nearer post clear of the treads.
      const face = Math.atan2(sy, sx), ux = Math.cos(face), uy = Math.sin(face), HALF = 1.38;
      const offStreet = (qx, qy) => { const ns = L.nearestStreet(qx, qy, 12); return !(ns && ns.d < ns.s.halfW + 0.3) && !L.plazaAt(qx, qy, -0.5); };
      let x = 0, y = 0, ok = false;
      for (let push = 0.6; push < 4 && !ok; push += 0.4) {
        x = p[0] + ix * push + sx * (st.w / 2 + HALF + 0.45) * dir; y = p[1] + iy * push + sy * (st.w / 2 + HALF + 0.45) * dir;
        ok = offStreet(x, y) && offStreet(x + ux * HALF, y + uy * HALF) && offStreet(x - ux * HALF, y - uy * HALF) && !L.nearPath?.(x + ux * HALF, y + uy * HALF, 1.2) && !L.nearPath?.(x - ux * HALF, y - uy * HALF, 1.2);
      }
      const z = L.terrainHeight(x, y);
      if (!ok || Math.abs(z - p[2]) > 1.2) continue;
      for (const k of [-1, 1]) {
        const px = x + ux * HALF * k, py = y + uy * HALF * k, pz = Math.min(z, L.terrainHeight(px, py)), top = z + 3.0;
        const post = new THREE.CylinderGeometry(0.08, 0.1, top - pz + 0.3, 6); post.translate(px, (top + pz - 0.3) / 2, -py); body.push(clean(tint(post, '#5b3d27')));
        const knob = new THREE.SphereGeometry(0.13, 8, 6); knob.translate(px, top + 0.08, -py); body.push(clean(tint(knob, '#5b3d27')));
        colliders.push({ x: px, y: py, r: 0.25, zMin: pz - 1, zMax: top });
      }
      signs.push({ text, x, y, z: z + 2.5, face });
    }
  }
  // Which way a court's lane leaves it.
  const wayOut = (L, pz) => {
    const far = L.streets.flatMap((s) => [[s.pts[0], s.pts[Math.min(s.pts.length - 1, 30)]], [s.pts.at(-1), s.pts[Math.max(0, s.pts.length - 31)]]]).filter(([e]) => Math.hypot(e[0] - pz.x, e[1] - pz.y) < pz.r + 3)[0]?.[1];
    return far ? Math.atan2(far[1] - pz.y, far[0] - pz.x) : 0;
  };
  // --- Squares and courts: benches round the edge, a snowman, and in courts a little lit fir.
  for (const pz of L.plazas) {
    if (pz.kind === 'townsquare' || pz.kind === 'summit') continue;
    const nb = pz.kind === 'court' ? 3 : 5;
    for (let k = 0; k < nb; k++) {
      const a = (k / nb) * Math.PI * 2 + 0.4, rr = pz.r - 1.8, x = pz.x + rr * Math.cos(a), y = pz.y + rr * Math.sin(a);
      if (L.nearestStreet(x, y, 6)?.d < 4.6 || L.nearPath?.(x, y, 2)) continue;
      put(bench(), x, y, pz.z, a + Math.PI);
      colliders.push({ x, y, r: 1.0, zMin: pz.z - 1, zMax: pz.z + 1.2 });
    }
    const sa = 0.4 + Math.PI / nb, sx = pz.x + (pz.r - 3) * Math.cos(sa), sy = pz.y + (pz.r - 3) * Math.sin(sa);   // between two benches
    if (!(L.nearestStreet(sx, sy, 6)?.d < 4.6) && !L.nearPath?.(sx, sy, 2)) { put(snowman(r), sx, sy, pz.z, sa + Math.PI); colliders.push({ x: sx, y: sy, r: 0.8, zMin: pz.z - 1, zMax: pz.z + 3.5 }); }
    if (placeLandmark(pz, { body, glow, colliders, lamps: LAMP_POOLS, face: wayOut(L, pz) })) continue;   // (some courts have a landmark instead of a fir)
    if ((pz.kind === 'court' || pz.kind === 'square') && !pz.market) {
      const k2 = pz.kind === 'square' ? 1.6 : 1;
      xmas(pz.kind === 'square' ? { H: 5.2, seed: `sq-${Math.round(pz.x)}-${Math.round(pz.y)}`, tiers: 4, lights: 26 } : { H: 3.4, seed: `ct-${Math.round(pz.x)}-${Math.round(pz.y)}`, tiers: 3, lights: 18 }, pz.x, pz.y, pz.z);   // (the pine material: see gputrees.js)
      colliders.push({ x: pz.x, y: pz.y, r: 1.3 * k2, zMin: pz.z - 1, zMax: pz.z + 5 });
    }
  }
  const g = new THREE.Group();
  if (firs.length) { const fm = new THREE.Mesh(mergeGeometries(firs), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, userData: { tree: true } })); fm.castShadow = true; fm.receiveShadow = true; g.add(fm); }
  if (deco.length) { const dm = new THREE.Mesh(mergeGeometries(deco), decoMaterial()); dm.castShadow = true; g.add(dm); }
  prepParts({ body, glow: [] });
  const bmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }); bmat.userData.building = 'body';   // (patterned wood and stone on WebGPU)
  const bm = new THREE.Mesh(mergeGeometries(body), bmat);
  bm.castShadow = true; bm.receiveShadow = true;
  g.add(bm, new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ vertexColors: true })));
  if (L.squareSnowman) g.add(L.squareSnowman.mesh);
  for (const sg of signs) {
    // Two single-sided boards back to back, so the lettering reads the right way from both sides.
    const mat = new THREE.MeshStandardMaterial({ map: signTexture(sg.text), roughness: 0.9 });
    for (const flip of [0, Math.PI]) {
      const board = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8), mat);
      board.position.copy(V(sg.x, sg.y, sg.z)); board.rotation.y = sg.face + flip; g.add(board);
    }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.15, 0.25), SNOW); cap.position.copy(V(sg.x, sg.y, sg.z + 0.45)); cap.rotation.y = sg.face; g.add(cap);
  }
  return g;
}

// Contact darkening for snow: a top-down map of the town where snow meets buildings, walls,
// posts and props, softened with blur. Snow shaders sample it by world position.
function bakeSnowAO(L, colliders) {
  const X0 = -640, X1 = 260, Y0 = -340, Y1 = 340;          // world x and y (north)
  const W = 1536, H = Math.round((W * (Y1 - Y0)) / (X1 - X0)), sc = W / (X1 - X0);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  // Canvas row 0 is three.js z = z0 = -Y1 (the north edge), so world y maps to row (Y1 - y).
  const px = (x, y) => [(x - X0) * sc, (Y1 - y) * sc];
  g.globalCompositeOperation = 'multiply';
  // Buildings and props: blurred shadows of their footprints (drawn off-canvas, shadow only).
  const OFF = 100000;
  g.shadowOffsetX = OFF; g.shadowColor = 'rgba(0,0,0,0.42)'; g.shadowBlur = 4.5 * sc;
  g.fillStyle = '#000';
  for (const b of [...L.houses, ...(L.fillers ?? [])]) {
    const [x, y] = px(b.x, b.y), w = (b.w ?? b.size) * sc * 1.02, d = (b.d ?? b.size) * sc * 1.02;
    g.save(); g.translate(x - OFF, y); g.rotate(-b.facing); g.fillRect(-d / 2, -w / 2, d, w); g.restore();
  }
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 1.5 * sc;
  for (const k of colliders) {
    if (k.r > 3 || k.zMin > 2) continue;
    const [x, y] = px(k.x, k.y);
    g.beginPath(); g.arc(x - OFF, y, Math.max(1, k.r * sc), 0, Math.PI * 2); g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false; tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  SNOW_UNIFORMS.uSnowAO.value = tex;
  SNOW_UNIFORMS.uAOBox.value.set(X0, -Y1, X1 - X0, Y1 - Y0);
}

// Snow that has piled up: drifts along the foot of every retaining wall (deepest where the wall
// is tall), and ploughed banks along both edges of every street, open at doors and stairs.
function driftsAndBanks(L) {
  const n1 = (x) => { const s = Math.sin(x * 127.1) * 43758.5453; return s - Math.floor(s); };
  const noise = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return n1(i) * (1 - u) + n1(i + 1) * u; };
  // A ridge: rows of [x, y, z] across it at each sample (world coords), stitched into a strip.
  const strips = [], bankRuns = [];
  const ridge = (rows) => {
    bankRuns.push(rows);
    const cols = rows[0].length, pos = [], idx = [];
    rows.forEach((row) => row.forEach(([x, y, z]) => pos.push(x, z, -y)));
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < cols - 1; j++) {
      const q = i * cols + j;
      idx.push(q, q + 1, q + cols, q + 1, q + cols + 1, q + cols);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    strips.push(g);
  };
  const doors = [...L.houses, ...(L.fillers ?? [])].map((b) => { const f = (b.d ?? b.size) / 2; return [b.x + Math.cos(b.facing) * f, b.y + Math.sin(b.facing) * f]; });
  const nearDoor = (x, y) => doors.some(([dx, dy]) => Math.abs(dx - x) < 2.4 && Math.abs(dy - y) < 2.4 && Math.hypot(dx - x, dy - y) < 2.2);
  const blockedAt = (x, y) => L.nearStair(x, y, 2.5) || nearDoor(x, y);
  // Wobble Hollow opens straight off its street: a swept floor, so no ploughed bank across its mouth.
  const Gr = L.grotto, inMouth = (x, y) => Gr && x > Gr.x0 - 12 && x < Gr.x1 && y > Gr.y0 - 5 && y < Gr.y1 + 5;

  // Street banks: both edges of each street.
  const bankAlong = (pts) => {   // pts: [x, y, z, nx, ny] along a street edge (n points outward)
    // The bank sits at street level, and breaks off wherever the ground beside the street isn't
    // level with it (a wall up or a drop down), so it never drapes up a wall face.
    let run = [];
    const flush = () => { if (run.length > 1) ridge(run); run = []; };
    pts.forEach(([x, y, z, nx, ny], k) => {
      const level = [-0.9, 0.15, 0.8].every((o) => Math.abs(L.terrainHeight(x + nx * o, y + ny * o) - z) < 0.35);
      if (!level || L.inRiver(x, y) || inMouth(x, y)) { flush(); return; }
      let h = 0.32 * (0.6 + 0.7 * noise(k * 0.23 + x * 0.01));
      if (blockedAt(x, y) || L.plazaAt(x, y, 0.5)) h = 0;
      run.push([[-0.9, 0], [-0.35, h * 0.8], [0.15, h], [0.8, 0]].map(([o, hh]) => [x + nx * o, y + ny * o, z + hh - 0.05]));
    });
    flush();
  };
  for (const st of L.streets) {
    for (const side of [-1, 1]) {
      const pts = [];
      for (let i = 1; i <= st.len; i++) {
        const [x0, y0] = st.pts[i - 1], [x1, y1] = st.pts[i], tl = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / tl) * side, ny = ((x1 - x0) / tl) * side;
        const x = x1 + nx * (st.halfW + 1.0), y = y1 + ny * (st.halfW + 1.0);
        pts.push([x, y, st.z[i], nx, ny]);
      }
      if (pts.length > 1) bankAlong(pts);
    }
  }
  if (BUILD.bakeDrifts) { L.bankRows = bankRuns; return new THREE.Group(); }   // (real snow: see gpusnow.js)
  const m = new THREE.Mesh(mergeGeometries(strips), SNOW);
  m.receiveShadow = true;
  return m;
}

function stoops(L) {
  // Masonry steps up to doors that stand above the ground: stone blocks with a paler, slightly
  // overhanging tread, swept of snow but for a dusting. Each block is a solid (L.addSolid): Chuck
  // climbs them and can't walk through them.
  const body = [], snow = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const STONE = ['#a19a95', '#978f8a', '#aca39b'], TREAD = ['#cfc8c0', '#c6bfb7', '#d4cdc5'];
  for (const l of L.lots) {
    if (!(l.stoop > 0.4) || l.marquee || l.unique) continue;
    const n = Math.ceil(l.stoop / 0.24), rise = l.stoop / n, c = Math.cos(l.facing), sn = Math.sin(l.facing);
    // (u along the front's outward normal, v along the front, as the mesh is placed below)
    const W = (u, v) => [l.x + c * u + sn * v, l.y + sn * u - c * v];
    const groundAt = (u, v) => L.terrainHeight(...W(u, v));
    // Run the steps toward whichever end of the front the ground is lower.
    const side = l.stoopSide ?? (groundAt(l.d / 2 + 0.7, l.w / 2) < groundAt(l.d / 2 + 0.7, -l.w / 2) ? 1 : -1);   // (the side its footpath meets: layout.js)
    m.compose(V(l.x, l.y, l.z), q.setFromAxisAngle(up, l.facing), new THREE.Vector3(1, 1, 1));
    const piece = (u, v, top, lu, lv, k) => {
      const low = Math.min(top - 0.25, Math.min(groundAt(u - lu / 2, v), groundAt(u + lu / 2, v), groundAt(u, v - lv / 2), groundAt(u, v + lv / 2)) - l.z - 0.3), h = top - 0.06 - low;
      const b = new THREE.BoxGeometry(lu, h, lv); b.translate(u, low + h / 2, v);
      body.push(setSurf(clean(tint(b, STONE[k % 3])), SURF.stone).applyMatrix4(m));
      const t = new THREE.BoxGeometry(lu + 0.06, 0.06, lv + 0.06); t.translate(u, top - 0.03, v);
      body.push(setSurf(clean(tint(t, TREAD[k % 3])), SURF.stone).applyMatrix4(m));
      const sw = new THREE.BoxGeometry(lu * 0.55, 0.025, lv * 0.7); sw.translate(u - lu * 0.12, top + 0.012, v); snow.push(clean(sw).applyMatrix4(m));
      const [x, y] = W(u, v);
      L.addSolid({ x, y, facing: l.facing, hu: lu / 2 + 0.03, hv: lv / 2 + 0.03, top: l.z + top, low: l.z + low, kind: 'stoop', lot: l });
    };
    piece(l.d / 2 + 0.65, 0, -0.02, 1.3, 1.5, 0);   // the landing at the door
    // Steps down along the front until they reach the ground (it may fall away further along).
    for (let k = 1; k <= 34; k++) {
      const v = side * (0.75 + (k - 0.5) * 0.34), top = -0.02 - k * rise;
      if (top - (groundAt(l.d / 2 + 0.65, v) - l.z) < 0.04 && k > n) break;
      piece(l.d / 2 + 0.65, v, top, 1.2, 0.34, k);
    }
  }
  const g = new THREE.Group();
  if (body.length) {
    prepParts({ body, glow: [] });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }); mat.userData.building = 'body';
    const bm = new THREE.Mesh(mergeGeometries(body), mat);
    bm.castShadow = bm.receiveShadow = true;
    g.add(bm, new THREE.Mesh(mergeGeometries(snow), SNOW));
  }
  return g;
}

// Footpaths (layout.js buildFootpaths) to the houses set back from the streets: a swept walk carved
// into the slope, with stone steps where it climbs (solids, so Chuck takes them like any stair) and
// worn flagstones where it's gentle.
function footpaths(L) {
  const body = [], snow = [], r = rng('footpaths');
  const STONE = ['#a19a95', '#978f8a', '#aca39b'], TREAD = ['#cfc8c0', '#c6bfb7', '#d4cdc5'], FLAG = ['#b9b1a8', '#a8a097', '#c3bbb2'];
  const W = 1.45;
  for (const fp of L.footpaths ?? []) {
    const P = fp.pts; if (P.length < 2) continue;
    const sd = [0]; for (let i = 1; i < P.length; i++) sd.push(sd[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const S = sd.at(-1);
    const at = (t) => {   // position, level and heading along the path
      let i = 1; while (i < P.length - 1 && sd[i] < t) i++;
      const f = Math.max(0, Math.min(1, (t - sd[i - 1]) / ((sd[i] - sd[i - 1]) || 1e-6)));
      return { x: P[i - 1][0] + (P[i][0] - P[i - 1][0]) * f, y: P[i - 1][1] + (P[i][1] - P[i - 1][1]) * f, z: P[i - 1][2] + (P[i][2] - P[i - 1][2]) * f, h: Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]) };
    };
    let t = 0.6, k = 0;
    while (t < S - 0.3) {
      const a = at(t), b = at(Math.min(S, t + 0.5)), grade = Math.abs(b.z - a.z) / 0.5;
      if (grade > 0.22) {
        // A step: its tread at the higher end of its run, so it never dips below the walk.
        const run = Math.max(0.32, Math.min(0.7, 0.2 / grade)), e = at(Math.min(S, t + run)), m = at(t + run / 2);
        const top = Math.max(a.z, e.z) + 0.02, low = Math.min(a.z, e.z, L.terrainHeight(m.x, m.y)) - 0.35, h = top - low;
        const mtx = new THREE.Matrix4().compose(V(m.x, m.y, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), m.h), new THREE.Vector3(1, 1, 1));
        const bx = new THREE.BoxGeometry(run + 0.02, h - 0.06, W); bx.translate(0, low + (h - 0.06) / 2, 0);
        body.push(setSurf(clean(tint(bx, STONE[k % 3])), SURF.stone).applyMatrix4(mtx));
        const tr = new THREE.BoxGeometry(run + 0.06, 0.06, W + 0.06); tr.translate(0, top - 0.03, 0);
        body.push(setSurf(clean(tint(tr, TREAD[k % 3])), SURF.stone).applyMatrix4(mtx));
        const sw = new THREE.BoxGeometry(run * 0.5, 0.02, 0.3 + r() * 0.3); sw.translate((r() - 0.5) * run * 0.3, top + 0.01, (r() < 0.5 ? -1 : 1) * (W / 2 - 0.25)); snow.push(clean(sw).applyMatrix4(mtx));
        L.addSolid({ x: m.x, y: m.y, facing: m.h, hu: run / 2 + 0.03, hv: W / 2 + 0.03, top, low, kind: 'step' });
        t += run; k++;
      } else {
        // Flagstones, a little uneven, half buried in the swept snow.
        for (const side of [-0.33, 0.33]) {
          const m = at(t + (r() - 0.5) * 0.2), sz = 0.42 + r() * 0.2;
          const fl = new THREE.CylinderGeometry(sz, sz * 1.05, 0.09, 6 + Math.floor(r() * 3)); fl.rotateY(r() * 6.28);
          fl.translate(m.x - Math.sin(m.h) * side * W, L.terrainHeight(m.x, m.y) + 0.01, -(m.y + Math.cos(m.h) * side * W));
          body.push(setSurf(clean(tint(fl, FLAG[(k++) % 3])), SURF.stone));
        }
        t += 0.95;
      }
    }
  }
  const g = new THREE.Group();
  if (body.length) {
    prepParts({ body, glow: [] });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }); mat.userData.building = 'body';
    const bm = new THREE.Mesh(mergeGeometries(body), mat); bm.castShadow = bm.receiveShadow = true; g.add(bm);
    if (snow.length) g.add(new THREE.Mesh(mergeGeometries(snow), SNOW));
  }
  return g;
}

// Chuck's lair, at the very top of Mount Crumpit (an Easter egg for whoever climbs that far):
// a hollow of weathered, snow-capped granite with a rough stone arch for a doorway facing down the
// trail, and inside, by the light of one warm lantern, his grumpy little home. Built in a local
// frame: origin on the floor at the lair's centre, +z toward the doorway (south), then placed in the
// world. Surfaces are painted at load (lairmats.js): rock, planks, velvet, braids, patchwork, knit.
function caveMouth(L, colliders = [], animated = []) {
  const A = L.lair, g = new THREE.Group();
  g.position.copy(V(A.x, A.y, A.z));
  const r = rng('grinch-lair'), TX = lairTextures(), TAU = Math.PI * 2;
  const hash = (x, y, z) => { const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return v - Math.floor(v); };
  // Smooth 3D value noise (the rock's shape), and a few octaves of it.
  const vn = (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), s = (t) => t * t * (3 - 2 * t), fx = s(x - X), fy = s(y - Y), fz = s(z - Z);
    const l = (a, b, t) => a + (b - a) * t, h = (i, j, k) => hash(X + i, Y + j, Z + k);
    return l(l(l(h(0, 0, 0), h(1, 0, 0), fx), l(h(0, 1, 0), h(1, 1, 0), fx), fy), l(l(h(0, 0, 1), h(1, 0, 1), fx), l(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
  };
  const fbm3 = (x, y, z, o = 4) => { let n = 0, a = 0.5, f = 1, t = 0; for (let k = 0; k < o; k++) { n += a * vn(x * f, y * f, z * f); t += a; a *= 0.5; f *= 2.03; } return n / t; };
  const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...o });
  const canvasMat = (w, h, draw, o = {}) => new THREE.MeshStandardMaterial({ map: canvasTexture(w, h, draw), roughness: 0.9, ...o });
  const rockMat = texMat(TX.rock, { normal: 1.3, vertexColors: true, roughness: 0.93 });
  const woodMat = (rep = [1, 1], o) => texMat(TX.wood, { repeat: rep, normal: 0.8, roughness: 0.8, ...o });
  const add = (geo, m, x = 0, y = 0, z = 0, o = {}) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); if (o.ry) me.rotation.y = o.ry; if (o.rx) me.rotation.x = o.rx; if (o.rz) me.rotation.z = o.rz; me.castShadow = o.cast ?? true; me.receiveShadow = true; (o.to ?? g).add(me); return me; };

  // UVs for rock, one triangle at a time: projected along the face's main axis (no stretching on any side).
  const boxUV = (geo, scale) => {
    const P = geo.attributes.position, uv = new Float32Array(P.count * 2), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    for (let t = 0; t < P.count; t += 3) {
      a.fromBufferAttribute(P, t); b.fromBufferAttribute(P, t + 1); c.fromBufferAttribute(P, t + 2);
      n.subVectors(c, b).cross(a.clone().sub(b)); const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      for (let v = 0; v < 3; v++) { const p = [a, b, c][v]; const [s, q] = ax >= ay && ax >= az ? [p.z, p.y] : ay >= az ? [p.x, p.z] : [p.x, p.y]; uv[(t + v) * 2] = s / scale; uv[(t + v) * 2 + 1] = q / scale; }
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  };
  // Crevices darker than ridges: k (how far a vertex was pushed out) becomes a shade.
  const shade = (geo, k, lo, hi, dark = 0.5) => {
    const col = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < k.length; i++) { const s = dark + (1 - dark) * Math.min(1, Math.max(0, (k[i] - lo) / (hi - lo))); col[i * 3] = s; col[i * 3 + 1] = s; col[i * 3 + 2] = s * 1.02; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  };
  // Snow lying on the up-facing parts of a rock: those triangles, lifted off it, thinning to nothing at the edges.
  const snowOn = (geo, test) => {
    const P = geo.attributes.position, N = geo.attributes.normal, I = geo.index.array, on = [], used = new Map(), edge = new Set();
    for (let t = 0; t < I.length; t += 3) {
      const ok = [0, 1, 2].every((v) => test(P.getX(I[t + v]), P.getY(I[t + v]), P.getZ(I[t + v]), N.getY(I[t + v]), I[t + v]));
      if (ok) on.push(t); else for (let v = 0; v < 3; v++) edge.add(I[t + v]);
    }
    const pos = [], idx = [];
    for (const t of on) for (let v = 0; v < 3; v++) {
      const i = I[t + v];
      if (!used.has(i)) { const d = edge.has(i) ? 0.02 : 0.1 + 0.1 * N.getY(i) + hash(i, 3, 1) * 0.05; used.set(i, pos.length / 3); pos.push(P.getX(i) + N.getX(i) * d, P.getY(i) + N.getY(i) * d, P.getZ(i) + N.getZ(i) * d); }
      idx.push(used.get(i));
    }
    const s = new THREE.BufferGeometry(); s.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); s.setIndex(idx); s.computeVertexNormals();
    return s;
  };

  // ---- the rock: a craggy dome with ledges, the doorway cut out of its front ----
  const RX = (A.r + A.R) / 2, RY = A.hc + 0.55;
  {
    let dome = new THREE.SphereGeometry(1, 128, 40, 0, TAU, 0, Math.PI / 2);
    dome.deleteAttribute('uv'); dome.deleteAttribute('normal'); dome = mergeVertices(dome);
    const P = dome.attributes.position, K = new Float32Array(P.count);
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), m = Math.min(1, y * 4 + 0.12);
      const big = fbm3(x * 1.8 + 3, y * 1.8, z * 1.8) - 0.5, fine = fbm3(x * 6, y * 6 + 7, z * 6, 3) - 0.5;
      const band = y * RY * 1.4 + big * 1.6, ledge = Math.pow(Math.max(0, Math.sin(band * Math.PI)), 6);   // strata: lips of rock every so often
      const k = 1 + (big * 0.36 + fine * 0.09 + ledge * 0.06) * m;
      K[i] = k; P.setXYZ(i, x * RX * k, y < 1e-4 ? -0.8 : y * RY * (1 + (k - 1) * 0.7), z * RX * k);   // (the foot runs on underground, so no moonlight slips in under its shadow)
    }
    // The doorway.
    const I = dome.index.array, keep = [];
    for (let t = 0; t < I.length; t += 3) {
      let cx = 0, cy = 0, cz = 0; for (let v = 0; v < 3; v++) { cx += P.getX(I[t + v]) / 3; cy += P.getY(I[t + v]) / 3; cz += P.getZ(I[t + v]) / 3; }
      if (cz > 2 && (cx / A.door) ** 2 + (cy / A.doorH) ** 2 < 1) continue;
      keep.push(I[t], I[t + 1], I[t + 2]);
    }
    dome.setIndex(keep); dome.computeVertexNormals();
    // Snow on its shoulders and crown (outside only: the cap sits just beyond the rock).
    const cap = snowOn(dome, (x, y, z, ny, i) => ny > 0.5 && y > 1.9 + hash(i, 9, 2) * 1.1);
    add(cap, SNOW, 0, 0, 0, { cast: false });
    // Textured like the boulders: each triangle projected along its main axis (no pinching at the crown).
    const rock = dome.toNonIndexed(), Q = rock.attributes.position;
    boxUV(rock, 2.6);
    const Kn = new Float32Array(Q.count), idx = dome.index.array; for (let i = 0; i < idx.length; i++) Kn[i] = K[idx[i]];
    shade(rock, Kn, 0.86, 1.14, 0.6);
    { const C = rock.attributes.color; for (let i = 0; i < Q.count; i++) { const h = Math.min(1, Math.max(0, Q.getY(i) / 1.3)), ao = 0.25 + 0.75 * h * h * (3 - 2 * h); C.setXYZ(i, C.getX(i) * ao, C.getY(i) * ao, C.getZ(i) * ao); } }   // dark where it meets the floor (no sky glow along its foot)
    const m = add(rock, rockMat.clone()); m.material.side = THREE.DoubleSide;
  }

  // ---- boulders round the foot, and stacked stones arching over the doorway ----
  const stones = [], stoneSnow = [], mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const boulder = (rad, [sx, sy, sz], at, rot, seed, snowy = true) => {
    let b = new THREE.IcosahedronGeometry(1, 3); b.deleteAttribute('uv'); b.deleteAttribute('normal'); b = mergeVertices(b);
    const P = b.attributes.position, K = new Float32Array(P.count);
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      const k = 1 + (fbm3(x * 1.4 + seed, y * 1.4, z * 1.4) - 0.5) * 0.7 + (fbm3(x * 4 + seed, y * 4, z * 4, 3) - 0.5) * 0.18;
      let yy = y * k; if (yy < -0.4) yy = -0.4 + (yy + 0.4) * 0.15;   // a flat-ish bottom to sit on
      K[i] = k; P.setXYZ(i, x * k * rad * sx, yy * rad * sy, z * k * rad * sz);
    }
    b.computeVertexNormals();
    mtx.compose(at, q.setFromEuler(e.set(...rot)), new THREE.Vector3(1, 1, 1)); b.applyMatrix4(mtx);
    if (snowy) stoneSnow.push(snowOn(b, (x, y, z, ny) => ny > 0.62));
    const nb = b.toNonIndexed(), idx = b.index.array, Kn = new Float32Array(nb.attributes.position.count); for (let i = 0; i < idx.length; i++) Kn[i] = K[idx[i]];
    boxUV(nb, 3.4); shade(nb, Kn, 0.8, 1.2, 0.55); stones.push(nb);
  };
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * TAU + r() * 0.2; if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.42) continue;
    const s = 0.6 + r() * 0.75;
    const sc = [1 + r() * 0.4, 0.7 + r() * 0.3, 1 + r() * 0.3], d = RX * 1.1 + s * Math.max(sc[0], sc[2]) * 1.3;   // (clear of the wall: none poking through inside)
    boulder(s, sc, new THREE.Vector3(Math.cos(a) * d, s * 0.3, Math.sin(a) * d), [0, r() * TAU, 0], k * 3.1);
  }
  // The arch: stones following the doorway's curve, set into the rock face, a big one on top.
  const faceZ = (x, y) => RX * Math.sqrt(Math.max(0.05, 1 - (y / RY) ** 2 - (x / RX) ** 2));
  for (let k = 0; k <= 10; k++) {
    const t = (k / 10) * Math.PI, x = Math.cos(t) * (A.door + 0.3), y = Math.sin(t) * (A.doorH + 0.28), big = k === 5;
    const s = big ? 0.62 : 0.42 + r() * 0.1;
    boulder(s, big ? [1.5, 0.85, 0.9] : [1.05, 0.8, 0.85], new THREE.Vector3(x, Math.max(s * 0.6, y), faceZ(x, y) + 0.05), [r() * 0.3, 0, t + Math.PI / 2], 50 + k * 1.7, y > 1.2);
  }
  // Rubble round the floor's edge, inside.
  for (let k = 0; k < 26; k++) {
    const a = (k / 26) * TAU + r() * 0.15; if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.36) continue;
    const s = 0.18 + r() * 0.26;
    boulder(s, [1.2, 0.7, 1], new THREE.Vector3(Math.cos(a) * (A.r - 0.05 - r() * 0.3), s * 0.25, Math.sin(a) * (A.r - 0.05 - r() * 0.3)), [0, r() * TAU, 0], 90 + k, false);
  }
  add(mergeGeometries(stones), rockMat);
  add(mergeGeometries(stoneSnow), SNOW, 0, 0, 0, { cast: false });
  // Icicles along the arch's underside: clear, glinting ice.
  const ice = mat('#cfe6ff', { roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.85 });
  for (let k = 0; k < 13; k++) {
    const t = 0.2 + (k / 12) * 0.6, len = 0.2 + r() * 0.55, x = Math.cos(t * Math.PI) * (A.door + 0.05), y = Math.sin(t * Math.PI) * A.doorH;
    const ic = new THREE.LatheGeometry([new THREE.Vector2(0.0, -len), new THREE.Vector2(0.025, -len * 0.6), new THREE.Vector2(0.05, -len * 0.25), new THREE.Vector2(0.07, 0)], 7);
    add(ic, ice, x, y + 0.02, faceZ(x, y) - 0.1, { cast: false });
  }
  // Walls you can't walk through (a ring of colliders, open at the doorway).
  for (let k = 0; k < 44; k++) {
    const a = (k / 44) * TAU, lx = Math.cos(a) * (A.r + 0.5), lz = Math.sin(a) * (A.r + 0.5);
    if (lz > 0 && Math.abs(lx) < A.door) continue;
    colliders.push({ x: A.x + lx, y: A.y - lz, r: 0.75, zMin: A.z - 1, zMax: A.z + A.hc + 1 });
  }

  // ---- outside: a warning sign and a doormat ----
  const woodImg = TX.wood.map.image;
  const sign = new THREE.Group(); sign.position.set(A.door + 1.5, 0, A.r + 2.3); sign.rotation.set(0, -0.35, 0.08); g.add(sign);
  add(new THREE.CylinderGeometry(0.06, 0.07, 1.6, 7), woodMat([0.3, 1]), 0, 0.8, 0, { to: sign });
  const signFace = canvasMat(256, 112, (c, w, h) => {
    c.drawImage(woodImg, 0, 0, w, h); c.fillStyle = 'rgba(40,20,8,0.15)'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1e0f06'; c.font = 'bold 44px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.save(); c.translate(w / 2, h / 2); c.rotate(-0.04); c.fillText('KEEP OUT!', 0, -8); c.font = 'italic 20px Georgia, serif'; c.fillText('(this means YOU)', 0, 30); c.restore();
  }, { normalMap: TX.wood.normalMap, normalScale: new THREE.Vector2(0.6, 0.6) });
  const wm = woodMat(), board = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.55, 0.07, 2, 0.02), [wm, wm, wm, wm, signFace, wm]);
  board.position.y = 1.3; board.castShadow = true; sign.add(board);
  for (const sx of [-0.55, 0.55]) add(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 6), mat('#3a3a3a', { metalness: 0.7, roughness: 0.4 }), sx, 1.3, 0.04, { rx: Math.PI / 2, to: sign, cast: false });   // nails
  const doormat = new THREE.Mesh(new RoundedBoxGeometry(1.6, 0.04, 0.9, 2, 0.015), canvasMat(256, 144, (c, w, h) => {
    c.fillStyle = '#7a6236'; c.fillRect(0, 0, w, h);
    for (let k = 0; k < 2600; k++) { const x = r() * w, y = r() * h, a = r() * Math.PI; c.strokeStyle = `rgba(${40 + r() * 60},${30 + r() * 40},${10 + r() * 20},0.5)`; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * 4, y + Math.sin(a) * 4); c.stroke(); }   // coir bristles
    c.strokeStyle = '#3e2f16'; c.lineWidth = 8; c.strokeRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#2a1c0c'; c.font = 'bold 46px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('GO AWAY', w / 2, h / 2 + 3);
  }, { roughness: 1 }));
  doormat.position.set(0, 0.09, A.r + 1.1); doormat.rotation.y = 0.05; doormat.receiveShadow = true; g.add(doormat);

  // ---- inside ----
  // Worn floorboards, and a braided rag rug.
  const floor = add(new THREE.CircleGeometry(RX + 0.8, 64), texMat(TX.planks, { repeat: [2.2, 2.2], normal: 1, roughness: 0.82 }), 0, 0.06, 0, { rx: -Math.PI / 2, cast: false });
  add(new THREE.CylinderGeometry(2.1, 2.12, 0.04, 64), texMat(TX.rug, { normal: 1.3, roughness: 1, color: '#e0d4c8' }), 0.3, 0.08, 0.6, { cast: false });
  // His lumpy armchair: plum velvet gone shiny with wear, a mustard patch, a spring poking out.
  const chair = new THREE.Group(); chair.position.set(-1.6, 0, -2.4); chair.rotation.y = 0.5; g.add(chair);
  const velvet = texMat(TX.velvet, { repeat: [1.5, 1.5], normal: 0.9, roughness: 0.75 });
  add(new RoundedBoxGeometry(1.3, 0.45, 1.1, 3, 0.1), velvet, 0, 0.42, 0, { to: chair });
  add(new RoundedBoxGeometry(1.08, 0.2, 0.9, 3, 0.09), velvet, 0, 0.72, 0.06, { to: chair, rx: -0.04 });                // the cushion, sagging
  add(new RoundedBoxGeometry(1.4, 1.5, 0.35, 3, 0.15), velvet, 0, 1.1, -0.55, { to: chair, rx: -0.12 });
  for (const sx of [-1, 1]) add(new RoundedBoxGeometry(0.3, 0.42, 1.12, 3, 0.13), velvet, sx * 0.66, 0.78, 0, { to: chair });
  for (let k = 0; k < 6; k++) add(new THREE.SphereGeometry(0.035, 8, 6), mat('#2a1030', { roughness: 0.5 }), -0.4 + (k % 3) * 0.4, 0.95 + Math.floor(k / 3) * 0.42, -0.36 + Math.floor(k / 3) * 0.05, { to: chair, cast: false });   // tufting buttons
  for (const [fx, fz] of [[-0.55, 0.45], [0.55, 0.45], [-0.55, -0.6], [0.55, -0.6]]) add(new THREE.CylinderGeometry(0.06, 0.04, 0.2, 8), woodMat([0.2, 0.3]), fx, 0.1, fz, { to: chair });
  add(new RoundedBoxGeometry(0.42, 0.36, 0.03, 2, 0.01), texMat(TX.quilt, { repeat: [0.17, 0.17], normal: 1.5 }), 0.25, 1.25, -0.36, { to: chair, rx: -0.12, rz: 0.3, cast: false });
  const spring = []; for (let k = 0; k <= 20; k++) { const t = k / 20; spring.push(new THREE.Vector3(-0.35 + Math.cos(t * 30) * 0.06, 0.8 + t * 0.22, 0.1 + Math.sin(t * 30) * 0.06)); }
  chair.add(new THREE.Mesh(sweep(spring, 0.012, '#c0c0c8', { radial: 4, tubular: 40 }), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.8, roughness: 0.3 })));
  // A rickety table with a mug of something murky and a pair of binoculars (for spying on townsfolk).
  const table = new THREE.Group(); table.position.set(0.9, 0, -2.0); g.add(table);
  add(new THREE.CylinderGeometry(0.6, 0.62, 0.07, 28), woodMat([1, 1]), 0, 0.8, 0, { to: table, rz: 0.04 });
  for (let k = 0; k < 3; k++) { const a = (k / 3) * TAU; add(new THREE.CylinderGeometry(0.035, 0.05, 0.8, 8), woodMat([0.2, 1]), Math.cos(a) * 0.4, 0.4, Math.sin(a) * 0.4, { to: table, rz: k === 1 ? 0.12 : -0.05 }); }
  const glaze = mat('#3f8f3a', { roughness: 0.3 });
  add(new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.075, 0), new THREE.Vector2(0.085, 0.02), new THREE.Vector2(0.09, 0.17), new THREE.Vector2(0.095, 0.18), new THREE.Vector2(0.082, 0.18), new THREE.Vector2(0.078, 0.03)], 16), glaze, -0.2, 0.835, 0.1, { to: table });
  add(new THREE.TorusGeometry(0.05, 0.013, 6, 12, Math.PI * 1.3), glaze, -0.11, 0.93, 0.1, { to: table, rz: -Math.PI * 0.65 });
  add(new THREE.CircleGeometry(0.08, 14), mat('#5e6a14', { roughness: 0.15 }), -0.2, 0.995, 0.1, { to: table, rx: -Math.PI / 2, cast: false });
  const binoc = new THREE.Group(); binoc.position.set(0.2, 0.9, 0.1); binoc.rotation.y = 0.4; table.add(binoc);
  for (const sx of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.055, 0.065, 0.22, 14), mat('#1f2022', { metalness: 0.4, roughness: 0.45 }), 0, 0, sx * 0.075, { to: binoc, rz: Math.PI / 2 });
    add(new THREE.CircleGeometry(0.05, 14), mat('#5d7f9a', { metalness: 0.9, roughness: 0.05 }), 0.111, 0, sx * 0.075, { to: binoc, ry: Math.PI / 2, cast: false });
  }
  add(new THREE.BoxGeometry(0.08, 0.03, 0.08), mat('#1f2022'), 0, 0.03, 0, { to: binoc });
  // The lantern: hung from the ceiling on a chain, the one warm light up here.
  const lan = new THREE.Group(); lan.position.set(0, A.hc - 1.6, -0.4); g.add(lan);
  const iron = mat('#2a2826', { metalness: 0.6, roughness: 0.5 });
  add(new THREE.CylinderGeometry(0.012, 0.012, 1.2, 4), iron, 0, 0.85, 0, { to: lan, cast: false });
  add(new THREE.CylinderGeometry(0.15, 0.19, 0.34, 10), new THREE.MeshBasicMaterial({ color: '#ffcf7a' }), 0, 0, 0, { to: lan, cast: false });
  add(new THREE.ConeGeometry(0.035, 0.12, 8), new THREE.MeshBasicMaterial({ color: '#fff3c0' }), 0, -0.04, 0, { to: lan, cast: false });   // the flame
  for (let k = 0; k < 4; k++) { const a = (k / 4) * TAU + Math.PI / 4; add(new THREE.BoxGeometry(0.022, 0.38, 0.022), iron, Math.cos(a) * 0.185, 0, Math.sin(a) * 0.185, { to: lan, cast: false }); }
  for (const [y, rr] of [[-0.19, 0.21], [0.18, 0.17]]) add(new THREE.TorusGeometry(rr, 0.016, 5, 20), iron, 0, y, 0, { to: lan, rx: Math.PI / 2, cast: false });
  add(new THREE.ConeGeometry(0.25, 0.2, 10), iron, 0, 0.3, 0, { to: lan, cast: false });
  add(new THREE.TorusGeometry(0.05, 0.012, 5, 12), iron, 0, 0.43, 0, { to: lan, cast: false });
  const light = new THREE.PointLight('#ffb25e', 0, 13, 1.4); light.position.copy(lan.position).add(new THREE.Vector3(0, -0.1, 0)); g.add(light);
  g.userData.lairLight = light;
  animated.push((t) => { lan.rotation.z = Math.sin(t * 0.9) * 0.04; light.intensity = g.userData.lairOn * (22 + Math.sin(t * 11) * Math.sin(t * 4.3) * 1.8); });
  g.userData.lairOn = 0;
  // A wall calendar, every December day crossed off up to the 24th.
  const cal = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.1), canvasMat(256, 320, (c, w, h) => {
    c.fillStyle = '#f4ecd8'; c.fillRect(0, 0, w, h); c.fillStyle = '#7a2d2a'; c.fillRect(0, 0, w, 62);
    c.fillStyle = '#fff3c4'; c.font = 'bold 34px Georgia, serif'; c.textAlign = 'center'; c.fillText('DECEMBER', w / 2, 44);
    c.font = '16px system-ui, sans-serif';
    for (let d = 1; d <= 31; d++) { const col = (d - 1) % 7, row = Math.floor((d - 1) / 7), x = 18 + col * 34, y = 92 + row * 48; c.fillStyle = '#333'; c.fillText(String(d), x + 10, y + 6);
      if (d < 25) { c.strokeStyle = '#b8262a'; c.lineWidth = 3; c.beginPath(); c.moveTo(x, y - 10); c.lineTo(x + 22, y + 14); c.moveTo(x + 22, y - 10); c.lineTo(x, y + 14); c.stroke(); }
      if (d === 25) { c.strokeStyle = '#2f6b33'; c.lineWidth = 3; c.beginPath(); c.arc(x + 10, y + 1, 16, 0, Math.PI * 2); c.stroke(); c.fillStyle = '#2f6b33'; c.font = 'bold 13px system-ui'; c.fillText('UGH', x + 10, y + 30); c.font = '16px system-ui, sans-serif'; } }
    c.fillStyle = 'rgba(90,60,20,0.12)'; c.beginPath(); c.arc(w * 0.8, h * 0.85, 30, 0, Math.PI * 2); c.fill();   // a mug ring
  }));
  cal.position.set(-3.6, 2.0, -4.2); cal.lookAt(0, 2.0, 0); g.add(cal);
  // A crooked BAH HUMBUG sampler over the chair, in a rough wooden frame.
  const sampler = new THREE.Group(); sampler.position.set(2.0, 1.7, -4.6); sampler.lookAt(0, 1.7, 0); sampler.rotateZ(0.12); g.add(sampler);
  sampler.add(new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.8), canvasMat(320, 160, (c, w, h) => {
    c.fillStyle = '#efe4cc'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) { c.fillStyle = 'rgba(120,100,70,0.08)'; c.fillRect(0, y, w, 1); }   // linen
    c.strokeStyle = '#2f6b33'; c.lineWidth = 6; c.setLineDash([6, 4]); c.strokeRect(14, 14, w - 28, h - 28); c.setLineDash([]);
    c.fillStyle = '#7a2d2a'; c.font = 'bold 46px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('BAH', w / 2, h / 2 - 22); c.fillText('HUMBUG', w / 2, h / 2 + 26);
  }, { roughness: 1 })));
  for (const [x, y, w, h] of [[0, 0.44, 1.76, 0.08], [0, -0.44, 1.76, 0.08], [0.84, 0, 0.08, 0.8], [-0.84, 0, 0.08, 0.8]]) add(new THREE.BoxGeometry(w, h, 0.05), woodMat([w, h]), x, y, 0.01, { to: sampler, cast: false });
  // A heap of tangled, stolen string lights, still glowing.
  const tangle = [];
  { let p = new THREE.Vector3(2.6, 0.3, -3.0); for (let k = 0; k < 90; k++) { p = p.clone().add(new THREE.Vector3((r() - 0.5) * 0.35, (r() - 0.45) * 0.18, (r() - 0.5) * 0.35)); p.y = Math.max(0.12, Math.min(0.75, p.y)); p.x = 2.6 + Math.max(-0.7, Math.min(0.7, p.x - 2.6)); p.z = -3.0 + Math.max(-0.6, Math.min(0.6, p.z + 3.0)); tangle.push(p); } }
  g.add(new THREE.Mesh(sweep(tangle, 0.02, '#2a4a2a', { radial: 4, tubular: 260 }), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 })));
  const BUL = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585'], bulbs = [];
  tangle.forEach((p, k) => { if (k % 4) return; const b = new THREE.SphereGeometry(0.045, 8, 6); b.scale(1, 1.4, 1); b.translate(p.x, p.y, p.z); bulbs.push(clean(tint(b, BUL[k % 5]))); });
  g.add(new THREE.Mesh(mergeGeometries(bulbs), new THREE.MeshBasicMaterial({ vertexColors: true })));
  // A clothesline of mismatched socks across the back: knitted tube socks with striped cuffs.
  const line = [new THREE.Vector3(-3.8, 3.0, -2.6), new THREE.Vector3(0, 2.75, -3.6), new THREE.Vector3(3.6, 3.0, -2.4)];
  g.add(new THREE.Mesh(sweep(new THREE.CatmullRomCurve3(line).getPoints(20), 0.012, '#c9c0a8', { radial: 3, tubular: 20 }), new THREE.MeshStandardMaterial({ vertexColors: true })));
  const SOCK = ['#c8423a', '#2f6b33', '#d8b04a', '#4a2e6b', '#3fa7a0'], curve = new THREE.CatmullRomCurve3(line);
  const sockPath = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0.02, -0.46, 0), new THREE.Vector3(0.12, -0.53, 0), new THREE.Vector3(0.26, -0.53, 0)]);
  const sockGeo = new THREE.TubeGeometry(sockPath, 20, 0.07, 10, false);
  for (let k = 1; k < 6; k++) {
    const p = curve.getPoint(k / 6), sock = new THREE.Group(); sock.position.copy(p); sock.rotation.y = Math.atan2(-p.x, -p.z) + Math.PI; g.add(sock);
    add(sockGeo, texMat(TX.knit, { repeat: [3, 1], normal: 1.2, color: SOCK[k % 5], roughness: 1 }), 0, -0.02, 0, { to: sock });
    add(new THREE.TorusGeometry(0.07, 0.022, 6, 14), mat(SOCK[(k + 2) % 5], { roughness: 1 }), 0, -0.04, 0, { to: sock, rx: Math.PI / 2 });
    add(new THREE.TorusGeometry(0.07, 0.022, 6, 14), mat(SOCK[(k + 2) % 5], { roughness: 1 }), 0, -0.1, 0, { to: sock, rx: Math.PI / 2 });
    add(new THREE.BoxGeometry(0.04, 0.06, 0.03), woodMat([0.1, 0.1]), 0, 0.02, 0, { to: sock, cast: false });   // a peg
    animated.push((t) => { sock.rotation.z = Math.sin(t * 1.3 + k) * 0.06; });
  }
  // His bed: a pallet, a lumpy ticking mattress, a patchwork quilt thrown over it.
  const bed = new THREE.Group(); bed.position.set(3.4, 0, 0.6); bed.rotation.y = -1.2; g.add(bed);
  add(new RoundedBoxGeometry(2.15, 0.16, 1.25, 2, 0.03), woodMat([2, 1]), 0, 0.08, 0, { to: bed });
  add(new RoundedBoxGeometry(2.0, 0.3, 1.1, 3, 0.12), texMat(TX.ticking, { repeat: [3, 2], normal: 0.6, roughness: 1 }), 0, 0.31, 0, { to: bed });
  {
    const qg = new THREE.PlaneGeometry(1.55, 1.7, 30, 30), Pq = qg.attributes.position;
    for (let i = 0; i < Pq.count; i++) {
      const x = Pq.getX(i), w = Pq.getY(i), aw = Math.abs(w), top = 0.49;
      let y = top + Math.sin(x * 5 + w * 3) * 0.015 + Math.sin(x * 11) * 0.008, z = w;
      if (aw > 0.56) { z = Math.sign(w) * (0.57 + (aw - 0.56) * 0.1); y = top - (aw - 0.56) * 1.0 + Math.sin(x * 7) * 0.02; }
      Pq.setXYZ(i, x, y, z);
    }
    qg.computeVertexNormals();
    const qm = texMat(TX.quilt, { repeat: [1.3, 1.4], normal: 1.4, roughness: 1, side: THREE.DoubleSide });
    add(qg, qm, 0.22, 0, 0, { to: bed });
  }
  const pm = texMat(TX.ticking, { repeat: [2, 1], normal: 0.5, color: '#eee4cc', roughness: 1 }); pm.map = null;   // (plain linen: just the weave)
  add(new RoundedBoxGeometry(0.5, 0.2, 0.85, 4, 0.09), pm, -0.72, 0.56, 0, { to: bed, rz: 0.15 });
  // A pile of stolen presents, still wrapped and ribboned, by the door.
  const GIFT = [['#e2504f', '#f2c14e'], ['#3fa7a0', '#e2504f'], ['#f2c14e', '#3c6fa8'], ['#8a5a9e', '#f2c14e'], ['#3c6fa8', '#ffffff']];
  const wraps = GIFT.map(([p, rb]) => canvasMat(64, 64, (c, w, h) => {
    c.fillStyle = p; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.25)'; for (let k = 0; k < 6; k++) for (let j = 0; j < 6; j++) if ((k + j) % 2 === 0) { c.beginPath(); c.arc(k * 11 + 5, j * 11 + 5, 2, 0, TAU); c.fill(); }
    c.fillStyle = rb; c.fillRect(w / 2 - 5, 0, 10, h);
  }, { roughness: 0.55 }));
  for (let k = 0; k < 7; k++) {
    const s2 = 0.3 + r() * 0.25, gi = k % 5, x = -3.2 + (k % 3) * 0.42 + r() * 0.1, y = s2 * 0.4 + Math.floor(k / 3) * 0.35, z = 1.8 + r() * 0.3, ry = r();
    const box = add(new RoundedBoxGeometry(s2, s2 * 0.8, s2, 2, 0.02), wraps[gi], x, y, z, { ry });
    const bow = new THREE.Group(); bow.position.set(0, s2 * 0.4, 0); box.add(bow);
    for (const sx of [-1, 1]) add(new THREE.TorusGeometry(0.05, 0.016, 6, 12), mat(GIFT[gi][1], { roughness: 0.4 }), sx * 0.045, 0.035, 0, { to: bow, ry: Math.PI / 2, rz: sx * 0.5, cast: false });
  }
  return g;
}

// The ski run down Mount Crumpit: the jump drawn finely (the coarse ground can't), orange marker
// poles along its sides and flags at its lip, and a START banner at the top of the run.
function skiRunProps(L) {
  const R = L.skiRun, g = new THREE.Group();
  // The kicker, for seeing it from up the run (close by, the snow cover draws it, prints and all).
  {
    const [cx, cy] = R.at(R.lip), half = 16, st = 0.5, n = Math.round((2 * half) / st), pos = [], idx = [], ok = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = cx - half + i * st, y = cy - half + j * st;
      pos.push(x, L.terrainHeight(x, y) - 0.02, -y); ok.push(R.bump(x, y) > 0);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = j * (n + 1) + i, quad = [q, q + 1, q + n + 1, q + n + 2];
      if (!quad.some((k) => ok[k])) continue;
      idx.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, SNOW); m.receiveShadow = true; g.add(m);
  }
  // Blue dye lines, as a park crew sprays them: across the lip and up both sides of the ramp, so the
  // kicker reads from up the run (white on white otherwise).
  {
    const dye = new THREE.MeshStandardMaterial({ color: '#2f6fe0', roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const top = (s, w) => { const [x, y] = R.at(s, w); return V(x, y, L.terrainHeight(x, y) + L.snowDepthAt(x, y) + 0.02); };
    const across = (s, wd) => { const pairs = []; for (let w = -R.half; w <= R.half + 1e-6; w += 0.4) pairs.push([top(s - wd / 2, w), top(s + wd / 2, w)]); return pairs; };
    const along = (w, wd, s0, s1) => { const pairs = []; for (let s = s0; s <= s1 + 1e-6; s += 0.5) pairs.push([top(s, w + wd / 2), top(s, w - wd / 2)]); return pairs; };
    for (const pairs of [across(R.lip - 0.35, 0.4), along(-R.half, 0.25, R.lip - R.ramp - 3, R.lip - 0.6), along(R.half, 0.25, R.lip - R.ramp - 3, R.lip - 0.6)]) {
      const m = new THREE.Mesh(strip(pairs, true), dye); m.material.side = THREE.DoubleSide; m.receiveShadow = true; g.add(m);
    }
  }
  const orange = new THREE.MeshStandardMaterial({ color: '#ff7a1a', roughness: 0.6 }), white = new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.6 });
  const poleGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.8, 6); poleGeo.translate(0, 0.9, 0);
  const flagGeo = new THREE.BufferGeometry(); flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.75, 0, 0, 1.35, 0, 0.55, 1.55, 0], 3)); flagGeo.computeVertexNormals();
  const flagMat = new THREE.MeshStandardMaterial({ color: '#e63946', side: THREE.DoubleSide, roughness: 0.8 });
  R.poles = [];
  const pole = (s, w, flag) => {
    const [x, y] = R.at(s, w), z = L.terrainHeight(x, y);
    const p = new THREE.Mesh(poleGeo, (R.poles.length % 2) ? white : orange); p.position.copy(V(x, y, z)); p.castShadow = true; g.add(p);
    if (flag) { const f = new THREE.Mesh(flagGeo, flagMat); f.position.copy(p.position); f.rotation.y = R.heading + Math.PI / 2 + (w > 0 ? 0 : Math.PI); g.add(f); }   // (flying outward)
    R.poles.push([x, y, z]);
  };
  for (const side of [-1, 1]) {
    for (const u of [-24, -18, -12, -6]) pole(R.lip + u, side * (R.half + 1.2), false);   // the run-in, funnelling to the ramp
    pole(R.lip, side * (R.half + 0.7), true);                                          // the lip
  }
  // A banner across the top of the run, just below the start: high over the snow (the deep powder
  // there stands a metre over the ground), so he can ski under it, hopping, without going through.
  {
    const W2 = 6, [x0, y0] = R.at(R.top + 14, -W2), [x1, y1] = R.at(R.top + 14, W2);
    let snowTop = -Infinity;
    for (let w = -W2; w <= W2; w += 0.5) { const [x, y] = R.at(R.top + 14, w); snowTop = Math.max(snowTop, L.terrainHeight(x, y) + L.snowDepthAt(x, y)); }
    const banH = 1.8, bottom = snowTop + 3.6, top = bottom + banH;
    for (const [x, y] of [[x0, y0], [x1, y1]]) {
      const base = L.terrainHeight(x, y) - 0.3, len = top + 0.2 - base;
      const postGeo = new THREE.CylinderGeometry(0.1, 0.13, len, 8); postGeo.translate(0, len / 2, 0);
      const p = new THREE.Mesh(postGeo, orange); p.position.copy(V(x, y, base)); p.castShadow = true; g.add(p);
    }
    const tex = canvasTexture(640, 100, (c, w, h) => {
      c.fillStyle = '#b8262a'; c.fillRect(0, 0, w, h); c.strokeStyle = '#fff3c4'; c.lineWidth = 6; c.strokeRect(6, 6, w - 12, h - 12);
      c.fillStyle = '#fff3c4'; c.font = 'bold 56px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('CURMUDGEON RUN', w / 2, h / 2 + 3);
    });
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(W2 * 2 - 0.6, banH), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2; ban.position.copy(V(mx, my, bottom + banH / 2)); ban.rotation.y = R.heading - Math.PI / 2; g.add(ban);   // (facing up the run)
  }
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
  // A second cable beside the first: cabins go out on one and come back on the other.
  const side = new THREE.Vector3(b.x - a2.x, 0, b.z - a2.z).normalize().cross(new THREE.Vector3(0, 1, 0)).multiplyScalar(2.2);
  const back = new THREE.QuadraticBezierCurve3(a2.clone().add(side), sag.clone().add(side), b.clone().add(side));
  g.add(new THREE.Mesh(new THREE.TubeGeometry(back, 60, 0.12, 4), new THREE.MeshBasicMaterial({ color: '#333' })));
  animated.push((t) => cabins.forEach((cab, i) => {
    const u = ((t * 0.012 + i / cabins.length) % 1) * 2;
    const p = u < 1 ? curve.getPoint(u) : back.getPoint(2 - u);
    cab.position.set(p.x, p.y - 2.2, p.z);
  }));
  return g;
}

function forest(L, rand, count) {
  // Three tree shapes so the forest doesn't read as wallpaper: classic three-tier firs,
  // tall slim spruces, and short, round, snow-heavy pines. Each tree gets its own size,
  // squash, lean and shade, and the forest thins out (with clearings) toward the horizon.
  // (Texture coordinates are kept: the WebGPU tree material uses them to find each cone's rim.)
  const withUV = (g, col) => { const t = tint(g, col); return t.index ? t.toNonIndexed() : t; };
  const tree = (tiers, green, snow) => {
    const parts = [];
    tiers.forEach(([r, h, y], i) => {
      const c = new THREE.ConeGeometry(r, h, 12, 2, true); c.translate(0, y + h / 2 - 1, 0);
      parts.push(withUV(c, i === tiers.length - 1 ? '#f6fbff' : snow));
      const under = new THREE.ConeGeometry(r * 0.92, h * 0.6, 12); under.translate(0, y + h * 0.2 - 1.2, 0);
      parts.push(withUV(under, green));
    });
    const trunk = new THREE.CylinderGeometry(0.3, 0.4, 2, 6); trunk.translate(0, 0.5, 0);
    parts.push(withUV(trunk, '#5b3d27'));
    return mergeGeometries(parts);
  };
  const kinds = [
    tree([[3.2, 5, 1.5], [2.5, 4.4, 4.5], [1.7, 3.6, 7.2]], '#3e6b52', '#e9f1f4'),
    tree([[2.2, 4, 1.5], [1.8, 3.8, 4.2], [1.4, 3.4, 6.8], [1.0, 3.0, 9.2]], '#2f5c48', '#e4eef2'),
    tree([[3.6, 3.6, 1.2], [2.6, 3.2, 3.4]], '#4a7a55', '#f2f7fa'),
  ];
  const trail = L.cave.trail;
  const nearTrail = (x, y) => {
    for (let i = 1; i < trail.length; i++) {
      const [ax, ay] = trail[i - 1], [bx, by] = trail[i];
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      if (Math.hypot(x - (ax + (bx - ax) * t), y - (ay + (by - ay) * t)) < 22) return true;
    }
    return false;
  };
  const clearing = (x, y) => Math.sin(x * 0.011 + 1.3) * Math.sin(y * 0.013 + 0.7) + 0.4 * Math.sin(x * 0.031 - y * 0.027) > 0.75;
  const rf = L.landmarks.reindeer_field.pos;
  const keep = [[], [], []];
  let n = 0;
  for (let i = 0; i < 30000 && n < count; i++) {
    const a = rand() * Math.PI * 2, r = 225 + Math.pow(rand(), 0.9) * 1600;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (rand() < Math.max(0, (r - 700) / 1400) * 0.6) continue;   // thinner toward the horizon
    if (clearing(x, y)) continue;
    if (Math.hypot(x, y) < L.hillRadius + 4) continue;              // the hill
    if (L.nearestStreet(x, y, 22) || L.plazaAt(x, y, 12)) continue;  // the town
    if (L.riverDist(x, y) < L.river.half + 18) continue;
    if (Math.hypot(x - rf[0], y - rf[1]) < 45) continue;
    if (Math.hypot(x - L.cave.pos[0], y - L.cave.pos[1]) < 120) continue;
    if (nearTrail(x, y)) continue;
    // A view corridor: from the Curmudgeon Overlook the whole hill town shows over the treetops.
    {
      const [ox, oy] = L.overlook.pos, dx = x - ox, dy = y - oy, dl = Math.hypot(dx, dy), hl = Math.hypot(ox, oy);
      const along = (dx * -ox + dy * -oy) / hl, across = Math.abs(dx * oy - dy * ox) / hl;
      if (along > 12 && along < hl - 150 && across < 30 + along * 0.32 && rand() < 0.88) continue;
    }
    const k = rand() < 0.5 ? 0 : rand() < 0.6 ? 1 : 2;
    keep[k].push([x, y, 0.8 + Math.pow(rand(), 1.5) * 1.9]);
    if (r < 700) TREE_SPOTS.push([x, -y, L.landHeight(x, y), keep[k].at(-1)[2]]);
    { const f = L.skiRun.frame(x, y); if (f.s > 120 && f.s < 1000 && Math.abs(f.w) < 70) SKI_TREES.push([x, y, L.landHeight(x, y), keep[k].at(-1)[2], k]); }
    n++;
  }
  // Clumps of firs on the hillside, wherever the slope is left natural between the houses.
  const hillLots = L.lots.filter((l) => l.z > 2);
  // (Nor in front of a door: its steps run along the front, and the way out needs to be clear.)
  const inFront = (l, x, y) => { const c = Math.cos(l.facing), s = Math.sin(l.facing), u = (x - l.x) * c + (y - l.y) * s, v = -(x - l.x) * s + (y - l.y) * c; return u > 0 && u < l.d / 2 + 6 && Math.abs(v) < l.w / 2 + 4; };
  const clump = (x, y) => Math.sin(x * 0.07 + 2.1) * Math.sin(y * 0.06 - 0.4) + 0.5 * Math.sin((x + y) * 0.13) > 0.15;
  for (let i = 0, tries = Math.round(count * 0.9); i < tries; i++) {
    const a = rand() * Math.PI * 2, r = 30 + Math.sqrt(rand()) * (L.hillRadius - 26);
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (!clump(x, y) || L.slopeAt(x, y) > 1.3 || L.cutAt(x, y) > 0.8) continue;
    const ns = L.nearestStreet(x, y, 12);
    if ((ns && ns.d < ns.s.halfW + 3.5) || L.plazaAt(x, y, 4) || L.nearStair(x, y, 4.5) || L.inRiver(x, y) || L.nearPath?.(x, y, 3)) continue;
    if (hillLots.some((l) => Math.abs(l.x - x) < 14 && Math.abs(l.y - y) < 14 && (inLot(l, x, y, 2.2) || inFront(l, x, y)))) continue;
    const k = rand() < 0.55 ? 1 : rand() < 0.5 ? 0 : 2, sc = 0.45 + rand() * 0.55;
    keep[k].push([x, y, sc, L.terrainHeight(x, y)]);
    TREE_SPOTS.push([x, -y, L.terrainHeight(x, y), sc]);
  }
  const g = new THREE.Group();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  keep.forEach((list, k) => {
    const mesh = new THREE.InstancedMesh(kinds[k], new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, userData: { tree: true } }), list.length);
    list.forEach(([x, y, s, zg], i) => {
      e.set((rand() - 0.5) * 0.08, rand() * 6.28, (rand() - 0.5) * 0.08); q.setFromEuler(e);
      m.compose(V(x, y, (zg ?? L.landHeight(x, y)) - 0.2), q, new THREE.Vector3(s * (0.9 + rand() * 0.2), s * (0.85 + rand() * 0.6), s * (0.9 + rand() * 0.2)));
      mesh.setMatrixAt(i, m);
      const sh = 0.88 + rand() * 0.2; mesh.setColorAt(i, new THREE.Color(sh, sh * (0.97 + rand() * 0.06), sh));
    });
    mesh.castShadow = true;
    // In tiles of a few hundred trees, so the ones out of view aren't drawn (?chunks=0: one mesh).
    g.add(new URLSearchParams(location.search).get('chunks') === '0' ? mesh : chunkInstanced(mesh));
  });
  return g;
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
