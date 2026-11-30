import * as THREE from 'three';
import { rng, tint, clean } from './util3d.js';
import { sweep, at } from './whimsy.js';

// Storybook Who-houses, built procedurally. The look is architectural, not blobby:
//   - tall, narrow bodies with flat-ish walls whose outline flares at the base, pinches,
//     and leans as it rises (a lofted superellipse, so corners are soft but faces are flat)
//   - board siding and a stone foundation
//   - an arched roof (rounded or pointed) buried under a thick, overhanging slab of snow
//     with drips hanging off its edges
//   - tall pointed-arch windows in fat trim, with flared shutters and snowy sills
//   - stone chimneys with snow caps, garlands of coloured lights along the eaves, wreaths
//   - sometimes a taller tower joined to the side, a curving outdoor stair, or a balcony
// House-local space: ground at y = 0, the front door faces +x, the facade spans z.

const WALLS = ['#c8423a', '#6f9a4a', '#3f7f8c', '#c97a3d', '#d9a441', '#d9607a', '#3c6fa8', '#8a5a9e'];
const TRIMS = ['#f3e6cf', '#fff8ee', '#f6d9a8'];
const SHUTTERS = ['#3fa7a0', '#e08a2e', '#c8423a', '#2f5e8c', '#6f9a4a', '#f2c14e'];
const BULBS = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c'];
const pick = (r, a) => a[Math.floor(r() * a.length)];
const col = (c) => new THREE.Color(c);

// ---------- shapes ----------
// Roof arch: s in [-1, 1] across the facade -> height. Rounded, with an optional point.
function archY(s, h, point) {
  const a = Math.abs(s);
  return h * Math.pow(Math.max(0, 1 - Math.pow(a, 1.8)), 0.62) + h * point * Math.pow(Math.max(0, 1 - a * 3), 2);
}
function archPoints(A, h, point, n = 28) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const s = -1 + (2 * i) / n; pts.push(new THREE.Vector2(s * A, archY(s, h, point))); }
  return pts;
}
// A tall window or door outline: straight sides, pointed-arch top (two curves meeting).
function pointedArch(w, h, peak = 0.75) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(-w / 2, h);
  s.quadraticCurveTo(-w / 2, h + w * peak * 0.85, 0, h + w * peak);
  s.quadraticCurveTo(w / 2, h + w * peak * 0.85, w / 2, h);
  s.lineTo(w / 2, 0); s.lineTo(-w / 2, 0);
  return s;
}
function shapeGeo(shape, depth, color) {
  const g = depth ? new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 }) : new THREE.ShapeGeometry(shape, 10);
  return clean(tint(g, color));
}
// Place a flat feature (built in the xy plane, facing +z) onto a wall facing direction `face`.
function onWall(g, x, y, z, face, out = 0) {
  const o = new THREE.Object3D();
  o.position.set(x + Math.cos(face) * out, y, z - Math.sin(face) * out);
  o.rotation.y = face + Math.PI / 2;
  o.updateMatrix();
  return g.applyMatrix4(o.matrix);
}

// ---------- one volume: body + roof + snow ----------
// Builds a lofted body and its roof. Returns parts plus helpers for placing things on it.
function volume(out, r, { a, b, H, lean, twist, wall, trim, roofH, point, roofAlongZ = false }) {
  const K = Math.max(12, Math.ceil(H / 0.16)), N = 40, n = 4.5;
  const flare = 0.16 + r() * 0.12, waist = 0.04 + r() * 0.06, top = 0.88 + r() * 0.1;
  const scale = (y) => { const t = y / H; return (1 + flare * Math.exp(-y / 0.7)) * (1 - waist * Math.sin(Math.PI * t)) * (1 + (top - 1) * t); };
  const off = (y) => { const t = y / H; return [lean[0] * t * t, lean[1] * t * t]; };
  const pos = [], colors = [], idx = [];
  const wc = col(wall), board = col(wall).multiplyScalar(0.86), stone = col('#8d8f98'), mortar = col('#6c6e78');
  for (let k = 0; k <= K; k++) {
    const y = (k / K) * H, sc = scale(y), [ox, oz] = off(y), tw = twist * (y / H);
    const isStone = y < 0.85;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      let x = b * sc * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), z = a * sc * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
      [x, z] = [x * Math.cos(tw) - z * Math.sin(tw), x * Math.sin(tw) + z * Math.cos(tw)];
      pos.push(x + ox, y, z + oz);
      const cc = isStone ? ((i + k) % 3 === 0 ? mortar : stone.clone().multiplyScalar(0.9 + r() * 0.2)) : (Math.floor(k / 2) % 2 ? board : wc);
      colors.push(cc.r, cc.g, cc.b);
      if (k < K && i < N) { const q = k * (N + 1) + i; idx.push(q, q + 1, q + N + 1, q + 1, q + N + 2, q + N + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(idx); g.computeVertexNormals();
  out.body.push(clean(g));

  // Roof: gables in siding colour, then a thick bevelled snow slab over the arch.
  const sTop = scale(H), [tx, tz] = off(H);
  const A = (roofAlongZ ? b : a) * sTop + 0.35, D = (roofAlongZ ? a : b) * sTop;   // half-width across, half-depth along
  const arch = archPoints(A, roofH, point);
  const gable = new THREE.Shape(arch); gable.lineTo(-A, 0);
  const place = (geo, dx, rotY) => { geo.rotateY(rotY); return geo.translate(tx + (roofAlongZ ? 0 : dx), H - 0.02, tz + (roofAlongZ ? dx : 0)); };
  const axis = roofAlongZ ? 0 : Math.PI / 2;
  for (const sgn of [1, -1]) {
    const gg = shapeGeo(gable, 0, wall);
    gg.rotateY(sgn > 0 ? 0 : Math.PI);
    out.body.push(place(gg, sgn * D, axis));
  }
  const T = 0.55 + r() * 0.35, over = 0.55;
  const outer = archPoints(A + 0.35, roofH + T, point * 0.85);
  const slab = new THREE.Shape(outer);
  for (let i = arch.length - 1; i >= 0; i--) slab.lineTo(arch[i].x, arch[i].y - 0.05);
  const L = 2 * D + 2 * over;
  const sg = new THREE.ExtrudeGeometry(slab, { depth: L, bevelEnabled: true, bevelThickness: 0.28, bevelSize: 0.26, bevelSegments: 4, curveSegments: 12 });
  sg.translate(0, 0, -L / 2);
  out.snow.push(clean(place(sg, 0, axis)));
  // Drips hanging off the front and back edges of the slab, and along the eaves.
  for (const sgn of [1, -1]) {
    for (let k = 0; k < 7; k++) {
      const s = -0.95 + (1.9 * (k + r() * 0.6)) / 7, y = archY(s, roofH, point) - 0.1, br = 0.2 + r() * 0.18;
      const blob = new THREE.SphereGeometry(br, 8, 6); blob.scale(1, 1.5 + r(), 1);
      blob.translate(s * A, y, 0);
      out.snow.push(clean(place(blob, sgn * (D + over + 0.15), axis)));
    }
  }
  // Coloured lights along the front edge of the roof, on a green garland.
  const front = arch.map((p) => new THREE.Vector3(0, p.y - 0.18, p.x * 0.98)).filter((_, i) => i % 2 === 0);
  const garland = sweep(front, 0.09, '#2f6b33', { radial: 5, tubular: 40 });
  out.body.push(place(garland, D + over * 0.6, axis - Math.PI / 2 + (roofAlongZ ? 0 : 0)));
  for (let k = 1; k < front.length - 1; k++) {
    const b2 = new THREE.SphereGeometry(0.075, 6, 5); b2.translate(front[k].x, front[k].y - 0.12, front[k].z);
    out.glow.push(clean(place(tint(b2, BULBS[(k + Math.floor(r() * 6)) % BULBS.length]), D + over * 0.6, axis - Math.PI / 2)));
  }
  return { scale, off, a, b, H, top: H + roofH + T, A, D, tx, tz };
}

// ---------- features ----------
function windowOn(out, r, { x, y, z, face, w, h, trim, shutter, round = false }) {
  if (round) {
    const R = w / 2;
    out.glow.push(onWall(clean(tint(new THREE.CircleGeometry(R, 20), '#ffe08a')), x, y, z, face, 0.04));
    out.body.push(onWall(clean(tint(new THREE.TorusGeometry(R + 0.07, 0.11, 6, 22), trim)), x, y, z, face, 0.06));
    const bar = new THREE.BoxGeometry(R * 2, 0.06, 0.05);
    out.body.push(onWall(clean(tint(bar, trim)), x, y, z, face, 0.07));
    return;
  }
  const pane = pointedArch(w, h);
  out.glow.push(onWall(shapeGeo(pane, 0, r() < 0.2 ? '#ffb347' : '#ffe08a'), x, y - h / 2, z, face, 0.04));
  // Fat trim: an outline shape with the pane cut out.
  const frame = pointedArch(w + 0.3, h + 0.15, 0.7); frame.holes.push(pointedArch(w, h));
  const fg = shapeGeo(frame, 0.12, trim); fg.translate(0, -0.08, 0);
  out.body.push(onWall(fg, x, y - h / 2, z, face, 0.02));
  const mull = new THREE.BoxGeometry(0.06, h + w * 0.6, 0.05); mull.translate(0, h / 2 + 0.1, 0.03);
  out.body.push(onWall(clean(tint(mull, trim)), x, y - h / 2, z, face, 0.04));
  // Snow on the sill.
  const sill = new THREE.CapsuleGeometry(0.12, w + 0.1, 4, 8); sill.rotateZ(Math.PI / 2); sill.translate(0, -0.1, 0.16);
  out.snow.push(onWall(clean(sill), x, y - h / 2, z, face, 0.02));
  // Shutters flared at the bottom, swung slightly open.
  if (shutter) for (const side of [-1, 1]) {
    const sh = new THREE.Shape();
    const sw = w * 0.5, top = h + w * 0.3;
    sh.moveTo(0, 0); sh.lineTo(side * (sw + 0.12), 0); sh.lineTo(side * sw, top); sh.lineTo(0, top + 0.1 * side * 0); sh.lineTo(0, 0);
    const sg = shapeGeo(sh, 0.05, shutter);
    sg.rotateY(side * 0.35);
    sg.translate(side * (w / 2 + 0.16), 0, 0.05);
    out.body.push(onWall(sg, x, y - h / 2, z, face, 0.02));
  }
}

function wreath(out, x, y, z, face, R = 0.32) {
  out.body.push(onWall(clean(tint(new THREE.TorusGeometry(R, R * 0.32, 6, 18), '#2f6b33')), x, y, z, face, 0.12));
  const bow = new THREE.SphereGeometry(R * 0.28, 8, 6); bow.translate(0, -R, 0);
  out.body.push(onWall(clean(tint(bow, '#d62828')), x, y, z, face, 0.16));
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2, b = new THREE.SphereGeometry(0.045, 6, 4); b.translate(Math.cos(a) * R, Math.sin(a) * R, 0);
    out.glow.push(onWall(clean(tint(b, BULBS[k % BULBS.length])), x, y, z, face, 0.2));
  }
}

function door(out, r, { x, z, face, trim }) {
  const d = pointedArch(1.25, 1.9, 0.55);
  out.body.push(onWall(shapeGeo(d, 0.1, pick(r, ['#5b2c1d', '#2f5e8c', '#7a2d2a', '#3fa7a0'])), x, 0.15, z, face, 0.0));
  const frame = pointedArch(1.6, 2.0, 0.55); frame.holes.push(pointedArch(1.25, 1.9, 0.55));
  out.body.push(onWall(shapeGeo(frame, 0.14, trim), x, 0.1, z, face, 0.0));
  const knob = new THREE.SphereGeometry(0.07, 8, 6); knob.translate(0.4, 1.0, 0.14);
  out.body.push(onWall(clean(tint(knob, '#f4c542')), x, 0.15, z, face, 0.0));
  const step = new THREE.BoxGeometry(2.0, 0.22, 0.9); step.translate(0, 0.11, 0.45);
  out.body.push(onWall(clean(tint(step, '#9a9ca5')), x, 0, z, face, 0.0));
  if (r() < 0.7) wreath(out, x, 1.25, z, face, 0.28);
}

function chimney(out, r, x, yBase, z, yTop) {
  const pts = [], lean = (r() - 0.5) * 0.6;
  for (let y = yBase; y < yTop; y += 0.34) {
    const g = new THREE.CylinderGeometry(0.42 + r() * 0.06, 0.45 + r() * 0.06, 0.32, 9);
    const t = (y - yBase) / (yTop - yBase);
    g.translate(x + lean * t * t, y + 0.16, z);
    out.body.push(clean(tint(g, col('#8d8f98').multiplyScalar(0.85 + r() * 0.3).getStyle())));
    pts.push(y);
  }
  const cap = new THREE.SphereGeometry(0.62, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6); cap.scale(1, 0.9, 1);
  cap.translate(x + lean, yTop + 0.25, z);
  out.snow.push(clean(cap));
  const drip = new THREE.SphereGeometry(0.2, 6, 5); drip.scale(1, 1.8, 1); drip.translate(x + lean + 0.45, yTop + 0.05, z + 0.2);
  out.snow.push(clean(drip));
}

// A curving outdoor stair up the side to an upper door, with a railing.
function sideStair(out, r, v, trim, rise) {
  const sideZ = v.a * v.scale(rise * 0.5) + 0.35;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(v.b * 1.1 + 1.4, 0, sideZ + 0.3),
    new THREE.Vector3(v.b * 0.6, rise * 0.3, sideZ + 1.4),
    new THREE.Vector3(-v.b * 0.1, rise * 0.7, sideZ + 1.1),
    new THREE.Vector3(-v.b * 0.45, rise, sideZ + 0.5),
  ]);
  const n = Math.round(rise / 0.3), rail = [];
  for (let i = 0; i < n; i++) {
    const t = i / n, p = curve.getPoint(t), tan = curve.getTangent(t);
    const g = new THREE.BoxGeometry(0.42, 0.14, 1.15);
    g.rotateY(Math.atan2(tan.x, tan.z) + Math.PI / 2);
    g.translate(p.x, t * rise + 0.1, p.z);
    out.body.push(clean(tint(g, '#7a4b2a')));
    const sn = new THREE.CapsuleGeometry(0.07, 0.9, 3, 6); sn.rotateX(Math.PI / 2); sn.rotateY(Math.atan2(tan.x, tan.z) + Math.PI / 2);
    sn.translate(p.x, t * rise + 0.22, p.z);
    out.snow.push(clean(sn));
    rail.push(new THREE.Vector3(p.x, t * rise + 1.05, p.z + 0.55));
  }
  out.body.push(sweep(rail, 0.05, '#2d2d2d', { radial: 5, tubular: 40 }));
  // Stringers under the treads, so the stair reads as one curving piece of carpentry.
  for (const side of [-0.5, 0.5]) {
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16, p = curve.getPoint(t); pts.push(new THREE.Vector3(p.x, t * rise - 0.05, p.z + side)); }
    out.body.push(sweep(pts, 0.11, '#5b3a22', { radial: 5, tubular: 32 }));
  }
  const landing = new THREE.BoxGeometry(1.6, 0.18, 1.4); landing.translate(-v.b * 0.45, rise + 0.05, sideZ + 0.4);
  out.body.push(clean(tint(landing, '#7a4b2a')));
  const d = pointedArch(1.0, 1.7, 0.55);
  out.body.push(onWall(shapeGeo(d, 0.08, '#5b2c1d'), -v.b * 0.45, rise + 0.14, sideZ - 0.32, -Math.PI / 2, 0));
}

// ---------- the house ----------
export function whoHouse(seed, size, { shop = false } = {}) {
  const r = rng('who-' + seed);
  const out = { body: [], glow: [], snow: [] };
  const trim = pick(r, TRIMS), shutter = pick(r, SHUTTERS), wall = pick(r, WALLS);
  const a = (size / 2) * (0.48 + r() * 0.1), b = (size / 2) * (0.5 + r() * 0.12);
  const H = (shop ? 7.5 : 7) + r() * 3.5;
  const v = volume(out, r, {
    a, b, H, lean: [(r() - 0.5) * 1.2, (r() - 0.5) * 1.4], twist: (r() - 0.5) * 0.25,
    wall, trim, roofH: 2.2 + r() * 1.8, point: r() < 0.55 ? 0.35 : 0,
  });
  // Front: door (or a shop window and door), and windows on each floor.
  const fx = (y) => b * v.scale(y) + v.off(y)[0];
  const fz = (y) => v.off(y)[1];
  door(out, r, { x: fx(1), z: fz(1) + (shop ? a * 0.45 : 0), face: 0, trim });
  if (shop) {
    windowOn(out, r, { x: fx(1.6), y: 1.7, z: fz(1.6) - a * 0.35, face: 0, w: 1.6, h: 1.4, trim, shutter: null });
    const sign = new THREE.BoxGeometry(0.12, 0.7, 2.2); sign.translate(fx(3.1) + 0.25, 3.1, fz(3.1));
    out.body.push(clean(tint(sign, '#7a2d2a')));
    const plate = new THREE.PlaneGeometry(1.9, 0.5); plate.rotateY(Math.PI / 2); plate.translate(fx(3.1) + 0.32, 3.1, fz(3.1));
    out.glow.push(clean(tint(plate, pick(r, ['#ffcf6b', '#ff8fa3', '#9fe0ff']))));
    // A striped awning over the shop window.
    for (let k = 0; k < 7; k++) {
      const g = new THREE.BoxGeometry(1.1, 0.06, 0.3); g.rotateZ(-0.45); g.translate(fx(2.6) + 0.45, 2.75, fz(2.6) - a * 0.35 + (k - 3) * 0.3);
      out.body.push(clean(tint(g, k % 2 ? '#fff6ea' : pick(r, ['#c8423a', '#2f5e8c', '#3fa7a0']))));
    }
  } else {
    for (const s of [-1, 1]) if (a > 2.3) windowOn(out, r, { x: fx(1.9), y: 1.9, z: fz(1.9) + s * a * 0.62, face: 0, w: 0.6, h: 1.0, trim, shutter: r() < 0.5 ? shutter : null });
  }
  const floors = Math.floor((H - 1) / 2.7);
  for (let f = 1; f <= floors; f++) {
    const y = 1.3 + f * 2.6;
    if (y > H - 0.9) break;
    const count = a > 2.4 && r() < 0.6 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const z = count === 1 ? (r() - 0.5) * a * 0.3 : (k ? 1 : -1) * a * 0.42;
      windowOn(out, r, { x: fx(y), y, z: fz(y) + z, face: 0, w: 0.75 + r() * 0.15, h: 1.15 + r() * 0.3, trim, shutter: r() < 0.6 ? shutter : null });
    }
    // Side windows.
    for (const s of [-1, 1]) if (r() < 0.6) {
      const zz = s * a * v.scale(y) + v.off(y)[1];
      windowOn(out, r, { x: v.off(y)[0] + (r() - 0.5) * b, y, z: zz, face: s * -Math.PI / 2, w: 0.65, h: 1.0, trim, shutter: r() < 0.5 ? shutter : null });
    }
  }
  // A window in the gable under the snow.
  windowOn(out, r, { x: v.tx + v.D + 0.02, y: H + 0.9, z: v.tz, face: 0, w: 0.75, h: 0.75, trim, round: r() < 0.6 });
  if (r() < 0.5) wreath(out, v.tx + v.D + 0.05, H + 0.9, v.tz, 0, 0.42);

  chimney(out, r, v.tx - v.D * 0.35, H + 0.4, v.tz + (r() < 0.5 ? -1 : 1) * v.A * 0.4, v.top + 0.6 + r() * 1.2);

  // A taller tower joined to one side, with its own roof turned the other way.
  let cap = { lx: v.tx, lz: v.tz, base: H, top: v.top, r: v.A + 0.4 };
  if (!shop && r() < 0.45) {
    const side = r() < 0.5 ? -1 : 1, ta = a * 0.55, tb = b * 0.55, tH = H * (1.15 + r() * 0.35);
    const sub = { body: [], glow: [], snow: [] };
    const tv = volume(sub, r, { a: ta, b: tb, H: tH, lean: [(r() - 0.5) * 0.8, side * r() * 0.9], twist: (r() - 0.5) * 0.3,
      wall: pick(r, WALLS), trim, roofH: 2.4 + r() * 1.6, point: 0.4, roofAlongZ: true });
    for (let y = 3.9; y < tH - 1; y += 2.6) windowOn(sub, r, { x: tb * tv.scale(y) + tv.off(y)[0], y, z: tv.off(y)[1], face: 0, w: 0.6, h: 0.95, trim, shutter: r() < 0.5 ? shutter : null });
    const dz = side * (a * 0.95 + ta * 0.45), dx = -b * 0.25;
    for (const k of ['body', 'glow', 'snow']) for (const g of sub[k]) out[k].push(g.translate(dx, 0, dz));
  } else if (!shop && r() < 0.5) {
    sideStair(out, r, v, trim, 2.6 + r() * 0.6);
  }
  return { ...out, cap, height: v.top + 0.5 };
}
