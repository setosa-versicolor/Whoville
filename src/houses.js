import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, rng, tint, clean } from './util3d.js';
import { applySnowLook } from './snow/look.js';
import { buildLot } from './whohouse.js';

// Row streets (lots packed along both sides) use the storybook building blocks in whohouse.js.

const ROOF_SNOW = applySnowLook(new THREE.MeshStandardMaterial({ color: '#fbfdff', roughness: 0.85 }));

// Seuss-inspired palette: warm reds, pinks and oranges, with the odd green or yellow.
const WALLS = ['#d8433a', '#e65a48', '#f07a55', '#e2507a', '#f2994a', '#c93a3a', '#ec6f8e', '#f4b04f'];
const RARE = ['#8cc152', '#f2d24b', '#6fb3d6'];
const TRIM = ['#fff3e6', '#ffd8a8', '#7a2d2a', '#3b6b3a'];

// Build one house as parts, in house-local space (door faces +x).
function houseParts(seed, size, extra = {}) {
  const r = rng(seed);
  const body = [], glow = [];
  const wall = extra.color ?? (r() < 0.1 ? RARE[Math.floor(r() * RARE.length)] : WALLS[Math.floor(r() * WALLS.length)]);
  const trim = TRIM[Math.floor(r() * TRIM.length)];
  const segs = extra.segments ?? 2 + Math.floor(r() * 1.9);
  let rad = (size / 2) * (0.86 + r() * 0.14);
  let y = 0, ox = 0, oz = 0;
  for (let i = 0; i < segs; i++) {
    const h = 3.3 + r() * 1.7;
    const rTop = rad * (0.85 + r() * 0.28);
    const sides = 9 + Math.floor(r() * 4);
    const g = new THREE.CylinderGeometry(rTop, rad, h, sides);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(ox, y + h / 2, oz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 0.14, r() * Math.PI, (r() - 0.5) * 0.14)),
      new THREE.Vector3(1, 1, 0.85 + r() * 0.3));
    body.push(clean(tint(g, i % 2 && r() < 0.35 ? trim : wall).applyMatrix4(m)));
    // A band of trim where segments meet.
    const band = new THREE.TorusGeometry(rTop * 1.0, 0.18, 5, sides);
    band.rotateX(Math.PI / 2);
    body.push(clean(tint(band, '#fff6ea').applyMatrix4(new THREE.Matrix4().makeTranslation(ox, y + h, oz))));
    // Windows on the street side: round or arched, glowing.
    const wn = 1 + Math.floor(r() * 2);
    for (let k = 0; k < wn; k++) {
      const ang = (k - (wn - 1) / 2) * 0.55 + (r() - 0.5) * 0.2;
      const wy = y + h * (0.45 + r() * 0.15);
      const wr = (rad + rTop) / 2 + 0.06;
      const win = r() < 0.5 ? new THREE.CircleGeometry(0.55 + r() * 0.25, 14) : new THREE.PlaneGeometry(0.9, 1.4);
      const o = new THREE.Object3D();
      o.position.set(ox + Math.cos(ang) * wr, wy, oz - Math.sin(ang) * wr);
      o.lookAt(ox + Math.cos(ang) * (wr + 5), wy, oz - Math.sin(ang) * (wr + 5));
      o.updateMatrix();
      glow.push(clean(tint(win, r() < 0.15 ? '#ffb347' : '#ffe08a').applyMatrix4(o.matrix)));
    }
    if (i === 0) {
      // Door: an arch on the street side.
      const door = new THREE.CylinderGeometry(0.75, 0.75, 0.3, 12, 1, false, 0, Math.PI);
      door.rotateZ(Math.PI / 2);
      const dg = new THREE.BoxGeometry(0.3, 1.6, 1.5);
      dg.translate(0, 0.8, 0);
      door.translate(0, 1.6, 0);
      const doorGeom = mergeGeometries([clean(dg), clean(door)]);
      const dm = new THREE.Matrix4().makeTranslation(rad - 0.05, 0, 0);
      body.push(clean(tint(doorGeom, '#5b2c1d')).applyMatrix4(dm));
    }
    y += h; ox += (r() - 0.5) * 0.9; oz += (r() - 0.5) * 0.9; rad = rTop;
  }
  // Roof snow: a heavy pillow that overhangs the walls, with a sagging lip,
  // lumps dripping over the edge, and icicles underneath.
  const snow = [];
  const capR = rad * (1.3 + r() * 0.12), sy = 0.6 + r() * 0.22, capY = y - 0.3;
  const cap = new THREE.SphereGeometry(capR, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  cap.scale(1, sy, 1);
  snow.push(clean(cap).applyMatrix4(new THREE.Matrix4().makeTranslation(ox, capY, oz)));
  const lip = new THREE.TorusGeometry(capR * 0.92, capR * 0.14, 8, 22);
  lip.rotateX(Math.PI / 2); lip.scale(1, 1.6, 1);
  snow.push(clean(lip).applyMatrix4(new THREE.Matrix4().makeTranslation(ox, capY - capR * 0.12, oz)));
  const drips = 4 + Math.floor(r() * 4);
  for (let k = 0; k < drips; k++) {
    const a = r() * Math.PI * 2, br = capR * (0.11 + r() * 0.08);
    const blob = new THREE.SphereGeometry(br, 9, 7); blob.scale(1, 1.5 + r() * 0.8, 1);
    snow.push(clean(blob).applyMatrix4(new THREE.Matrix4().makeTranslation(ox + Math.cos(a) * capR * 0.97, capY - capR * 0.22 - br * 0.6, oz - Math.sin(a) * capR * 0.97)));
  }
  const icicles = 3 + Math.floor(r() * 5);
  for (let k = 0; k < icicles; k++) {
    const a = r() * Math.PI * 2, len = 0.35 + r() * 0.9;
    const ice = new THREE.ConeGeometry(0.06 + r() * 0.05, len, 5); ice.rotateX(Math.PI);
    body.push(clean(tint(ice, '#d6ecff')).applyMatrix4(new THREE.Matrix4().makeTranslation(ox + Math.cos(a) * capR * 0.9, capY - capR * 0.3 - len / 2, oz - Math.sin(a) * capR * 0.9)));
  }
  // Wobbly chimney poking out of the snow, with its own little cap.
  const chH = 2.6 + r() * 1.5, chX = ox + rad * 0.45, chZ = oz + (r() - 0.5) * rad, chY = capY + capR * sy * 0.6 + 1.0;
  const ch = new THREE.CylinderGeometry(0.32, 0.42, chH, 7);
  body.push(clean(tint(ch, '#7a2d2a')).applyMatrix4(new THREE.Matrix4().makeTranslation(chX, chY, chZ)));
  const chSnow = new THREE.SphereGeometry(0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55); chSnow.scale(1, 0.8, 1);
  snow.push(clean(chSnow).applyMatrix4(new THREE.Matrix4().makeTranslation(chX, chY + chH / 2 - 0.05, chZ)));
  const capInfo = { lx: ox, lz: oz, base: capY - capR * 0.2, top: capY + capR * sy, r: capR };
  return { body, glow, snow, cap: capInfo, height: capY + capR * sy };
}

// All 223 houses as two merged meshes (bodies + glowing windows) plus porch lights.
export function buildHouses(L) {
  const bodies = [], glows = [], snows = [];
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), L.houses.length);
  const m = new THREE.Matrix4();
  // Homes (pilferable) and shops (fillers on row streets) share the same pipeline.
  const add = (h, parts) => {
    // Building-local +x is the front; rotate it to face the street.
    const place = new THREE.Matrix4().compose(V(h.x, h.y, h.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h.facing), new THREE.Vector3(1, 1, 1));
    for (const g of parts.body) bodies.push(g.applyMatrix4(place));
    for (const g of parts.glow) glows.push(g.applyMatrix4(place));
    for (const g of parts.snow) { if (g.attributes.color) g.deleteAttribute('color'); snows.push(g.applyMatrix4(place)); }
    h.height = parts.height;
    // Roof snow centre in three.js coords, for wind-blown plumes.
    const c = new THREE.Vector3(parts.cap.lx, 0, parts.cap.lz).applyMatrix4(place);
    h.cap = { x: c.x, z: c.z, base: h.z + parts.cap.base, top: h.z + parts.cap.top, r: parts.cap.r };
  };
  L.houses.forEach((h, i) => {
    const parts = h.w ? buildLot(h.id, h, 'home') : houseParts(h.id, h.size);
    if (!h.w) {
      // Terraces undulate: a stone plinth keeps hill houses grounded on the slope.
      const plinth = new THREE.CylinderGeometry(h.size * 0.42, h.size * 0.47, 2.6, 12); plinth.translate(0, -1.2, 0);
      parts.body.push(clean(tint(plinth, '#8d8f98')));
    }
    add(h, parts);
    const front = h.w ? h.d / 2 : h.size / 2;
    const door = V(h.x + Math.cos(h.facing) * (front + 0.3), h.y + Math.sin(h.facing) * (front + 0.3), h.z + 2.3);
    h.door = { x: h.x + Math.cos(h.facing) * (front + 1.5), y: h.y + Math.sin(h.facing) * (front + 1.5) };
    lights.setMatrixAt(i, m.makeTranslation(door.x, door.y, door.z));
    lights.setColorAt(i, new THREE.Color('#ffcf6b'));
  });
  for (const f of L.fillers ?? []) add(f, buildLot(f.id, f, 'shop'));
  const bodyMesh = new THREE.Mesh(mergeGeometries(bodies), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  const glowMesh = new THREE.Mesh(mergeGeometries(glows), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  const snowMesh = new THREE.Mesh(mergeGeometries(snows), ROOF_SNOW);
  snowMesh.castShadow = true; snowMesh.receiveShadow = true;
  const group = new THREE.Group();
  group.add(bodyMesh, glowMesh, snowMesh, lights);
  return {
    group,
    setNight(on) { bodyMesh.material.emissive.set(on ? '#3a1a0c' : '#000000'); },
    markStolen(i) { lights.setColorAt(i, new THREE.Color('#62d84e')); lights.instanceColor.needsUpdate = true; },
  };
}

// A single special house (e.g. Bricklebaum's), not part of the 223.
export function singleHouse(seed, size, x, y, z, facing, extra) {
  const parts = houseParts(seed, size, extra);
  const place = new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing), new THREE.Vector3(1, 1, 1));
  const body = new THREE.Mesh(mergeGeometries(parts.body.map((g) => g.applyMatrix4(place))), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  body.castShadow = true;
  const glow = new THREE.Mesh(mergeGeometries(parts.glow.map((g) => g.applyMatrix4(place))), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  const snow = new THREE.Mesh(mergeGeometries(parts.snow.map((g) => g.applyMatrix4(place))), ROOF_SNOW);
  snow.castShadow = true;
  const g = new THREE.Group(); g.add(body, glow, snow);
  return g;
}
