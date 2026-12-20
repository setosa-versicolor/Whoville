// Where Chuck's body actually touches the snow, and the snow it moves there.
//
// A handful of spheres ride on his skeleton (feet, shins, knees, thighs, hands, forearms, his
// seat and belly). Each frame, any of them below the snow surface sweeps a trench along its
// path, as deep as it went and as wide as it was where it cut the surface, with a little of the
// powder shoved up either side (most of it just packs down). So in a skim of snow only his feet
// mark it (the footprints, from the gait); knee-deep, his feet and shins plough through between
// steps; in a drift his thighs, seat, belly and trailing hands carve it all, each where it went.
import * as THREE from 'three';

const STEP = 0.1;   // (a stretch of trench per 10 cm a part has moved)

export class BodyContact {
  constructor(rig, L, trail) {
    this.L = L; this.trail = trail; this.rig = rig;
    const P = (obj, x, y, z, r, kind, limb) => ({ obj, at: new THREE.Vector3(x, y, z), r, kind, limb, prev: null, on: false, top: 0 });
    this.probes = [];
    // (Radii a little over the limbs' own: they're furry.)
    for (const leg of rig.legs) {
      const l = 'leg' + leg.side;
      this.probes.push(P(leg.ankle, 0, -0.05, 0.1, 0.13, 'foot', l), P(leg.ankle, 0, -0.04, 0.3, 0.09, 'foot', l));
      this.probes.push(P(leg.knee, 0, -0.3, 0, 0.08, 'leg', l), P(leg.knee, 0, -0.08, 0, 0.09, 'leg', l), P(leg.hip, 0, -0.24, 0, 0.12, 'leg', l));
    }
    for (const arm of rig.arms) { const l = 'arm' + arm.side; this.probes.push(P(arm.hand, 0, -0.07, 0, 0.09, 'arm', l), P(arm.elbow, 0, -0.24, 0, 0.07, 'arm', l), P(arm.elbow, 0, 0, 0, 0.075, 'arm', l)); }
    this.probes.push(P(rig.hips, 0, -0.02, -0.04, 0.24, 'body', 'body'));
    for (const s of rig.bodySpheres.slice(0, 2)) this.probes.push(P(s.o, 0, 0, 0, s.r, 'body', 'body'));
    this.top = {};
    this.w = new THREE.Vector3();
    this.touching = { foot: 0, leg: 0, arm: 0, body: 0 };
  }

  reset() { for (const p of this.probes) { p.prev = null; p.on = false; } }

  // groundZ: the ground he stands on (to skip parts over a different surface: a step, a ledge).
  update(groundZ) {
    const { L, trail, w } = this, T = this.touching;
    T.foot = T.leg = T.arm = T.body = 0;
    this.rig.root.updateMatrixWorld(true);
    // First where each part is, and which is the highest one in the snow on each limb: only that
    // one breaks the surface and shoves snow aside (the parts below it are working in its trench).
    // Under his body, his legs' trenches get no rims at all.
    const top = this.top; for (const k in top) top[k] = null;
    for (const p of this.probes) {
      w.copy(p.at); p.obj.localToWorld(w);
      p.x = w.x; p.z = w.z; p.y = w.y;
      const y = -w.z, ground = L.topSurface(p.x, y);
      p.d = Math.abs(ground - groundZ) < 0.5 ? L.snowDepthAt(p.x, y) : 0;
      // How far into the snow it reaches (below the untouched surface).
      p.pen = Math.min(p.d, ground + p.d - (w.y - p.r));
      p.on = !(p.d < 0.04 || p.pen < 0.025);
      if (p.on && (!top[p.limb] || p.y + p.r > top[p.limb].y + top[p.limb].r)) top[p.limb] = p;
    }
    for (const p of this.probes) {
      if (!p.on) { p.prev = null; continue; }
      T[p.kind]++;
      const { x, z, pen, d } = p, rim = top[p.limb] === p && !(p.limb.startsWith('leg') && top.body) ? 1 : 0;
      if (!p.prev) {
        // (Feet go in through their own prints; anything else dipping in leaves a hollow.)
        p.prev = { x, z, pen };
        if (p.kind !== 'foot') this.cut(x, z, x, z, p.r, pen, d, rim);
        continue;
      }
      const dist = Math.hypot(x - p.prev.x, z - p.prev.z);
      if (dist < STEP) { p.prev.pen = Math.max(p.prev.pen, pen); continue; }
      if (dist < 1) this.cut(p.prev.x, p.prev.z, x, z, p.r, Math.min(pen, p.prev.pen * 0.5 + pen * 0.5), d, rim);
      p.prev = { x, z, pen };
    }
  }

  // A stretch of trench from (x0, z0) to (x1, z1) (three.js x, z), r the part's radius, pen how
  // deep it went into snow d deep.
  cut(x0, z0, x1, z1, r, pen, d, heap) {
    const h = Math.min(pen, r), wid = Math.max(r * 0.8, 2 * Math.sqrt(Math.max(0, r * r - (r - h) * (r - h)))) * 1.05;
    const press = Math.min(1, pen / (0.85 * d));
    // (Shoved aside: a little of what it cut through, the rest packed down; G is in 0.22 m units.)
    const rim = heap * Math.min(0.7, (pen * 0.3 * Math.min(1, wid / 0.3)) / 0.22);
    this.trail.furrow(x0, z0, x1, z1, wid, press, rim);
  }
}
