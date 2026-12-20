// Procedural locomotion for Chuck's rig: damped springs for every pose change, a gait
// that plants each foot on the real ground (slopes, stairs, deep powder) and keeps it there
// until it swings, and two-bone IK that bends the legs to reach the planted feet.
// World coordinates here are the layout's: x east, y north, z up.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const frac = (v) => v - Math.floor(v);
const ease = (u) => u * u * (3 - 2 * u);

// A damped spring chasing a target. zeta < 1 overshoots a little, which reads as weight.
export class Spring {
  constructor(v = 0, k = 120, zeta = 0.7) { this.v = v; this.vel = 0; this.k = k; this.c = 2 * Math.sqrt(k) * zeta; }
  step(target, dt) {
    // Substep so stiff springs stay stable at low frame rates.
    const n = dt > 1 / 50 ? 2 : 1, h = dt / n;
    for (let i = 0; i < n; i++) { this.vel += (this.k * (target - this.v) - this.c * this.vel) * h; this.v += this.vel * h; }
    return this.v;
  }
  set(v) { this.v = v; this.vel = 0; }
}

// Two-bone IK for a leg whose hip joint uses Euler order 'ZXY' (abduct about z, then swing
// about x) and whose knee bends about x. t: ankle target relative to the hip joint, in the
// hip's parent space. a, b: thigh and shin lengths. Returns the three joint angles.
export function solveLeg(t, a, b) {
  const phi = Math.atan2(t.x, -t.y);
  const c = Math.cos(phi), s = Math.sin(phi);
  const y = -t.x * s + t.y * c, z = t.z;
  const D = clamp(Math.hypot(y, z), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  const knee = Math.PI - Math.acos(clamp((a * a + b * b - D * D) / (2 * a * b), -1, 1));
  const alpha = Math.acos(clamp((a * a + D * D - b * b) / (2 * a * D), -1, 1));
  return { hipX: Math.atan2(-z, -y) - alpha, hipZ: phi, knee };
}

// Tracks a point's world velocity and acceleration (three.js coords), lightly smoothed, for
// secondary motion. Ignores teleports.
export class PointTracker {
  constructor() { this.p = null; this.v = { x: 0, y: 0, z: 0 }; this.a = { x: 0, y: 0, z: 0 }; }
  update(dt, x, y, z) {
    if (!(dt > 0)) return this.a;
    if (!this.p || Math.hypot(x - this.p.x, y - this.p.y, z - this.p.z) > 3) { this.p = { x, y, z }; this.v = { x: 0, y: 0, z: 0 }; this.a = { x: 0, y: 0, z: 0 }; return this.a; }
    const k = Math.min(1, dt * 30);
    for (const [ax, cur] of [['x', x], ['y', y], ['z', z]]) {
      const v = (cur - this.p[ax]) / dt;
      const acc = clamp((v - this.v[ax]) / dt, -80, 80);
      this.a[ax] += (acc - this.a[ax]) * k;
      this.v[ax] = v;
      this.p[ax] = cur;
    }
    return this.a;
  }
}

export const ANKLE_H = 0.075;     // ankle height above the sole
const HIP_W = 0.19;               // feet sit this far either side of the body line

// The gait. Each foot is planted (fixed in the world) or swinging toward where it will land.
// Moving, a phase clock sets the rhythm: cadence and stance time follow speed, so a stance
// foot sweeps back exactly as fast as the body moves over it (no skating). At speed the
// stance gets short enough that both feet leave the ground: a loping run. Standing, feet
// stay put and shuffle a step when the body turns or drifts away from them.
export class Gait {
  constructor() {
    this.feet = [-1, 1].map((side) => ({ side, p: { x: 0, y: 0, z: 0 }, from: { x: 0, y: 0, z: 0 }, fromRel: { x: 0, y: 0 }, planted: true, s: 0, d0: 0.5, idle: false, dur: 0.2, pitch: 0, pitch0: 0, stance: 0 }));
    this.phase = 0; this.mode = 'idle'; this.cycle = 1; this.Tst = 0.5; this.ready = false;
    this.onFootDown = null;   // (x, y, z, heading, side, run)
  }

  // Where a foot rests relative to the body: beside it, plus an offset (world x, y).
  restRel(ctx, side, dx = 0, dy = 0, out = 0) { const h = ctx.heading, w = side * (HIP_W + out); return { x: -Math.sin(h) * w + dx, y: Math.cos(h) * w + dy }; }
  rest(ctx, side, fwd = 0) { const r = this.restRel(ctx, side, Math.cos(ctx.heading) * fwd, Math.sin(ctx.heading) * fwd); return { x: ctx.pos.x + r.x, y: ctx.pos.y + r.y }; }
  // How far ahead of the body (along the heading) a foot is, in metres.
  ahead(ctx, f) { return (f.p.x - ctx.pos.x) * Math.cos(ctx.heading) + (f.p.y - ctx.pos.y) * Math.sin(ctx.heading); }

  slope(ctx, x, y) {
    const c = Math.cos(ctx.heading) * 0.2, s = Math.sin(ctx.heading) * 0.2;
    return -Math.atan2(ctx.ground(x + c, y + s) - ctx.ground(x - c, y - s), 0.4);
  }

  plant(ctx, f, at, event) {
    f.p.x = at.x; f.p.y = at.y; f.p.z = ctx.ground(at.x, at.y);
    f.pitch = f.pitch0 = clamp(this.slope(ctx, at.x, at.y), -0.6, 0.6);
    f.planted = true; f.idle = false; f.s = 0;
    if (event) this.onFootDown?.(f.p.x, f.p.y, f.p.z, ctx.heading, f.side, ctx.run);
  }
  // Start (or restart) a swing from wherever the foot is now.
  lift(ctx, f, idle, dur) {
    f.planted = false; f.idle = idle; f.dur = dur; f.s = 0;
    // Nobody walks like a machine: each step lands a little wider or narrower, longer or shorter,
    // and lifts a little higher or lower than the last; and his right leg is the stronger (it steps
    // out wider, longer and higher; the left drags a bit).
    const j = () => Math.random() - 0.5, R = f.side > 0;
    f.jOut = (R ? 0.025 : 0.004) + j() * 0.06; f.jLen = (R ? 1.04 : 0.97) * (1 + j() * 0.16); f.jLift = (R ? 1.06 : 0.92) * (1 + j() * 0.2);
    f.from.x = f.p.x; f.from.y = f.p.y; f.from.z = f.p.z; f.fromRel.x = f.p.x - ctx.pos.x; f.fromRel.y = f.p.y - ctx.pos.y; f.fromBodyZ = ctx.pos.z; f.pitch0 = f.pitch;
  }

  reset(ctx) { for (const f of this.feet) this.plant(ctx, f, this.rest(ctx, f.side), false); this.mode = 'idle'; this.ready = true; }

  // Move a swinging foot at progress s (0..1). The path is relative to the body, so the foot
  // comes through under the hips however fast he goes, and lands at toRel from where the body
  // will be `remaining` seconds from now. It arcs up to clear the snow and any step.
  swing(ctx, f, toRel, remaining) {
    const u = ease(f.s), arc = Math.sin(Math.PI * Math.pow(f.s, ctx.run ? 0.7 : 1));
    f.p.x = ctx.pos.x + f.fromRel.x + (toRel.x - f.fromRel.x) * u;
    f.p.y = ctx.pos.y + f.fromRel.y + (toRel.y - f.fromRel.y) * u;
    const land = { x: ctx.pos.x + ctx.vx * remaining + toRel.x, y: ctx.pos.y + ctx.vy * remaining + toRel.y };
    const tz = ctx.ground(land.x, land.y);
    // Lift: a running stride kicks the heel up; in powder the foot is pulled up clear of the
    // snow surface (it stands at the bottom of its print, 85% of the depth below the top).
    // The take-off height moves with the body: running downhill the body drops a long way
    // during one swing, and a foot left at the old height would fold up behind him.
    const fromZ = f.from.z + Math.min(0, ctx.pos.z - (f.fromBodyZ ?? ctx.pos.z));
    const base = fromZ + (tz - fromZ) * u;
    // (In deep snow he can't high-step clear of it all: past knee-deep the legs plough through.)
    const lift = Math.max(ctx.run ? 0.3 : 0.12, Math.min(ctx.depth * 0.85 + 0.08, 0.1 + ctx.depth * 0.5) * (f.jLift ?? 1), ctx.lift ?? 0);   // (lift: high knees, sneaking)
    // Mid-swing it also clears the higher of the two footholds (a step up, a kerb).
    const clear = Math.max(fromZ, tz) + Math.min(0.06, lift);
    f.p.z = Math.max(base + lift * arc, base + (clear - base) * Math.min(1, arc * 1.6));
    // Toe-off, then toes up for the heel strike.
    f.pitch = f.pitch0 + (this.slope(ctx, land.x, land.y) - f.pitch0) * u + Math.sin(2 * Math.PI * f.s) * 0.55;
    return land;
  }

  update(dt, ctx) {
    if (!this.ready) this.reset(ctx);
    const feet = this.feet;
    if (!ctx.onGround) { this.mode = 'air'; return; }
    if (this.mode === 'air') {
      // Touchdown: both feet come down where they are, one a little ahead.
      for (const f of feet) this.plant(ctx, f, this.rest(ctx, f.side, f.side > 0 ? 0.15 : -0.1), false);
      this.mode = 'idle';
    }
    if (ctx.sliding) {
      // Skidding: feet braced and dragged along with the body, one ahead of the other.
      this.mode = 'slide';
      for (const f of feet) { const r = this.rest(ctx, f.side, f.side > 0 ? 0.42 : -0.12); f.planted = true; f.p.x = r.x; f.p.y = r.y; f.p.z = ctx.ground(r.x, r.y); f.pitch = -0.35 * (f.side > 0 ? 1 : 0); }
      return;
    }
    if (this.mode === 'slide') this.mode = 'idle';
    const v = ctx.speed, vx = ctx.vx, vy = ctx.vy;

    if (v > 0.4) {
      const S = Math.min(0.45 + 0.27 * v, ctx.run ? 3.6 : 2.6);   // metres per step
      const cycle = 2 / (v / S);                                  // seconds per two steps
      const sweep = (ctx.run ? 1.15 : 1.0) * (1 - 0.25 * clamp((ctx.depth - 0.2) / 0.2, 0, 1));
      const Tst = Math.min(0.62 * cycle, sweep / v), d = Tst / cycle;
      this.cycle = cycle; this.Tst = Tst;
      // A foot lands half a stance ahead of the hip, so the body passes over it symmetrically.
      const toRel = (f) => this.restRel(ctx, f.side, vx * Tst / 2 * (f.jLen ?? 1), vy * Tst / 2 * (f.jLen ?? 1), f.jOut ?? 0);
      if (this.mode !== 'walk') {
        // Setting off: the foot that's furthest behind swings first, while the other one is
        // mid-stance (under the body, about to be passed over).
        const back = this.ahead(ctx, feet[0]) < this.ahead(ctx, feet[1]) ? feet[0] : feet[1];
        const stand = back === feet[0] ? feet[1] : feet[0];
        this.phase = d / 2 - (stand.side > 0 ? 0.5 : 0);
        if (!stand.planted) this.plant(ctx, stand, { x: stand.p.x, y: stand.p.y }, false);
        this.lift(ctx, back, false, 0);
        back.d0 = frac(this.phase + (back.side > 0 ? 0.5 : 0));
        this.mode = 'walk';
      }
      const prev = this.phase;
      this.phase += dt / cycle;
      for (const f of feet) {
        const off = f.side > 0 ? 0.5 : 0, u = frac(this.phase + off), up = frac(prev + off);
        const wrapped = u < up;
        if (f.planted) {
          f.stance = clamp(u / d, 0, 1);
          const crossed = (up < d && u >= d) || (wrapped && u >= d);
          // Lift off on the beat, or early if the body has outrun this foot.
          const far = Math.hypot(f.p.x - ctx.pos.x, f.p.y - ctx.pos.y) > 0.85;
          if (crossed || far) { this.lift(ctx, f, false, 0); f.d0 = crossed ? d : u; }
          continue;
        }
        if (f.idle) { this.lift(ctx, f, false, 0); f.d0 = Math.min(u, 0.95); }   // a shuffle step joins the stride
        if (wrapped) { this.plant(ctx, f, { x: f.p.x, y: f.p.y }, true); continue; }
        f.d0 = Math.min(f.d0, u);
        f.s = clamp((u - f.d0) / Math.max(1e-3, 1 - f.d0), 0, 1);
        this.swing(ctx, f, toRel(f), (1 - u) * cycle);
      }
      return;
    }

    // Standing (or nearly): any foot in the air finishes its step quickly beside the body.
    if (this.mode === 'walk') {
      this.mode = 'idle';
      for (const f of feet) if (!f.planted) this.lift(ctx, f, true, 0.18);
    }
    let swinging = false;
    for (const f of feet) {
      if (f.planted) continue;
      swinging = true;
      f.s = Math.min(1, f.s + dt / f.dur);
      const land = this.swing(ctx, f, this.restRel(ctx, f.side, vx * 0.1, vy * 0.1), (1 - f.s) * f.dur);
      if (f.s >= 1) this.plant(ctx, f, land, true);
    }
    if (swinging) return;
    // Both feet down: shuffle the one that's most out of place (turning on the spot, drifting).
    let worst = null, err = 0.2;
    for (const f of feet) {
      const r = this.rest(ctx, f.side), e = Math.hypot(f.p.x - r.x, f.p.y - r.y) + Math.abs(f.p.z - ctx.ground(r.x, r.y)) * 0.5;
      if (e > err) { err = e; worst = f; }
    }
    if (worst) this.lift(ctx, worst, true, 0.2);
  }
}
