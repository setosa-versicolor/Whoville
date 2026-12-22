// Chuck's ragdoll: a physical fall in place of a scripted one.
//
// His body becomes a set of points (pelvis, chest, head, shoulders, elbows, hands, hips, knees,
// ankles, toes) joined by rigid bones, simulated with position-based dynamics (Verlet points,
// constraints solved a few times per sub-step). The torso is one rigid body (shape matching), the
// knees and elbows are hinges that only bend the right way, the head sits on a stiff neck. The
// points have real radii (his round belly, his head) and touch the ground with Coulomb friction,
// so he slides on his front and stops the way a body does, rather than on a spring.
//
// Muscles: soft pulls of the limbs toward a pose in his own body frame. Falling he braces (arms
// out ahead, head up); on impact he goes limp; lying there he relaxes. Getting up, the torso is
// driven along a short sequence of key poses while hands, knees and feet are pinned where they
// touch the ground, and the elbows and knees fold between them under the same constraints: he
// pushes up on his hands, gets his knees under him, plants a foot and stands.
//
// Each frame the points are turned back into the rig's bone rotations (apply), so the sculpted
// Chuck and the old one both follow it.
//
// Coordinates: three.js world (y up). ground(x, z) gives the ground's height there.
import * as THREE from 'three';

const V3 = () => new THREE.Vector3();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (u) => u * u * (3 - 2 * u);

// Point indices.
const P = { pelvis: 0, belly: 1, chest: 2, neck: 3, shL: 4, shR: 5, hipL: 6, hipR: 7, front: 8, head: 9, nose: 10,
  elL: 11, haL: 12, elR: 13, haR: 14, knL: 15, anL: 16, toL: 17, knR: 18, anR: 19, toR: 20 };
// Radius (for touching the ground) and mass of each point. The belly and chest are inner
// points (no radius): what touches the ground is a ring of points round his torso's surface
// (added below), so he lies on his front like a body, not rolls like a ball.
const RAD = [0.1, 0, 0, 0, 0.09, 0.09, 0.1, 0.1, 0, 0.27, 0.07, 0.075, 0.085, 0.075, 0.085, 0.085, 0.07, 0.035, 0.085, 0.07, 0.035];
const MASS = [3, 6, 4, 0.5, 1, 1, 1.5, 1.5, 0.5, 2.5, 0.3, 0.6, 0.4, 0.6, 0.4, 1, 0.6, 0.2, 1, 0.6, 0.2];
const TORSO = [0, 1, 2, 3, 4, 5, 6, 7, 8];
// The torso's surface (its lathe profile, torso frame: [y, radius]; the depth is 0.84 of the
// width, plus a little for the fur), at eight angles round.
const SURF = [];
for (const [y, r] of [[0.0, 0.36], [0.22, 0.41], [0.45, 0.38], [0.66, 0.31]]) {
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; SURF.push([Math.sin(a) * (r + 0.03), y, Math.cos(a) * (r * 0.84 + 0.03)]); }
}
for (const _ of SURF) { TORSO.push(RAD.length); RAD.push(0.04); MASS.push(0.15); }
// Grip on snow: fur slides (his front, back and head), hands and feet dig in. (His head, a ball
// of fur, skids along: if it gripped, a hard fall would pivot him right over it, heels over head.)
const GRIP = RAD.map((_, i) => i === 9 || i === 10 ? 0.12 : i >= 21 || i === 0 ? 0.3 : [11, 13].includes(i) ? 0.5 : 0.75);
const N = RAD.length;
const LIMBS = [P.elL, P.haL, P.elR, P.haR, P.knL, P.anL, P.toL, P.knR, P.anR, P.toR];
const FOOT_TOE = new THREE.Vector3(0, -0.06, 0.3);    // toe point, in the ankle's frame
const LEN = { upper: 0.48, fore: 0.47, thigh: 0.46, shin: 0.45, foot: FOOT_TOE.length() };

export class Ragdoll {
  constructor(rig, { gravity = 9.81, friction = 1 } = {}) {
    this.rig = rig; this.g = gravity; this.mu = friction;
    this.p = Array.from({ length: N }, V3); this.q = Array.from({ length: N }, V3);   // now, before
    this.w = MASS.map((m) => 1 / m);
    this.pin = new Array(N).fill(null);   // pinned points: a world position they're held at
    this.target = new Array(N).fill(null); // muscle targets (body-frame), and their strength
    this.rest = this.restShape();
    this.R = new THREE.Quaternion(); this.c = V3();   // torso: rotation from rest, centre
    this.twist = {};                                  // last good twist of each limb (straight limbs have none)
    this.active = false;
  }

  // The torso's points (and the head's) in the hips' frame, from the rig at rest.
  restShape() {
    const r = this.rig, torsoM = new THREE.Matrix4().compose(V3(), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0, 0)), V3().setScalar(1));
    const T = (x, y, z) => V3().set(x, y, z).applyMatrix4(torsoM);
    const headAt = T(0, 0.93, 0.05);
    const pts = [];
    pts[P.pelvis] = V3(); pts[P.belly] = T(0, 0.3, 0); pts[P.chest] = T(0, 0.66, 0.02); pts[P.neck] = headAt.clone();
    pts[P.shL] = T(-0.34, 0.7, 0); pts[P.shR] = T(0.34, 0.7, 0); pts[P.hipL] = V3().set(-0.17, 0, 0); pts[P.hipR] = V3().set(0.17, 0, 0);
    pts[P.front] = T(0, 0.3, 0.45);
    SURF.forEach(([x, y, z], k) => { pts[21 + k] = T(x, y, z); });
    pts[P.head] = headAt.clone().add(T(0, 0.22, 0.04)); pts[P.nose] = headAt.clone().add(T(0, 0.2, 0.37));
    const c = V3(); let m = 0; for (const i of TORSO) { c.addScaledVector(pts[i], MASS[i]); m += MASS[i]; } c.multiplyScalar(1 / m);
    this.headRest = { neck: pts[P.neck], head: pts[P.head], nose: pts[P.nose] };
    void r;
    return { pts, c, local: TORSO.map((i) => pts[i].clone().sub(c)) };
  }

  // Start falling from his current pose, moving at vel (world m/s). trip: a foot is caught.
  // push (world m/s): extra speed for his upper body, growing with height above his feet (the
  // pile on his back toppling him; he goes over about his feet). pose: what his muscles do
  // falling: 'brace' (arms out ahead to catch himself) or 'flail' (going over backward).
  // give: seconds his arms and knees can hold him once they touch the ground (null: until he's down).
  // fromGravity: the gravity his speed was gained under (the game's is far stronger than real,
  // for snappy jumps): a drop's downward speed is scaled to what the same drop would give here,
  // or a jump off a roof would hit like one off a four-storey building.
  start({ vel = V3(), ground = () => 0, trip = true, push = null, pose = 'brace', fromGravity = null, give = null, onImpact = null } = {}) {
    if (fromGravity && vel.y < 0) { vel = vel.clone(); vel.y *= Math.sqrt(this.g / fromGravity); }
    const r = this.rig; r.root.updateMatrixWorld(true);
    const wp = (o, x = 0, y = 0, z = 0) => o.localToWorld(V3().set(x, y, z));
    const hipsQ = r.hips.getWorldQuaternion(new THREE.Quaternion()), hipsP = r.hips.getWorldPosition(V3());
    this.R.copy(hipsQ);
    // Torso points from the rest shape placed where his hips are now (the torso's lean folds in).
    for (const i of TORSO) this.p[i].copy(this.rest.pts[i]).applyQuaternion(hipsQ).add(hipsP);
    for (const i of [P.head, P.nose, P.neck]) this.p[i].copy(this.rest.pts[i]).applyQuaternion(hipsQ).add(hipsP);
    this.p[P.head].copy(wp(r.head, 0, 0.22, 0.04)); this.p[P.nose].copy(wp(r.head, 0, 0.2, 0.37)); this.p[P.neck].copy(wp(r.head));
    for (const arm of r.arms) { const L = arm.side < 0; this.p[L ? P.elL : P.elR].copy(wp(arm.elbow)); this.p[L ? P.haL : P.haR].copy(wp(arm.hand)); }
    for (const leg of r.legs) { const L = leg.side < 0; this.p[L ? P.knL : P.knR].copy(wp(leg.knee)); this.p[L ? P.anL : P.anR].copy(wp(leg.ankle)); this.p[L ? P.toL : P.toR].copy(wp(leg.ankle, FOOT_TOE.x, FOOT_TOE.y, FOOT_TOE.z)); }
    // Settle the points into a consistent body first (any mismatch with the bone lengths, solved
    // at the first step, would turn into a burst of speed).
    this.pin.fill(null); this.target.fill(null); this.driven = false;
    for (let it = 0; it < 30; it++) { this.bones(); this.solveTorso(); this.limits(); this.selfCollide(); this.p[P.neck].copy(this.toWorld(this.headRest.neck)); }
    // Nothing starts below the ground (pushed out at the first step, it would be a kick upward).
    for (let i = 0; i < N; i++) { const y0 = ground(this.p[i].x, this.p[i].z) + RAD[i]; if (this.p[i].y < y0) this.p[i].y = y0; }
    this.v0 = vel.clone();   // (set as each point's velocity on the first sub-step, which knows its length)
    this.v0push = null;
    if (push) {
      const feet = Math.min(this.p[P.anL].y, this.p[P.anR].y);
      this.v0push = this.p.map((pt) => push.clone().multiplyScalar(clamp((pt.y - feet) / 1.6, 0, 1.2)));
    }
    this.pin.fill(null); this.target.fill(null);
    this.ground = ground; this.onImpact = onImpact;
    this.t = 0; this.stage = 'fall'; this.stageT = 0; this.braceT = 0; this.give = give; this.restT = 0; this.landed = false; this.active = true; this.twist = {};
    if (trip) {
      // The foot coming through from behind catches (in the snow, on a kerb): it stops dead for
      // a moment, and the rest of him carries on over it.
      // (The foot that catches is the one down at the snow, planted or skimming it: running, the
      // other may be kicked up high behind him. Level, the one further back.)
      const f = V3().copy(vel).setY(0).normalize(), hL = this.p[P.toL].y, hR = this.p[P.toR].y;
      const L = Math.abs(hL - hR) > 0.06 ? hL < hR : this.p[P.toL].dot(f) < this.p[P.toR].dot(f);
      this.caught = L ? [P.anL, P.toL] : [P.anR, P.toR];
      this.tripT = 0.1;
    } else { this.caught = null; this.tripT = 0; }
    this.solveTorso();
    this.pose(pose);
  }

  // Muscle tone toward a pose (targets in the hips' frame; k: how hard, per second).
  pose(kind) {
    this.poseKind = kind;
    const T = this.target, set = (i, x, y, z, k) => { T[i] = { v: V3().set(x, y, z), k }; };
    T.fill(null);
    if (kind === 'brace') {
      // Arms thrown out ahead to catch himself, head up and back to save his face.
      for (const s of [-1, 1]) {
        const L = s < 0;
        set(L ? P.elL : P.elR, s * 0.42, 0.58, 0.42, 9); set(L ? P.haL : P.haR, s * 0.36, 0.5, 0.86, 9);
        set(L ? P.knL : P.knR, s * 0.18, -0.4, 0.16, 4); set(L ? P.anL : P.anR, s * 0.18, -0.82, -0.12, 4);
      }
      this.neckK = 30; this.neckLift = 0.35;
    } else if (kind === 'flail') {
      // Going over backward: arms flung up and out, wheeling, to save himself; chin tucked to
      // keep his head off the ground; knees come up. (The arm targets turn with time: muscles().)
      for (const s of [-1, 1]) {
        const L = s < 0;
        set(L ? P.knL : P.knR, s * 0.2, -0.25, 0.38, 3); set(L ? P.anL : P.anR, s * 0.22, -0.62, 0.3, 3);
      }
      this.flail = { t: 0 };
      this.neckK = 30; this.neckLift = -0.45;
    } else if (kind === 'limp') {
      this.neckK = 4; this.neckLift = 0;
    } else if (kind === 'lie') {
      // Lying there, slack, where he fell; the head comes up a little.
      this.neckK = 8; this.neckLift = 0.15;
    }
  }

  // ---------------- the simulation ----------------
  step(dt) {
    if (!this.active) return;
    dt = Math.min(dt, 1 / 20);
    const n = Math.max(2, Math.ceil(dt * 240)), h = dt / n;
    if (this.v0) {
      for (let i = 0; i < N; i++) { this.q[i].copy(this.p[i]).addScaledVector(this.v0, -h); if (this.v0push) this.q[i].addScaledVector(this.v0push[i], -h); }
      for (const i of this.caught ?? []) this.q[i].copy(this.p[i]).addScaledVector(this.v0, -h * 0.15);   // (the caught foot: nearly stopped)
      this.v0 = null;
    }
    for (let s = 0; s < n; s++) {
      // Getting up, the torso is moved a little every sub-step (not jumped once a frame).
      if (this.stage === 'getup') { this.getUpStep(h); if (this.stage !== 'getup') break; }
      this.substep(h);
      // ...and his limbs are placed, not flung: a get-up is controlled, so they keep no swing.
      if (this.stage === 'getup') for (const i of LIMBS) this.q[i].copy(this.p[i]);
    }
    this.dt = dt;
    this.t += dt; this.stageT += dt;
    this.updateStage(dt);
  }

  substep(h) {
    const { p, q, w } = this;
    this.h = h;
    // Integrate (Verlet), gravity.
    for (let i = 0; i < N; i++) {
      if (this.pin[i] && this.kinematic?.has(i)) continue;
      const vx = p[i].x - q[i].x, vy = p[i].y - q[i].y, vz = p[i].z - q[i].z;
      q[i].copy(p[i]);
      p[i].x += vx; p[i].y += vy - this.g * h * h; p[i].z += vz;
    }
    this.solveTorso();   // (the torso's fit where it's moved to, before anything is placed by it)
    this.muscles(h);
    for (let it = 0; it < 4; it++) {
      this.bones();
      this.solveTorso();
      this.p[P.neck].copy(this.toWorld(this.headRest.neck));
      this.limits();
      this.selfCollide();
      this.contacts();
      this.pins();
    }
    // The caught foot is held back by the snow a moment longer (dragged, not stopped dead).
    if (this.tripT > 0) { this.tripT -= h; for (const i of this.caught ?? []) this.q[i].lerp(this.p[i], 1 - Math.exp(-25 * h)); }
    // Lying still: limbs settle (muscle, skin and snow damp them).
    if (this.stage !== 'fall' && !this.driven) {
      for (const i of LIMBS) this.q[i].lerp(this.p[i], 1 - Math.exp(-3 * h));
      // ...and the whole of him, once down: soft snow and a soft body soak up the rocking.
      if (this.stageT > 0.6) for (let i = 0; i < N; i++) this.q[i].lerp(this.p[i], 1 - Math.exp(-1.2 * h));
    }
  }

  // Bones: fixed lengths, shared between the two ends by their masses.
  dist(a, b, L, lo = L, hi = L) {
    const pa = this.p[a], pb = this.p[b], d = V3().subVectors(pb, pa), len = d.length();
    if (len < 1e-6) return;
    const want = clamp(len, lo, hi); if (want === len) return;
    const wa = this.pin[a] ? 0 : this.w[a], wb = this.pin[b] ? 0 : this.w[b], ws = wa + wb; if (!ws) return;
    d.multiplyScalar((len - want) / len / ws);
    pa.addScaledVector(d, wa); pb.addScaledVector(d, -wb);
  }
  bones() {
    const d = this.dist.bind(this), hr = this.headRest;
    d(P.shL, P.elL, LEN.upper); d(P.elL, P.haL, LEN.fore); d(P.shR, P.elR, LEN.upper); d(P.elR, P.haR, LEN.fore);
    d(P.hipL, P.knL, LEN.thigh); d(P.knL, P.anL, LEN.shin); d(P.anL, P.toL, LEN.foot);
    d(P.hipR, P.knR, LEN.thigh); d(P.knR, P.anR, LEN.shin); d(P.anR, P.toR, LEN.foot);
    // Head: a stiff triangle on the neck (the neck point rides on the torso).
    d(P.neck, P.head, hr.head.distanceTo(hr.neck)); d(P.neck, P.nose, hr.nose.distanceTo(hr.neck)); d(P.head, P.nose, hr.nose.distanceTo(hr.head));
    // The ankle: the foot stays roughly square to the shin.
    const kt = Math.hypot(0.45 + 0.06, 0.3);
    d(P.knL, P.toL, kt, kt - 0.14, kt + 0.1); d(P.knR, P.toR, kt, kt - 0.14, kt + 0.1);
    // How far a knee or elbow can fold.
    // ...and never quite locked straight: a straight leg hitting the ground at a run would act like
    // a vaulting pole and throw him over it; a real knee gives.
    const leg = (LEN.thigh + LEN.shin) * 0.96, arm = (LEN.upper + LEN.fore) * 0.97;
    d(P.hipL, P.anL, 0.6, 0.2, leg); d(P.hipR, P.anR, 0.6, 0.2, leg); d(P.shL, P.haL, 0.6, 0.24, arm); d(P.shR, P.haR, 0.6, 0.24, arm);
  }

  // The torso is rigid: fit the rest shape to where its points are (shape matching), and put
  // them back on it. Pinned (driven) torso points are left where the driver put them.
  solveTorso() {
    const { p } = this, c = V3(); let m = 0;
    for (const i of TORSO) { c.addScaledVector(p[i], MASS[i]); m += MASS[i]; }
    c.multiplyScalar(1 / m);
    if (!this.driven) {
      // Rotation that best maps the rest shape onto the points (Müller et al. 2016, iterated).
      const A = new THREE.Matrix3(), e = A.elements; e.fill(0);
      TORSO.forEach((i, k) => {
        const a = V3().subVectors(p[i], c), b = this.rest.local[k], mm = MASS[i];
        // A += m * a * b^T (column-major)
        e[0] += mm * a.x * b.x; e[3] += mm * a.x * b.y; e[6] += mm * a.x * b.z;
        e[1] += mm * a.y * b.x; e[4] += mm * a.y * b.y; e[7] += mm * a.y * b.z;
        e[2] += mm * a.z * b.x; e[5] += mm * a.z * b.y; e[8] += mm * a.z * b.z;
      });
      const q = this.R, R = new THREE.Matrix3();
      const col = (M, j) => V3().set(M.elements[j * 3], M.elements[j * 3 + 1], M.elements[j * 3 + 2]);
      for (let it = 0; it < 8; it++) {
        R.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
        const om = V3();
        for (let j = 0; j < 3; j++) om.add(V3().crossVectors(col(R, j), col(A, j)));
        let den = 0; for (let j = 0; j < 3; j++) den += col(R, j).dot(col(A, j));
        om.multiplyScalar(1 / (Math.abs(den) + 1e-9));
        const ang = om.length(); if (ang < 1e-9) break;
        q.premultiply(new THREE.Quaternion().setFromAxisAngle(om.multiplyScalar(1 / ang), ang)).normalize();
      }
      this.c.copy(c);
    }
    TORSO.forEach((i, k) => p[i].copy(this.rest.local[k]).applyQuaternion(this.R).add(this.c));
  }
  // Rest-frame (hips) point to world, by the torso's current fit.
  toWorld(v, out = V3()) { return out.copy(v).sub(this.rest.c).applyQuaternion(this.R).add(this.c); }
  axes() {
    return { up: V3().set(0, 1, 0).applyQuaternion(this.R), fwd: V3().set(0, 0, 1).applyQuaternion(this.R), right: V3().set(1, 0, 0).applyQuaternion(this.R) };
  }

  // Shift point i by d, and point j by the opposite, shared by their masses (so a correction
  // moves the body as well as the limb, and conserves momentum rather than adding it).
  push(i, j, d) {
    const wi = this.pin[i] ? 0 : this.w[i], wj = this.pin[j] || (this.driven && TORSO.includes(j)) ? 0 : this.w[j], ws = wi + wj;
    if (!ws) return;
    this.p[i].addScaledVector(d, wi / ws); this.p[j].addScaledVector(d, -wj / ws);
  }

  // Joint limits: knees bend backward only, hips and shoulders within their range.
  limits() {
    const { p } = this, { up, fwd, right } = this.axes();
    const hinge = (a, b, c, dir) => {
      // b (the knee or elbow) must lie on the `dir` side of the line a-c.
      const m = V3().addVectors(p[a], p[c]).multiplyScalar(0.5), off = V3().subVectors(p[b], m).dot(dir);
      if (off < 0.015) { const d = dir.clone().multiplyScalar(0.015 - off); this.push(b, a, d.clone().multiplyScalar(0.5)); this.push(b, c, d.multiplyScalar(0.5)); }
    };
    hinge(P.hipL, P.knL, P.anL, fwd); hinge(P.hipR, P.knR, P.anR, fwd);
    // (Elbows: the upper arm twists freely at the shoulder, so an elbow can bend whichever way
    // the arm lies; only how far it folds is limited, in bones().)
    // A direction limit on a bone a->b: keep its direction within the given bounds.
    const cone = (a, b, len, ax, lo, hi) => {
      const d = V3().subVectors(p[b], p[a]).normalize(), x = d.dot(ax);
      if (x >= lo && x <= hi) return;
      d.addScaledVector(ax, (x < lo ? lo : hi) - x).normalize();
      const want = V3().copy(p[a]).addScaledVector(d, len);
      this.push(b, a, want.sub(p[b]));
    };
    // Thighs: not far behind him (about 45°), and not folded up past his belly.
    for (const [hip, kn] of [[P.hipL, P.knL], [P.hipR, P.knR]]) { cone(hip, kn, LEN.thigh, fwd, -0.7, 1); cone(hip, kn, LEN.thigh, up, -1, 0.55); }
    // Knees, getting up: each on its own side of him (a knee could wander right across).
    if (this.stage === 'getup') for (const [kn, hip, s] of [[P.knL, P.hipL, -1], [P.knR, P.hipR, 1]]) {
      const off = V3().subVectors(p[kn], p[P.pelvis]).dot(right) * s;
      if (off < 0.06) this.push(kn, hip, right.clone().multiplyScalar(s * (0.06 - off)));
    }
    // Upper arms: not far behind his back.
    for (const [sh, el] of [[P.shL, P.elL], [P.shR, P.elR]]) cone(sh, el, LEN.upper, fwd, -0.6, 1);
  }

  // Arms and legs stay outside his belly and head (smaller spheres than the fur's surface).
  selfCollide() {
    const { p } = this;
    const balls = [[P.belly, 0.34], [P.chest, 0.26], [P.head, 0.24]];
    for (const i of [P.elL, P.haL, P.elR, P.haR, P.knL, P.anL, P.toL, P.knR, P.anR, P.toR]) {
      if (this.pin[i]) continue;
      for (const [b, r] of balls) {
        const d = V3().subVectors(p[i], p[b]), len = d.length(), R = r + 0.05;
        if (len < R && len > 1e-6) p[i].addScaledVector(d, (R - len) / len);
      }
    }
  }

  // The ground: no point goes below it (by its radius); where they touch, friction.
  contacts() {
    const { p, q } = this, g = this.ground, e = 0.05;
    this.touching = 0; this.bodyTouch = false;
    for (let i = 0; i < N; i++) {
      const r = RAD[i]; if (r === 0 && i !== P.neck) continue;
      const pt = p[i], y0 = g(pt.x, pt.z);
      const pen = y0 + r - pt.y;
      if (pen <= 0) continue;
      // Normal from the slope.
      const n = V3().set(g(pt.x - e, pt.z) - g(pt.x + e, pt.z), 2 * e, g(pt.x, pt.z - e) - g(pt.x, pt.z + e)).normalize();
      const dn = pen * n.y;
      pt.addScaledVector(n, dn);
      if (i < 31) this.touching |= 1 << i;
      if (i >= 21 || i === P.head) this.bodyTouch = true;
      // Coulomb friction (position-based): the slip along the ground this step is cancelled up
      // to mu times the push out of it.
      const slip = V3().subVectors(pt, q[i]); slip.addScaledVector(n, -slip.dot(n));
      const sl = slip.length(), lim = this.mu * GRIP[i] * dn;
      if (sl < lim * 1.3) q[i].add(slip);                       // sticks
      else q[i].addScaledVector(slip, lim / sl);                // slides, slowing
    }
  }

  pins() { for (let i = 0; i < N; i++) { const pn = this.pin[i]; if (pn && !pn.from) this.p[i].copy(pn); } }   // (gliding ones: moved by the get-up)

  // Muscles: pull limbs toward the pose (in his body frame), and hold the head on the neck. A
  // muscle pulls both ways, limb and body (through the joint it hangs from), so it turns him
  // only as much as real ones could, and adds no momentum.
  muscles(h) {
    const { p } = this;
    if (this.poseKind === 'flail') {
      // Wheeling arms: each hand goes round a circle out at his side, the two out of step.
      const f = this.flail; f.t += h;
      for (const s of [-1, 1]) {
        const L = s < 0, a = f.t * 11 + (L ? 0 : 2.2);
        this.target[L ? P.haL : P.haR] = { v: V3().set(s * (0.75 + 0.1 * Math.sin(a)), 0.95 + 0.38 * Math.sin(a), 0.1 + 0.4 * Math.cos(a)), k: 14 };
        this.target[L ? P.elL : P.elR] = { v: V3().set(s * 0.68, 0.85 + 0.15 * Math.sin(a), 0.05 + 0.15 * Math.cos(a)), k: 14 };
      }
    }
    const base = { [P.elL]: P.shL, [P.haL]: P.shL, [P.elR]: P.shR, [P.haR]: P.shR, [P.knL]: P.hipL, [P.anL]: P.hipL, [P.toL]: P.hipL, [P.knR]: P.hipR, [P.anR]: P.hipR, [P.toR]: P.hipR };
    for (let i = 0; i < N; i++) {
      const T = this.target[i]; if (!T || this.pin[i]) continue;
      const d = this.toWorld(T.v).sub(p[i]).multiplyScalar(1 - Math.exp(-T.k * h));
      this.push(i, base[i] ?? P.chest, d);
    }
    // Neck: the head holds its place on the torso (lifted, bracing).
    const k = 1 - Math.exp(-(this.neckK ?? 10) * h), hr = this.headRest, lift = this.neckLift ?? 0;
    const tilt = new THREE.Quaternion().setFromAxisAngle(V3().set(1, 0, 0), -lift);
    for (const [i, v] of [[P.head, hr.head], [P.nose, hr.nose]]) {
      const local = v.clone().sub(hr.neck).applyQuaternion(tilt).add(hr.neck);
      if (!this.pin[i]) this.push(i, P.chest, this.toWorld(local).sub(p[i]).multiplyScalar(k));
    }
    this.solveTorso();
    p[P.neck].copy(this.toWorld(hr.neck));
  }

  // ---------------- what he's doing ----------------
  speed(pts = [...TORSO, P.head]) { let m = 0; for (const i of pts) m = Math.max(m, this.p[i].distanceTo(this.q[i]) / this.h); return m; }

  updateStage(dt) {
    if (this.stage === 'fall') {
      // (give: arms and knees that hit the ground hold him only that long before they give, as
      // they would coming down hard from a height. Otherwise they hold until he's down.)
      const limb = (1 << P.haL) | (1 << P.haR) | (1 << P.elL) | (1 << P.elR) | (1 << P.knL) | (1 << P.knR);
      this.braceT = this.touching & limb ? (this.braceT ?? 0) + dt : 0;
      if (this.bodyTouch || (this.give != null && this.braceT > this.give)) {
        this.landed = true; this.stage = 'down'; this.stageT = 0; this.pose('limp');
        const v = V3().subVectors(this.p[P.belly], this.q[P.belly]).multiplyScalar(1 / this.h);
        this.onImpact?.(this.c.clone(), v.length());
      } else if (this.stageT > 2.5) { this.stage = 'down'; this.stageT = 0; this.pose('limp'); }
    } else if (this.stage === 'down') {
      if (this.stageT > 0.45 && this.poseKind === 'limp') this.pose('lie');
      const still = this.speed() < 0.25;
      this.restT = still ? this.restT + dt : 0;
      if ((this.restT > 0.35 && this.stageT > 0.8) || this.stageT > 5) { this.stage = 'lie'; this.stageT = 0; }
    } else if (this.stage === 'lie') {
      if (this.stageT > (this.lieDur ?? 0.9)) this.startGetUp();
    }
  }

  // ---------------- getting up ----------------
  // Lying on his front, back or side? Then a sequence of key poses for the torso, with hands,
  // knees and feet pinned where they plant.
  startGetUp() {
    const { up, fwd } = this.axes();
    // Heading: the way his head points, along the ground.
    const hd = V3().copy(up).setY(0); if (hd.lengthSq() < 1e-4) hd.copy(fwd).setY(0); hd.normalize();
    this.gu = { hd, keys: [], k: 0, t: 0 };
    // Face-down? (his front toward the ground)
    const faceDown = -fwd.y;
    const R0 = this.R.clone(), c0 = this.c.clone();
    this.gu.from = { R: R0, c: c0 };
    this.stage = 'getup'; this.stageT = 0; this.driven = true;
    this.kinematic = new Set();
    this.target.fill(null); this.neckK = 14; this.neckLift = 0.25;
    const keys = this.gu.keys;
    const g0 = this.ground(c0.x, c0.z);
    // Orientation for a key: heading hd, then pitched forward by `pitch` from upright.
    const orient = (pitch, roll = 0) => {
      const yaw = Math.atan2(hd.x, hd.z);
      return new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
    };
    // Pelvis position for a key: over (x0 + along * hd), at height y above the ground.
    const pelvis0 = this.toWorld(V3());
    const along0 = 0;
    const at = (along, y) => V3().copy(pelvis0).addScaledVector(hd, along).setY(g0 + y);
    if (faceDown < 0.5) {
      // On his back or side: roll over onto his front first.
      const qProne = orient(Math.PI / 2 - 0.12);
      keys.push({ dur: faceDown < -0.5 ? 0.9 : 0.6, R: qProne, pelvis: at(along0, 0.42), name: 'roll' });
    }
    keys.push({ dur: 0.5, R: orient(Math.PI / 2 - 0.1), pelvis: at(along0, 0.42), name: 'gather', hands: true });
    keys.push({ dur: 0.55, R: orient(1.0), pelvis: at(along0 - 0.02, 0.44), name: 'push' });
    keys.push({ dur: 0.6, R: orient(1.08), pelvis: at(along0 - 0.2, 0.52), name: 'knees', knees: true });
    keys.push({ dur: 0.5, R: orient(0.62), pelvis: at(along0 - 0.12, 0.6), name: 'foot', foot: true });
    keys.push({ dur: 0.7, R: orient(0.05), pelvis: at(along0 + 0.08, 0.93), name: 'stand', stand: true });
    keys.push({ dur: 0.3, R: orient(0.0), pelvis: at(along0 + 0.1, 0.96), name: 'settle', stand: true });
    this.gu.prev = { R: R0, pelvis: pelvis0 };
    this.beginKey();
  }

  beginKey() {
    const gu = this.gu, key = gu.keys[gu.k], { p } = this;
    gu.t = 0;
    gu.prev = { R: this.R.clone(), pelvis: this.toWorld(V3()) };
    const hd = gu.hd, right = V3().crossVectors(hd, V3().set(0, 1, 0)).normalize().negate();   // (his right)
    const groundAt = (v) => v.setY(this.ground(v.x, v.z));
    const place = (v, r) => groundAt(v).setY(v.y + r);
    // Where the body will be at the end of this key (to plant under it).
    const endPose = (rest) => V3().copy(rest).sub(this.rest.c).applyQuaternion(key.R).add(V3().copy(key.pelvis).sub(V3().copy(this.rest.pts[P.pelvis]).sub(this.rest.c).applyQuaternion(key.R)));
    const free = (i) => { this.pin[i] = null; this.kinematic.delete(i); };
    const plant = (i, v) => { this.pin[i] = v; this.kinematic.add(i); this.p[i].copy(v); this.q[i].copy(v); };
    const glide = (i, v) => { this.pin[i] = { from: p[i].clone(), to: v }; this.kinematic.add(i); };
    if (key.hands) {
      // Hands come to the ground under his shoulders (a little wide), from wherever they are.
      for (const [sh, ha, el, s] of [[P.shL, P.haL, P.elL, -1], [P.shR, P.haR, P.elR, 1]]) {
        const sp = endPose(this.rest.pts[sh]);
        const to = place(sp.clone().addScaledVector(right, s * 0.1).addScaledVector(hd, 0.12), RAD[ha]);
        glide(ha, to); free(el);
      }
    }
    if (key.name === 'push') for (const ha of [P.haL, P.haR]) plant(ha, this.pin[ha].to ?? this.pin[ha]);
    if (key.knees) {
      // Knees drawn up under his hips; feet trail behind.
      for (const [hip, kn, an, to, s] of [[P.hipL, P.knL, P.anL, P.toL, -1], [P.hipR, P.knR, P.anR, P.toR, 1]]) {
        const hp = endPose(this.rest.pts[hip]);
        glide(kn, place(hp.clone().addScaledVector(hd, 0.06).addScaledVector(right, s * 0.04), RAD[kn]));
        free(an); free(to);
      }
    }
    if (key.foot) {
      // Plant the right foot forward beside the right knee; that hand comes up off the ground.
      const hp = endPose(this.rest.pts[P.hipR]);
      const knee = this.pin[P.knR].to ?? this.pin[P.knR];
      free(P.knR);
      glide(P.anR, place(hp.clone().addScaledVector(hd, 0.3).addScaledVector(right, 0.02), RAD[P.anR]));
      glide(P.toR, place(hp.clone().addScaledVector(hd, 0.3 + LEN.foot).addScaledVector(right, 0.02), RAD[P.toR]));
      void knee;
      free(P.haR); free(P.elR);
      this.target[P.haR] = { v: V3().set(0.2, 0.05, 0.45), k: 6 };   // (hand onto his knee)
      this.target[P.haL] = null;
    }
    if (key.stand) {
      // Up: hands off the ground, the left leg comes through to stand beside the right.
      for (const i of [P.haL, P.elL, P.haR, P.elR, P.knL, P.knR]) free(i);
      if (key.name === 'stand') {
        const rf = this.pin[P.anR]?.to ?? this.pin[P.anR], rt = this.pin[P.toR]?.to ?? this.pin[P.toR];
        plant(P.anR, rf.clone()); plant(P.toR, rt.clone());
        const sideL = right.clone().multiplyScalar(-0.34);
        glide(P.anL, place(rf.clone().add(sideL), RAD[P.anL]));
        glide(P.toL, place(rt.clone().add(sideL), RAD[P.toL]));
        for (const s of [-1, 1]) { const L = s < 0; this.target[L ? P.haL : P.haR] = { v: V3().set(s * 0.42, 0.02, 0.06), k: 5 }; this.target[L ? P.elL : P.elR] = { v: V3().set(s * 0.42, 0.45, -0.02), k: 5 }; }
      }
    }
    if (key.name === 'roll') {
      // Rolling over, limbs flop with him.
      for (let i = 0; i < N; i++) if (!TORSO.includes(i)) free(i);
    }
  }

  getUpStep(dt) {
    const gu = this.gu, key = gu.keys[gu.k];
    gu.t += dt;
    const u = ease(clamp(gu.t / key.dur, 0, 1));
    this.R.copy(gu.prev.R).slerp(key.R, u);
    const pelvis = V3().lerpVectors(gu.prev.pelvis, key.pelvis, u);
    // Centre from the pelvis.
    this.c.copy(pelvis).sub(V3().copy(this.rest.pts[P.pelvis]).sub(this.rest.c).applyQuaternion(this.R));
    // Gliding pins move along with an arc (a hand or foot lifted and set down).
    for (let i = 0; i < N; i++) {
      const pn = this.pin[i]; if (!pn || !pn.from) continue;
      const v = V3().lerpVectors(pn.from, pn.to, u); v.y += Math.sin(Math.PI * u) * 0.12;
      this.p[i].copy(v); this.q[i].copy(v);
    }
    if (gu.t >= key.dur) {
      for (let i = 0; i < N; i++) { const pn = this.pin[i]; if (pn && pn.from) this.pin[i] = pn.to.clone(); }
      if (++gu.k >= gu.keys.length) { this.stage = 'up'; this.driven = false; this.active = false; return; }
      this.beginKey();
    }
  }

  // ---------------- onto the rig ----------------
  // Set the rig's bones from the points.
  apply() {
    const r = this.rig, { p } = this;
    const parentQ = r.root.parent ? r.root.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    const parentInv = parentQ.clone().invert();
    // Hips (and the root under them) from the torso's fit.
    const hipsW = this.toWorld(V3());
    const q = this.R.clone();
    r.root.quaternion.copy(parentInv).multiply(q);
    const rootW = hipsW.clone().sub(V3().set(0, 0.96, 0).applyQuaternion(q));
    r.root.position.copy(r.root.parent ? r.root.parent.worldToLocal(rootW) : rootW);
    r.root.scale.set(1, 1, 1);
    r.hips.position.set(0, 0.96, 0); r.hips.rotation.set(0, 0, 0);
    r.torso.position.set(0, 0, 0); r.torso.rotation.set(0.16, 0, 0);
    r.root.updateMatrixWorld(true);
    // Head: from the neck, head and nose points.
    {
      const hr = this.headRest, upR = V3().subVectors(hr.head, hr.neck).normalize(), noR = V3().subVectors(hr.nose, hr.neck);
      const upW = V3().subVectors(p[P.head], p[P.neck]).normalize(), noW = V3().subVectors(p[P.nose], p[P.neck]);
      const basis = (u, n) => { const z = n.clone().addScaledVector(u, -n.dot(u)).normalize(), x = V3().crossVectors(u, z); return new THREE.Matrix4().makeBasis(x, u, z); };
      const qR = new THREE.Quaternion().setFromRotationMatrix(basis(upR, noR)), qW = new THREE.Quaternion().setFromRotationMatrix(basis(upW, noW));
      // (the rest frame is in the hips' frame; the head's parent is the torso)
      // M takes the head's rest vectors (hips frame) to the world: M = torsoW * head * tilt^-1,
      // so head = torsoW^-1 * M * tilt (tilt: the torso's lean on the hips).
      const M = qW.multiply(qR.invert()), torsoQW = r.torso.getWorldQuaternion(new THREE.Quaternion());
      r.head.quaternion.copy(torsoQW.invert().multiply(M).multiply(r.torso.quaternion));
    }
    for (const arm of r.arms) {
      const L = arm.side < 0;
      this.aim(arm.shoulder, arm.elbow, p[L ? P.shL : P.shR], p[L ? P.elL : P.elR], p[L ? P.haL : P.haR], 1, 'arm' + arm.side);
    }
    for (const leg of r.legs) {
      const L = leg.side < 0;
      this.aim(leg.hip, leg.knee, p[L ? P.hipL : P.hipR], p[L ? P.knL : P.knR], p[L ? P.anL : P.anR], -1, 'leg' + leg.side);
      // Ankle: the foot toward the toe point, in the shin's bend plane.
      leg.knee.updateMatrixWorld(true);
      const kq = leg.knee.getWorldQuaternion(new THREE.Quaternion()).invert();
      const d = V3().subVectors(p[L ? P.toL : P.toR], p[L ? P.anL : P.anR]).applyQuaternion(kq);
      const a = Math.atan2(d.z, d.y) - Math.atan2(FOOT_TOE.z, FOOT_TOE.y);
      leg.ankle.rotation.set(Math.atan2(Math.sin(a), Math.cos(a)), 0, 0);
    }
    r.root.updateMatrixWorld(true);
  }

  // Aim a limb: the upper bone from a to b, then the joint bends toward c. dir: which way the
  // lower bone folds in the upper bone's frame (+1: toward +z, as an elbow; -1: toward -z, as a knee).
  // The turn is found from last frame's (the smallest change that points the bone), so it never
  // flips; the twist about the bone that lines the bend up follows at a limited rate, and only
  // when the limb is bent enough for its bend to have a direction.
  aim(upper, joint, a, b, c, dir, key) {
    upper.parent.updateMatrixWorld(true);
    const pqi = upper.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const d1 = V3().subVectors(b, a).normalize().applyQuaternion(pqi);
    const was = V3().set(0, -1, 0).applyQuaternion(upper.quaternion);
    const q = new THREE.Quaternion().setFromUnitVectors(was, d1).multiply(upper.quaternion);
    // The lower bone, seen from the upper bone (after that turn).
    const d2 = V3().subVectors(c, b).normalize().applyQuaternion(pqi).applyQuaternion(q.clone().invert());
    const side = Math.hypot(d2.x, d2.z);
    if (side > 0.15) {
      let tw = dir > 0 ? Math.atan2(d2.x, d2.z) : Math.atan2(-d2.x, -d2.z);
      const maxStep = 7 * (this.dt ?? 1 / 30) * Math.min(1, (side - 0.15) / 0.2);
      tw = clamp(tw, -maxStep, maxStep);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(V3().set(0, 1, 0), tw));
    }
    upper.quaternion.copy(q.normalize());
    upper.updateMatrixWorld(true);
    // The lower bone: turned from straight to where it points (mostly a hinge, by the twist above).
    const l = V3().subVectors(c, b).normalize().applyQuaternion(upper.getWorldQuaternion(new THREE.Quaternion()).invert());
    joint.quaternion.setFromUnitVectors(V3().set(0, -1, 0), l);
  }

  // Back to the animator: clear the twists the animator doesn't set, and let it carry on from
  // this pose (resync).
  handBack() {
    const r = this.rig;
    for (const arm of r.arms) { const e = arm.shoulder.rotation; arm.shoulder.rotation.set(e.x, 0, e.z); }
    for (const leg of r.legs) { const e = leg.hip.rotation; leg.hip.rotation.set(e.x, 0, e.z); }
    for (const j of [...r.arms.map((x) => x.elbow), ...r.legs.map((x) => x.knee)]) j.rotation.set(j.rotation.x, 0, 0);
    const e = r.head.rotation; r.head.rotation.set(e.x, e.y, 0);
    r.root.quaternion.set(0, 0, 0, 1);
    this.active = false; this.driven = false;
  }

  // Where he ends up standing, and facing (heading: the game's angle, x along cos, -z along sin).
  standing() {
    const hp = this.toWorld(V3()), f = V3().set(0, 0, 1).applyQuaternion(this.R).setY(0).normalize();
    return { x: hp.x, z: hp.z, yaw: Math.atan2(f.x, f.z) };
  }
}
