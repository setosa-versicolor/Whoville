// Where Chuck's body actually touches the snow, and the snow it moves there.
//
// His limbs are tubes riding on his skeleton (thigh, shin and foot; upper arm and forearm), each
// from one joint to the next, a little thicker than the limb itself for the fur and tapering as
// it does; his seat, belly and chest are spheres. Each tube is looked at in short pieces. Any
// piece below the snow surface carves it as it moves: the trench it cuts covers everywhere the
// piece went, as wide as the piece is from above (a leg standing upright cuts a narrow
// trench, one lying out flat a long one) and as deep as it went in, with a little of the powder
// shoved up either side (most of it just packs down). So in a skim of snow only his feet mark
// it (the footprints, from the gait); knee-deep, his feet and shins plough through between
// steps; in a drift his thighs, seat, belly and trailing arms carve it too, each where it went.
import * as THREE from 'three';

const STEP = 0.1;   // (a stretch of trench, at most, per 10 cm a piece has moved)

export class BodyContact {
  constructor(rig, L, trail) {
    this.L = L; this.trail = trail; this.rig = rig;
    const end = (obj, x = 0, y = 0, z = 0) => ({ obj, at: new THREE.Vector3(x, y, z) });
    // A tube from a to b, radius r0 at a and r1 at b, in n pieces (a sphere: b null, one piece).
    const part = (kind, limb, a, b, r0, r1, n) => {
      const p = { kind, limb, a, b, r0, r1, n, pts: [], pieces: [] };
      for (let k = 0; k <= n; k++) p.pts.push({ x: 0, y: 0, z: 0, r: r0 + ((r1 - r0) * k) / Math.max(1, n), pen: 0, d: 0 });
      for (let k = 0; k < n; k++) p.pieces.push({ p0: p.pts[k], p1: p.pts[k + 1], prev: null, on: false, high: 0 });
      return p;
    };
    this.parts = [];
    for (const leg of rig.legs) {
      const l = 'leg' + leg.side;
      this.parts.push(
        part('leg', l, end(leg.hip), end(leg.knee), 0.13, 0.1, 2),                 // thigh
        part('leg', l, end(leg.knee), end(leg.knee, 0, -0.36, 0), 0.1, 0.075, 2),   // shin (to just above the ankle: the foot takes it from there)
        part('foot', l, end(leg.ankle, 0, -0.05, 0), end(leg.ankle, 0, -0.04, 0.3), 0.12, 0.09, 2));
    }
    for (const arm of rig.arms) {
      const l = 'arm' + arm.side;
      this.parts.push(
        part('arm', l, end(arm.shoulder), end(arm.elbow), 0.085, 0.075, 2),        // upper arm
        part('arm', l, end(arm.elbow), end(arm.hand, 0, -0.07, 0), 0.07, 0.09, 2)); // forearm and hand
    }
    this.parts.push(part('body', 'body', end(rig.hips, 0, -0.02, -0.04), null, 0.24, 0.24, 1));
    for (const s of rig.bodySpheres.slice(0, 2)) this.parts.push(part('body', 'body', end(s.o), null, s.r, s.r, 1));
    this.top = {};
    this.w = new THREE.Vector3(); this.wb = new THREE.Vector3();
    this.touching = { foot: 0, leg: 0, arm: 0, body: 0 };
  }

  reset() { for (const p of this.parts) for (const s of p.pieces) { s.prev = null; s.on = false; } }

  // groundZ: the ground he stands on (to skip parts over a different surface: a step, a ledge).
  update(groundZ) {
    const { L, w, wb } = this, T = this.touching, top = this.top;
    T.foot = T.leg = T.arm = T.body = 0;
    for (const k in top) top[k] = null;
    this.rig.root.updateMatrixWorld(true);
    // Where every point along every tube is, and how far below the untouched snow surface it
    // reaches; and which touching piece is highest on each limb: only that one breaks the surface
    // and shoves snow aside (the ones below it are working in its trench). Under his body, his
    // legs' trenches get no rims at all.
    for (const p of this.parts) {
      w.copy(p.a.at); p.a.obj.localToWorld(w);
      if (p.b) { wb.copy(p.b.at); p.b.obj.localToWorld(wb); } else wb.copy(w);
      for (let k = 0; k <= p.n; k++) {
        const t = k / Math.max(1, p.n), q = p.pts[k];
        q.x = w.x + (wb.x - w.x) * t; q.y = w.y + (wb.y - w.y) * t; q.z = w.z + (wb.z - w.z) * t;
        const gy = -q.z, ground = L.topSurface(q.x, gy);
        q.d = Math.abs(ground - groundZ) < 0.5 ? L.snowDepthAt(q.x, gy) : 0;
        q.pen = q.d < 0.04 ? -1 : Math.min(q.d, ground + q.d - (q.y - q.r));
      }
      let on = false;
      for (const s of p.pieces) {
        s.on = Math.max(s.p0.pen, s.p1.pen) > 0.025;
        if (!s.on) continue;
        on = true;
        s.high = Math.max(s.p0.y + s.p0.r, s.p1.y + s.p1.r);
        if (!top[p.limb] || s.high > top[p.limb].high) top[p.limb] = s;
      }
      if (on) T[p.kind]++;
    }
    for (const p of this.parts) for (const s of p.pieces) {
      if (!s.on) { s.prev = null; continue; }
      this.carve(p, s, top[p.limb] === s && !(p.limb.startsWith('leg') && top.body) ? 1 : 0);
    }
  }

  // One piece of a tube in the snow: from where it last cut to where it is now.
  carve(p, s, heap) {
    // Only the part of it that's in the snow: if one end is out, the piece is cut short where
    // it comes out of the surface.
    let a = s.p0, b = s.p1;
    if (a.pen < b.pen) { const t = a; a = b; b = t; }   // (a: the deeper end)
    const cut = b.pen >= 0.025 ? 1 : (a.pen - 0.025) / Math.max(1e-4, a.pen - b.pen);
    const bx = a.x + (b.x - a.x) * cut, bz = a.z + (b.z - a.z) * cut;
    const mx = (a.x + bx) / 2, mz = (a.z + bz) / 2;
    // Its width where it meets the surface (a tube's cross-section; deeper in, the thicker).
    const chord = (q) => { const h = Math.min(Math.max(q.pen, 0), q.r); return 2 * Math.sqrt(Math.max(0, q.r * q.r - (q.r - h) * (q.r - h))); };
    const wid = Math.max(a.r * 0.8, chord(a), cut >= 1 ? chord(b) : 0) * 1.05;
    const pen = a.pen, d = a.d;
    const lx = bx - a.x, lz = bz - a.z;   // (its length, seen from above)
    if (!s.prev) {
      // Just gone in: the hollow it's in now. (Feet go in through their own prints, from the gait.)
      s.prev = { x: mx, z: mz, pen };
      if (p.kind !== 'foot') this.cut(a.x, a.z, bx, bz, wid, pen, d, heap);
      return;
    }
    const dx = mx - s.prev.x, dz = mz - s.prev.z, dist = Math.hypot(dx, dz);
    if (dist < Math.min(STEP, wid * 0.5)) { s.prev.pen = Math.max(s.prev.pen, pen); return; }
    if (dist < 1) {
      // The ground it swept: a band along the way it moved, as wide as the piece is across
      // that way (a shin moving forward: narrow; a forearm swept sideways through the snow: as
      // long as the forearm). Its rims fall either side of the way it went, never ahead, in
      // the snow it's about to cut through.
      // (And as long as the piece is along it, so a forearm dragged lengthwise cuts all its length.)
      const across = Math.abs(lx * dz - lz * dx) / dist, along = (Math.abs(lx * dx + lz * dz) / dist) / 2, ux = (dx / dist) * along, uz = (dz / dist) * along;
      this.cut(s.prev.x - ux, s.prev.z - uz, mx + ux, mz + uz, wid + across, Math.min(pen, s.prev.pen * 0.5 + pen * 0.5), d, heap);
    }
    s.prev = { x: mx, z: mz, pen };
  }

  // A stretch of trench from (x0, z0) to (x1, z1) (three.js x, z), wid wide, pen deep into snow
  // d deep; heap: whether it shoves snow aside.
  cut(x0, z0, x1, z1, wid, pen, d, heap) {
    const press = Math.min(1, pen / (0.85 * d));
    // (Shoved aside: a little of what it cut through, the rest packed down; G is in 0.22 m units.)
    const rim = heap * Math.min(0.7, (pen * 0.3 * Math.min(1, wid / 0.3)) / 0.22);
    this.trail.furrow(x0, z0, x1, z1, wid, press, rim);
  }
}
