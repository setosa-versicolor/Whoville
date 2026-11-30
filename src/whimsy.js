import * as THREE from 'three';
import { rng, tint, clean } from './util3d.js';

// A kit of whimsical, Seuss-inspired house parts, built procedurally from a few ideas:
// bulging and leaning walls stacked in tiers (each floor with its own overhang), roofs that
// droop, curl or swell, bendy chimney pipes, round and arched windows with fat frames,
// outdoor spiral stairs, balconies, turrets, and curly finials. Shops add striped awnings
// and hanging signs. Everything is merged into the town's shared house meshes.
// House-local space: ground at y = 0, the front door faces +x.

const WALLS = ['#e2504f', '#f07a55', '#f4b04f', '#ec6f8e', '#8cc152', '#5fbfb2', '#f2d24b', '#b886d6', '#ff9b71'];
const ROOFS = ['#7b2d5e', '#2d6b7b', '#a3422a', '#3e5ba8', '#d98d1f', '#58306e', '#c2394e'];
const TRIMS = ['#fff3e6', '#ffe08a', '#7a2d2a', '#2d4f3a', '#3b2b5c'];
const pick = (r, a) => a[Math.floor(r() * a.length)];

// ---------- geometry helpers ----------
// Spin a profile [[radius, y], ...] around y, then make it wobble and lean like a Seuss tower.
function lathe(profile, color, { segs = 20, wobble = 0, phase = 0, lean = [0, 0], height = 1, bands = null } = {}) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y)), segs);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x), s = 1 + wobble * Math.sin(3 * a + phase + y * 0.4);
    x *= s; z *= s;
    const t = y / height;
    x += lean[0] * t * t; z += lean[1] * t * t;           // a curved lean, not a straight tilt
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  tint(g, color);
  if (bands) {   // shingle rows: alternate shades by height
    const c = g.attributes.color, a = new THREE.Color(bands[0]), b = new THREE.Color(bands[1]);
    for (let i = 0; i < p.count; i++) { const k = Math.floor(p.getY(i) / 0.32) % 2 ? a : b; c.setXYZ(i, k.r, k.g, k.b); }
  }
  return clean(g);
}

// Sweep a circle along a curve with a radius that varies along it (pipes, curly tips, rails).
function sweep(points, radius, color, { radial = 8, tubular = 24 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubular, false);
  const pos = [], idx = [];
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular, P = curve.getPointAt(t), r = typeof radius === 'function' ? radius(t) : radius;
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      pos.push(P.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * r, P.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * r, P.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * r);
      if (i < tubular && j < radial) { const k = i * (radial + 1) + j; idx.push(k, k + radial + 1, k + 1, k + 1, k + radial + 1, k + radial + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return clean(tint(g, color));
}

const at = (g, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) =>
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s)));

// A curl: a spiral that tightens, for finials and bracket scrolls.
function curlPoints(turns, r0, rise, n = 28, dir = 1) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n, a = dir * t * turns * Math.PI * 2, r = r0 * (1 - t * 0.85); pts.push(new THREE.Vector3(Math.cos(a) * r - r0, t * rise, Math.sin(a) * r)); }
  return pts;
}

// ---------- parts ----------
function windowAt(out, ctx, ang, y, rad, kind) {
  const { r, trim } = ctx;
  const nx = Math.cos(ang), nz = -Math.sin(ang);
  const o = new THREE.Object3D();
  o.position.set(nx * (rad + 0.05), y, nz * (rad + 0.05));
  o.lookAt(nx * (rad + 5), y, nz * (rad + 5));
  o.updateMatrix();
  if (kind === 'round') {
    const R = 0.45 + r() * 0.25;
    out.glow.push(clean(tint(new THREE.CircleGeometry(R, 18), r() < 0.2 ? '#ffb347' : '#ffe08a')).applyMatrix4(o.matrix));
    out.body.push(clean(tint(new THREE.TorusGeometry(R + 0.08, 0.11, 6, 20), trim)).applyMatrix4(o.matrix));
    const cross = new THREE.BoxGeometry(R * 2, 0.07, 0.06); out.body.push(clean(tint(cross, trim)).applyMatrix4(o.matrix));
  } else {
    // Tall arched window: a rectangle topped with a half circle, in a fat frame.
    const w = 0.7 + r() * 0.3, h = 1.0 + r() * 0.5;
    const pane = new THREE.PlaneGeometry(w, h); pane.translate(0, -h / 2, 0);
    const arch = new THREE.CircleGeometry(w / 2, 14, 0, Math.PI);
    const glow = r() < 0.2 ? '#ffb347' : '#ffe08a';
    out.glow.push(clean(tint(pane, glow)).applyMatrix4(o.matrix), clean(tint(arch, glow)).applyMatrix4(o.matrix));
    const frame = new THREE.TorusGeometry(w / 2 + 0.06, 0.09, 6, 14, Math.PI);
    out.body.push(clean(tint(frame, trim)).applyMatrix4(o.matrix));
    const sill = new THREE.BoxGeometry(w + 0.35, 0.14, 0.3); sill.translate(0, -h - 0.05, 0.1);
    out.body.push(clean(tint(sill, trim)).applyMatrix4(o.matrix));
    // Shutters on some.
    if (r() < 0.5) for (const s of [-1, 1]) {
      const sh = new THREE.BoxGeometry(0.32, h * 0.95, 0.06); sh.translate(s * (w / 2 + 0.28), -h / 2, 0.02);
      out.body.push(clean(tint(sh, ctx.roofColor)).applyMatrix4(o.matrix));
    }
  }
}

function doorAt(out, ctx, rad) {
  const { trim } = ctx;
  const door = new THREE.BoxGeometry(0.3, 1.9, 1.3); door.translate(rad - 0.05, 0.95, 0);
  out.body.push(clean(tint(door, '#5b2c1d')));
  const top = new THREE.CylinderGeometry(0.65, 0.65, 0.3, 14, 1, false, 0, Math.PI); top.rotateZ(Math.PI / 2); top.translate(rad - 0.05, 1.9, 0);
  out.body.push(clean(tint(top, '#5b2c1d')));
  const frame = new THREE.TorusGeometry(0.75, 0.12, 6, 16, Math.PI); frame.rotateY(Math.PI / 2); frame.translate(rad + 0.05, 1.9, 0);
  out.body.push(clean(tint(frame, trim)));
  const knob = new THREE.SphereGeometry(0.08, 8, 6); knob.translate(rad + 0.15, 1.0, 0.35);
  out.body.push(clean(tint(knob, '#f4c542')));
  // A round doorstep.
  const step = new THREE.CylinderGeometry(1.0, 1.1, 0.25, 16, 1, false, -Math.PI / 2, Math.PI); step.translate(rad, 0.12, 0);
  out.body.push(clean(tint(step, '#cfc6c6')));
}

// Roof shapes. Each returns the snow cap info for wind plumes.
function roof(out, ctx, kind, cx, y0, cz, R, lean) {
  const { r, roofColor } = ctx;
  const bands = [roofColor, new THREE.Color(roofColor).multiplyScalar(0.82).getStyle()];
  if (kind === 'mushroom' || kind === 'floppy') {
    // A fat cap with a drooping brim that curls up at the lip.
    const brim = R * (1.3 + r() * 0.15), h = 1.8 + r() * 1.2;
    const prof = [[0, h], [R * 0.6, h * 0.92], [brim * 0.85, h * 0.45], [brim, h * 0.05], [brim * 1.02, -0.35], [brim * 0.96, -0.2], [R * 0.9, 0]];
    const g = lathe(prof, roofColor, { segs: 26, bands });
    if (kind === 'floppy') {
      // One side of the brim sags down; the tip pulls up into a curl.
      const p = g.attributes.position, sag = r() * Math.PI * 2;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z) / brim;
        p.setY(i, p.getY(i) - Math.max(0, Math.cos(Math.atan2(z, x) - sag)) * d * d * 1.1);
      }
      g.computeVertexNormals();
      out.body.push(at(sweep(curlPoints(1.2, 0.5, 1.6, 24, r() < 0.5 ? 1 : -1), (t) => 0.32 * (1 - t) + 0.04, roofColor), cx + lean[0], y0 + h - 0.1, cz + lean[1]));
    }
    out.body.push(at(g, cx + lean[0], y0, cz + lean[1]));
    // Snow: a thick pillow over the top, with drips over the brim.
    const snow = lathe([[0, h + 0.45], [R * 0.7, h * 0.95 + 0.3], [brim * 0.82, h * 0.5 + 0.15], [brim * 0.9, h * 0.32]], '#ffffff', { segs: 26 });
    out.snow.push(at(snow, cx + lean[0], y0, cz + lean[1]));
    for (let k = 0; k < 6; k++) {
      const a = r() * Math.PI * 2, b = new THREE.SphereGeometry(0.22 + r() * 0.12, 8, 6); b.scale(1, 1.7, 1);
      out.snow.push(clean(at(b, cx + lean[0] + Math.cos(a) * brim * 0.97, y0 + h * 0.1 - 0.3, cz + lean[1] + Math.sin(a) * brim * 0.97)));
    }
    return { lx: cx + lean[0], lz: cz + lean[1], base: y0, top: y0 + h + 0.45, r: brim };
  }
  if (kind === 'curl') {
    // A tall cone whose tip bends over and curls.
    const H = 4.5 + r() * 3, dir = r() * Math.PI * 2, bend = 1.0 + r() * 1.2;
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, b = Math.pow(t, 2.2) * bend;
      pts.push(new THREE.Vector3(Math.cos(dir) * b, t * H, Math.sin(dir) * b));
    }
    const tip = pts.at(-1).clone();
    for (let i = 1; i <= 8; i++) {
      const a = (i / 8) * Math.PI * 1.4;
      pts.push(tip.clone().add(new THREE.Vector3(Math.cos(dir) * Math.sin(a) * 0.7, Math.cos(a) * 0.7 - 0.7 + 0.7 * (1 - i / 8), Math.sin(dir) * Math.sin(a) * 0.7)));
    }
    const g = sweep(pts, (t) => (R * 1.12) * Math.pow(1 - t, 1.5) + 0.04, roofColor, { radial: 18, tubular: 40 });
    const c = g.attributes.color, p = g.attributes.position, a2 = new THREE.Color(bands[1]);
    for (let i = 0; i < p.count; i++) if (Math.floor(p.getY(i) / 0.45) % 2) c.setXYZ(i, a2.r, a2.g, a2.b);
    out.body.push(at(g, cx + lean[0], y0 - 0.2, cz + lean[1]));
    // Snow can only cling to the bottom of something this steep: a collar and drips.
    out.snow.push(clean(at(new THREE.TorusGeometry(R * 1.12, 0.32, 8, 24), cx + lean[0], y0 + 0.25, cz + lean[1], Math.PI / 2)));
    const ball = new THREE.SphereGeometry(0.22, 10, 8);
    out.body.push(clean(at(tint(ball, ctx.trim), cx + lean[0] + tip.x + Math.cos(dir) * 0.5, y0 + tip.y - 0.9, cz + lean[1] + tip.z + Math.sin(dir) * 0.5)));
    return { lx: cx + lean[0], lz: cz + lean[1], base: y0, top: y0 + 1.0, r: R * 1.3 };
  }
  // Onion dome with a spire and a ball.
  const h = 2.6 + r() * 1.4;
  const prof = [[R * 1.05, 0], [R * 1.35, h * 0.25], [R * 1.2, h * 0.55], [R * 0.5, h * 0.85], [0.12, h * 1.05], [0.05, h * 1.4]];
  out.body.push(at(lathe(prof, roofColor, { segs: 22, bands }), cx + lean[0], y0, cz + lean[1]));
  out.body.push(at(clean(tint(new THREE.SphereGeometry(0.2, 10, 8), '#f4c542')), cx + lean[0], y0 + h * 1.42, cz + lean[1]));
  out.snow.push(at(lathe([[R * 1.1, h * 0.38], [R * 1.25, h * 0.32], [R * 1.42, h * 0.22], [R * 1.4, h * 0.18]], '#ffffff', { segs: 22 }), cx + lean[0], y0, cz + lean[1]));
  return { lx: cx + lean[0], lz: cz + lean[1], base: y0, top: y0 + h * 0.4, r: R * 1.4 };
}

// A bendy chimney pipe with a flared top and a little snow hat.
function chimney(out, x, y, z, color, r) {
  const dx = (r() - 0.5) * 1.6, dz = (r() - 0.5) * 1.6, H = 2 + r() * 2;
  const pts = [new THREE.Vector3(x, y, z), new THREE.Vector3(x + dx * 0.2, y + H * 0.4, z + dz * 0.2), new THREE.Vector3(x - dx * 0.4, y + H * 0.75, z - dz * 0.3), new THREE.Vector3(x + dx * 0.3, y + H, z + dz * 0.3)];
  out.body.push(sweep(pts, 0.28, color, { radial: 8, tubular: 16 }));
  out.body.push(at(lathe([[0.3, 0], [0.45, 0.25], [0.48, 0.4], [0.3, 0.4]], '#3b2b2b'), pts[3].x, pts[3].y - 0.05, pts[3].z));
  const hat = new THREE.SphereGeometry(0.45, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55); hat.scale(1, 0.7, 1);
  out.snow.push(clean(at(hat, pts[3].x, pts[3].y + 0.35, pts[3].z)));
}

// Outdoor spiral stair winding around the house to the upper floor.
function spiralStair(out, ctx, rad, topY, startAng) {
  const n = Math.max(10, Math.round(topY / 0.38)), turn = Math.PI * 1.1;
  const rail = [];
  for (let i = 0; i < n; i++) {
    const t = i / n, a = startAng + t * turn, y = t * topY;
    const step = new THREE.BoxGeometry(1.1, 0.16, 0.55);
    out.body.push(clean(at(tint(step, ctx.trim), Math.cos(a) * (rad + 0.6), y + 0.3, -Math.sin(a) * (rad + 0.6), 0, a, 0)));
    rail.push(new THREE.Vector3(Math.cos(a) * (rad + 1.1), y + 1.2, -Math.sin(a) * (rad + 1.1)));
  }
  out.body.push(sweep(rail, 0.06, ctx.roofColor, { radial: 5, tubular: 40 }));
}

function balcony(out, ctx, rad, y) {
  out.body.push(clean(at(tint(new THREE.CylinderGeometry(rad + 0.9, rad + 0.8, 0.22, 24), ctx.trim), 0, y, 0)));
  out.body.push(clean(at(tint(new THREE.TorusGeometry(rad + 0.85, 0.06, 5, 32), ctx.roofColor), 0, y + 0.9, 0, Math.PI / 2)));
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    out.body.push(clean(at(tint(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 5), ctx.roofColor), Math.cos(a) * (rad + 0.85), y + 0.45, Math.sin(a) * (rad + 0.85))));
  }
  out.snow.push(clean(at(new THREE.TorusGeometry(rad + 0.6, 0.18, 6, 28), 0, y + 0.15, 0, Math.PI / 2)));
}

// Shop extras: a striped awning over the door and a sign on a curly bracket.
function shopFront(out, ctx, rad, r) {
  const stripes = [pick(r, ['#e2504f', '#3e5ba8', '#2d6b7b', '#7b2d5e']), '#fff6ea'];
  const n = 8;
  for (let k = 0; k < n; k++) {
    const g = new THREE.CylinderGeometry(1.2, 1.2, 0.36, 10, 1, true, 0, Math.PI);
    g.rotateZ(Math.PI / 2); g.rotateX(-0.35);
    out.body.push(clean(at(tint(g, stripes[k % 2]), rad + 0.9, 3.0, (k - (n - 1) / 2) * 0.36, 0, 0, 0)));
  }
  const scallop = new THREE.TorusGeometry(1.45, 0.08, 5, 18, Math.PI);
  out.body.push(clean(at(tint(scallop, stripes[0]), rad + 1.9, 2.55, 0, 0, Math.PI / 2, 0)));
  // Curly bracket and sign.
  out.body.push(at(sweep(curlPoints(1.1, 0.35, 0.0, 20).map((p) => new THREE.Vector3(p.x + 1.1, p.z + 0.2, 0)), 0.05, '#2d2d2d'), rad, 4.4, 1.8, 0, 0, 0));
  const bar = new THREE.CylinderGeometry(0.05, 0.05, 1.4, 6); bar.rotateZ(Math.PI / 2);
  out.body.push(clean(at(tint(bar, '#2d2d2d'), rad + 0.7, 4.6, 1.8)));
  const sign = new THREE.BoxGeometry(0.1, 0.8, 1.1);
  out.body.push(clean(at(tint(sign, ctx.trim), rad + 1.15, 3.95, 1.8)));
  out.glow.push(clean(at(tint(new THREE.PlaneGeometry(0.8, 0.5), pick(r, ['#ffcf6b', '#ff8fa3', '#9fe0ff'])), rad + 1.21, 3.95, 1.8, 0, Math.PI / 2, 0)));
  out.glow.push(clean(at(tint(new THREE.PlaneGeometry(0.8, 0.5), pick(r, ['#ffcf6b', '#ff8fa3', '#9fe0ff'])), rad + 1.09, 3.95, 1.8, 0, -Math.PI / 2, 0)));
}

// ---------- a whole house ----------
export function whimsyHouse(seed, size, { shop = false } = {}) {
  const r = rng('whimsy-' + seed);
  const out = { body: [], glow: [], snow: [] };
  const ctx = { r, trim: pick(r, TRIMS), roofColor: pick(r, ROOFS) };
  const wall = pick(r, WALLS);
  const R0 = (size / 2) * (0.42 + r() * 0.1);                 // narrow and tall, like towers
  const tiers = shop ? 2 : r() < 0.15 ? 1 : r() < 0.55 ? 2 : 3;  // mostly 2-3 floors, each its own bulge
  let y = 0, R = R0, cx = 0, cz = 0, lastLean = [0, 0];
  const tierTops = [];
  for (let t = 0; t < tiers; t++) {
    const H = (t === 0 ? 5.4 : 4.2) + r() * 1.8;
    const lean = [(r() - 0.5) * 1.1, (r() - 0.5) * 1.1];
    const bulge = 1 + 0.08 + r() * 0.12, top = 0.82 + r() * 0.12;
    const color = t > 0 && r() < 0.45 ? pick(r, WALLS) : wall;
    const g = lathe([[R * 0.95, 0], [R * bulge, H * 0.45], [R * (bulge - 0.04), H * 0.7], [R * top, H]], color,
      { segs: 22, wobble: 0.035, phase: r() * 6, lean, height: H });
    out.body.push(at(g, cx, y, cz));
    // Windows around the front half; the ground floor gets the door.
    const wins = t === 0 ? 3 : 2 + Math.floor(r() * 2);
    for (let k = 0; k < wins; k++) {
      const ang = (k - (wins - 1) / 2) * (t === 0 ? 1.3 : 0.9) + (t === 0 ? 0 : (r() - 0.5) * 0.4);
      if (t === 0 && Math.abs(ang) < 0.5) continue;
      const wy = y + H * 0.55, rad = R * (bulge - 0.02);
      const sub = []; windowAt({ glow: out.glow, body: sub }, ctx, ang, H * 0.55 + (r() < 0.5 ? 0.6 : 0), rad, r() < 0.45 ? 'round' : 'arch');
      for (const s of sub) out.body.push(at(s, cx + lean[0] * 0.3, y, cz + lean[1] * 0.3));
      if (wins > 2 && k === wins - 1 && t === 0) break;
    }
    if (t === 0) { const d = []; doorAt({ body: d }, ctx, R * 0.97); for (const s of d) out.body.push(at(s, cx, y, cz)); }
    y += H; cx += lean[0]; cz += lean[1]; lastLean = lean;
    tierTops.push({ y, R: R * top, cx, cz });
    // Each floor gets its own little overhang ("skirt") with snow on it.
    if (t < tiers - 1) {
      const skirt = lathe([[R * top * 0.95, 0.35], [R * top * 1.35, -0.25], [R * top * 1.38, -0.45], [R * top * 0.95, -0.2]], ctx.roofColor, { segs: 22 });
      out.body.push(at(skirt, cx, y, cz));
      out.snow.push(clean(at(new THREE.TorusGeometry(R * top * 1.15, 0.22, 6, 24), cx, y + 0.08, cz, Math.PI / 2)));
      R = R * top * (0.9 + r() * 0.1);
    }
  }
  const last = tierTops.at(-1);
  const kind = pick(r, shop ? ['mushroom', 'onion', 'floppy'] : ['mushroom', 'curl', 'onion', 'floppy', 'curl']);
  const cap = roof(out, ctx, kind, last.cx, last.y - 0.1, last.cz, last.R, [0, 0]);
  chimney(out, last.cx - last.R * 0.5, last.y + 0.8, last.cz + (r() - 0.5) * last.R, ctx.roofColor, r);

  // Extras, chosen at random.
  const extras = r();
  if (!shop && tiers >= 2 && extras < 0.4) spiralStair(out, ctx, R0 * 1.02, tierTops[0].y, Math.PI * 0.6 + r());
  else if (tiers >= 2 && extras < 0.75) balcony(out, ctx, tierTops[0].R, tierTops[0].y + 0.05);
  if (!shop && r() < 0.35) {
    // A skinny turret leaning off one side with its own little roof.
    const a = Math.PI * (0.5 + r()), tr = 0.9 + r() * 0.3, th = y * (0.7 + r() * 0.35);
    const tx = Math.cos(a) * R0 * 0.95, tz = -Math.sin(a) * R0 * 0.95;
    out.body.push(at(lathe([[tr, 0], [tr * 1.1, th * 0.5], [tr * 0.9, th]], pick(r, WALLS), { segs: 14, wobble: 0.04, lean: [(r() - 0.5) * 0.6, (r() - 0.5) * 0.6], height: th }), tx, 0, tz));
    const sub = { body: [], glow: [], snow: [] };
    roof(sub, { ...ctx, roofColor: pick(r, ROOFS) }, r() < 0.5 ? 'curl' : 'onion', 0, th - 0.1, 0, tr * 0.95, [0, 0]);
    for (const k of ['body', 'glow', 'snow']) for (const s of sub[k]) out[k].push(at(s, tx, 0, tz));
  }
  if (r() < 0.5) {
    // A curly finial or a pennant on top.
    const topY = cap.top + 0.2;
    if (r() < 0.5) out.body.push(at(sweep(curlPoints(1.6, 0.35, 1.4, 24), (t) => 0.07 * (1 - t) + 0.02, '#f4c542'), cap.lx, topY, cap.lz));
    else {
      out.body.push(clean(at(tint(new THREE.CylinderGeometry(0.04, 0.04, 1.8, 5), '#2d2d2d'), cap.lx, topY + 0.9, cap.lz)));
      const flag = new THREE.PlaneGeometry(0.9, 0.5); flag.translate(0.45, 0, 0);
      out.body.push(clean(at(tint(flag, pick(r, WALLS)), cap.lx, topY + 1.5, cap.lz)));
    }
  }
  if (shop) shopFront(out, ctx, R0 * 1.02, r);
  return { body: out.body, glow: out.glow, snow: out.snow, cap, height: cap.top + 1 };
}

// A curly lamp post: a stem that bends over into a scroll, with a lantern hanging from it.
export function curlyLamp() {
  const out = [];
  const stem = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.1, 2, 0), new THREE.Vector3(-0.1, 3.6, 0), new THREE.Vector3(0.4, 4.6, 0), new THREE.Vector3(1.2, 4.8, 0), new THREE.Vector3(1.5, 4.4, 0)];
  out.push(sweep(stem, (t) => 0.12 * (1 - t * 0.6), '#2d3a2e', { radial: 6, tubular: 30 }));
  out.push(at(sweep(curlPoints(1.2, 0.25, 0, 18).map((p) => new THREE.Vector3(p.x, p.z, 0)), 0.04, '#2d3a2e'), 1.5, 4.4, 0));
  const glow = new THREE.SphereGeometry(0.28, 10, 8); glow.scale(1, 1.3, 1);
  return { body: out, glow: [clean(at(tint(glow, '#fff1b8'), 1.5, 3.9, 0))] };
}

// A spiral-clipped topiary in a pot.
export function topiary(r) {
  const out = [];
  out.push(lathe([[0.45, 0], [0.6, 0.6], [0.55, 0.7], [0.4, 0.7]], pick(r, ['#c2394e', '#3e5ba8', '#d98d1f'])));
  const pts = [];
  for (let i = 0; i <= 40; i++) { const t = i / 40, a = t * Math.PI * 7; pts.push(new THREE.Vector3(Math.cos(a) * 0.5 * (1 - t), 0.8 + t * 2.4, Math.sin(a) * 0.5 * (1 - t))); }
  out.push(sweep(pts, (t) => 0.32 * (1 - t) + 0.08, '#2f7d46', { radial: 8, tubular: 80 }));
  return out;
}
