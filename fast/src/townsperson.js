// The townsfolk of Hooville. Every townsperson is a BODY dressed from a WARDROBE.
//
// BODY  a few numbers describe a townsperson: height (1 = about 1.3 m), girth (1 = average), shape
//       (pear, barrel, round, slim), head (size). From them come its MEASUREMENTS: leg and arm
//       bone lengths, torso height, shoulder width, limb thickness, the head's size and place,
//       and the body's outline: its radius at any height up the torso (rAt). The rig (hips,
//       torso, neck, head, shoulders, elbows, hands, hips, knees, ankles) is laid out from them,
//       and the animation reads them too (stride and walking speed, how far the hips drop as
//       the knees bend).
//
// WARDROBE  garments are recipes, never fixed meshes: each is built from the wearer's
//       measurements, so any garment fits any townsperson. A sweater is the body's own outline offset
//       outward; a coat adds a skirt flaring from the hips; sleeves and trouser legs wrap the
//       arm and leg bones, whatever their length and thickness; hats are sized to the head.
//       Garments sit in SLOTS (top, legs, feet, hands, neck, hair, headwear, face, extras) and
//       take colours, so a character is a body plus picks:
//         { body: { height: 1.16, girth: 1.32, shape: 'barrel' },
//           outfit: { top: ['greatcoat', { color: '#1f2f5c' }], legs: 'trousers', ... },
//           persona: 'officer' }   (persona: posture, and the actions that suit them)
//       Mixing and matching is choosing different picks; a new look needs a new recipe, not a
//       new model for every size.
//
// Movement: every joint chases its target on a damped spring, so actions blend and settle with
// weight. Hair, scarf tails, pompoms and the helmet's knob follow through on springs.
// Coordinates: three.js, y up, the townsperson faces +z, feet at y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => u * u * (3 - 2 * u);
class Spring {
  constructor(v = 0, k = 90, zeta = 0.55) { this.v = v; this.vel = 0; this.k = k; this.c = 2 * Math.sqrt(k) * zeta; }
  step(target, dt) { const n = dt > 1 / 60 ? 3 : 1, h = dt / n; for (let i = 0; i < n; i++) { this.vel += (this.k * (target - this.v) - this.c * this.vel) * h; this.v += this.vel * h; } return this.v; }
}

// ---------- textures (cached by recipe) ----------
const TEX = new Map(), MATS = new Map();
function canvasTex(key, w, h, draw, repeat = [1, 1]) {
  if (TEX.has(key)) return TEX.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 4;
  TEX.set(key, t); return t;
}
const shade = (hex, k) => '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();
const lighten = (hex, k) => '#' + new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), k).getHexString();
function knitTex(base) {
  const dark = shade(base, 0.7), light = lighten(base, 0.3);
  return canvasTex('knit' + base, 256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const sw = 16, sh = 12;
    for (let y = 0; y < h; y += sh) for (let x = 0; x < w; x += sw) {
      const cable = Math.abs(((x / sw) % 8) - 3.5) < 1;
      g.strokeStyle = cable ? light : dark; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + 2, y + 1); g.lineTo(x + sw / 2, y + sh - 1); g.lineTo(x + sw - 2, y + 1); g.stroke();
    }
    g.strokeStyle = light; g.lineWidth = 5; g.globalAlpha = 0.55;
    for (let cx = 3.5 * sw + sw / 2; cx < w; cx += 8 * sw) for (let y = 0; y < h; y += 48) { g.beginPath(); g.moveTo(cx - 8, y); g.bezierCurveTo(cx + 12, y + 16, cx - 12, y + 32, cx + 8, y + 48); g.stroke(); }
  }, [3, 2]);
}
// Wool cloth (coats, trousers): a fine twill weave.
function clothTex(base) {
  return canvasTex('cloth' + base, 128, 128, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let k = -h; k < w; k += 4) { g.strokeStyle = k % 8 ? shade(base, 0.85) : lighten(base, 0.08); g.lineWidth = 1.5; g.beginPath(); g.moveTo(k, 0); g.lineTo(k + h, h); g.stroke(); }
  }, [9, 9]);
}
const stripeTex = (a, b, n) => canvasTex(`stripe${a}${b}${n}`, 16, 128, (g, w, h) => { for (let k = 0; k < n; k++) { g.fillStyle = k % 2 ? a : b; g.fillRect(0, (k * h) / n, w, h / n + 1); } });
const fuzzTex = (base) => canvasTex('fuzz' + base, 128, 128, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.12)'; g.lineWidth = 1; const x = Math.random() * w, y = Math.random() * h, a = Math.random() * 6.28; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5); g.stroke(); }
});
// Trouser leg: twill with a stripe down the outside seam.
const seamTex = (base, stripe) => canvasTex(`seam${base}${stripe}`, 128, 64, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let k = -h; k < w; k += 4) { g.strokeStyle = shade(base, 0.85); g.beginPath(); g.moveTo(k, 0); g.lineTo(k + h, h); g.stroke(); }
  g.fillStyle = stripe; g.fillRect(w * 0.72, 0, w * 0.06, h);
});

// A tube of varying radius along a curve (hair, toe curls, moustaches, chains).
function taperTube(points, r0, r1, radial = 10) {
  const curve = new THREE.CatmullRomCurve3(points), n = points.length * 6;
  const frames = curve.computeFrenetFrames(n, false), pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = curve.getPointAt(t), N = frames.normals[i], B = frames.binormals[i], r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) { const a = (j / radial) * Math.PI * 2; pos.push(p.x + r * (Math.cos(a) * N.x + Math.sin(a) * B.x), p.y + r * (Math.cos(a) * N.y + Math.sin(a) * B.y), p.z + r * (Math.cos(a) * N.z + Math.sin(a) * B.z)); }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j; idx.push(a, a + radial + 1, a + 1, a + 1, a + radial + 1, a + radial + 2); }
  const uv = []; for (let i = 0; i <= n; i++) for (let j = 0; j <= radial; j++) uv.push(j / radial, i / n);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// A limb sleeve from y = 0 down to y = -len, radius r0 to r1 (open-ended, gently bulging).
function sleeve(len, r0, r1, seg = 14) {
  const pts = []; for (let i = 0; i <= 8; i++) { const u = i / 8; pts.push(new THREE.Vector2(r0 + (r1 - r0) * u + Math.sin(u * Math.PI) * 0.006, -u * len)); }
  return new THREE.LatheGeometry(pts, seg);
}

// ---------- BODY: shapes and measurements ----------
// Outline shapes: [radius (x R), height (x torso)] from the hem (just below the hips) to the neck.
const SHAPES = {
  pear: [[0, -0.11], [0.68, -0.09], [0.98, 0.07], [1.06, 0.26], [1.0, 0.48], [0.84, 0.69], [0.62, 0.85], [0.36, 0.96], [0, 1]],
  barrel: [[0, -0.1], [0.78, -0.08], [0.97, 0.08], [1.05, 0.3], [1.06, 0.55], [0.98, 0.76], [0.74, 0.91], [0.4, 0.99], [0, 1]],
  round: [[0, -0.08], [0.6, -0.06], [0.92, 0.1], [1.06, 0.36], [1.02, 0.6], [0.82, 0.82], [0.5, 0.95], [0, 1]],
  slim: [[0, -0.1], [0.72, -0.08], [0.9, 0.1], [0.92, 0.35], [0.9, 0.6], [0.82, 0.8], [0.55, 0.94], [0, 1]],
};
export const BODY_SHAPES = Object.keys(SHAPES);
export function measure({ height = 1, girth = 1, shape = 'pear', head = 1 } = {}) {
  const h = height, g = girth;
  const m = {
    thigh: 0.21 * h, shin: 0.19 * h, foot: 0.06, R: 0.25 * g, T: 0.54 * (0.6 + 0.4 * h) * (0.9 + 0.1 * g),
    upperArm: 0.22 * (0.55 + 0.45 * h), foreArm: 0.21 * (0.55 + 0.45 * h), armR: 0.05 * Math.sqrt(g), legR: 0.045 * (0.6 + 0.4 * g),
    headR: 0.21 * head * (0.9 + 0.1 * h), neck: (0.08 * h) / Math.sqrt(g), hipW: 0.11 * (0.7 + 0.3 * g),
  };
  m.hipsY = m.thigh + m.shin + m.foot;
  m.prof = SHAPES[shape] ?? SHAPES.pear;
  // The body's radius at height y (torso space: 0 at the hips).
  m.rAt = (y) => {
    const v = y / m.T, P = m.prof;
    if (v <= P[0][1]) return 0;
    for (let k = 1; k < P.length; k++) if (v <= P[k][1]) { const [r0, v0] = P[k - 1], [r1, v1] = P[k]; return (r0 + ((r1 - r0) * (v - v0)) / (v1 - v0)) * m.R; }
    return 0;
  };
  m.hem = m.prof[0][1] * m.T;
  m.shoulderY = 0.78 * m.T; m.shoulderX = m.rAt(m.shoulderY) * 0.86 + m.armR * 0.6;
  return m;
}

// ---------- WARDROBE: garment recipes, by slot ----------
// Each: (c, opts) => adds meshes. c: { m (measurements), rig (groups), person, mat(opts),
// mesh(geo, mat, parent), and helpers: outline, frontButtons, sleeves, legSleeves, boots, hands,
// hairCap, spiral }.
export const WARDROBE = {
  top: {
    sweater(c, { color = '#c8423a', buttons = '#f2c14e' } = {}) {
      const { m, rig } = c;
      rig.belly = c.outline(0.006, c.mat({ map: knitTex(color), roughness: 0.95 }));
      const cuff = c.mat({ map: stripeTex(shade(color, 0.7), color, 8), roughness: 0.95 });
      const hem = c.mesh(new THREE.TorusGeometry(m.rAt(m.hem * 0.4 + 0.01) * 0.96 + 0.01, 0.035, 8, 32), cuff, rig.torso); hem.rotation.x = Math.PI / 2; hem.position.y = m.hem * 0.4;
      c.frontButtons([0.58, 0.38, 0.18], buttons, 0.03);
      c.sleeves(c.mat({ map: knitTex(color), roughness: 0.95 }), cuff);
    },
    // A constable's greatcoat: double-breasted, two rows of brass buttons, a belt and buckle, a
    // high collar, fringed epaulettes, and a skirt flaring from the hips toward the knee.
    greatcoat(c, { color = '#1f2f5c', trim = '#d8b04a', civil = false } = {}) {
      const { m, rig } = c, cloth = c.mat({ map: clothTex(color), roughness: 0.9 }), cloth2 = c.mat({ map: clothTex(color), roughness: 0.9, side: THREE.DoubleSide });
      rig.belly = c.outline(0.012, cloth);
      // The skirt hangs from the hips (not the legs), wide enough for a stride.
      const sk = [], top = m.rAt(0.02) + 0.012, bot = Math.max(top * 1.18, m.hipW + m.legR * 2.6);
      for (let i = 0; i <= 8; i++) { const u = i / 8; sk.push(new THREE.Vector2(top + (bot - top) * u * u * 0.9 + u * 0.02, 0.02 - u * (m.thigh * 0.78))); }
      rig.skirt = c.mesh(new THREE.LatheGeometry(sk, 32), cloth2, rig.hips);
      const wy = m.T * 0.16, belt = c.mesh(new THREE.TorusGeometry(m.rAt(wy) + 0.014, 0.022, 6, 36), c.mat({ color: '#1a120c', roughness: 0.4 }), rig.torso); belt.rotation.x = Math.PI / 2; belt.position.y = wy; belt.scale.set(1, 1, 0.55);
      const buckle = c.mesh(new THREE.BoxGeometry(0.07, 0.055, 0.012), c.mat({ color: trim, metalness: 0.7, roughness: 0.3 }), rig.torso); buckle.position.set(0, wy, m.rAt(wy) + 0.038);
      // A constable's: double-breasted. A townsperson's: one row of big buttons.
      if (civil) c.frontButtons([0.7, 0.5, 0.3], trim, 0.028); else for (const sx of [-1, 1]) c.frontButtons([0.72, 0.56, 0.4, 0.28], trim, 0.022, sx * 0.065, true);
      const col = c.mesh(new THREE.CylinderGeometry(0.095, Math.max(0.1, m.rAt(m.T * 0.93) + 0.012), 0.11, 24, 1, true), cloth2, rig.torso); col.position.y = m.T * 0.93 + 0.055;
      const gold = c.mat({ color: trim, metalness: 0.5, roughness: 0.4 });
      for (const s of civil ? [] : [-1, 1]) {
        const ep = c.mesh(new THREE.BoxGeometry(0.11, 0.022, 0.08), gold, rig.torso); ep.position.set(s * m.shoulderX * 0.82, m.shoulderY + m.armR * 1.25, 0); ep.rotation.z = -s * 0.25;
        for (let k = 0; k < 5; k++) c.mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.04, 4), gold, ep).position.set(s * 0.055, -0.02, -0.03 + k * 0.015);
      }
      c.sleeves(cloth, civil ? c.mat({ map: fuzzTex('#f4efe4'), roughness: 1 }) : c.mat({ map: stripeTex(trim, color, 6), roughness: 0.6 }));
    },
  },
  legs: {
    stockings(c, { a = '#ffffff', b = '#3c6fa8' } = {}) { c.legSleeves(c.mat({ map: stripeTex(a, b, 10) }), 1); },
    trousers(c, { color = '#1f2f5c', stripe = '#d8b04a' } = {}) { c.legSleeves(c.mat({ map: seamTex(color, stripe), roughness: 0.9 }), 1.35); },
  },
  feet: {
    curly(c, { color = '#5b3d27' } = {}) { c.boots(color, true); },
    shiny(c, { color = '#121214' } = {}) { c.boots(color, false, 0.15); },
  },
  hands: {
    mittens(c, { color = '#2f6b33' } = {}) { c.hands('mitten', color); },
    gloves(c, { color = '#f4f2ea' } = {}) { c.hands('glove', color); },
  },
  neck: {
    scarf(c, { a = '#f2c14e', b = '#3fa7a0' } = {}) {
      const { rig, m } = c, mat = c.mat({ map: stripeTex(a, b, 12), side: THREE.DoubleSide, roughness: 0.95 });
      const wrap = c.mesh(new THREE.TorusGeometry(0.095 * (0.8 + 0.2 * m.R / 0.25), 0.045, 10, 24), mat, rig.neck); wrap.rotation.x = Math.PI / 2; wrap.position.y = 0.02; wrap.scale.set(1, 1, 1.25);
      c.mesh(new THREE.SphereGeometry(0.05, 12, 10), mat, rig.neck).position.set(0.05, 0, 0.1);
      c.person.tails = [0, 1].map((k) => {
        const segs = [], base = new THREE.Group(); base.position.set(0.05 + k * 0.03, -0.01, 0.12); rig.neck.add(base);
        let parent = base;
        for (let i = 0; i < 5; i++) {
          const piece = new THREE.Group(); piece.position.y = i ? -0.075 : 0; parent.add(piece);
          c.mesh(new THREE.BoxGeometry(0.075 - i * 0.004, 0.08, 0.012), mat, piece).position.y = -0.04;
          if (i === 4) for (let f = -2; f <= 2; f++) c.mesh(new THREE.BoxGeometry(0.008, 0.035, 0.008), mat, piece).position.set(f * 0.014, -0.095, 0);
          segs.push({ g: piece, x: new Spring(0, 70, 0.35), z: new Spring(0, 70, 0.35) }); parent = piece;
        }
        base.rotation.z = k ? -0.15 : 0.1;
        return { segs, side: k ? 1 : -1 };
      });
    },
    // A whistle on a brass chain round the neck, resting on the chest (lifted to blow).
    whistle(c) {
      const { rig, m } = c, brass = c.mat({ color: '#d8b04a', metalness: 0.8, roughness: 0.25 });
      // The chain hangs from the collar down the chest, laid on the body's outline (whatever its girth).
      const ny = m.T * 0.93, zAt = (dy) => m.rAt(ny + dy) + 0.022, wy = -0.17;
      for (const sx of [-1, 1]) c.mesh(taperTube([new THREE.Vector3(sx * 0.08, 0.02, zAt(0) * 0.4), new THREE.Vector3(sx * 0.075, -0.05, zAt(-0.05)), new THREE.Vector3(sx * 0.04, -0.12, zAt(-0.12)), new THREE.Vector3(0, wy + 0.02, zAt(wy))], 0.005, 0.005, 5), brass, rig.neck);
      const wh = new THREE.Group(); wh.position.set(0, wy, zAt(wy) + 0.012); rig.neck.add(wh);
      c.mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 12), brass, wh).rotation.z = Math.PI / 2;
      c.mesh(new THREE.SphereGeometry(0.024, 12, 10), brass, wh).position.z = -0.02;
      c.person.whistle = wh; c.person.whistleRest = wh.position.clone();
    },
  },
  hair: {
    spiral(c, { color = '#f0a13a' } = {}) { c.hairCap(color, true); c.spiral(color); },
    tuft(c, { color = '#7a5a3a' } = {}) { c.hairCap(color, false); },
    none() {},
  },
  headwear: {
    earmuffs(c, { muff = '#f7f2ea', band = '#8a5a9e' } = {}) {
      const { rig, m } = c, R = m.headR, hy = R * 0.81;
      c.mesh(new THREE.TorusGeometry(R * 1.085, 0.012, 8, 32, Math.PI), c.mat({ color: band, metalness: 0.3, roughness: 0.4 }), rig.head).position.y = hy;
      const mm = c.mat({ map: fuzzTex(muff), roughness: 1 });
      c.person.poms = [-1, 1].map((s) => {
        const mf = c.mesh(new THREE.SphereGeometry(R * 0.33, 18, 14), mm, rig.head); mf.position.set(s * R * 1.02, hy, 0); mf.scale.set(0.6, 1, 1);
        const pivot = new THREE.Group(); pivot.position.set(s * R * 1.21, hy, 0); rig.head.add(pivot);
        c.mesh(new THREE.SphereGeometry(R * 0.14, 12, 10), mm, pivot).position.set(s * 0.015, -0.03, 0);
        return { pivot, s, x: new Spring(0, 60, 0.3), z: new Spring(0, 60, 0.3) };
      });
    },
    // A knitted bobble hat, sized to the head, its pompom bouncing on a spring.
    bobble(c, { color = '#d9483b', band = '#f4efe4', pom = '#f4efe4' } = {}) {
      const { rig, m } = c, R = m.headR, knit = c.mat({ map: knitTex(color), roughness: 0.95 });
      for (const h of c.person.hairLinks) h.g.visible = false;
      const g = new THREE.Group(); g.position.set(0, R * 1.18, -R * 0.06); g.rotation.x = -0.15; rig.head.add(g);
      const prof = []; for (let i = 0; i <= 12; i++) { const u = i / 12; prof.push(new THREE.Vector2(R * 0.98 * Math.cos(u * Math.PI * 0.5) * (1 - u * 0.1) + 0.01, -R * 0.05 + Math.sin(u * Math.PI * 0.5) * R * 0.92 + u * u * R * 0.25)); }
      c.mesh(new THREE.LatheGeometry(prof, 28), knit, g);
      const cuff = c.mesh(new THREE.TorusGeometry(R * 0.99, R * 0.1, 8, 32), c.mat({ map: knitTex(band), roughness: 0.95 }), g); cuff.rotation.x = Math.PI / 2; cuff.position.y = -R * 0.02;
      const pv = new THREE.Group(); pv.position.y = R * 1.12; g.add(pv);
      c.mesh(new THREE.SphereGeometry(R * 0.26, 14, 12), c.mat({ map: fuzzTex(pom), roughness: 1 }), pv).position.y = R * 0.14;
      c.person.knob = { g: pv, x: new Spring(0, 45, 0.25), z: new Spring(0, 45, 0.25) };
      for (const e of c.person.eyes) { e.browY = Math.min(e.browY, R * 1.3); e.brow.position.y = e.browY; }
      c.person.browMax = 0.35;
    },
    // A constable's helmet, Seussian: tall and domed, tipped back a little, a star badge, a rim,
    // a brass knob on top that wobbles, a chinstrap.
    helmet(c, { color = '#1f2f5c', badge = '#d8b04a' } = {}) {
      // It sits on the crown, its rim just above the brows, so the face stays clear.
      const { rig, m } = c, R = m.headR;
      for (const h of c.person.hairLinks) h.g.visible = false;   // a spiral of hair tucks away under it
      for (const e of c.person.eyes) { e.browY = R * 1.24; e.brow.position.y = e.browY; }   // brows tucked under the rim
      c.person.browMax = 0.25;
      const g = new THREE.Group(); g.position.set(0, R * 1.42, -R * 0.12); g.rotation.x = -0.2; rig.head.add(g);
      const prof = []; for (let i = 0; i <= 16; i++) { const u = i / 16; prof.push(new THREE.Vector2(R * 0.9 * (1 - Math.pow(u, 2.4)) * (1 + 0.12 * Math.sin(u * Math.PI)), -R * 0.2 + u * R * 1.9)); }
      c.mesh(new THREE.LatheGeometry(prof, 32), c.mat({ color, roughness: 0.35 }), g);
      const rim = c.mesh(new THREE.TorusGeometry(R * 0.92, 0.02, 8, 36), c.mat({ color: shade(color, 0.7), roughness: 0.3 }), g); rim.rotation.x = Math.PI / 2; rim.position.y = -R * 0.19; rim.scale.set(1, 1.12, 1);
      const knob = new THREE.Group(); knob.position.y = R * 1.66; g.add(knob);
      c.person.knob = { g: knob, x: new Spring(0, 80, 0.25), z: new Spring(0, 80, 0.25) };
      // On top, the beacon: a brass collar, a glass dome, and inside it a two-faced lamp (red one
      // side, blue the other) that spins and blazes when he's after someone (setBeacon).
      const brass = c.mat({ color: badge, metalness: 0.8, roughness: 0.25 });
      const bk = new THREE.Group(); bk.scale.setScalar(1.9); knob.add(bk);
      c.mesh(new THREE.CylinderGeometry(R * 0.2, R * 0.24, R * 0.1, 16), brass, bk).position.y = R * 0.03;
      const glass = new THREE.MeshStandardMaterial({ color: '#dfe8f2', roughness: 0.1, metalness: 0, transparent: true, opacity: 0.3, emissive: '#000000', depthWrite: false });
      const dome = c.mesh(new THREE.SphereGeometry(R * 0.19, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), glass, bk, false); dome.position.y = R * 0.08; dome.scale.y = 1.5;
      c.mesh(new THREE.SphereGeometry(R * 0.06, 8, 6), brass, bk).position.y = R * 0.08 + R * 0.29;
      const spin = new THREE.Group(); spin.position.y = R * 0.16; bk.add(spin);
      const lens = ['#ff2b2b', '#2b6bff'].map((col, k) => {
        const m = new THREE.MeshStandardMaterial({ color: col, emissive: k ? '#0a3cff' : '#ff0a0a', emissiveIntensity: 0.15, roughness: 0.3, toneMapped: false });
        const half = c.mesh(new THREE.SphereGeometry(R * 0.15, 12, 8, k * Math.PI, Math.PI), m, spin, false); half.scale.set(1, 1.3, 0.75);
        return m;
      });
      c.person.beacon = { spin, glass, lens, on: 0, want: false, dome };
      const star = new THREE.Shape(); for (let k = 0; k <= 10; k++) { const a = (k / 10) * Math.PI * 2 + Math.PI / 2, r = k % 2 ? R * 0.1 : R * 0.24; k ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      const b = c.mesh(new THREE.ExtrudeGeometry(star, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1 }), c.mat({ color: badge, metalness: 0.85, roughness: 0.2 }), g);
      b.position.set(0, R * 0.42, R * 0.86); b.rotation.x = -0.35;
      // The chinstrap: from the rim, down past the ears, under the chin.
      const strap = []; for (let i = 0; i <= 12; i++) { const a = Math.PI * (i / 12); strap.push(new THREE.Vector3(-Math.cos(a) * R * 1.0, -R * 0.19 - Math.sin(a) * R * 1.22, Math.sin(a) * R * 0.7 + R * 0.1)); }
      c.mesh(taperTube(strap, 0.007, 0.007, 5), c.mat({ color: '#1a120c', roughness: 0.4 }), g);
    },
    // A baker's toque: a tall, puffed, pleated white hat with a band.
    toque(c, { color = '#fbfaf6' } = {}) {
      const { rig, m } = c, R = m.headR, cloth = c.mat({ color, roughness: 0.9 });
      for (const h of c.person.hairLinks) h.g.visible = false;
      const g = new THREE.Group(); g.position.set(0, R * 1.05, -R * 0.05); g.rotation.x = -0.12; rig.head.add(g);
      const band = c.mesh(new THREE.CylinderGeometry(R * 0.96, R * 0.98, R * 0.42, 28, 1, true), cloth, g); band.position.y = R * 0.1;
      // The puff: a pleated (fluted) lathe, wider at the top, with a domed crown.
      const prof = []; for (let i = 0; i <= 14; i++) { const u = i / 14; prof.push(new THREE.Vector2(R * (1.0 + 0.32 * Math.sin(u * Math.PI * 0.8)) * (u > 0.85 ? Math.cos((u - 0.85) / 0.15 * Math.PI / 2) : 1) + 0.001, R * 0.3 + u * R * 1.5)); }
      const puff = new THREE.LatheGeometry(prof, 36), pp = puff.attributes.position;
      for (let i = 0; i < pp.count; i++) { const x = pp.getX(i), z = pp.getZ(i), a = Math.atan2(z, x), k = 1 + 0.06 * Math.cos(a * 12); pp.setX(i, x * k); pp.setZ(i, z * k); }
      puff.computeVertexNormals();
      c.mesh(puff, cloth, g);
      for (const e of c.person.eyes) { e.browY = Math.min(e.browY, R * 1.3); e.brow.position.y = e.browY; }
      c.person.browMax = 0.4;
    },
    none() {},
  },
  face: {
    // A magnificent bushy handlebar moustache (it twitches, and puffs when he blows the whistle).
    moustache(c, { color = '#6a4a2e' } = {}) {
      const { rig, m } = c, R = m.headR, mat = c.mat({ map: fuzzTex(color), roughness: 0.95 });
      const g = new THREE.Group(); g.position.set(0, R * 0.52, R * 0.93); rig.head.add(g);
      for (const s of [-1, 1]) {
        const pts = []; for (let i = 0; i <= 10; i++) { const u = i / 10; pts.push(new THREE.Vector3(s * (0.01 + u * R * 0.55), -Math.sin(u * Math.PI * 0.8) * R * 0.12 + Math.max(0, u - 0.7) * R * 0.5, -u * u * R * 0.25)); }
        c.mesh(taperTube(pts, R * 0.085, R * 0.02, 10), mat, g);
        const curl = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI * 1.6; curl.push(new THREE.Vector3(s * (R * 0.55 + Math.sin(a) * R * 0.07), R * 0.13 - Math.cos(a) * R * 0.07, -R * 0.25)); }
        c.mesh(taperTube(curl, R * 0.025, R * 0.012, 8), mat, g);
      }
      c.person.moustache = g;
      for (const e of c.person.eyes) e.brow.scale.set(1.6, 1.5, 1.4);   // bushy brows to match
    },
    none() {},
  },
  extras: {
    // A truncheon, striped like a candy cane, hanging at the hip.
    baton(c) {
      const { rig, m } = c, g = new THREE.Group(); g.position.set(m.rAt(0.1) + 0.03, m.T * 0.08, 0.06); g.rotation.set(0.1, 0, 0.18); rig.torso.add(g);
      c.mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.34, 10), c.mat({ map: stripeTex('#ffffff', '#d62828', 10), roughness: 0.4 }), g).position.y = -0.15;
      c.mesh(new THREE.SphereGeometry(0.03, 10, 8), c.mat({ color: '#d62828', roughness: 0.4 }), g).position.y = 0.02;
    },
    // A baker's apron: a white bib and skirt tied over the jumper, a dusting of flour.
    apron(c, { color = '#fbfaf6' } = {}) {
      const { rig, m } = c, mat = c.mat({ color, roughness: 0.95, side: THREE.DoubleSide });
      const y0 = -m.T * 0.05, y1 = m.T * 0.72, n = 10, pts = [];
      for (let i = 0; i <= n; i++) { const y = y0 + (y1 - y0) * (i / n); pts.push(new THREE.Vector2(m.rAt(Math.max(0, y)) + 0.05, y)); }
      const bib = new THREE.LatheGeometry(pts, 20, -Math.PI * 0.32, Math.PI * 0.64);   // the front only
      c.mesh(bib, mat, rig.torso);
      const sk = []; for (let i = 0; i <= 6; i++) { const u = i / 6; sk.push(new THREE.Vector2(m.rAt(0.02) + 0.03 + u * 0.05, 0.02 - u * m.thigh * 0.85)); }
      rig.apronSkirt = c.mesh(new THREE.LatheGeometry(sk, 16, -Math.PI * 0.36, Math.PI * 0.72), mat, rig.hips);
      const tie = c.mesh(new THREE.TorusGeometry(m.rAt(m.T * 0.16) + 0.024, 0.012, 5, 30), mat, rig.torso); tie.rotation.x = Math.PI / 2; tie.position.y = m.T * 0.16;
    },
    badge(c, { color = '#d8b04a' } = {}) {
      const { rig, m } = c, y = m.T * 0.7, star = new THREE.Shape();
      for (let k = 0; k <= 10; k++) { const a = (k / 10) * Math.PI * 2 + Math.PI / 2, r = k % 2 ? 0.022 : 0.05; k ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      const b = c.mesh(new THREE.ExtrudeGeometry(star, { depth: 0.01, bevelEnabled: false }), c.mat({ color, metalness: 0.85, roughness: 0.2 }), rig.torso);
      const x = -m.rAt(y) * 0.45; b.position.set(x, y, Math.sqrt(Math.max(0, m.rAt(y) ** 2 - x * x)) + 0.014); b.rotation.y = -0.45;
    },
  },
};

// ---------- CHARACTERS: a body plus picks ----------
export const CHARACTERS = {
  villager: {
    name: 'Villager', body: { height: 1, girth: 1, shape: 'pear' }, skin: '#f2c9a5', eyes: '#4a8a3a', persona: 'cheery',
    outfit: { top: 'sweater', legs: 'stockings', feet: 'curly', hands: 'mittens', neck: 'scarf', hair: 'spiral', headwear: 'earmuffs', face: 'none', extras: [] },
  },
  baker: {
    name: 'Baker', body: { height: 1.05, girth: 1.35, shape: 'pear', head: 1.02 }, skin: '#f4c7a2', eyes: '#5a3a22', brow: '#d9d4cc', persona: 'cheery',
    outfit: { top: ['sweater', { color: '#e98aa8', buttons: '#fff3e6' }], legs: ['stockings', { a: '#fff3e6', b: '#e98aa8' }], feet: 'curly', hands: ['mittens', { color: '#fbfaf6' }], neck: 'none', hair: ['tuft', { color: '#d9d4cc' }], headwear: 'toque', face: ['moustache', { color: '#e6e1da' }], extras: ['apron'] },
  },
  officer: {
    name: 'Officer', body: { height: 1.16, girth: 1.32, shape: 'barrel', head: 1.04 }, skin: '#eebfa0', eyes: '#3a5a8a', brow: '#5a3a22', persona: 'officer',
    outfit: { top: 'greatcoat', legs: 'trousers', feet: 'shiny', hands: 'gloves', neck: 'whistle', hair: 'tuft', headwear: 'helmet', face: 'moustache', extras: ['baton', 'badge'] },
  },
};
// The actions each persona plays (the studio shows these).
export const ACTIONS = {
  cheery: ['idle', 'walk', 'run', 'panic', 'wave', 'talk', 'browse', 'dance', 'carol', 'startle', 'knocked', 'doze'],
  officer: ['idle', 'walk', 'run', 'halt', 'whistle', 'salute', 'talk', 'startle', 'knocked', 'stoop'],
};
const pickOf = (p) => (Array.isArray(p) ? p : [p, {}]);
const basic = (k, o) => { if (!MATS.has(k)) MATS.set(k, new THREE.MeshBasicMaterial(o)); return MATS.get(k); };

export class Townsperson {
  // spec: a CHARACTERS entry (or the same shape: body, outfit, skin, eyes, brow, persona).
  constructor(spec = CHARACTERS.villager) {
    this.spec = spec;
    const m = this.m = measure(spec.body);
    this.persona = spec.persona ?? 'cheery';
    // Materials are shared between townsfolk (one per recipe), so a crowd costs no more programs than one.
    const mat = (o) => {
      // (Textures by id, swapped in first: JSON.stringify would call their toJSON, which encodes the picture.)
      const k = JSON.stringify(Object.fromEntries(Object.entries(o).map(([key, v]) => [key, v?.isTexture ? v.uuid : v])));
      if (!MATS.has(k)) MATS.set(k, new THREE.MeshStandardMaterial({ roughness: 0.85, ...o }));
      return MATS.get(k);
    };
    const mesh = (g, mt, parent, cast = true) => { const o = new THREE.Mesh(g, mt); o.castShadow = cast; if (!cast) o.userData.cast = false; o.receiveShadow = true; parent.add(o); return o; };
    const skinC = spec.skin ?? '#f2c9a5', skin = mat({ color: skinC, roughness: 0.6 });

    // ---- the rig, laid out from the measurements ----
    const rig = this.rig = {};
    rig.root = this.root = new THREE.Group();
    rig.hips = this.hips = new THREE.Group(); this.hips.position.y = m.hipsY; this.root.add(this.hips);
    rig.torso = this.torso = new THREE.Group(); this.hips.add(this.torso);
    rig.neck = this.neck = new THREE.Group(); this.neck.position.y = m.T * 0.93; this.torso.add(this.neck);
    mesh(new THREE.CylinderGeometry(0.06, 0.075, m.neck + 0.04, 12), skin, this.neck).position.y = m.neck * 0.4;
    rig.head = this.head = new THREE.Group(); this.head.position.y = m.neck + 0.005; this.neck.add(this.head);
    this.arms = [-1, 1].map((s) => {
      const shoulder = new THREE.Group(); shoulder.position.set(s * m.shoulderX, m.shoulderY, 0); this.torso.add(shoulder);
      const elbow = new THREE.Group(); elbow.position.y = -m.upperArm; shoulder.add(elbow);
      const hand = new THREE.Group(); hand.position.y = -m.foreArm; elbow.add(hand);
      return { shoulder, elbow, hand, s };
    });
    this.legs = [-1, 1].map((s) => {
      const hip = new THREE.Group(); hip.position.set(s * m.hipW, 0, 0); this.hips.add(hip);
      const knee = new THREE.Group(); knee.position.y = -m.thigh; hip.add(knee);
      const ankle = new THREE.Group(); ankle.position.y = -m.shin; knee.add(ankle);
      return { hip, knee, ankle, s };
    });

    // ---- the head and face, the same for every townsperson, sized to the head ----
    const R = m.headR, H = this.head, es = R / 0.21;
    const skull = mesh(new THREE.SphereGeometry(R, 32, 24), skin, H); skull.scale.set(1, 0.94, 0.95); skull.position.y = R * 0.81;
    const cheekMat = mat({ color: spec.cheek ?? '#ef7f8a', roughness: 0.7, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });   // (lit like the skin: a blush, not a glow)
    this.cheeks = [-1, 1].map((s) => { const c = mesh(new THREE.CircleGeometry(R * 0.21, 20), cheekMat, H, false); c.position.set(s * R * 0.57, R * 0.57, R * 0.82); c.rotation.y = s * 0.55; return c; });
    mesh(new THREE.SphereGeometry(R * 0.18, 16, 12), mat({ color: shade(skinC, 0.9), roughness: 0.4 }), H).position.set(0, R * 0.71, R * 0.98);
    const white = mat({ color: '#fbfbf6', roughness: 0.25 }), iris = mat({ color: spec.eyes ?? '#4a8a3a', roughness: 0.3 }), black = basic('black', { color: '#111' }), glint = basic('glint', { color: '#fff' }), browMat = mat({ color: spec.brow ?? '#7a4a1c', roughness: 0.8 });
    this.eyes = [-1, 1].map((s) => {
      const eye = new THREE.Group(); eye.position.set(s * R * 0.36, R * 1.02, R * 0.79); eye.scale.setScalar(es); H.add(eye);
      mesh(new THREE.SphereGeometry(0.052, 20, 16), white, eye).scale.set(0.9, 1.1, 0.75);
      const look = new THREE.Group(); eye.add(look);
      const ir = mesh(new THREE.SphereGeometry(0.03, 16, 12), iris, look, false); ir.position.z = 0.03; ir.scale.set(1, 1, 0.5);
      const pu = mesh(new THREE.SphereGeometry(0.017, 12, 10), black, look, false); pu.position.z = 0.043; pu.scale.set(1, 1, 0.4);
      mesh(new THREE.SphereGeometry(0.007, 8, 6), glint, look, false).position.set(-0.01, 0.012, 0.05);
      mesh(new THREE.SphereGeometry(0.0035, 6, 4), glint, look, false).position.set(0.009, -0.008, 0.05);
      const lid = mesh(new THREE.SphereGeometry(0.056, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), skin, eye, false); lid.scale.set(0.92, 1.12, 0.8);
      const lowLid = mesh(new THREE.SphereGeometry(0.055, 20, 8, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38), skin, eye, false); lowLid.scale.set(0.92, 1.12, 0.8);
      const brow = mesh(new THREE.CapsuleGeometry(0.012 * es, 0.06 * es, 4, 8), browMat, H, false); brow.rotation.z = Math.PI / 2; brow.position.set(s * R * 0.37, R * 1.38, R * 0.81);
      return { look, lid, lowLid, brow, s, browY: R * 1.38 };
    });
    const dark = mat({ color: '#3a1f1a', roughness: 0.6 });
    this.smile = mesh(taperTube([new THREE.Vector3(-R * 0.33, R * 0.52, R * 0.81), new THREE.Vector3(-R * 0.17, R * 0.4, R * 0.9), new THREE.Vector3(R * 0.17, R * 0.4, R * 0.9), new THREE.Vector3(R * 0.33, R * 0.52, R * 0.81)], 0.007, 0.007, 6), dark, H, false);
    this.mouth = new THREE.Group(); this.mouth.position.set(0, R * 0.39, R * 0.9); H.add(this.mouth);
    mesh(new THREE.SphereGeometry(R * 0.19, 16, 12), mat({ color: '#5a1a22', roughness: 0.6 }), this.mouth, false).scale.set(1.1, 1, 0.35);
    mesh(new THREE.SphereGeometry(R * 0.12, 12, 8), mat({ color: '#e05a6a', roughness: 0.5 }), this.mouth, false).position.set(0, -R * 0.1, 0.006);
    for (const s of [-1, 1]) { const ear = mesh(new THREE.SphereGeometry(R * 0.19, 12, 10), skin, H); ear.position.set(s * R * 0.98, R * 0.81, 0); ear.scale.set(0.5, 1, 0.8); }

    // ---- dressing: the helpers garments build with ----
    this.tails = []; this.poms = []; this.hairLinks = [];
    const c = this.ctx = {
      m, rig, person: this, mat, mesh,
      // The body's own outline, offset outward: a lathe from the hem to the neck.
      outline: (off, mt) => mesh(new THREE.LatheGeometry(m.prof.map(([r, v]) => new THREE.Vector2(r ? r * m.R + off : 0, v * m.T)), 36), mt, this.torso),
      // Buttons down the front at fractions of the torso height (x: off centre; slant: in to the waist).
      frontButtons: (fr, color, size, x = 0, slant = false) => {
        const bm = mat({ color, roughness: 0.3, metalness: 0.45 });
        for (const f of fr) {
          const y = f * m.T, r = m.rAt(y) + 0.012, xx = x * (slant ? 0.7 + f * 0.5 : 1), z = Math.sqrt(Math.max(0, r * r - xx * xx));
          const b = mesh(new THREE.CylinderGeometry(size, size, 0.016, 16), bm, this.torso); b.position.set(xx, y, z);
          b.lookAt(b.position.clone().multiplyScalar(2).setY(y)); b.rotateX(Math.PI / 2);
        }
      },
      sleeves: (mt, cuff) => {
        for (const a of this.arms) {
          mesh(sleeve(m.upperArm + m.armR * 0.6, m.armR * 1.15, m.armR * 1.02), mt, a.shoulder).position.y = m.armR * 0.6;
          mesh(new THREE.SphereGeometry(m.armR * 1.15, 12, 10), mt, a.shoulder);
          mesh(new THREE.SphereGeometry(m.armR * 1.02, 12, 10), mt, a.elbow);
          mesh(sleeve(m.foreArm - 0.01, m.armR * 1.02, m.armR * 0.95), mt, a.elbow);
          mesh(new THREE.CylinderGeometry(m.armR * 1.08, m.armR * 1.08, 0.04, 14), cuff, a.elbow).position.y = -m.foreArm + 0.03;
        }
      },
      legSleeves: (mt, loose) => {
        for (const l of this.legs) {
          const r = m.legR * loose;
          mesh(sleeve(m.thigh + r * 0.4, r * 1.08, r), mt, l.hip).position.y = r * 0.4;
          mesh(new THREE.SphereGeometry(r, 12, 10), mt, l.knee);
          mesh(sleeve(m.shin, r, r * (loose > 1 ? 1.05 : 0.88)), mt, l.knee);
        }
      },
      boots: (color, curl, gloss = 0.45) => {
        const bm = mat({ color, roughness: gloss, metalness: curl ? 0 : 0.15 }), sole = mat({ color: '#2b1c12', roughness: 0.7 }), sz = 0.9 + 0.1 * m.R / 0.25;
        for (const l of this.legs) {
          const g = new THREE.Group(); g.scale.setScalar(sz); l.ankle.add(g);
          const boot = mesh(new THREE.SphereGeometry(0.075, 16, 12), bm, g); boot.scale.set(0.85, 0.65, 1.5); boot.position.set(0, -0.015, 0.045);
          mesh(new THREE.CylinderGeometry(0.06, 0.055, curl ? 0.07 : 0.11, 14), bm, g).position.y = curl ? 0.02 : 0.04;
          const so = mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.02, 16), sole, g); so.scale.set(1, 1, 1.6); so.position.set(0, -0.055, 0.04);
          if (curl) { const toe = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI * 1.5; toe.push(new THREE.Vector3(0, 0.05 - Math.cos(a) * 0.06, 0.15 + Math.sin(a) * 0.05 - (i / 10) * 0.02)); } mesh(taperTube(toe, 0.03, 0.008, 8), bm, g); }
        }
      },
      hands: (kind, color) => {
        const hm = kind === 'mitten' ? mat({ map: fuzzTex(color), roughness: 1 }) : mat({ color, roughness: 0.55 });
        const hs = 0.85 + 0.15 * Math.sqrt(m.R / 0.25);
        for (const a of this.arms) {
          const g = new THREE.Group(); g.scale.setScalar(hs); a.hand.add(g);
          const palm = mesh(new THREE.SphereGeometry(0.056, 16, 12), hm, g); palm.scale.set(0.85, 1.05, 0.7); palm.position.y = -0.035;
          const th = mesh(new THREE.CapsuleGeometry(0.019, 0.03, 4, 8), hm, g); th.position.set(-a.s * 0.04, -0.02, 0.025); th.rotation.z = -a.s * 0.7;
          if (kind === 'glove') for (let k = 0; k < 4; k++) { const f = mesh(new THREE.CapsuleGeometry(0.013, 0.04, 4, 6), hm, g); f.position.set((k - 1.5) * 0.022, -0.09, 0.005); f.rotation.x = 0.2; }
        }
      },
      hairCap: (color, bangs) => {
        const hm = mat({ color, roughness: 0.55 }), hd = mat({ color: shade(color, 0.78), roughness: 0.6 });
        const cap = mesh(new THREE.SphereGeometry(R * 1.04, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), hm, H); cap.position.y = R * 0.81; cap.scale.set(1, 0.98, 0.97); cap.rotation.x = -0.18;
        if (bangs) for (let k = 0; k < 7; k++) { const a = -0.9 + (k / 6) * 1.8, bang = []; for (let i = 0; i <= 6; i++) { const u = i / 6; bang.push(new THREE.Vector3(Math.sin(a) * (R * 0.95 - u * 0.02) + u * 0.03, R * 1.43 - u * 0.07 + Math.sin(u * 3) * 0.01, Math.cos(a) * (R * 0.81 + u * 0.03))); } mesh(taperTube(bang, 0.024, 0.006, 8), k % 2 ? hd : hm, H); }
        for (let k = 0; k < 9; k++) { const a = (k / 9) * Math.PI * 2, tuft = mesh(new THREE.ConeGeometry(0.03, 0.09, 6), k % 2 ? hm : hd, H); tuft.position.set(Math.cos(a) * R * 0.43, R * 1.62, Math.sin(a) * R * 0.43 - 0.02); tuft.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6); }
        for (const s of [-1, 1]) { const sb = mesh(new THREE.SphereGeometry(R * 0.16, 10, 8), hm, H); sb.position.set(s * R * 0.9, R * 0.95, R * 0.25); sb.scale.set(0.5, 1.3, 0.8); }
      },
      spiral: (color) => {
        const hm = mat({ color, roughness: 0.55 }), hd = mat({ color: shade(color, 0.78), roughness: 0.6 });
        let parent = H;
        const sp = (t0, t1, n) => { const pts = []; for (let i = 0; i <= n; i++) { const t = t0 + ((t1 - t0) * i) / n, a = t * Math.PI * 2 * 1.6, Rr = 0.035 + 0.055 * Math.sin(Math.PI * Math.min(1, t * 1.2)); pts.push(new THREE.Vector3(Math.cos(a) * Rr, t * 0.42, Math.sin(a) * Rr)); } return pts; };
        const parts = [[0, 0.34], [0.34, 0.68], [0.68, 1]];
        parts.forEach(([t0, t1], k) => {
          const link = new THREE.Group(); link.position.copy(k ? new THREE.Vector3(0, (parts[k - 1][1] - parts[k - 1][0]) * 0.42, 0) : new THREE.Vector3(0, R * 1.71, -0.02)); parent.add(link);
          mesh(taperTube(sp(t0, t1, 10).map((p) => p.sub(new THREE.Vector3(0, t0 * 0.42, 0))), 0.058 - t0 * 0.04, 0.058 - t1 * 0.04, 12), k % 2 ? hd : hm, link);
          this.hairLinks.push({ g: link, x: new Spring(0, 80 - k * 15, 0.3), z: new Spring(0, 80 - k * 15, 0.3), k }); parent = link;
        });
        const curl = []; for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 1.8; curl.push(new THREE.Vector3(Math.cos(a) * 0.05 - 0.05, 0.14 + Math.sin(a) * 0.05, 0)); }
        mesh(taperTube(curl, 0.014, 0.006, 8), hm, parent);
      },
    };
    const o = spec.outfit ?? {};
    for (const slot of ['top', 'legs', 'feet', 'hands', 'neck', 'hair', 'headwear', 'face']) {
      if (!o[slot]) continue;
      const [id, opts] = pickOf(o[slot]);
      WARDROBE[slot]?.[id]?.(c, opts);
    }
    for (const e of o.extras ?? []) { const [id, opts] = pickOf(e); WARDROBE.extras[id]?.(c, opts); }
    this.belly = rig.belly;

    // Seeing stars (knocked down by a snowball): three little stars circling the head.
    {
      const starMat = basic('star', { color: '#ffd84a' }), sg = new THREE.OctahedronGeometry(R * 0.2);
      this.stars = new THREE.Group(); this.stars.position.y = R * 2.1; this.stars.visible = false; H.add(this.stars);
      for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; mesh(sg, starMat, this.stars, false).position.set(Math.cos(a) * R * 1.25, Math.sin(a * 2) * R * 0.15, Math.sin(a) * R * 1.25); }
    }

    // ---- springs for every animated value ----
    const sp = (k = 120, z = 0.6) => new Spring(0, k, z);
    this.S = {};
    for (const k of ['hipY', 'hipX', 'hipZ', 'hipRY', 'torsoX', 'torsoZ', 'torsoRY', 'headX', 'headY', 'headZ', 'squash', 'smile', 'mouth', 'browL', 'browR', 'hairUp', 'eyeX', 'eyeY', 'lid', 'tip', 'puff']) this.S[k] = sp(k === 'squash' ? 200 : k.startsWith('eye') ? 400 : 120, k === 'squash' ? 0.3 : 0.6);
    for (const a of ['L', 'R']) for (const j of ['shX', 'shZ', 'shY', 'el', 'wr']) this.S[j + a] = sp(110, 0.55);
    this.S.lid.v = 1;
    this.t = 0; this.action = 'idle'; this.actionT = 0; this.blinkT = 1.5; this.glance = { x: 0, y: 0, t: 1 }; this.wide = 0;
    this.prevPos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.acc = new THREE.Vector3(); this.phase = 0;
    // How fast this townsperson walks: from its leg length and stride (taller, longer legs: faster).
    const officer = this.persona === 'officer';
    this.walkCycle = 0.82 * Math.sqrt((m.thigh + m.shin) / 0.4) * (officer ? 1.25 : 1);
    this.walkSwing = officer ? 0.42 : 0.5;
    this.walkSpeed = (4 * (m.thigh + m.shin) * Math.sin(this.walkSwing)) / this.walkCycle;
    // Running: a scurry (an officer in pursuit is a blur of little legs).
    this.runSwing = 0.75; this.runSpeed = officer ? 5.2 : 3.0;
    this.runCycle = (4 * (m.thigh + m.shin) * Math.sin(this.runSwing)) / this.runSpeed;
    this.speaking = false; this.panic = false;
  }

  play(action) { if (this.action !== action) { this.action = action; this.actionT = 0; } }
  replay(action) { this.action = action; this.actionT = 0; }

  // Fewer draw calls for crowds: the meshes riding on the same joint with the same material are
  // merged into one (whatever animates on its own is left alone). ~110 meshes become ~45.
  compact() {
    const keep = new Set([this.smile, ...this.cheeks, this.belly, this.rig.skirt, ...this.eyes.flatMap((e) => [e.lid, e.lowLid, e.brow])].filter(Boolean));
    const groups = []; this.root.traverse((o) => { if (!o.isMesh) groups.push(o); });
    for (const g of groups) {
      const buckets = new Map();
      for (const c of g.children) if (c.isMesh && !keep.has(c) && !c.children.length) { const k = c.material.uuid + c.castShadow; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(c); }
      for (const list of buckets.values()) {
        if (list.length < 2) continue;
        const geos = list.map((mm) => {
          mm.updateMatrix(); const q = mm.geometry.clone().applyMatrix4(mm.matrix);
          for (const a of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(a)) q.deleteAttribute(a);
          if (!q.attributes.uv) q.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
          return q;
        });
        const flat = geos.some((q) => !q.index), merged = mergeGeometries(flat ? geos.map((q) => (q.index ? q.toNonIndexed() : q)) : geos);
        if (!merged) continue;
        const one = new THREE.Mesh(merged, list[0].material); one.castShadow = list[0].castShadow; one.receiveShadow = true;
        for (const mm of list) { g.remove(mm); mm.geometry.dispose(); }
        g.add(one);
      }
    }
    return this;
  }
  // The helmet beacon: spinning and blazing (on) or dark and still.
  setBeacon(on) { if (this.beacon) this.beacon.want = on; }
  // Which way the beacon's red face points, as a world heading (y-up rotation about the vertical).
  beaconYaw() { const q = new THREE.Quaternion(), e = new THREE.Euler(); this.beacon.spin.getWorldQuaternion(q); e.setFromQuaternion(q, 'YXZ'); return e.y; }
  setShadows(on) { this.root.traverse((o) => { if (o.isMesh) o.castShadow = on && o.userData.cast !== false; }); }

  update(dt) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.t += dt; this.actionT += dt;
    const t = this.t, S = this.S, A = this.action, u = this.actionT, m = this.m, officer = this.persona === 'officer';
    const P = {
      hipY: 0, hipX: 0, hipZ: 0, hipRY: 0, torsoX: 0.04, torsoZ: 0, torsoRY: 0, headX: 0, headY: 0, headZ: 0,
      squash: 0, smile: 0.6, mouth: 0, browL: 0, browR: 0, hairUp: 0, tip: 0, puff: 0,
      shXL: 0.05, shZL: -0.18, shYL: 0, elL: -0.25, wrL: 0, shXR: 0.05, shZR: 0.18, shYR: 0, elR: -0.25, wrR: 0,
      legs: [{ hip: 0, knee: 0, ankle: 0 }, { hip: 0, knee: 0, ankle: 0 }],
    };
    // The officer's bearing: chest out, chin up, hands clasped behind his back, a stern mouth.
    if (officer) {
      P.torsoX = -0.05; P.headX = -0.08; P.smile = 0.25;
      for (const s of ['L', 'R']) { P['shX' + s] = 1.1; P['el' + s] = -0.8; }
      P.shZL = 0; P.shZR = 0; P.shYL = 1.2; P.shYR = -1.2;
    }
    const breathe = Math.sin(t * 2.2);
    P.squash += breathe * 0.012; P.torsoX += breathe * 0.01;
    const shift = Math.sin(t * 0.55) * (officer ? 0.4 : 1);
    P.hipZ += shift * 0.035; P.torsoZ -= shift * 0.04; P.headZ += shift * 0.05;
    P.legs[0].hip += shift * 0.02; P.legs[1].hip -= shift * 0.02;

    if (A === 'idle') {
      if (officer) {
        // Rocking up onto his toes and down again, as constables do; a suspicious squint now and then.
        const rock = Math.max(0, Math.sin(t * 1.6));
        P.tip = rock * 0.7; P.hipY += rock * 0.02; P.headY += this.glance.x * 0.4;
        if ((t % 9) < 1.2) P.browL = P.browR = -0.4;
      } else {
        const hop = (t % 7.5) < 0.5 ? Math.sin(((t % 7.5) / 0.5) * Math.PI) : 0;
        P.hipY += hop * 0.03; P.squash -= hop * 0.04; P.smile = 0.6 + hop * 0.4;
        P.headY += this.glance.x * 0.6; P.headX += this.glance.y * 0.3;
      }
    }
    if (A === 'walk') {
      this.phase = (this.phase + dt / this.walkCycle) % 1;
      const ph = this.phase * Math.PI * 2, sw = this.walkSwing;
      [0, 1].forEach((i) => {
        const p = ph + i * Math.PI, s = Math.sin(p);
        P.legs[i].hip = -s * sw;
        P.legs[i].knee = Math.max(0, -Math.cos(p)) * (officer ? 0.85 : 1.05) + 0.08;
        P.legs[i].ankle = s * 0.25 - Math.max(0, -Math.cos(p)) * 0.3;
      });
      const bob = Math.abs(Math.sin(ph));
      P.hipY += -0.025 + bob * (officer ? 0.03 : 0.045); P.squash += (1 - bob) * 0.05 - 0.02;
      P.hipZ += Math.sin(ph) * 0.06; P.torsoZ -= Math.sin(ph) * (officer ? 0.04 : 0.07); P.headZ += Math.sin(ph) * 0.05;
      P.hipRY += Math.sin(ph) * 0.1; P.torsoRY -= Math.sin(ph) * (officer ? 0.08 : 0.18);
      if (!officer) { P.torsoX += 0.08; P.headX -= 0.06; P.shXL = Math.sin(ph) * 0.6; P.shXR = -Math.sin(ph) * 0.6; P.elL = -0.55; P.elR = -0.55; P.shZL = -0.25; P.shZR = 0.25; P.smile = 0.85; }
      P.headY += this.glance.x * 0.25;
    }
    if (A === 'run' || A === 'panic') {
      // A scurry: short quick steps, leaning in; panicking, the arms flail over the head.
      this.phase = (this.phase + dt / this.runCycle) % 1;
      const ph = this.phase * Math.PI * 2, sw = this.runSwing;
      [0, 1].forEach((i) => {
        const p = ph + i * Math.PI, s = Math.sin(p);
        P.legs[i].hip = -s * sw - 0.15;
        P.legs[i].knee = Math.max(0, -Math.cos(p)) * 1.5 + 0.25;
        P.legs[i].ankle = s * 0.3 - Math.max(0, -Math.cos(p)) * 0.4;
      });
      const bob = Math.abs(Math.sin(ph));
      P.hipY += -0.04 + bob * 0.07; P.squash += (1 - bob) * 0.06 - 0.03;
      P.torsoX += 0.28; P.headX -= 0.2; P.hipZ += Math.sin(ph) * 0.05; P.torsoRY -= Math.sin(ph) * 0.2;
      if (A === 'panic') {
        for (const s of ['L', 'R']) { P['shX' + s] = -2.7 + Math.sin(t * 17 + (s === 'L' ? 0 : 2)) * 0.35; P['el' + s] = -0.4; P['shY' + s] = 0; }
        P.shZL = -0.45; P.shZR = 0.45; P.mouth = 0.9; P.smile = -0.2; P.browL = P.browR = 1.1; P.hairUp = 0.8; this.wide = 1;
      } else {
        P.shXL = Math.sin(ph) * 1.0; P.shXR = -Math.sin(ph) * 1.0; P.elL = P.elR = -1.5; P.shZL = -0.2; P.shZR = 0.2; P.shYL = P.shYR = 0;
        if (officer) { P.browL = P.browR = -0.6; P.smile = 0.1; }
      }
    }
    if (A === 'talk') {
      // Chatting: when it's this townsperson's turn (speaking), hands gesture and the mouth goes; when
      // listening, nods and smiles. The townsfolk module takes turns.
      const sp = this.speaking ? 1 : 0, g1 = Math.sin(t * 2.1), g2 = Math.sin(t * 1.3 + 1);
      if (sp) {
        const syll = Math.max(0, Math.sin(t * 11)) * (0.5 + 0.5 * Math.sin(t * 3.1));
        P.mouth = 0.15 + syll * 0.55; P.browL = 0.3 + g2 * 0.3; P.browR = 0.3 - g2 * 0.2;
        P.shXR = -0.9 + g1 * 0.4; P.shZR = 0.35; P.shYR = 0.3; P.elR = -1.1 + g2 * 0.4; P.wrR = -0.6;
        if (!officer || g2 > 0.3) { P.shXL = -0.6 - Math.max(0, g2) * 0.6; P.shZL = -0.4; P.elL = -1.0; P.shYL = -0.2; P.wrL = -0.6; }
        P.headZ += g1 * 0.08; P.headX += g2 * 0.05; P.torsoRY += g1 * 0.08;
      } else {
        P.headX += Math.max(0, Math.sin(t * 3.2)) * 0.12 * (Math.sin(t * 0.7) > 0 ? 1 : 0); P.smile = 0.85; P.headZ += 0.08;
      }
    }
    if (A === 'browse') {
      // Window shopping: leaning in, chin on hand, now and then pointing at something lovely.
      const pt = Math.sin(t * 0.45) > 0.7 ? 1 : 0;
      P.torsoX += 0.12; P.headX += 0.05; P.headZ += 0.1 + Math.sin(t * 0.3) * 0.08;
      P.shXL = -1.8; P.shZL = 0.7; P.shYL = 0; P.elL = -0.8; P.wrL = -0.6;
      if (pt) { P.shXR = -1.5; P.shZR = 0.1; P.shYR = 0; P.elR = -0.1; P.wrR = -0.2; P.mouth = 0.3; P.browL = P.browR = 0.6; }
      P.smile = 0.75; P.headY += this.glance.x * 0.5;
    }
    if (A === 'dance') {
      // A Hooville jig: bouncing on the beat, hips swinging, arms pumping turn and turn about.
      const beat = t * Math.PI * 2 * 1.8, b = Math.abs(Math.sin(beat / 2)), sw = Math.sin(beat / 2);
      P.hipY += b * 0.06; P.squash -= b * 0.05; P.hipZ += sw * 0.08; P.torsoZ -= sw * 0.12; P.headZ += sw * 0.15;
      P.hipRY += Math.sin(beat / 4) * 0.35;
      P.shXL = -1.6 - Math.max(0, sw) * 1.0; P.shXR = -1.6 - Math.max(0, -sw) * 1.0; P.shZL = -0.6; P.shZR = 0.6; P.shYL = P.shYR = 0; P.elL = P.elR = -1.2;
      [0, 1].forEach((i) => { const up = Math.max(0, i ? sw : -sw); P.legs[i].hip = -up * 0.6; P.legs[i].knee = up * 1.1; });
      P.smile = 1; P.mouth = 0.25 + b * 0.2; P.browL = P.browR = 0.5; P.hairUp = 0.2;
    }
    if (A === 'wave') {
      const k = smooth(clamp(u / 0.35, 0, 1)) * (1 - smooth(clamp((u - 2.6) / 0.5, 0, 1)));
      P.tip = k; P.hipY += k * 0.035;
      P.shXR = -2.5 * k + P.shXR * (1 - k); P.shZR = 0.55 * k + P.shZR * (1 - k); P.elR = -0.5 * k + P.elR * (1 - k) + Math.sin(u * 13) * 0.55 * k;
      P.shYR = 0.3 * k + P.shYR * (1 - k); P.torsoZ += -0.12 * k; P.headZ += 0.22 * k; P.headY -= 0.15 * k;
      P.shZL = -0.35 * k + P.shZL * (1 - k); P.elL = -0.9 * k + P.elL * (1 - k);
      P.smile = 0.6 + 0.4 * k; P.mouth = 0.35 * k; P.browL = 0.5 * k; P.browR = 0.5 * k;
      if (u > 3.2) this.play('idle');
    }
    if (A === 'carol') {
      const beat = t * Math.PI * 2 * 0.75, sway = Math.sin(beat);
      P.hipZ += sway * 0.05; P.torsoZ += sway * 0.12; P.headZ += sway * 0.2; P.headX -= 0.18;
      P.hipY += Math.abs(Math.cos(beat)) * 0.02;
      for (const s of ['L', 'R']) { P['shX' + s] = -0.9; P['el' + s] = -1.5; P['shY' + s] = 0; }
      P.shZL = 0.1; P.shZR = -0.1;
      const syll = Math.max(0, Math.sin(t * 9.4)) * (0.6 + 0.4 * Math.sin(t * 2.3));
      P.mouth = 0.25 + syll * 0.75; P.smile = 0.3; P.browL = 0.6 + syll * 0.3; P.browR = 0.6 + syll * 0.3; P.hairUp = 0.15;
    }
    if (A === 'halt') {
      // "HALT!": the right arm shot straight out, glove up and flat, a scowl, weight forward.
      const k = smooth(clamp(u / 0.18, 0, 1)) * (1 - smooth(clamp((u - 2.2) / 0.5, 0, 1)));
      P.shXR = -1.55 * k + P.shXR * (1 - k); P.shZR = 0.08 * k + P.shZR * (1 - k); P.shYR *= 1 - k; P.elR = -0.08 * k + P.elR * (1 - k); P.wrR = -1.4 * k;
      P.torsoX += 0.06 * k; P.headX += 0.05 * k; P.browL = -0.7 * k; P.browR = -0.7 * k; P.mouth = (u < 0.6 ? 0.7 : 0.1) * k; P.smile = 0.6 - 0.6 * k;
      P.legs[1].hip = -0.3 * k; P.legs[1].knee = 0.15 * k;
      if (u > 2.8) this.play('idle');
    }
    if (A === 'whistle') {
      // The whistle up to his lips, cheeks puffed, three sharp blasts, eyes popping.
      const k = smooth(clamp(u / 0.3, 0, 1)) * (1 - smooth(clamp((u - 2.0) / 0.4, 0, 1)));
      P.shXR = -1.8 * k + P.shXR * (1 - k); P.shZR = -0.8 * k + P.shZR * (1 - k); P.shYR *= 1 - k; P.elR = -0.8 * k + P.elR * (1 - k); P.wrR = -0.6 * k;
      const blast = u > 0.4 && u < 1.9 ? Math.max(0, Math.sin((u - 0.4) * Math.PI * 2)) : 0;
      P.puff = blast * k; P.torsoX -= blast * 0.05; P.hipY += blast * 0.015; P.browL = P.browR = 0.3 + blast * 0.6;
      this.wide = blast * 0.6;
      if (u > 2.6) this.play('idle');
    }
    if (A === 'stoop') {
      // Bending down to pick something up off the snow: knees bent, a lean, both hands reaching down.
      const k = smooth(clamp(u / 0.3, 0, 1)) * (1 - smooth(clamp((u - 0.65) / 0.3, 0, 1)));
      P.torsoX += 0.85 * k; P.headX -= 0.35 * k;
      for (const s of ['L', 'R']) { P['shX' + s] = -0.9 * k + P['shX' + s] * (1 - k); P['el' + s] = -0.15 * k + P['el' + s] * (1 - k); P['shY' + s] *= 1 - k; }
      P.shZL = -0.15 * k; P.shZR = 0.15 * k;
      [0, 1].forEach((i) => { P.legs[i].hip = -0.75 * k; P.legs[i].knee = 1.1 * k; P.legs[i].ankle = -0.35 * k; });
      P.browL = P.browR = -0.4 * k;
      if (u > 1.1) this.play('idle');
    }
    if (A === 'salute') {
      const k = smooth(clamp(u / 0.25, 0, 1)) * (1 - smooth(clamp((u - 1.8) / 0.4, 0, 1)));
      P.shXR = -1.8 * k + P.shXR * (1 - k); P.shZR = -0.7 * k + P.shZR * (1 - k); P.shYR = 0.15 * k + P.shYR * (1 - k); P.elR = -1.2 * k + P.elR * (1 - k); P.wrR = 0.3 * k; P.headZ -= 0.08 * k;
      P.torsoX -= 0.05 * k; P.headX -= 0.06 * k; P.smile = 0.45; P.tip = 0.5 * k;
      if (u > 2.4) this.play('idle');
    }
    // Dozing on his feet: chin on chest, hands folded on the tummy, a slow snoring sway, and now
    // and then a snort and a jerk of the head. `stir` (0..1, set from outside) half-wakes him:
    // the head comes up, the eyes flicker, the snoring stops.
    let sleep = 0;
    if (A === 'doze') {
      const st = this.stir ?? 0, br = Math.sin(t * 1.4), jerk = (t % 11) < 0.35 ? Math.sin(((t % 11) / 0.35) * Math.PI) : 0;
      sleep = 1 - st * 0.85;
      P.headX += (0.55 + br * 0.06) * sleep - jerk * 0.4 - st * 0.1; P.headZ += 0.12 * sleep + Math.sin(t * 0.4) * 0.05;
      P.torsoX += 0.12 * sleep + br * 0.02; P.hipZ += Math.sin(t * 0.5) * 0.03; P.squash += br * 0.03;
      for (const s of ['L', 'R']) { P['shX' + s] = -0.55; P['el' + s] = -1.55; P['shY' + s] = 0; }
      P.shZL = 0.55; P.shZR = -0.55;
      P.mouth = Math.max(0, br) * 0.35 * sleep; P.smile = 0.5; P.browL = P.browR = -0.2 * sleep + st * 0.8;
      P.headY += st * Math.sin(t * 3) * 0.4;
    }
    // Knocked flat by a snowball: down on the bottom, legs in the air, seeing stars; then up again.
    let knock = 0;
    if (A === 'knocked') {
      knock = smooth(clamp(u / 0.22, 0, 1)) * (1 - smooth(clamp((u - 2.1) / 0.5, 0, 1)));
      const flail = u < 0.6 ? 1 : 0.3;
      for (const s of ['L', 'R']) { P['shX' + s] = -2.2 * knock + Math.sin(t * 14 + (s === 'L' ? 0 : 2)) * 0.3 * flail; P['el' + s] = -0.4; P['shY' + s] = 0; }
      P.shZL = -0.9 * knock; P.shZR = 0.9 * knock;
      [0, 1].forEach((i) => { P.legs[i].hip = -1.3 * knock + Math.sin(t * 9 + i * 2) * 0.15 * flail * knock; P.legs[i].knee = 0.35 * knock; });
      P.mouth = 0.7 * knock; P.smile = 0.6 - knock; P.browL = P.browR = knock; P.hairUp = knock; P.headX = 0.4 * knock;
      this.wide = knock;
      if (u > 2.8) this.play('idle');
    }
    if (A === 'startle') {
      const jump = u < 0.55 ? Math.sin((u / 0.55) * Math.PI) : 0;
      const alarm = smooth(clamp(u / 0.1, 0, 1)) * (1 - smooth(clamp((u - 1.4) / 0.6, 0, 1)));
      const sigh = u > 1.6 && u < 2.6 ? Math.sin(((u - 1.6) / 1.0) * Math.PI) : 0;
      P.hipY += jump * 0.22 - (u < 0.08 ? 0.05 : 0); P.squash -= jump * 0.12 - (u > 0.5 && u < 0.7 ? 0.1 : 0);
      for (const s of ['L', 'R']) { P['shX' + s] = -2.2 * alarm + P['shX' + s] * (1 - alarm); P['el' + s] = -0.6 * alarm + P['el' + s] * (1 - alarm); P['shY' + s] *= 1 - alarm; }
      P.shZL = -0.9 * alarm + P.shZL * (1 - alarm); P.shZR = 0.9 * alarm + P.shZR * (1 - alarm);
      P.legs[0].knee = 0.6 * jump; P.legs[1].knee = 0.9 * jump; P.legs[1].hip = -0.4 * jump;
      P.hairUp = alarm; P.mouth = 0.85 * alarm + 0.25 * sigh; P.smile = 0.6 - alarm * 0.9; P.browL = alarm * 1.2; P.browR = alarm * 1.2;
      P.headX -= alarm * 0.15 - sigh * 0.25; P.torsoX += sigh * 0.12; P.squash -= sigh * 0.05;
      this.wide = alarm;
      if (u > 3) this.play('idle');
    } else if (A !== 'whistle' && A !== 'panic' && A !== 'knocked') this.wide = 0;

    this.glance.t -= dt;
    if (this.glance.t < 0) this.glance = { x: (Math.random() - 0.5) * 1.2, y: (Math.random() - 0.5) * 0.5, t: 1.2 + Math.random() * 2.4 };
    this.blinkT -= dt;
    let lid = 1;
    if (this.blinkT < 0.12) lid = this.blinkT < 0 ? 1 : Math.abs(this.blinkT - 0.06) / 0.06;
    if (this.blinkT < 0) this.blinkT = Math.random() < 0.2 ? 0.25 : 2 + Math.random() * 3.5;
    if (sleep > 0) lid = Math.max(0, 1 - sleep * 1.2) * (0.6 + 0.4 * Math.sin(t * 7));   // eyes shut (fluttering, stirring)

    const st = (k, v) => S[k].step(v, dt);
    this.hips.position.y = m.hipsY + st('hipY', P.hipY);
    this.hips.position.x = st('hipX', P.hipX);
    this.hips.rotation.z = st('hipZ', P.hipZ) * 0.5;
    this.hips.rotation.y = st('hipRY', P.hipRY);
    this.torso.rotation.set(st('torsoX', P.torsoX), st('torsoRY', P.torsoRY), st('torsoZ', P.torsoZ));
    const sq = st('squash', P.squash);
    if (this.belly) this.belly.scale.set(1 - sq * 0.6, 1 + sq, 1 - sq * 0.6);
    this.neck.position.y = m.T * 0.93 * (1 + sq);
    this.head.rotation.set(st('headX', P.headX), st('headY', P.headY), st('headZ', P.headZ));
    for (const a of this.arms) {
      const s = a.s < 0 ? 'L' : 'R';
      a.shoulder.rotation.set(st('shX' + s, P['shX' + s]), st('shY' + s, P['shY' + s]), st('shZ' + s, P['shZ' + s]));
      a.elbow.rotation.x = st('el' + s, P['el' + s]);
      a.hand.rotation.set(st('wr' + s, P['wr' + s]), 0, Math.sin(t * 1.3 + a.s) * 0.08);
    }
    const tip = st('tip', P.tip);
    this.legs.forEach((leg, i) => {
      const L0 = P.legs[i], k = A === 'run' || A === 'panic' ? 1 : Math.min(1, dt * 18);
      leg.hip.rotation.x += (L0.hip - leg.hip.rotation.x) * k;
      leg.knee.rotation.x += (L0.knee - leg.knee.rotation.x) * k;
      leg.ankle.rotation.x += (L0.ankle + tip * 0.5 - leg.ankle.rotation.x) * k;
      leg.hip.rotation.z = -this.hips.rotation.z;
    });
    // Feet on the ground: bent knees lower the hips (the straighter leg carries him).
    const legLen = (i) => { const h = this.legs[i].hip.rotation.x, kn = this.legs[i].knee.rotation.x; return m.thigh * Math.cos(h) + m.shin * Math.cos(h - kn); };
    if (knock > 0) {
      // Sat down hard: the hips drop to the ground and the body tips back.
      this.hips.rotation.x = -1.1 * knock;
      this.hips.position.y = m.hipsY + (m.legR * 1.5 + 0.02 - m.hipsY) * knock;
    } else this.hips.rotation.x = 0;
    if (this.stars) { this.stars.visible = knock > 0.5 && u > 0.3; this.stars.rotation.y = t * 5; }
    if (A !== 'startle' && A !== 'dance' && A !== 'knocked') this.hips.position.y += Math.max(legLen(0), legLen(1)) - (m.thigh + m.shin) + tip * 0.025;
    const smile = st('smile', P.smile), mo = st('mouth', P.mouth), puff = st('puff', P.puff);
    this.smile.scale.set(1, 0.6 + smile * 0.6, 1); this.smile.visible = mo < 0.2;
    this.mouth.scale.set(0.6 + mo * 0.5, Math.max(0.001, mo * 1.2), 1); this.mouth.visible = mo >= 0.08;
    for (const c of this.cheeks) c.scale.setScalar(0.85 + smile * 0.3 + puff * 0.6);
    if (this.moustache) { this.moustache.rotation.z = Math.sin(t * 7) * 0.02 * (1 + puff * 3); this.moustache.scale.y = 1 + puff * 0.15; }
    if (this.whistle) {
      // While being blown, the whistle rides up to his lips.
      const k = A === 'whistle' ? clamp(-S.shXR.v / 1.7, 0, 1) : 0, R = m.headR;
      this.whistle.position.lerpVectors(this.whistleRest, new THREE.Vector3(0, m.neck + R * 0.4, R * 1.05), k);
    }
    const ex = st('eyeX', this.glance.x * 0.35), ey = st('eyeY', this.glance.y * 0.3);
    for (const e of this.eyes) {
      e.look.rotation.set(-ey, ex, 0);
      const l = st('lid', lid);
      e.lid.rotation.x = -0.6 + (1 - l) * 1.35 - this.wide * 0.3;
      e.lowLid.rotation.x = 0.2 - smile * 0.25 - puff * 0.25;
      const b = st(e.s < 0 ? 'browL' : 'browR', Math.min(this.browMax ?? 9, e.s < 0 ? P.browL : P.browR));
      e.brow.position.y = e.browY + b * 0.03; e.brow.rotation.z = Math.PI / 2 + e.s * (-0.15 + b * 0.25);
    }
    this.secondary(dt, st('hairUp', P.hairUp));
    if (this.beacon) {
      const b = this.beacon; b.on += ((b.want ? 1 : 0) - b.on) * Math.min(1, dt * 6);
      if (!b.external) b.spin.rotation.y += dt * 9 * b.on;
      for (const l of b.lens) l.emissiveIntensity = 0.15 + b.on * 4;
      // The glass glows with whichever face is toward you (roughly: red, then blue, as it turns).
      const red = 0.5 + 0.5 * Math.sin(b.spin.rotation.y * 2);
      b.glass.emissive.setRGB(b.on * 0.5 * red, 0, b.on * 0.5 * (1 - red));
    }
  }

  // Secondary motion: hair, scarf tails, pompoms, the helmet's knob and the coat's skirt lag
  // behind and swing.
  secondary(dt, hairUp) {
    const p = new THREE.Vector3(); this.head.getWorldPosition(p);
    const v = p.clone().sub(this.prevPos).divideScalar(dt); if (this.prevPos.lengthSq() === 0) v.set(0, 0, 0);
    const acc = v.clone().sub(this.vel).divideScalar(dt); this.prevPos.copy(p); this.vel.copy(v);
    this.acc.lerp(acc.clampLength(0, 30), Math.min(1, dt * 20));
    const yaw = this.root.rotation.y + this.hips.rotation.y + this.torso.rotation.y + this.head.rotation.y;
    const ax = this.acc.x * Math.cos(yaw) - this.acc.z * Math.sin(yaw), az = this.acc.x * Math.sin(yaw) + this.acc.z * Math.cos(yaw), ay = this.acc.y;
    const tilt = this.head.rotation.z + this.torso.rotation.z, nod = this.head.rotation.x + this.torso.rotation.x;
    for (const h of this.hairLinks) {
      const g = 0.02 + h.k * 0.012;
      h.g.rotation.x = h.x.step(az * g - nod * 0.4 + ay * 0.004 * (h.k + 1) - hairUp * 0.2 * (h.k === 0 ? -1 : 1), dt);
      h.g.rotation.z = h.z.step(-ax * g + tilt * 0.5, dt);
      h.g.scale.y = 1 + hairUp * 0.25;
    }
    for (const tl of this.tails) tl.segs.forEach((sgm, i) => {
      const w = 0.03 * (i + 1);
      sgm.g.rotation.x = sgm.x.step(clamp(-az * w * 0.6 + 0.15 + (i ? 0.08 : 0.35) - nod * 0.3, -0.4, 1.4), dt);
      sgm.g.rotation.z = sgm.z.step(clamp(ax * w * 0.5 - tilt * 0.4 + Math.sin(this.t * 1.7 + i + tl.side) * 0.05, -0.9, 0.9), dt);
    });
    for (const pm of this.poms) {
      pm.pivot.rotation.x = pm.x.step(az * 0.03 - nod * 0.5 + ay * 0.01, dt);
      pm.pivot.rotation.z = pm.z.step(-ax * 0.03 - tilt * 0.6, dt);
    }
    if (this.knob) { this.knob.g.rotation.x = this.knob.x.step(az * 0.02 - nod * 0.6 + ay * 0.01, dt); this.knob.g.rotation.z = this.knob.z.step(-ax * 0.02 - tilt * 0.7, dt); }
    if (this.rig.skirt) this.rig.skirt.rotation.x = clamp(-az * 0.008, -0.15, 0.15);
  }
}

// ---------- far away: one mesh per townsperson ----------
// Beyond a few dozen metres a townsperson is a handful of pixels: one merged, vertex-coloured mesh in its
// outfit's colours (no joints), bobbing as it goes.
const FAR_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
const DEFAULT_COLOR = { sweater: '#c8423a', greatcoat: '#1f2f5c', stockings: '#3c6fa8', trousers: '#1f2f5c', curly: '#5b3d27', shiny: '#121214', mittens: '#2f6b33', gloves: '#f4f2ea', spiral: '#f0a13a', tuft: '#7a5a3a', helmet: '#1f2f5c', earmuffs: '#8a5a9e', bobble: '#d9483b' };
const colorOf = (pick) => { if (!pick) return null; const [id, o] = pickOf(pick); return id === 'none' ? null : o.color ?? o.b ?? o.band ?? DEFAULT_COLOR[id] ?? '#888888'; };
export function buildFar(spec) {
  const m = measure(spec.body), o = spec.outfit ?? {}, parts = [];
  const add = (geo, color, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
    geo.scale(sx, sy, sz); geo.translate(x, y, z);
    for (const a of Object.keys(geo.attributes)) if (!['position', 'normal'].includes(a)) geo.deleteAttribute(a);
    const g = geo.index ? geo.toNonIndexed() : geo, c = new THREE.Color(color), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); parts.push(g);
  };
  const top = colorOf(o.top) ?? '#c8423a', legs = colorOf(o.legs) ?? '#3c6fa8', feet = colorOf(o.feet) ?? '#5b3d27', skin = spec.skin ?? '#f2c9a5', hands = colorOf(o.hands) ?? top;
  const hy = m.hipsY;
  for (const s of [-1, 1]) {
    add(new THREE.CylinderGeometry(m.legR * 1.1, m.legR, m.thigh + m.shin, 6), legs, s * m.hipW, hy - (m.thigh + m.shin) / 2);
    add(new THREE.SphereGeometry(0.075, 6, 4), feet, s * m.hipW, 0.04, 0.04, 0.9, 0.6, 1.5);
    add(new THREE.CylinderGeometry(m.armR, m.armR * 0.9, m.upperArm + m.foreArm, 6), top, s * (m.shoulderX + 0.02), hy + m.shoulderY - (m.upperArm + m.foreArm) / 2, 0, 1, 1, 1);
    add(new THREE.SphereGeometry(0.05, 6, 4), hands, s * (m.shoulderX + 0.02), hy + m.shoulderY - m.upperArm - m.foreArm);
  }
  add(new THREE.LatheGeometry(m.prof.map(([r, v]) => new THREE.Vector2(r ? r * m.R + 0.01 : 0, v * m.T)), 10), top, 0, hy);
  if (pickOf(o.top ?? 'x')[0] === 'greatcoat') add(new THREE.CylinderGeometry(m.rAt(0.02) + 0.01, m.hipW + m.legR * 2.6, m.thigh * 0.78, 10, 1, true), top, 0, hy - m.thigh * 0.39);
  const R = m.headR, headY = hy + m.T * 0.93 + m.neck + R * 0.81;
  add(new THREE.SphereGeometry(R, 10, 8), skin, 0, headY);
  const hw = pickOf(o.headwear ?? 'none')[0], hair = pickOf(o.hair ?? 'none')[0];
  if (hw === 'helmet') add(new THREE.ConeGeometry(R * 0.92, R * 1.9, 10), colorOf(o.headwear), 0, headY + R * 1.35);
  else if (hw === 'bobble') { add(new THREE.SphereGeometry(R * 1.0, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), colorOf(o.headwear), 0, headY + R * 0.35); add(new THREE.SphereGeometry(R * 0.26, 6, 4), '#f4efe4', 0, headY + R * 1.55); }
  else if (hair === 'spiral') add(new THREE.ConeGeometry(R * 0.25, R * 2.2, 6), colorOf(o.hair), 0, headY + R * 1.8);
  if (hw === 'earmuffs') for (const s of [-1, 1]) add(new THREE.SphereGeometry(R * 0.33, 6, 4), '#f7f2ea', s * R, headY, 0, 0.6, 1, 1);
  const g = mergeGeometries(parts); g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, FAR_MAT); mesh.receiveShadow = false;
  return mesh;
}

// ---------- a villager from a seed: a random body and a random outfit ----------
const PAL = {
  skin: ['#f2c9a5', '#eebfa0', '#e3a982', '#c98a62', '#9b6444', '#f6d3b8'],
  eyes: ['#4a8a3a', '#3a5a8a', '#6a4a2a', '#2f7f7a', '#7a4a8a'],
  wool: ['#c8423a', '#e07a2e', '#f2c14e', '#3fa7a0', '#2f6bb0', '#7a4a9e', '#d65a8a', '#4f8a3a', '#b0302f', '#e8d6b0'],
  coat: ['#2f4a7a', '#6a2a3a', '#2f5a3a', '#7a5a3a', '#4a3a6a', '#8a3a2a'],
  hair: ['#f0a13a', '#7a5a3a', '#3a2a1a', '#c8c0b8', '#d8642a', '#f2d27a', '#a83a2a'],
  stripe: ['#ffffff', '#f2c14e', '#f4efe4'],
};
export function randomVillager(seed) {
  let a = (seed * 2654435761) >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const girth = 0.8 + r() * 0.65, height = 0.82 + r() * 0.38;
  const wool = pick(PAL.wool), wool2 = pick(PAL.wool.filter((c) => c !== wool)), coat = r() < 0.2;
  const hairC = pick(PAL.hair), hw = r();
  return {
    name: 'Villager', body: { height, girth, shape: pick(['pear', 'pear', 'round', 'slim', 'barrel']), head: 0.94 + r() * 0.14 },
    skin: pick(PAL.skin), eyes: pick(PAL.eyes), brow: hairC === '#c8c0b8' ? '#a8a098' : '#6a4a2a', persona: 'cheery',
    outfit: {
      top: coat ? ['greatcoat', { color: pick(PAL.coat), trim: pick(['#3a2a1a', '#f4efe4', '#d8b04a']), civil: true }] : ['sweater', { color: wool, buttons: pick(['#f2c14e', '#ffffff', '#3a2a1a']) }],
      legs: r() < 0.65 ? ['stockings', { a: pick(PAL.stripe), b: wool2 }] : ['trousers', { color: pick(PAL.coat), stripe: pick(PAL.coat) }],
      feet: r() < 0.7 ? ['curly', { color: pick(['#5b3d27', '#7a2a2a', '#2a3a5a', '#3a2a1a']) }] : 'shiny',
      hands: r() < 0.7 ? ['mittens', { color: wool2 }] : ['gloves', { color: pick(['#f4f2ea', '#3a2a1a', wool2]) }],
      neck: r() < 0.6 ? ['scarf', { a: wool2, b: pick(PAL.wool) }] : null,
      hair: r() < 0.6 ? ['spiral', { color: hairC }] : ['tuft', { color: hairC }],
      headwear: hw < 0.35 ? ['earmuffs', { muff: '#f7f2ea', band: pick(PAL.wool) }] : hw < 0.7 ? ['bobble', { color: wool2, band: '#f4efe4', pom: pick(PAL.stripe) }] : null,
      face: girth > 1.15 && r() < 0.35 ? ['moustache', { color: hairC }] : null,
      extras: [],
    },
  };
}
