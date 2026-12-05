import * as THREE from 'three';
import { tint, clean, rng } from './util3d.js';

// The decorated Christmas trees in the squares (the courts' little firs, the market squares' big
// ones, the one up at the summit). Built in three.js coordinates about the foot of the trunk
// (y up). Returns parts to merge into the town's meshes:
//   green  boughs, their snow and the trunk: the pine material (vertex colours; on WebGPU the
//          needle, snow and bark detail comes from gputrees.js, which reads the colours and uv:
//          uv.x round the tree, uv.y 1 at the top of a tier to 0 at its hem);
//   deco   baubles and the tinsel garland: shiny;
//   glow   the fairy lights and the star on top.
// Each tier is a skirt of boughs: it springs out from the trunk, then droops, its hem cut into
// pointed bough tips that hang lower than the gaps between them, with snow resting along the
// top of each bough and lying thinner toward the tips.
const TAU = Math.PI * 2;
const GREENS = ['#2a7343', '#2f7c49', '#286c3f', '#33854f'];
const BAUBLES = ['#d7263d', '#f4d35e', '#2e86de', '#c0c0c8', '#8e44ad', '#e67e22', '#1abc9c', '#d7263d'];
const LIGHTS = ['#ff4d4d', '#ffd166', '#06d6a0', '#4cc9f0', '#f72585', '#ff9f1c', '#fff4d6'];

// A grid (rows s 0..1 from the top of the tier to its hem, columns round the tree) as a non-indexed
// geometry with position, normal, uv and colour.
function grid(S, A, at, colour) {
  const pos = [], col = [], uv = [], idx = [], C = new THREE.Color();
  for (let i = 0; i <= S; i++) for (let j = 0; j <= A; j++) {
    const s = i / S, u = j / A, p = at(s, u);
    pos.push(p[0], p[1], p[2]); colour(s, u, C); col.push(C.r, C.g, C.b); uv.push(u, 1 - s);
  }
  // (wound so the faces look out and up: rows run down and out, columns anticlockwise seen from above)
  for (let i = 0; i < S; i++) for (let j = 0; j < A; j++) { const q = i * (A + 1) + j; idx.push(q, q + 1, q + A + 1, q + 1, q + A + 2, q + A + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g.toNonIndexed();
}

// A five-pointed star, flat, a little thick, facing +z (it's set turning to face every way: two
// crossed).
function starGeometry(r) {
  const sh = new THREE.Shape();
  for (let k = 0; k <= 10; k++) { const a = Math.PI / 2 + (k / 10) * TAU, rr = k % 2 ? r * 0.45 : r; k ? sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  const g = new THREE.ExtrudeGeometry(sh, { depth: r * 0.25, bevelEnabled: true, bevelThickness: r * 0.08, bevelSize: r * 0.06, bevelSegments: 1 });
  g.translate(0, 0, -r * 0.125);
  return g;
}

// height H (m), seed: a name. tiers: how many skirts. lights: fairy lights; baubles, garland.
export function xmasTree({ H = 5, seed = 'fir', tiers = 4, lights = 30, baubles = true, garland = true, star = true } = {}) {
  const r = rng(`xmas-${seed}`), green = [], deco = [], glow = [];
  const R = H * 0.36, trunkH = H * 0.16, base = H * 0.09;
  // The silhouette: how far the boughs reach at height y.
  const env = (y) => R * Math.pow(Math.max(0, 1 - (y - base) / (H - base)), 0.95);
  const tierList = [];
  for (let k = 0; k < tiers; k++) {
    const f0 = k / tiers, f1 = (k + 1) / tiers;
    // (each tier's top tucked up inside the one above)
    const yBot = base + (H - base) * f0 * 0.9, top = k === tiers - 1 ? H : base + (H - base) * Math.min(1, f1 * 0.9 + 0.2), reach = env(yBot) * (1.04 - 0.04 * k), tips = Math.max(7, Math.round(9 + reach * 2.2)), off = r() * TAU;
    tierList.push({ yBot, top, reach, tips, off, shade: GREENS[k % 4], droop: (top - yBot) * 0.16 });
  }
  // How far out the boughs actually are at height y (each tier narrows to its top: a sawtooth),
  // for the garland, the lights and the baubles to sit on.
  const surface = (y) => {
    let best = R * 0.05;
    for (const T of tierList) {
      const tierH = T.top - T.yBot; if (y > T.top || y < T.yBot - T.droop * 0.5) continue;
      const s = Math.min(1, Math.pow(Math.max(0, (T.top - y) / tierH), 1 / 0.85));
      best = Math.max(best, T.reach * 0.06 + T.reach * 0.94 * s * 0.9);
    }
    return best;
  };
  // Smooth noise round the tree (per tier), for ragged edges that don't zigzag.
  const ring = (n) => { const v = Array.from({ length: n }, () => r()); return (u) => { const f = (((u % 1) + 1) % 1) * n, i = Math.floor(f), t = f - i, a = v[i % n], b = v[(i + 1) % n]; return a + (b - a) * (t * t * (3 - 2 * t)); }; };
  for (const T of tierList) {
    const { yBot, top, reach, tips, off, droop } = T, tierH = top - yBot, rIn = reach * 0.06;
    const tip = (u) => Math.pow(0.5 + 0.5 * Math.cos(tips * (u * TAU) + off), 2.2);   // 1 at a bough tip, 0 between
    const wob = Array.from({ length: tips }, () => 0.9 + r() * 0.2);
    const tipN = (u) => wob[Math.floor(((u * TAU * tips + off) / TAU + 0.5) % tips + tips) % tips];
    // The skirt: up near the trunk at the top, out and down to a pointed, drooping hem.
    const at = (s, u, lift = 0) => {
      const tp = tip(u), rr = (rIn + (reach - rIn) * s * (0.82 + 0.18 * tp) * tipN(u)) * (1 + lift * 0.02);
      const y = top - tierH * Math.pow(s, 0.85) - droop * s * s * (0.4 + 0.9 * tp) + lift;
      const a = u * TAU; return [Math.cos(a) * rr, y, Math.sin(a) * rr];
    };
    T.at = at; T.tip = tip;
    const C0 = new THREE.Color(T.shade);
    const nz = ring(tips * 3);
    green.push(grid(7, tips * 6, at, (s, u, C) => { const k = (0.62 + 0.55 * s) * (0.88 + 0.25 * tip(u)) * (0.9 + 0.2 * nz(u)); C.copy(C0).multiplyScalar(k); }));
    // A second layer of boughs just inside, set between the first's tips: a fuller, layered skirt.
    {
      const off2 = off + Math.PI / tips, tip2 = (u) => Math.pow(0.5 + 0.5 * Math.cos(tips * (u * TAU) + off2), 2.2);
      const at2 = (s, u) => { const tp = tip2(u), rr = rIn + (reach * 0.9 - rIn) * s * (0.82 + 0.18 * tp); const y = top - tierH * Math.pow(s, 0.85) - droop * s * s * (0.3 + 0.8 * tp) + H * 0.01; const a = u * TAU; return [Math.cos(a) * rr, y, Math.sin(a) * rr]; };
      const C1 = new THREE.Color(GREENS[(tierList.indexOf(T) + 1) % 4]);
      green.push(grid(6, tips * 6, at2, (s, u, C) => C.copy(C1).multiplyScalar((0.55 + 0.5 * s) * (0.88 + 0.22 * tip2(u)))));
    }
    // Underneath: dark boughs back in toward the trunk (so it's not hollow from below).
    green.push(grid(3, tips * 3, (s, u) => { const p = at(1 - s * 0.95, u); const sh = 1 - s * 0.95; return [p[0], p[1] - (1 - sh) * tierH * 0.25 + 0.02, p[2]]; }, (s, u, C) => C.copy(C0).multiplyScalar(0.38)));
    // Snow along the top of each bough, ragged: more on the boughs, less in the gaps, thinning to the tips.
    // (it lies out along the boughs, where they show beneath the tier above, stopping short of the tips)
    const sn = ring(tips * 2), reachS = (u) => 0.42 + 0.4 * tip(u) + (sn(u) - 0.5) * 0.16;
    const snowLift = H * 0.022, s0 = 0.3;
    green.push(grid(6, tips * 6, (s, u) => { const ss = s0 + s * (reachS(u) - s0); return at(ss, u, snowLift * (1 - ss * 0.5)); }, (s, u, C) => C.setRGB(0.95, 0.97, 1.0)));
  }
  // The trunk, a little twisted.
  {
    const tg = new THREE.CylinderGeometry(R * 0.07, R * 0.11, trunkH, 9, 3); tg.translate(0, trunkH / 2, 0);
    green.push(tint(tg, '#5b3d27').toNonIndexed());
  }
  // The garland: a tinsel rope spiralling down, sagging between the tips it rests on.
  if (garland) {
    const pts = [], turns = 3.2, y0 = H * 0.86, y1 = base + H * 0.06, N = 140, a0 = r() * TAU;
    for (let i = 0; i <= N; i++) {
      const t = i / N, y = y0 + (y1 - y0) * t, a = a0 + t * turns * TAU, sag = Math.abs(Math.sin(a * 4.5)) * H * 0.012;
      const rr = surface(y) + H * 0.02; pts.push(new THREE.Vector3(Math.cos(a) * rr, y - sag, Math.sin(a) * rr));
    }
    const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), N * 2, H * 0.0055, 5);
    deco.push(clean(tint(tube, '#e8c35a')));
  }
  // Baubles, hanging from the bough tips of each tier (and a few tucked further in).
  if (baubles) {
    let q = 0;
    for (const T of tierList) {
      for (let m = 0; m < T.tips; m++) {
        if (r() < 0.45) continue;
        // (hung just in from the tip of a bough, under it)
        const u = (((m * TAU - T.off) / T.tips) / TAU + 1) % 1, [px, py, pz] = T.at(0.9, u), br = H * (0.022 + r() * 0.01);
        if (py - br * 2.6 < H * 0.03) continue;   // (not down on the ground)
        const b = new THREE.SphereGeometry(br, 10, 8); b.translate(px, py - br * 1.5, pz);
        deco.push(clean(tint(b, BAUBLES[q++ % BAUBLES.length])));
        const cap = new THREE.CylinderGeometry(br * 0.3, br * 0.3, br * 0.35, 6); cap.translate(px, py - br * 0.4, pz);
        deco.push(clean(tint(cap, '#d9b54a')));
      }
    }
  }
  // Fairy lights: on the boughs all over, a little in from the hem.
  for (let q = 0; q < lights; q++) {
    const y = base + (H * 0.9 - base) * Math.pow(r(), 0.8), a = r() * TAU, rr = surface(y) * (0.95 + r() * 0.08) + H * 0.01;
    const b = new THREE.SphereGeometry(H * 0.012, 6, 4); b.translate(Math.cos(a) * rr, y, Math.sin(a) * rr);
    glow.push(clean(tint(b, LIGHTS[q % LIGHTS.length])));
  }
  if (star) {
    for (const turn of [0, Math.PI / 2]) { const s = starGeometry(H * 0.075); s.rotateY(turn); s.translate(0, H + H * 0.06, 0); glow.push(clean(tint(s, '#ffd84a'))); }
  }
  return { green, deco, glow, radius: R, height: H };
}

// The shiny material for baubles and tinsel.
export function decoMaterial() { return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.55 }); }
