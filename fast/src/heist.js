import * as THREE from 'three';
import { inLot } from './layout.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { V, tint, clean } from './util3d.js';
import { sweep } from './whimsy.js';

// The heist loop: every pilfered house becomes a sack of presents on Chuck's back. Carry
// too many, run, turn hard or fall from a height and he tumbles, scattering them in the snow.
// Get them to the sled by the bridge (or, roaming free, to one of the spare sleds about town: see
// useSleds), where they're safe for good.

// ---------- models (original designs) ----------
// A lumpy burlap sack, tied at the neck with a red bow, a present corner poking out.
export function sackGeometry() {
  const parts = [];
  const body = new THREE.SphereGeometry(0.34, 14, 10);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const lump = 1 + 0.08 * Math.sin(x * 19) * Math.sin(z * 17) + 0.06 * Math.sin(y * 23);
    p.setXYZ(i, x * lump * 1.05, y * (y > 0 ? 1.05 : 0.8) * lump, z * lump);
  }
  body.computeVertexNormals();
  parts.push(clean(tint(body, '#9c7448')));
  const neck = new THREE.CylinderGeometry(0.07, 0.16, 0.22, 10); neck.translate(0, 0.42, 0); parts.push(clean(tint(neck, '#8a6440')));
  const flare = new THREE.ConeGeometry(0.14, 0.14, 10); flare.rotateX(Math.PI); flare.translate(0, 0.58, 0); parts.push(clean(tint(flare, '#9c7448')));
  const tie = new THREE.TorusGeometry(0.085, 0.03, 6, 12); tie.rotateX(Math.PI / 2); tie.translate(0, 0.47, 0); parts.push(clean(tint(tie, '#d62828')));
  for (const s of [-1, 1]) { const loop = new THREE.TorusGeometry(0.06, 0.022, 5, 10); loop.translate(s * 0.08, 0.5, 0.06); loop.rotateZ(s * 0.6); parts.push(clean(tint(loop, '#d62828'))); }
  const gift = new THREE.BoxGeometry(0.2, 0.2, 0.2); gift.rotateY(0.6); gift.rotateZ(0.4); gift.translate(0.1, 0.45, -0.08); parts.push(clean(tint(gift, '#3fa7a0')));
  const ribbon = new THREE.BoxGeometry(0.21, 0.04, 0.21); ribbon.rotateY(0.6); ribbon.rotateZ(0.4); ribbon.translate(0.1, 0.45, -0.08); parts.push(clean(tint(ribbon, '#f2c14e')));
  return mergeGeometries(parts);
}
export const SACK_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });

// A wooden sled with curling runners and a red box, and a heap of presents that grows.
function sledModel() {
  const g = new THREE.Group(), parts = [];
  for (const s of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 20; i++) { const t = i / 20; pts.push(new THREE.Vector3(-2.2 + t * 4.4, 0.12, s * 0.9)); }
    for (let i = 1; i <= 10; i++) { const a = (i / 10) * Math.PI * 1.4; pts.push(new THREE.Vector3(2.2 + Math.sin(a) * 0.6, 0.72 - Math.cos(a) * 0.6, s * 0.9)); }
    parts.push(sweep(pts, 0.07, '#c9a227', { radial: 6, tubular: 60 }));
    for (const x of [-1.5, 0, 1.5]) { const post = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5); post.translate(x, 0.37, s * 0.9); parts.push(clean(tint(post, '#5b3d27'))); }
  }
  const deck = new THREE.BoxGeometry(4.2, 0.14, 2.0); deck.translate(0, 0.66, 0); parts.push(clean(tint(deck, '#9a6b47')));
  const box = new THREE.BoxGeometry(3.6, 0.8, 1.9); box.translate(-0.1, 1.12, 0); parts.push(clean(tint(box, '#c8423a')));
  const inner = new THREE.BoxGeometry(3.3, 0.6, 1.6); inner.translate(-0.1, 1.27, 0); parts.push(clean(tint(inner, '#5b2c1d')));
  for (const [x, z] of [[-1.9, 0], [1.75, 0]]) { const rim = new THREE.BoxGeometry(0.12, 0.95, 2.0); rim.translate(x, 1.15, z); parts.push(clean(tint(rim, '#f2c14e'))); }
  const scroll = sweep([new THREE.Vector3(-1.95, 1.5, -0.95), new THREE.Vector3(-2.3, 2.1, -0.95), new THREE.Vector3(-2.0, 2.5, -0.95), new THREE.Vector3(-1.8, 2.2, -0.95)], 0.06, '#f2c14e', { radial: 5, tubular: 16 });
  parts.push(scroll, scroll.clone().translate(0, 0, 1.9));
  const snow = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); snow.scale(0.5, 0.15, 0.8); snow.translate(1.9, 0.75, 0); parts.push(clean(tint(snow, '#ffffff')));
  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  g.add(mesh);
  return g;
}

// ---------- the heist ----------
export class Heist {
  constructor({ scene, L, player, puffs, trail, colliders, sledPos = [-20.5, 251], sledFacing = 1.85 }) {
    Object.assign(this, { scene, L, player, puffs, trail, colliders });
    this.buildings = [...L.houses, ...(L.fillers ?? [])];
    this.geo = sackGeometry();
    this.sacks = [];        // dropped sacks lying about: { mesh, p, v, spin, w, resting }
    this.flying = [];       // sacks flying into the sled
    this.origins = [];      // where each sack on his back came from (a house, or a level's own tag), so a constable can take it back
    this.safe = 0;          // sacks safely in the sled
    this.pilfered = 0;
    // Sled.
    const [sx, sy] = sledPos;
    this.sled = { x: sx, y: sy, z: L.topSurface(sx, sy), name: 'Sled', count: 0 };
    this.sledHome = [sx, sy, sledFacing];
    this.sledGroup = sledModel();
    this.sledGroup.position.copy(V(sx, sy, this.sled.z));
    this.sledGroup.rotation.y = sledFacing;
    scene.add(this.sledGroup);
    this.sledCols = [{ x: sx, y: sy, r: 1.9, zMin: this.sled.z - 1, zMax: this.sled.z + 2 }];
    colliders.push(this.sledCols[0]);
    // The heap of presents in the sled (instanced, grows as sacks arrive).
    const GIFT = ['#e2504f', '#3fa7a0', '#f2c14e', '#8a5a9e', '#6f9a4a', '#3c6fa8', '#f07a55'];
    this.heap = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.4, 0.45), new THREE.MeshStandardMaterial({ roughness: 0.7 }), 240);
    this.heap.count = 0; this.heap.castShadow = true;
    this.sledGroup.add(this.heap); this.sled.heap = this.heap;
    this.heapSlots = [];
    for (let i = 0; i < 240; i++) {
      const layer = Math.floor(i / 21), k = i % 21, col = k % 7, row = Math.floor(k / 7);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(-1.6 + col * 0.48 + (layer % 2) * 0.2 - 0.1, 1.15 + layer * 0.36, -0.55 + row * 0.55 + (Math.random() - 0.5) * 0.1),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((Math.random() - 0.5) * 0.4, Math.random() * 3, (Math.random() - 0.5) * 0.4)),
        new THREE.Vector3(0.8 + Math.random() * 0.5, 0.8 + Math.random() * 0.6, 0.8 + Math.random() * 0.5));
      this.heap.setMatrixAt(i, m);
      this.heap.setColorAt(i, new THREE.Color(GIFT[i % GIFT.length]));
    }
    // A beacon so you can always find the sled: a tall column of soft golden light that pulses
    // (brighter while you're carrying sacks), plus a pole with a lantern and a pennant.
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uPower: { value: 0.6 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime, uPower; varying vec2 vUv;
        void main() {
          float edge = pow(sin(vUv.x * 3.14159), 2.0);
          float fade = (1.0 - vUv.y) * (0.75 + 0.25 * sin(uTime * 2.2 - vUv.y * 9.0));
          gl_FragColor = vec4(1.0, 0.82, 0.42, edge * fade * uPower * 0.55);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
    this.beamMat = beamMat;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 4.2, 90, 24, 1, true), beamMat);
    beam.position.copy(V(sx, sy, this.sled.z + 45)); beam.renderOrder = 4; beam.frustumCulled = false;
    this.beam = beam;
    scene.add(beam);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 6, 6), new THREE.MeshStandardMaterial({ color: '#5b3d27' }));
    pole.position.set(-1.9, 3, 1.1); this.sledGroup.add(pole);
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffd27a' }));
    lantern.position.set(-1.9, 6.2, 1.1); this.sledGroup.add(lantern);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9, 8, 1), new THREE.MeshStandardMaterial({ color: '#e2504f', side: THREE.DoubleSide }));
    flag.geometry.translate(0.8, 0, 0); flag.position.set(-1.9, 5.4, 1.1); this.sledGroup.add(flag);
    this.flag = flag;
    this.sledCols.push({ x: sx + 0, y: sy, r: 0.3, zMin: this.sled.z - 1, zMax: this.sled.z + 6 });
    colliders.push(this.sledCols[1]);

    // Spare sleds: more places to drop sacks off, each with its own heap and beacon. Put away
    // (hidden, nothing solid) until useSleds() sets them out.
    this.spares = [0, 1].map(() => {
      const group = new THREE.Group(), sled = this.sledGroup.clone(), light = new THREE.Mesh(beam.geometry, beamMat);
      light.position.y = 45; light.scale.set(0.55, 1, 0.55); light.renderOrder = 4; light.frustumCulled = false;
      group.add(sled, light); group.visible = false; scene.add(group);
      const col = { x: 0, y: 0, r: 1.9, zMin: -1e3, zMax: -1e3 }; colliders.push(col);
      return { x: 0, y: 0, z: 0, name: 'Sled', count: 0, on: false, group, model: sled, heap: sled.children.find((c) => c.isInstancedMesh), col };
    });

    // Hook the player's tumbles.
    player.onStumble = (pos, load, heading, speed) => this.scatter(pos, load, heading, speed);
  }

  // Park the sled somewhere else (a level's getaway spot), or back home (no arguments).
  moveSled(x = this.sledHome[0], y = this.sledHome[1], facing = this.sledHome[2]) {
    const z = this.L.topSurface(x, y);
    Object.assign(this.sled, { x, y, z });
    this.sledGroup.position.copy(V(x, y, z)); this.sledGroup.rotation.y = facing;
    this.beam.position.copy(V(x, y, z + 45));
    for (const c of this.sledCols) { c.x = x; c.y = y; c.zMax += z - c.zMin - 1; c.zMin = z - 1; }
  }
  // Set out the spare sleds: [{ x, y, facing, name }], or none (put them away).
  useSleds(spots = []) {
    this.spares.forEach((s, i) => {
      const p = spots[i]; s.on = s.group.visible = !!p;
      if (!p) { s.col.zMin = s.col.zMax = -1e3; return; }
      const z = this.L.topSurface(p.x, p.y);
      Object.assign(s, { x: p.x, y: p.y, z, name: p.name ?? 'Sled' });
      s.group.position.copy(V(p.x, p.y, z)); s.model.position.set(0, 0, 0); s.model.rotation.y = p.facing ?? 0;
      Object.assign(s.col, { x: p.x, y: p.y, zMin: z - 1, zMax: z + 2 });
    });
  }
  // Where the spares stand on a night of free roaming: by Main Street's mouth in the Town Square,
  // and up on Lantern Square, so the far lanes and the hilltop each have one within reach.
  freeSpots() {
    const [qx, qy] = this.L.square.pos, lan = this.L.plazas.find((p) => p.name === 'Lantern Square');
    return [{ x: qx + 42, y: qy - 11, facing: 1.3, name: 'Sled in the Town Square' }, ...(lan ? [{ x: lan.x + 7, y: lan.y - 5, facing: 0.6, name: 'Sled on Lantern Square' }] : [])];
  }
  // Every sled out just now, and the nearest of them.
  get sleds() { return [this.sled, ...this.spares.filter((s) => s.on)]; }
  nearestSled(from = this.player.pos) {
    return this.sleds.reduce((b, s) => (Math.hypot(s.x - from.x, s.y - from.y) < Math.hypot(b.x - from.x, b.y - from.y) ? s : b));
  }
  // What he's carrying, if not sacks: { geo, mat } (a level's special loot, e.g. a pie).
  cargoMesh() { return this.cargo ? new THREE.Mesh(this.cargo.geo, this.cargo.mat) : new THREE.Mesh(this.geo, SACK_MAT); }

  // A tumble flings every sack off his back.
  scatter(pos, n, heading, speed) {
    const base = V(pos.x, pos.y, pos.z);
    for (let i = 0; i < n; i++) {
      const mesh = this.cargoMesh();
      mesh.castShadow = true;
      const a = heading + Math.PI + (Math.random() - 0.5) * 2.6, s = 2 + Math.random() * 3 + speed * 0.35;
      const p = base.clone().add(new THREE.Vector3(0, 1.6 + (i % 4) * 0.45, 0));
      const v = new THREE.Vector3(Math.cos(heading) * speed * 0.6 + Math.cos(a) * s, 3 + Math.random() * 3.5, -(Math.sin(heading) * speed * 0.6 + Math.sin(a) * s));
      mesh.position.copy(p);
      this.scene.add(mesh);
      this.sacks.push({ from: this.origins.pop() ?? null, mesh, p, v, spin: new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8), resting: false, age: 0 });
    }
  }

  canTravel() { return this.player.load === 0; }

  // A sack over a building's footprint is moved out of it (detached houses: to the nearest side;
  // row buildings: out the front).
  pushOut(s) {
    const x = s.p.x, y = -s.p.z, pad = 0.45;
    for (const h of this.buildings) {
      if (Math.abs(h.x - x) > 10 || Math.abs(h.y - y) > 10 || s.p.y < h.z - 1) continue;
      if (h.w) {
        const c = Math.cos(h.facing), sn = Math.sin(h.facing), dx = x - h.x, dy = y - h.y;
        const u = dx * c + dy * sn, v = -dx * sn + dy * c, pu = h.d / 2 + pad - Math.abs(u), pv = h.w / 2 + pad - Math.abs(v);
        if (pu <= 0 || pv <= 0) continue;
        // Out the front, toward the street: row houses stand wall to wall, so sideways could land
        // it in the neighbour's.
        const nu = h.d / 2 + pad + 0.05, nv = v;
        s.p.x = h.x + nu * c - nv * sn; s.p.z = -(h.y + nu * sn + nv * c);
      } else {
        const R = (h.size ?? 8) / 2 + pad, dx = x - h.x, dy = y - h.y, d = Math.hypot(dx, dy);
        if (d >= R) continue;
        const k = R / Math.max(d, 1e-3); s.p.x = h.x + (d > 1e-3 ? dx * k : R); s.p.z = -(h.y + dy * k);
      }
      s.v.x *= 0.3; s.v.z *= 0.3;
    }
  }

  // Would a sack at world (x, y), height z (three.js y), coming from (fx, fy), be inside something?
  blocked(x, y, z, fx, fy) {
    const L = this.L;
    if (L.topSurface(x, y) - L.topSurface(fx, fy) > 0.7 && z < L.topSurface(x, y) + 0.3) return true;   // a wall or a terrace face
    for (const c of this.colliders) if (z > c.zMin && z < c.zMax && Math.hypot(x - c.x, y - c.y) < c.r + 0.25) return true;
    for (const h of this.buildings) {
      if (Math.abs(h.x - x) > 10 || Math.abs(h.y - y) > 10 || z > h.z + (h.height ?? 12) || z < h.z - 1) continue;
      if (h.w ? inLot(h, x, y, 0.35) : Math.hypot(x - h.x, y - h.y) < (h.size ?? 8) / 2 + 0.35) return true;
    }
    return false;
  }

  // A fresh start (game mode levels): no sacks lying about or in flight, the sled empty.
  reset() {
    for (const s of this.sacks) this.scene.remove(s.mesh);
    for (const f of this.flying) this.scene.remove(f.mesh);
    this.sacks = []; this.flying = []; this.safe = 0; this.pilfered = 0; this.origins = [];
    for (const s of [this.sled, ...this.spares]) { s.count = 0; s.heap.count = 0; s.heap.instanceMatrix.needsUpdate = true; }
  }

  update(dt) {
    const P = this.player, pp = V(P.pos.x, P.pos.y, P.pos.z);
    this.time = (this.time ?? 0) + dt;
    this.beamMat.uniforms.uTime.value = this.time;
    const want = P.load > 0 ? 2.2 : this.sacks.length ? 1.6 : 1.0;
    this.beamMat.uniforms.uPower.value += (want - this.beamMat.uniforms.uPower.value) * Math.min(1, dt * 2);
    // The pennant flaps.
    const fp = this.flag.geometry.attributes.position;
    for (let i = 0; i < fp.count; i++) { const x = fp.getX(i); fp.setZ(i, Math.sin(this.time * 6 - x * 3) * 0.15 * x); }
    fp.needsUpdate = true;
    // Dropped sacks: bounce and roll in the snow, then lie still.
    for (const s of this.sacks) {
      s.age += dt;
      if (!s.resting) {
        s.v.y -= 18 * dt;
        // Sideways, it can't pass into a building, a collider or up a wall: it bounces off.
        const ox = s.p.x, oz = s.p.z;
        s.p.addScaledVector(s.v, dt);
        if (this.blocked(s.p.x, -s.p.z, s.p.y, ox, -oz)) { s.p.x = ox; s.p.z = oz; s.v.x *= -0.35; s.v.z *= -0.35; }
        this.pushOut(s);   // (one that came down over a roof slides off it, to the nearest side)
        const wx = s.p.x, wy = -s.p.z;
        const ground = this.L.topSurface(wx, wy) + Math.min(0.2, this.L.snowDepthAt(wx, wy) * 0.6) + 0.22;
        if (s.p.y < ground) {
          s.p.y = ground;
          if (s.v.y < -2.5) {
            this.puffs.burst(s.p.x, s.p.z, ground - 0.2, 8, 0.4);
            this.trail.mound(s.p.x, s.p.z, 0.35, 0.4);
            this.trail.stamp(s.p.x, s.p.z, 0, 0.6, 0.6, 0.6, 0.3);
          }
          s.v.y = -s.v.y * 0.28;
          s.v.x *= 0.55; s.v.z *= 0.55; s.spin.multiplyScalar(0.5);
          if (Math.hypot(s.v.x, s.v.y, s.v.z) < 0.6) { s.resting = true; s.v.set(0, 0, 0); }
        }
        s.mesh.rotation.x += s.spin.x * dt; s.mesh.rotation.y += s.spin.y * dt; s.mesh.rotation.z += s.spin.z * dt;
      } else {
        // Settle upright-ish, half sunk in the snow.
        s.mesh.rotation.x *= 1 - Math.min(1, dt * 3); s.mesh.rotation.z *= 1 - Math.min(1, dt * 3);
      }
      s.mesh.position.copy(s.p);
    }
    // Pick up any sack he walks over (once it has landed and he's back on his feet).
    if (!P.tumble) {
      this.sacks = this.sacks.filter((s) => {
        if (s.age < 0.6 || s.p.distanceTo(pp.clone().setY(s.p.y)) > 1.5 || Math.abs(s.p.y - pp.y) > 2.5 || P.load >= P.maxLoad) return true;
        this.scene.remove(s.mesh);
        this.origins.push(s.from);
        P.addSack();
        this.onPickup?.();
        return false;
      });
    }
    if (this.origins.length > P.load) this.origins.length = P.load;   // (where each sack on his back came from, the last on top)
    // Deliver to the sled: everything on his back flies in.
    const sl = this.sleds.find((s) => Math.hypot(P.pos.x - s.x, P.pos.y - s.y) < 4.5 && Math.abs(P.pos.z - s.z) < 3);
    if (sl && !P.tumble && P.load > 0) {
      const n = P.load;
      for (let i = 0; i < n; i++) {
        const mesh = this.cargoMesh();
        const from = pp.clone().add(new THREE.Vector3(0, 1.8 + i * 0.4, 0));
        this.scene.add(mesh);
        this.flying.push({ mesh, from, to: V(sl.x, sl.y, sl.z + 1.6), sled: sl, t: -i * 0.12 });
      }
      P.clearSacks();
      this.onDeliver?.(n);
    }
    this.flying = this.flying.filter((f) => {
      f.t += dt;
      const u = Math.max(0, Math.min(1, f.t / 0.7));
      f.mesh.position.lerpVectors(f.from, f.to, u).add(new THREE.Vector3(0, Math.sin(Math.PI * u) * 2.5, 0));
      f.mesh.rotation.y += dt * 8;
      f.mesh.visible = f.t > 0;
      if (u >= 1) {
        this.scene.remove(f.mesh);
        this.safe++;
        f.sled.heap.count = Math.min(240, ++f.sled.count);
        f.sled.heap.instanceMatrix.needsUpdate = true;
        this.puffs.burst(f.to.x, f.to.z, f.to.y, 6, 0.3);
        return false;
      }
      return true;
    });
  }
}
