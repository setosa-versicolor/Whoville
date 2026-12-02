// A Who: one of the townsfolk. An original design in the storybook spirit: small and round,
// a pear-shaped body in a cable-knit sweater with three big buttons, a tall springy spiral of
// hair, fluffy earmuffs, big bright eyes under expressive brows, rosy cheeks and a button nose,
// striped stockings, curly-toed boots, mittens, and a long striped scarf.
//
// Everything moves procedurally, every joint chasing its target on a damped spring so actions
// blend, overlap and settle with weight:
//   idle     breathing, weight shifts, blinks, glances about, now and then a happy little hop
//   walk     a bouncy toddling stride with planted feet, swinging mittens, a bob and a sway
//   wave     a big two-stage wave, rising on tiptoe, head tilted, a beaming smile
//   carol    swaying side to side and singing (mouth, brows, little bounce on the beat)
//   startle  a jump in the air, hair standing on end, eyes wide, then a relieved sigh
// Secondary motion on top: the hair spiral and scarf tails lag and swing (chains of springs),
// the earmuff pompoms bob, the belly squashes and stretches with every step.
//
// Coordinates: three.js, y up, the Who faces +z; feet at y = 0. Height about 1.3 m.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => u * u * (3 - 2 * u);
class Spring {
  constructor(v = 0, k = 90, zeta = 0.55) { this.v = v; this.vel = 0; this.k = k; this.c = 2 * Math.sqrt(k) * zeta; }
  step(target, dt) { const n = dt > 1 / 60 ? 3 : 1, h = dt / n; for (let i = 0; i < n; i++) { this.vel += (this.k * (target - this.v) - this.c * this.vel) * h; this.v += this.vel * h; } return this.v; }
}

// ---------- textures, drawn once ----------
function canvasTex(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 4;
  return t;
}
// Knit: rows of little V stitches, a cable twisting up the middle of each panel.
function knitTex(base, dark, light) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const sw = 16, sh = 12;
    for (let y = 0; y < h; y += sh) for (let x = 0; x < w; x += sw) {
      const cable = Math.abs(((x / sw) % 8) - 3.5) < 1;
      g.strokeStyle = cable ? light : dark; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x + 2, y + 1); g.lineTo(x + sw / 2, y + sh - 1); g.lineTo(x + sw - 2, y + 1); g.stroke();
      g.strokeStyle = light; g.lineWidth = 1; g.globalAlpha = 0.5;
      g.beginPath(); g.moveTo(x + 3, y); g.lineTo(x + sw / 2, y + sh - 3); g.stroke(); g.globalAlpha = 1;
    }
    // Twisted cables: S-curves where the light stitches run.
    g.strokeStyle = light; g.lineWidth = 5; g.globalAlpha = 0.55;
    for (let cx = 3.5 * sw + sw / 2; cx < w; cx += 8 * sw) for (let y = 0; y < h; y += 48) { g.beginPath(); g.moveTo(cx - 8, y); g.bezierCurveTo(cx + 12, y + 16, cx - 12, y + 32, cx + 8, y + 48); g.stroke(); }
    g.globalAlpha = 1;
  }, [3, 2]);
}
const stripeTex = (a, b, n) => canvasTex(16, 128, (g, w, h) => { for (let k = 0; k < n; k++) { g.fillStyle = k % 2 ? a : b; g.fillRect(0, (k * h) / n, w, h / n + 1); } });
const fuzzTex = (base, hi) => canvasTex(128, 128, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { g.strokeStyle = Math.random() < 0.5 ? hi : 'rgba(0,0,0,0.12)'; g.lineWidth = 1; const x = Math.random() * w, y = Math.random() * h, a = Math.random() * 6.28; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5); g.stroke(); }
});

// A tube of varying radius along a curve (hair, toe curls, scarf).
function taperTube(points, r0, r1, radial = 10, color) {
  const curve = new THREE.CatmullRomCurve3(points), n = points.length * 6;
  const frames = curve.computeFrenetFrames(n, false), pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = curve.getPointAt(t), N = frames.normals[i], B = frames.binormals[i], r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) { const a = (j / radial) * Math.PI * 2; pos.push(p.x + r * (Math.cos(a) * N.x + Math.sin(a) * B.x), p.y + r * (Math.cos(a) * N.y + Math.sin(a) * B.y), p.z + r * (Math.cos(a) * N.z + Math.sin(a) * B.z)); }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j; idx.push(a, a + radial + 1, a + 1, a + 1, a + radial + 1, a + radial + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export const WHO_LOOK = {
  sweater: '#c8423a', sweaterDark: '#8e2b25', sweaterLight: '#e9776c', buttons: '#f2c14e',
  skin: '#f2c9a5', cheek: '#ef7f8a', hair: '#f0a13a', hairDark: '#c26e1c',
  stockA: '#ffffff', stockB: '#3c6fa8', boots: '#5b3d27', mitten: '#2f6b33',
  scarfA: '#f2c14e', scarfB: '#3fa7a0', muff: '#f7f2ea', muffBand: '#8a5a9e', eyes: '#4a8a3a',
};

export class Who {
  constructor(look = WHO_LOOK) {
    const L = this.look = look;
    const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });
    const M = {
      sweater: std({ map: knitTex(L.sweater, L.sweaterDark, L.sweaterLight), roughness: 0.95 }),
      cuff: std({ map: stripeTex(L.sweaterDark, L.sweater, 8), roughness: 0.95 }),
      skin: std({ color: L.skin, roughness: 0.6 }),
      cheek: new THREE.MeshBasicMaterial({ color: L.cheek, transparent: true, opacity: 0.55, depthWrite: false }),
      hair: std({ color: L.hair, roughness: 0.55, flatShading: false }),
      hairDark: std({ color: L.hairDark, roughness: 0.6 }),
      stock: std({ map: stripeTex(L.stockA, L.stockB, 10), roughness: 0.9 }),
      boot: std({ color: L.boots, roughness: 0.45 }),
      sole: std({ color: '#2b1c12', roughness: 0.7 }),
      mitten: std({ map: fuzzTex(L.mitten, 'rgba(255,255,255,0.25)'), roughness: 1 }),
      button: std({ color: L.buttons, roughness: 0.3, metalness: 0.2 }),
      scarf: std({ map: stripeTex(L.scarfA, L.scarfB, 12), roughness: 0.95, side: THREE.DoubleSide }),
      muff: std({ map: fuzzTex(L.muff, 'rgba(200,190,180,0.6)'), roughness: 1 }),
      band: std({ color: L.muffBand, roughness: 0.4, metalness: 0.3 }),
      white: std({ color: '#fbfbf6', roughness: 0.25 }),
      iris: std({ color: L.eyes, roughness: 0.3 }),
      pupil: new THREE.MeshBasicMaterial({ color: '#111' }),
      glint: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
      dark: std({ color: '#3a1f1a', roughness: 0.6 }),
      mouth: new THREE.MeshBasicMaterial({ color: '#5a1a22' }),
      tongue: std({ color: '#e05a6a', roughness: 0.5 }),
      brow: std({ color: L.hairDark, roughness: 0.8 }),
    };
    this.M = M;
    const mesh = (g, m, parent, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };

    const root = this.root = new THREE.Group();
    const hips = this.hips = new THREE.Group(); hips.position.y = 0.46; root.add(hips);
    // ---- body: a pear in a sweater (a lathe), with a ribbed hem and three big buttons ----
    const torso = this.torso = new THREE.Group(); hips.add(torso);
    const prof = [[0.0, -0.06], [0.17, -0.05], [0.245, 0.04], [0.265, 0.14], [0.25, 0.26], [0.21, 0.37], [0.155, 0.46], [0.09, 0.52], [0.0, 0.54]];
    const bodyGeo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 32);
    this.belly = mesh(bodyGeo, M.sweater, torso);
    const hem = mesh(new THREE.TorusGeometry(0.205, 0.035, 8, 32), M.cuff, torso); hem.rotation.x = Math.PI / 2; hem.position.y = -0.035;
    [0.31, 0.2, 0.09].forEach((y, i) => {
      const r = prof.reduce((best, [pr, py], k) => (k && y >= prof[k - 1][1] && y <= py ? prof[k - 1][0] + ((pr - prof[k - 1][0]) * (y - prof[k - 1][1])) / (py - prof[k - 1][1]) : best), 0.25);
      const b = mesh(new THREE.CylinderGeometry(0.03 + i * 0.004, 0.03 + i * 0.004, 0.018, 16), M.button, torso); b.rotation.x = Math.PI / 2; b.position.set(0, y, r + 0.004);
      for (const dx of [-0.009, 0.009]) { const hole = mesh(new THREE.SphereGeometry(0.004, 5, 4), M.dark, b, false); hole.position.set(dx, 0.01, 0); }
    });
    // ---- neck, scarf ----
    const neck = this.neck = new THREE.Group(); neck.position.y = 0.5; torso.add(neck);
    mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.1, 12), M.skin, neck).position.y = 0.03;
    const wrap = mesh(new THREE.TorusGeometry(0.095, 0.045, 10, 24), M.scarf, neck); wrap.rotation.x = Math.PI / 2; wrap.position.y = 0.02; wrap.scale.set(1, 1, 1.25);
    const knot = mesh(new THREE.SphereGeometry(0.05, 12, 10), M.scarf, neck); knot.position.set(0.05, 0.0, 0.1);
    // Scarf tails: chains of flat segments, each on its own spring (see secondary()).
    this.tails = [0, 1].map((k) => {
      const segs = [], n = 5; let parent = new THREE.Group(); parent.position.set(0.05 + k * 0.03, -0.01, 0.12); neck.add(parent);
      const base = parent;
      for (let i = 0; i < n; i++) {
        const piece = new THREE.Group(); piece.position.y = i ? -0.075 : 0; parent.add(piece);
        const s = mesh(new THREE.BoxGeometry(0.075 - i * 0.004, 0.08, 0.012), M.scarf, piece); s.position.y = -0.04;
        if (i === n - 1) for (let f = -2; f <= 2; f++) { const fr = mesh(new THREE.BoxGeometry(0.008, 0.035, 0.008), M.scarf, piece); fr.position.set(f * 0.014, -0.095, 0); }
        segs.push({ g: piece, x: new Spring(0, 70, 0.35), z: new Spring(0, 70, 0.35) }); parent = piece;
      }
      base.rotation.z = (k ? -0.15 : 0.1);
      return { base, segs, side: k ? 1 : -1 };
    });
    // ---- head ----
    const head = this.head = new THREE.Group(); head.position.y = 0.085; neck.add(head);
    const skull = mesh(new THREE.SphereGeometry(0.21, 32, 24), M.skin, head); skull.scale.set(1, 0.94, 0.95); skull.position.y = 0.17;
    // Cheeks: soft rosy discs, and the jowls that puff when smiling.
    this.cheeks = [-1, 1].map((s) => { const c = mesh(new THREE.CircleGeometry(0.045, 20), M.cheek, head, false); c.position.set(s * 0.12, 0.12, 0.172); c.rotation.y = s * 0.55; return c; });
    // Button nose.
    const nose = this.nose = mesh(new THREE.SphereGeometry(0.038, 16, 12), std({ color: '#f0a07f', roughness: 0.4 }), head); nose.position.set(0, 0.15, 0.205); nose.scale.set(1.1, 0.9, 1);
    // Eyes: whites, irises, pupils, two catchlights; lids that blink; brows that act.
    this.eyes = [-1, 1].map((s) => {
      const eye = new THREE.Group(); eye.position.set(s * 0.075, 0.215, 0.165); head.add(eye);
      const white = mesh(new THREE.SphereGeometry(0.052, 20, 16), M.white, eye); white.scale.set(0.9, 1.1, 0.75);
      const look = new THREE.Group(); eye.add(look);
      const iris = mesh(new THREE.SphereGeometry(0.03, 16, 12), M.iris, look, false); iris.position.z = 0.03; iris.scale.set(1, 1, 0.5);
      const pupil = mesh(new THREE.SphereGeometry(0.017, 12, 10), M.pupil, look, false); pupil.position.z = 0.043; pupil.scale.set(1, 1, 0.4);
      const g1 = mesh(new THREE.SphereGeometry(0.007, 8, 6), M.glint, look, false); g1.position.set(-0.01, 0.012, 0.05);
      const g2 = mesh(new THREE.SphereGeometry(0.0035, 6, 4), M.glint, look, false); g2.position.set(0.009, -0.008, 0.05);
      const lid = mesh(new THREE.SphereGeometry(0.056, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.skin, eye, false); lid.scale.set(0.92, 1.12, 0.8);
      const lowLid = mesh(new THREE.SphereGeometry(0.055, 20, 8, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38), M.skin, eye, false); lowLid.scale.set(0.92, 1.12, 0.8);
      const brow = mesh(new THREE.CapsuleGeometry(0.012, 0.06, 4, 8), M.brow, head, false); brow.rotation.z = Math.PI / 2; brow.position.set(s * 0.078, 0.29, 0.17);
      return { eye, look, lid, lowLid, brow, s };
    });
    // Mouth: a smile curve (a thin tube) and an open mouth (a dark oval with a tongue) that grows.
    const smile = this.smile = mesh(taperTube([new THREE.Vector3(-0.07, 0.11, 0.17), new THREE.Vector3(-0.035, 0.085, 0.19), new THREE.Vector3(0.035, 0.085, 0.19), new THREE.Vector3(0.07, 0.11, 0.17)], 0.007, 0.007, 6), M.dark, head, false);
    const mouth = this.mouth = new THREE.Group(); mouth.position.set(0, 0.082, 0.188); head.add(mouth);
    mesh(new THREE.SphereGeometry(0.04, 16, 12), M.mouth, mouth, false).scale.set(1.1, 1, 0.35);
    const tongue = mesh(new THREE.SphereGeometry(0.025, 12, 8), M.tongue, mouth, false); tongue.position.set(0, -0.02, 0.006); tongue.scale.set(1, 0.6, 0.4);
    mouth.scale.set(0.001, 0.001, 0.001);
    // Ears and earmuffs: a shiny band over the top, a fluffy muff with a pompom over each ear.
    for (const s of [-1, 1]) { const ear = mesh(new THREE.SphereGeometry(0.04, 12, 10), M.skin, head); ear.position.set(s * 0.205, 0.17, 0); ear.scale.set(0.5, 1, 0.8); }
    const band = mesh(new THREE.TorusGeometry(0.228, 0.012, 8, 32, Math.PI), M.band, head); band.position.y = 0.17;   // ear to ear, over the top
    this.poms = [-1, 1].map((s) => {
      const muff = mesh(new THREE.SphereGeometry(0.07, 18, 14), M.muff, head); muff.position.set(s * 0.215, 0.17, 0); muff.scale.set(0.6, 1, 1);
      const pivot = new THREE.Group(); pivot.position.set(s * 0.255, 0.17, 0); head.add(pivot);
      const pom = mesh(new THREE.SphereGeometry(0.03, 12, 10), M.muff, pivot); pom.position.set(s * 0.015, -0.03, 0);
      return { pivot, s, x: new Spring(0, 60, 0.3), z: new Spring(0, 60, 0.3) };
    });
    // Hair: a tall, springy spiral rising from the crown into a curl, in three links that sway,
    // plus a fringe of little tufts round the crown.
    this.hairLinks = [];
    let parent = head, base = new THREE.Vector3(0, 0.36, -0.02);
    const spiral = (t0, t1, n) => { const pts = []; for (let i = 0; i <= n; i++) { const t = t0 + ((t1 - t0) * i) / n, a = t * Math.PI * 2 * 1.6; const R = 0.035 + 0.055 * Math.sin(Math.PI * Math.min(1, t * 1.2)); pts.push(new THREE.Vector3(Math.cos(a) * R, t * 0.42, Math.sin(a) * R)); } return pts; };
    const parts = [[0, 0.34], [0.34, 0.68], [0.68, 1]];
    parts.forEach(([t0, t1], k) => {
      const link = new THREE.Group(); link.position.copy(k ? new THREE.Vector3(0, (parts[k - 1][1] - parts[k - 1][0]) * 0.42, 0) : base); parent.add(link);
      const pts = spiral(t0, t1, 10).map((p) => p.sub(new THREE.Vector3(0, t0 * 0.42, 0)));
      mesh(taperTube(pts, 0.058 - t0 * 0.04, 0.058 - t1 * 0.04, 12), k % 2 ? M.hairDark : M.hair, link);
      this.hairLinks.push({ g: link, x: new Spring(0, 80 - k * 15, 0.3), z: new Spring(0, 80 - k * 15, 0.3), k }); parent = link;
    });
    const curl = []; for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 1.8; curl.push(new THREE.Vector3(Math.cos(a) * 0.05 - 0.05, 0.14 + Math.sin(a) * 0.05, 0)); }
    mesh(taperTube(curl, 0.014, 0.006, 8), M.hair, parent);
    // A cap of hair over the crown, a fringe of swoopy bangs, and tufts poking out round it.
    const cap = mesh(new THREE.SphereGeometry(0.218, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), M.hair, head); cap.position.y = 0.17; cap.scale.set(1, 0.98, 0.97); cap.rotation.x = -0.18;
    for (let k = 0; k < 7; k++) { const a = -0.9 + (k / 6) * 1.8, bang = []; for (let i = 0; i <= 6; i++) { const u = i / 6; bang.push(new THREE.Vector3(Math.sin(a) * (0.2 - u * 0.02) + u * 0.03, 0.3 - u * 0.07 + Math.sin(u * 3) * 0.01, Math.cos(a) * (0.17 + u * 0.03))); } mesh(taperTube(bang, 0.024, 0.006, 8), k % 2 ? M.hairDark : M.hair, head); }
    for (let k = 0; k < 9; k++) { const a = (k / 9) * Math.PI * 2, tuft = mesh(new THREE.ConeGeometry(0.03, 0.09, 6), k % 2 ? M.hair : M.hairDark, head); tuft.position.set(Math.cos(a) * 0.09, 0.34, Math.sin(a) * 0.09 - 0.02); tuft.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6); }
    // ---- arms: sleeves with striped cuffs, mittens with thumbs ----
    this.arms = [-1, 1].map((s) => {
      const shoulder = new THREE.Group(); shoulder.position.set(s * 0.17, 0.4, 0); torso.add(shoulder);
      const up = mesh(new THREE.CapsuleGeometry(0.05, 0.14, 6, 12), M.sweater, shoulder); up.position.y = -0.1;
      const elbow = new THREE.Group(); elbow.position.y = -0.2; shoulder.add(elbow);
      const lo = mesh(new THREE.CapsuleGeometry(0.046, 0.12, 6, 12), M.sweater, elbow); lo.position.y = -0.08;
      const cuff = mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 14), M.cuff, elbow); cuff.position.y = -0.17;
      const hand = new THREE.Group(); hand.position.y = -0.2; elbow.add(hand);
      const mitt = mesh(new THREE.SphereGeometry(0.058, 16, 12), M.mitten, hand); mitt.scale.set(0.85, 1.1, 0.75); mitt.position.y = -0.04;
      const thumb = mesh(new THREE.CapsuleGeometry(0.02, 0.03, 4, 8), M.mitten, hand); thumb.position.set(-s * 0.04, -0.02, 0.025); thumb.rotation.z = -s * 0.7;
      return { shoulder, elbow, hand, s };
    });
    // ---- legs: striped stockings, curly-toed boots ----
    this.legs = [-1, 1].map((s) => {
      const hip = new THREE.Group(); hip.position.set(s * 0.11, 0.0, 0); hips.add(hip);
      const th = mesh(new THREE.CapsuleGeometry(0.045, 0.14, 6, 12), M.stock, hip); th.position.y = -0.1;
      const knee = new THREE.Group(); knee.position.y = -0.21; hip.add(knee);
      const sh = mesh(new THREE.CapsuleGeometry(0.04, 0.13, 6, 12), M.stock, knee); sh.position.y = -0.09;
      const ankle = new THREE.Group(); ankle.position.y = -0.19; knee.add(ankle);
      const boot = mesh(new THREE.SphereGeometry(0.075, 16, 12), M.boot, ankle); boot.scale.set(0.85, 0.65, 1.5); boot.position.set(0, -0.015, 0.045);
      const cuffB = mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.06, 14), M.boot, ankle); cuffB.position.y = 0.02;
      const sole = mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.02, 16), M.sole, ankle); sole.scale.set(1, 1, 1.6); sole.position.set(0, -0.055, 0.04);
      const toe = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI * 1.5; toe.push(new THREE.Vector3(0, -0.01 + 0.06 - Math.cos(a) * 0.06 + (1 - i / 10) * 0, 0.15 + Math.sin(a) * 0.05 - (i / 10) * 0.02)); }
      mesh(taperTube(toe, 0.03, 0.008, 8), M.boot, ankle);
      return { hip, knee, ankle, s };
    });

    // ---- springs for every animated value ----
    const sp = (k = 120, z = 0.6) => new Spring(0, k, z);
    this.S = {};
    for (const k of ['hipY', 'hipX', 'hipZ', 'hipRY', 'torsoX', 'torsoZ', 'torsoRY', 'headX', 'headY', 'headZ', 'squash', 'smile', 'mouth', 'browL', 'browR', 'hairUp', 'eyeX', 'eyeY', 'lid', 'tip']) this.S[k] = sp(k === 'squash' ? 200 : k.startsWith('eye') ? 400 : 120, k === 'squash' ? 0.3 : 0.6);
    for (const a of ['L', 'R']) for (const j of ['shX', 'shZ', 'shY', 'el']) this.S[j + a] = sp(110, 0.55);
    this.S.lid.v = 1;
    this.t = 0; this.action = 'idle'; this.actionT = 0; this.blinkT = 1.5; this.glance = { x: 0, y: 0, t: 1 };
    this.prevPos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.acc = new THREE.Vector3(); this.phase = 0;
  }

  // Start an action: 'idle', 'walk', 'wave', 'carol', 'startle'. One-shots return to idle.
  play(action) { this.action = action; this.actionT = 0; }

  // dt: seconds. move: { speed } in m/s when walking (the caller moves root along its facing).
  update(dt, { speed = 0 } = {}) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.t += dt; this.actionT += dt;
    const t = this.t, S = this.S, A = this.action, u = this.actionT;
    const P = {   // pose targets, built up below
      hipY: 0, hipX: 0, hipZ: 0, hipRY: 0, torsoX: 0.04, torsoZ: 0, torsoRY: 0, headX: 0, headY: 0, headZ: 0,
      squash: 0, smile: 0.6, mouth: 0, browL: 0, browR: 0, hairUp: 0, tip: 0,
      shXL: 0.05, shZL: -0.18, shYL: 0, elL: -0.25, shXR: 0.05, shZR: 0.18, shYR: 0, elR: -0.25,
      legs: [{ hip: 0, knee: 0, ankle: 0 }, { hip: 0, knee: 0, ankle: 0 }],
    };
    // Idle underneath everything: breathing, a slow weight shift, the odd happy hop.
    const breathe = Math.sin(t * 2.2);
    P.squash += breathe * 0.012; P.torsoX += breathe * 0.01;
    const shift = Math.sin(t * 0.55);
    P.hipZ += shift * 0.035; P.torsoZ -= shift * 0.04; P.headZ += shift * 0.05;
    P.legs[0].hip += shift * 0.02; P.legs[1].hip -= shift * 0.02;

    if (A === 'idle') {
      // Glances about now and then; a happy bounce every so often.
      const hop = (t % 7.5) < 0.5 ? Math.sin(((t % 7.5) / 0.5) * Math.PI) : 0;
      P.hipY += hop * 0.03; P.squash -= hop * 0.04; P.smile = 0.6 + hop * 0.4;
      P.headY += this.glance.x * 0.6; P.headX += this.glance.y * 0.3;
    }
    if (A === 'walk') {
      const cycle = 0.82;
      this.phase = (this.phase + dt / cycle) % 1;
      const ph = this.phase * Math.PI * 2;
      // Legs: each swings forward (knee lifting) then plants and sweeps back under the body.
      [0, 1].forEach((i) => {
        const p = ph + i * Math.PI, sw = Math.sin(p);
        const swing = Math.max(0, Math.sin(p - Math.PI / 2 + Math.PI / 2 * 0));
        P.legs[i].hip = -sw * 0.5;
        P.legs[i].knee = Math.max(0, -Math.cos(p)) * 1.05 + 0.08;
        P.legs[i].ankle = sw * 0.25 - Math.max(0, -Math.cos(p)) * 0.3;
        void swing;
      });
      // Body: a bob twice a cycle, a sway over the planted foot, the hips twisting with the stride.
      const bob = Math.abs(Math.sin(ph));
      P.hipY += -0.025 + bob * 0.045; P.squash += (1 - bob) * 0.05 - 0.02;
      P.hipZ += Math.sin(ph) * 0.06; P.torsoZ -= Math.sin(ph) * 0.07; P.headZ += Math.sin(ph) * 0.06;
      P.hipRY += Math.sin(ph) * 0.1; P.torsoRY -= Math.sin(ph) * 0.18;
      P.torsoX += 0.08; P.headX -= 0.06;
      // Mittens swing against the legs, elbows bent, cheerful.
      P.shXL = Math.sin(ph) * 0.6; P.shXR = -Math.sin(ph) * 0.6; P.elL = -0.55; P.elR = -0.55;
      P.shZL = -0.25; P.shZR = 0.25; P.smile = 0.85;
      P.headY += this.glance.x * 0.25;
    }
    if (A === 'wave') {
      // Up on tiptoe, the right mitten up, a big wave from the elbow, head tilted, beaming.
      const k = smooth(clamp(u / 0.35, 0, 1)) * (1 - smooth(clamp((u - 2.6) / 0.5, 0, 1)));
      P.tip = k; P.hipY += k * 0.035;
      P.shXR = -2.5 * k + P.shXR * (1 - k); P.shZR = 0.55 * k + 0.18 * (1 - k); P.elR = -0.5 * k - 0.25 * (1 - k) + Math.sin(u * 13) * 0.55 * k;
      P.shYR = 0.3 * k; P.torsoZ += -0.12 * k; P.headZ += 0.22 * k; P.headY -= 0.15 * k;
      P.shZL = -0.35 * k - 0.18 * (1 - k); P.elL = -0.9 * k - 0.25 * (1 - k);
      P.smile = 0.6 + 0.4 * k; P.mouth = 0.35 * k; P.browL = 0.5 * k; P.browR = 0.5 * k;
      if (u > 3.2) this.play('idle');
    }
    if (A === 'carol') {
      // Swaying on the beat, hands clasped at the chest, singing with the whole face.
      const beat = t * Math.PI * 2 * 0.75, sway = Math.sin(beat);
      P.hipZ += sway * 0.05; P.torsoZ += sway * 0.12; P.headZ += sway * 0.2; P.headX -= 0.18;
      P.hipY += Math.abs(Math.cos(beat)) * 0.02;
      for (const s of ['L', 'R']) { P['shX' + s] = -0.9; P['el' + s] = -1.5; }
      P.shZL = 0.1; P.shZR = -0.1;
      const syll = Math.max(0, Math.sin(t * 9.4)) * (0.6 + 0.4 * Math.sin(t * 2.3));
      P.mouth = 0.25 + syll * 0.75; P.smile = 0.3; P.browL = 0.6 + syll * 0.3; P.browR = 0.6 + syll * 0.3;
      P.hairUp = 0.15;
    }
    if (A === 'startle') {
      // A hop in the air with everything flung up, a beat of wide-eyed alarm, then a sigh.
      const jump = u < 0.55 ? Math.sin((u / 0.55) * Math.PI) : 0;
      const alarm = smooth(clamp(u / 0.1, 0, 1)) * (1 - smooth(clamp((u - 1.4) / 0.6, 0, 1)));
      const sigh = u > 1.6 && u < 2.6 ? Math.sin(((u - 1.6) / 1.0) * Math.PI) : 0;
      P.hipY += jump * 0.22 - (u < 0.08 ? 0.05 : 0); P.squash -= jump * 0.12 - (u > 0.5 && u < 0.7 ? 0.1 : 0);
      for (const s of ['L', 'R']) { P['shX' + s] = -2.2 * alarm; P['el' + s] = -0.6 * alarm - 0.25; }
      P.shZL = -0.9 * alarm - 0.18; P.shZR = 0.9 * alarm + 0.18;
      P.legs[0].knee = 0.6 * jump; P.legs[1].knee = 0.9 * jump; P.legs[1].hip = -0.4 * jump;
      P.hairUp = alarm; P.mouth = 0.85 * alarm + 0.25 * sigh; P.smile = 0.6 - alarm * 0.9; P.browL = alarm * 1.2; P.browR = alarm * 1.2;
      P.headX -= alarm * 0.15 - sigh * 0.25; P.torsoX += sigh * 0.12; P.squash -= sigh * 0.05;
      this.wide = alarm;
      if (u > 3) this.play('idle');
    } else this.wide = 0;

    // Glances: a new place to look every couple of seconds (eyes first, the head follows).
    this.glance.t -= dt;
    if (this.glance.t < 0) { this.glance = { x: (Math.random() - 0.5) * 1.2, y: (Math.random() - 0.5) * 0.5, t: 1.2 + Math.random() * 2.4 }; }
    // Blinks (doubles now and then), and wide eyes when startled.
    this.blinkT -= dt;
    let lid = 1 - this.wide * -0.15;
    if (this.blinkT < 0.12) lid = this.blinkT < 0 ? 1 : Math.abs(this.blinkT - 0.06) / 0.06;
    if (this.blinkT < 0) this.blinkT = Math.random() < 0.2 ? 0.25 : 2 + Math.random() * 3.5;

    // ---- apply through the springs ----
    const st = (k, v) => S[k].step(v, dt);
    this.hips.position.y = 0.46 + st('hipY', P.hipY);
    this.hips.position.x = st('hipX', P.hipX);
    this.hips.rotation.z = st('hipZ', P.hipZ) * 0.5;
    this.hips.rotation.y = st('hipRY', P.hipRY);
    this.torso.rotation.set(st('torsoX', P.torsoX), st('torsoRY', P.torsoRY), st('torsoZ', P.torsoZ));
    const sq = st('squash', P.squash);
    this.belly.scale.set(1 - sq * 0.6, 1 + sq, 1 - sq * 0.6);
    this.neck.position.y = 0.5 * (1 + sq);
    this.head.rotation.set(st('headX', P.headX), st('headY', P.headY), st('headZ', P.headZ));
    for (const a of this.arms) {
      const s = a.s < 0 ? 'L' : 'R';
      a.shoulder.rotation.set(st('shX' + s, P['shX' + s]), st('shY' + s, P['shY' + s]), st('shZ' + s, P['shZ' + s]));
      a.elbow.rotation.x = st('el' + s, P['el' + s]);
      a.hand.rotation.z = Math.sin(t * 1.3 + a.s) * 0.08;
    }
    const tip = st('tip', P.tip);
    this.legs.forEach((leg, i) => {
      const L0 = P.legs[i];
      leg.hip.rotation.x += (L0.hip - leg.hip.rotation.x) * Math.min(1, dt * 18);
      leg.knee.rotation.x += (L0.knee - leg.knee.rotation.x) * Math.min(1, dt * 18);
      leg.ankle.rotation.x += (L0.ankle + tip * 0.5 - leg.ankle.rotation.x) * Math.min(1, dt * 18);
      leg.hip.rotation.z = -this.hips.rotation.z;   // feet stay under him as he sways
    });
    // Feet on the ground: bent knees lower the hips (the higher leg is the one in the air).
    const legLen = (i) => { const h = this.legs[i].hip.rotation.x, k = this.legs[i].knee.rotation.x; return 0.21 * Math.cos(h) + 0.19 * Math.cos(h - k); };
    if (this.action !== 'startle') this.hips.position.y += Math.max(legLen(0), legLen(1)) - 0.4 + tip * 0.025;
    // Face.
    const smile = st('smile', P.smile), mo = st('mouth', P.mouth);
    this.smile.scale.set(1, 0.6 + smile * 0.6, 1); this.smile.visible = mo < 0.2;
    this.mouth.scale.set(0.6 + mo * 0.5, Math.max(0.001, mo * 1.2), 1); this.mouth.visible = mo >= 0.08;
    for (const c of this.cheeks) c.scale.setScalar(0.85 + smile * 0.3);
    const ex = st('eyeX', this.glance.x * 0.35), ey = st('eyeY', this.glance.y * 0.3);
    for (const e of this.eyes) {
      e.look.rotation.set(-ey, ex, 0);
      const l = st('lid', lid);
      e.lid.rotation.x = -0.6 + (1 - l) * 1.35 - this.wide * 0.3;
      e.lowLid.rotation.x = 0.2 - smile * 0.25;
      const b = st(e.s < 0 ? 'browL' : 'browR', e.s < 0 ? P.browL : P.browR);
      e.brow.position.y = 0.29 + b * 0.03; e.brow.rotation.z = Math.PI / 2 + e.s * (-0.15 + b * 0.25);
    }
    this.secondary(dt, st('hairUp', P.hairUp));
  }

  // Secondary motion: the hair spiral, scarf tails and pompoms lag behind the head and body,
  // swinging on their springs when he moves, bobs or stops.
  secondary(dt, hairUp) {
    const p = new THREE.Vector3(); this.head.getWorldPosition(p);
    const v = p.clone().sub(this.prevPos).divideScalar(dt); if (this.prevPos.lengthSq() === 0) v.set(0, 0, 0);
    const acc = v.clone().sub(this.vel).divideScalar(dt); this.prevPos.copy(p); this.vel.copy(v);
    this.acc.lerp(acc.clampLength(0, 30), Math.min(1, dt * 20));
    // Into the head's local frame (roughly: undo its yaw).
    const yaw = this.root.rotation.y + this.hips.rotation.y + this.torso.rotation.y + this.head.rotation.y;
    const ax = this.acc.x * Math.cos(yaw) - this.acc.z * Math.sin(yaw), az = this.acc.x * Math.sin(yaw) + this.acc.z * Math.cos(yaw), ay = this.acc.y;
    const tilt = this.head.rotation.z + this.torso.rotation.z, nod = this.head.rotation.x + this.torso.rotation.x;
    this.hairLinks.forEach((h) => {
      const g = 0.02 + h.k * 0.012;
      h.g.rotation.x = h.x.step(az * g - nod * 0.4 + ay * 0.004 * (h.k + 1) - hairUp * 0.2 * (h.k === 0 ? -1 : 1), dt);
      h.g.rotation.z = h.z.step(-ax * g + tilt * 0.5, dt);
      h.g.scale.y = 1 + hairUp * 0.25;
    });
    for (const tl of this.tails) tl.segs.forEach((sgm, i) => {
      const w = 0.03 * (i + 1);
      sgm.g.rotation.x = sgm.x.step(clamp(-az * w * 0.6 + 0.15 + (i ? 0.08 : 0.35) - nod * 0.3, -0.4, 1.4), dt);
      sgm.g.rotation.z = sgm.z.step(clamp(ax * w * 0.5 - tilt * 0.4 + Math.sin(this.t * 1.7 + i + tl.side) * 0.05, -0.9, 0.9), dt);
    });
    for (const pm of this.poms) {
      pm.pivot.rotation.x = pm.x.step(az * 0.03 - nod * 0.5 + ay * 0.01, dt);
      pm.pivot.rotation.z = pm.z.step(-ax * 0.03 - tilt * 0.6, dt);
    }
  }
}
