import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, rng, tint, clean } from './util3d.js';
import { applySnowLook } from './snow/look.js';
import { buildLot } from './townhouse.js';
import { buildMarquee } from './marquee.js';
import { mergeWelded, welder } from './weld.js';
import { makeBuildingMaterials, prepParts, setSurf, SURF, moveSwing } from './buildmat.js';
import { buildAtlas, impostorMesh, DITHER_GLSL } from './impostors.js';
import { chimneySmoke } from './smoke.js';

// Row streets (lots packed along both sides) use the storybook building blocks in townhouse.js.

const ROOF_SNOW = applySnowLook(new THREE.MeshStandardMaterial({ color: '#fbfdff', roughness: 0.85 }), { lights: false });
ROOF_SNOW.userData.snowLook.roof = true;   // (WebGPU: bare patches of shingles on pitched roofs)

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
    body.push(setSurf(clean(tint(ice, '#d6ecff')), SURF.ice).applyMatrix4(new THREE.Matrix4().makeTranslation(ox + Math.cos(a) * capR * 0.9, capY - capR * 0.3 - len / 2, oz - Math.sin(a) * capR * 0.9)));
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
// Dissolve: lot-building materials discard pixels in a 4x4 ordered-dither pattern according
// to a per-instance fade (aFade). Impostor cards use the complementary pattern, so a building
// cross-dissolves between snapshot and full detail instead of popping.
function dithered(base) {
  const m = base.clone();
  m.userData.dither = true;   // (the WebGPU path adds the same dither: gpu.js)
  const prev = base.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    if (prev && prev !== THREE.Material.prototype.onBeforeCompile) prev(sh, r);
    sh.vertexShader = 'attribute float aFade;\nvarying float vFade;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vFade = aFade;');
    sh.fragmentShader = 'varying float vFade;\n' + DITHER_GLSL + sh.fragmentShader.replace('void main() {', 'void main() {\n  if (vFade < 0.999 && vFade <= bayer4(gl_FragCoord.xy)) discard;');
  };
  m.customProgramCacheKey = () => 'dither-' + base.type + '-' + base.customProgramCacheKey();
  return m;
}

// Lot buildings (along streets, round squares and stepping up the hill) are drawn as instances of a library of
// prototypes: distinct designs from the building-block kit, in a range of lot sizes. Each lot
// uses the closest-sized prototype, stretched a little to fit and given a slight colour shift.
// Hundreds of buildings then cost about as much memory as the prototypes themselves.
const W_CLASSES = [6, 7, 8, 9], D_CLASSES = [5.6, 6.4, 7.4, 8.6];
const nearest = (arr, v) => arr.reduce((p, c) => (Math.abs(c - v) < Math.abs(p - v) ? c : p));
const hashStr = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

export async function buildHouses(L, { lite = false, renderer, impostors = true } = {}) {
  const VARIANTS = lite ? 2 : 4;
  // Patterned walls and glass windows (see buildmat.js).
  const mats = makeBuildingMaterials({ relief: !lite });
  const bodyMat = mats.body, glowMat = mats.glass;
  // (The pieces are welded together as they're made, and let go: see weld.js. Only the glass is kept a
  // while, for glassSources, and the WebGL impostors' pieces.)
  const bodies = welder(), glows = [], snows = welder(), keepParts = !!impostors && impostors !== 'gpu';
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), L.houses.length);
  const m = new THREE.Matrix4();
  const placeOf = (h) => new THREE.Matrix4().compose(V(h.x, h.y, h.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h.facing), new THREE.Vector3(1, 1, 1));
  const setCap = (h, cap, mtx, sc = 1) => {
    // Roof snow centre in three.js coords, for wind-blown plumes.
    const c = new THREE.Vector3(cap.lx, 0, cap.lz).applyMatrix4(mtx);
    h.cap = { x: c.x, z: c.z, base: h.z + cap.base, top: h.z + cap.top, r: cap.r * sc };
  };

  // Detached houses (the summit and Oak Street): unique, merged into shared meshes.
  // Drift shapes recorded by the builders (BUILD.bakeDrifts), moved into the world: centre, radii
  // along and across, the angle of the first radius, height, and the ground height under them.
  L.extraDrifts ??= [];
  const pushDrifts = (specs, mtx) => {
    if (!specs) return;
    const c = new THREE.Vector3(), e = new THREE.Vector3();
    for (const [x, z, lx, lz, h] of specs) {
      c.set(x, 0, z).applyMatrix4(mtx);
      e.set(x + lx, 0, z).applyMatrix4(mtx).sub(c); const rx = Math.hypot(e.x, e.z), rot = Math.atan2(-e.z, e.x);
      e.set(x, 0, z + lz).applyMatrix4(mtx).sub(c); const ry = Math.hypot(e.x, e.z);
      L.extraDrifts.push({ x: c.x, y: -c.z, z: c.y, rx, ry, rot, h });
    }
  };
  // Solids recorded by the builders (steps, stairs, doorstep things), moved into the world.
  const pushSolids = (specs, mtx, h, sx = 1, sz = 1) => {
    if (!specs) return;
    const c = new THREE.Vector3();
    for (const [x, z, lx, lz, y0, y1, wall, kind] of specs) {
      c.set(x, 0, z).applyMatrix4(mtx);
      L.addSolid({ x: c.x, y: -c.z, facing: h.facing, hu: (lx / 2) * sx, hv: (lz / 2) * sz, top: h.z + y1, low: h.z + y0, wall, kind: kind ?? 'house', sweep: kind === 'plinth' ? 0 : 0.6 });
    }
    // The walls he bumps into: the ground floor's real footprint, not the whole lot.
    if (specs.core) h.core = specs.core.map(([cx, cz, B, A]) => [cx * sx, cz * sz, B * sx, A * sz]);
  };
  const addDetached = (h, parts) => {
    const place = placeOf(h);
    pushDrifts(parts.drifts, place);
    if (parts.solids) parts.solids.core = parts.core;
    pushSolids(parts.solids, place, h);
    for (const g of parts.body) bodies.add(moveSwing(g.applyMatrix4(place)));
    for (const g of parts.glow) glows.push(g.applyMatrix4(place));
    for (const g of parts.snow) { if (g.attributes.color) g.deleteAttribute('color'); snows.add(g.applyMatrix4(place)); }
    h.height = parts.height;
    setCap(h, parts.cap, place);
    if (parts.smoke) smokeTops.push(parts.smoke.clone().applyMatrix4(place));
  };

  // Lot buildings: pick a prototype and record an instance.
  const protos = new Map(), smokeTops = [];
  const addLot = (b, kind) => {
    const wc = nearest(W_CLASSES, b.w), dc = nearest(D_CLASSES, b.d), v = hashStr(b.id) % VARIANTS;
    const key = `${kind}-${wc}-${dc}-${v}`;
    if (!protos.has(key)) {
      const parts = prepParts(buildLot(`proto-${key}`, { w: wc, d: dc }, kind));
      for (const g of parts.snow) if (g.attributes.color) g.deleteAttribute('color');
      protos.set(key, { parts, geo: { body: mergeWelded(parts.body), glow: mergeWelded(parts.glow), snow: mergeWelded(parts.snow) }, list: [] });
      if (!keepParts) parts.body = parts.snow = [];
    }
    const p = protos.get(key);
    const sx = b.d / dc, sz = b.w / wc;
    const mtx = placeOf(b).multiply(new THREE.Matrix4().makeScale(sx, 1, sz));
    const r = rng('tint-' + b.id);
    p.list.push({ b, mtx, sx, sz, tint: new THREE.Color().setHSL(r(), 0.35, 0.86 + r() * 0.1), near: false });
    pushDrifts(p.parts.drifts, mtx);
    if (p.parts.solids) p.parts.solids.core = p.parts.core;
    pushSolids(p.parts.solids, mtx, b, sx, sz);
    b.height = p.parts.height;
    setCap(b, p.parts.cap, mtx, Math.max(sx, sz));
    if (p.parts.smoke) smokeTops.push(p.parts.smoke.clone().applyMatrix4(mtx));
  };

  // Marquee buildings: hand-designed, always in full detail.
  const addMarquee = (b) => { const parts = prepParts(buildMarquee(b.marquee, b.id)); addDetached(b, parts); b.height = parts.height; };
  L.houses.forEach((h, i) => {
    if (h.marquee) addMarquee(h);
    else if (h.w) addLot(h, 'home');
    else {
      const parts = houseParts(h.id, h.size);
      const plinth = new THREE.CylinderGeometry(h.size * 0.42, h.size * 0.47, 2.6, 12); plinth.translate(0, -1.2, 0);
      parts.body.push(clean(tint(plinth, '#8d8f98')));
      prepParts(parts);
      addDetached(h, parts);
    }
    const front = h.w ? h.d / 2 : h.size / 2;
    const door = V(h.x + Math.cos(h.facing) * (front + 0.3), h.y + Math.sin(h.facing) * (front + 0.3), h.z + 2.3);
    h.door = { x: h.x + Math.cos(h.facing) * (front + 1.5), y: h.y + Math.sin(h.facing) * (front + 1.5) };
    lights.setMatrixAt(i, m.makeTranslation(door.x, door.y, door.z));
    lights.setColorAt(i, new THREE.Color('#ffcf6b'));
  });
  for (const f of L.fillers ?? []) {
    if (f.marquee) { addMarquee(f); continue; }
    if (!f.unique) { addLot(f, 'shop'); continue; }
    const parts = prepParts(buildLot(f.id, f, f.kind === 'home' ? 'home' : 'shop'));
    addDetached(f, parts);
  }

  const group = new THREE.Group();
  const bodyMesh = new THREE.Mesh(bodies.done(), bodyMat);
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  const snowMesh = new THREE.Mesh(snows.done(), ROOF_SNOW);
  snowMesh.castShadow = true; snowMesh.receiveShadow = true;
  lights.visible = false;   // (the old pilfer-status balls; floating tags mark houses now: markers.js)
  group.add(bodyMesh, new THREE.Mesh(mergeWelded(glows), glowMat), snowMesh, lights);
  // Full-detail instances (only the ones near the camera are drawn; see updateLOD).
  const lotBody = dithered(bodyMat), lotGlow = dithered(glowMat), lotSnow = dithered(ROOF_SNOW);
  for (const p of protos.values()) {
    const n = p.list.length;
    const mk = (g, mat) => {
      g.setAttribute('aFade', p.fade);
      g.computeBoundingSphere();   // (for culling the instances, below; worked out while the positions are here)
      const im = new THREE.InstancedMesh(g, mat, n); im.count = 0; return im;
    };
    p.fade = new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage);
    p.meshes = { body: mk(p.geo.body, lotBody), glow: mk(p.geo.glow, lotGlow), snow: mk(p.geo.snow, lotSnow) };
    p.slot = []; p.lastK = 0;   // which building each instance showed last frame (so unchanged ones aren't re-sent)
    p.meshes.body.castShadow = p.meshes.body.receiveShadow = true;
    p.meshes.snow.castShadow = true;
    group.add(p.meshes.body, p.meshes.glow, p.meshes.snow);
  }

  // Impostors for everything further away: snapshots of each prototype, drawn as cards.
  // (Without impostors, on the WebGPU path until they're ported, every building is full detail.)
  // impostors: true (WebGL), 'gpu' (the WebGPU renderer's version), or false (full detail everywhere).
  const protoMap = new Map([...protos].map(([k, p]) => [k, { parts: p.parts, geo: p.geo }])), mats3 = { body: bodyMat, glow: glowMat, snow: ROOF_SNOW };
  const gpuImp = impostors === 'gpu' ? await import('./impostors-gpu.js') : null;
  const atlas = gpuImp ? await gpuImp.buildAtlasGPU(renderer, protoMap, mats3, { lite }) : impostors ? buildAtlas(renderer, protoMap, mats3, { lite }) : null;
  const all = [...protos.entries()].flatMap(([k, p]) => p.list.map((it) => ({ ...it, key: k, p })));
  const cards = !atlas ? null : gpuImp ? gpuImp.impostorMeshGPU(atlas, all.length) : impostorMesh(atlas, all.length);
  if (cards) group.add(cards);
  for (const it of all) {
    if (!atlas) { it.center = new THREE.Vector3().setFromMatrixPosition(it.mtx); it.card = null; continue; }
    const inf = atlas.info.get(it.key);
    it.center = new THREE.Vector3(inf.cx, 0, inf.cz).applyMatrix4(it.mtx);
    it.card = [inf.width * (it.sx + it.sz) / 2, inf.height, inf.bottom, inf.tile];
  }
  // Detail distance depends on where you're looking: far in front of the camera, short
  // behind and to the sides (those buildings are off-screen or at the edge anyway).
  const AHEAD = !atlas ? 1e9 : lite ? 110 : 170, AROUND = !atlas ? 1e9 : lite ? 28 : 38, HYST = 10, FADE_S = 0.9;
  const A = cards?.geometry.attributes;
  const fwd = new THREE.Vector3(), to = new THREE.Vector3(), lastCam = new THREE.Vector3(1e9, 0, 0);
  for (const it of all) it.fade = 0;
  const cardSlot = []; let lastFar = 0;
  const sphere = new THREE.Sphere();
  let lastT = null;
  function updateLOD(camera, time) {
    mats.setTime(time);
    const dt = lastT === null ? 1 : Math.max(0, Math.min(0.1, time - lastT)); lastT = time;
    const camPos = camera.position;
    // A big jump (travel, respawn) switches instantly instead of dissolving.
    const snap = camPos.distanceTo(lastCam) > 25; lastCam.copy(camPos);
    camera.getWorldDirection(fwd);
    // Half the diagonal field of view, plus a margin so turning a little is already covered.
    const tv = Math.tan((camera.fov * Math.PI) / 360), halfD = Math.atan(tv * Math.hypot(1, camera.aspect)) + 0.3;
    const cosView = Math.cos(Math.min(Math.PI, halfD));
    for (const p of protos.values()) { p.k = 0; p.dirty = false; p.fadeDirty = false; }
    let far = 0, cardsDirty = false, cardFadeDirty = false;
    for (const it of all) {
      to.subVectors(it.center, camPos); to.y += 4;                // aim at the middle of the building
      const d3 = to.length(), c = d3 > 1e-3 ? to.dot(fwd) / d3 : 1;
      to.y = 0; const d = to.length();
      // Smoothly widen the detail radius toward the centre of the view.
      const t = Math.max(0, Math.min(1, (c - cosView) / (1 - cosView) * 2.2));
      const R = AROUND + (AHEAD - AROUND) * t;
      it.near = it.near ? d < R + HYST : d < R;
      it.fade = snap ? (it.near ? 1 : 0) : it.fade + (it.near ? 1 : -1) * (dt / FADE_S);
      it.fade = Math.max(0, Math.min(1, it.fade));
      // Only what changed is written (and later sent to the GPU): most frames, nothing does.
      if (it.fade > 0) {
        const p = it.p, k = p.k++;
        if (p.slot[k] !== it) {
          p.slot[k] = it; p.dirty = true;
          p.meshes.body.setMatrixAt(k, it.mtx); p.meshes.body.setColorAt(k, it.tint);
          p.meshes.glow.setMatrixAt(k, it.mtx); p.meshes.snow.setMatrixAt(k, it.mtx);
        }
        if (p.fade.getX(k) !== it.fade) { p.fade.setX(k, it.fade); p.fadeDirty = true; }
      }
      if (it.fade < 1 && cards) {
        if (cardSlot[far] !== it) {
          cardSlot[far] = it; cardsDirty = true;
          A.aPos.setXYZ(far, it.center.x, it.center.y, it.center.z);
          A.aInfo.setXYZW(far, it.b.facing, it.card[0], it.card[1], it.card[2]);
          A.aTile.setX(far, it.card[3]);
          A.aTint.setXYZ(far, it.tint.r, it.tint.g, it.tint.b);
        }
        if (A.aFade.getX(far) !== it.fade) { A.aFade.setX(far, it.fade); cardFadeDirty = true; }
        far++;
      }
    }
    for (const p of protos.values()) {
      if (p.k !== p.lastK) { p.dirty = true; p.lastK = p.k; }
      if (p.dirty) {
        // Bounds round just the buildings shown, so a prototype none of whose buildings are in
        // view (or in a shadow's view) isn't drawn at all.
        const B = p.meshes.body;
        B.count = p.k;
        if (p.k) B.computeBoundingSphere(); else (B.boundingSphere ??= new THREE.Sphere()).makeEmpty();
        sphere.copy(B.boundingSphere); if (p.k) sphere.radius += 1;   // (a little margin for the snow caps' overhang)
        for (const m of Object.values(p.meshes)) {
          m.count = p.k;
          (m.boundingSphere ??= new THREE.Sphere()).copy(sphere);
          m.instanceMatrix.needsUpdate = true;
          if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
      }
      if (p.fadeDirty || p.dirty) p.fade.needsUpdate = true;
    }
    if (cards) {
      if (far !== lastFar) { cardsDirty = true; lastFar = far; }
      cards.geometry.instanceCount = far;
      if (cardsDirty) for (const k of ['aPos', 'aInfo', 'aTile', 'aTint']) A[k].needsUpdate = true;
      if (cardsDirty || cardFadeDirty) A.aFade.needsUpdate = true;
    }
  }
  const smoke = chimneySmoke(smokeTops, { perChimney: lite ? 2 : 3 });
  group.add(smoke.mesh);
  group.userData.prototypes = protos.size;
  return {
    group,
    updateLOD,
    smoke,
    atlas,
    // Where the windows are (for the window light pools in gpuglass.js): each prototype's glass
    // with the placement of every building using it, and the merged one-off buildings' glass.
    // The pieces each building was put together from: once the window light and bulb halos have read them
    // (at load), they're just memory. (The merged meshes and the impostors are what's drawn.)
    releaseBuild() { glows.length = 0; for (const p of protos.values()) { p.parts.body = []; p.parts.glow = []; p.parts.snow = []; } },
    glassSources: () => ({ protos: [...protos.values()].map((p) => ({ glow: p.parts.glow, mtxs: p.list.map((i) => i.mtx) })), merged: glows }),
    stats: () => ({ prototypes: protos.size, near: all.filter((i) => i.fade > 0).length, far: cards?.geometry.instanceCount ?? 0, total: all.length }),
    setNight(on) {
      mats.setNight(on);
      const cu = cards?.userData.U ?? cards?.material.uniforms;
      if (cu) {
        cu.uLight.value.set(on ? (cu.uGlow ? '#8d97bd' : '#5f6684') : '#ffffff');
        cu.uLift.value = on ? (cu.uGlow ? 0.22 : 0.13) : 0;
        if (cu.uSnow) { cu.uSnow.value.set(on ? '#3c4c86' : '#ffffff'); cu.uNight.value = on ? 1 : 0; }
        cu.uHazeColor.value.set(on ? '#121c3a' : '#cfe0f0');
        if (cu.uGlow) cu.uGlow.value = on ? 3.2 : 1.6;   // lit windows bloom from afar
      }
    },
    markStolen(i) { lights.setColorAt(i, new THREE.Color('#62d84e')); lights.instanceColor.needsUpdate = true; },
    markFresh(i) { lights.setColorAt(i, new THREE.Color('#ffcf6b')); lights.instanceColor.needsUpdate = true; },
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
