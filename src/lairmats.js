// Textures for Chuck's lair, painted once at load: each one a height field (for a normal map, so the
// surface catches the light: cracks, plank gaps, braids, stitches) and a colour map painted to match.
// Everything tiles. Plain MeshStandardMaterials, so they look the same on WebGPU and WebGL.
import * as THREE from 'three';

// Tileable value noise: a random grid of `period` cells that wraps, sampled smoothly.
function noise2(seed, period) {
  const g = new Float32Array(period * period);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < g.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; g[i] = s / 4294967296; }
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period, x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = g[y0 * period + x0], b = g[y0 * period + x1], c = g[y1 * period + x0], d = g[y1 * period + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
// Fractal noise over [0,1)² that tiles: octave k has 2^k times the cells of the first.
function fbm(seed, cells, octaves = 4) {
  const ns = Array.from({ length: octaves }, (_, k) => noise2(seed + k * 101, cells << k));
  return (u, v) => { let n = 0, a = 0.5, t = 0; for (let k = 0; k < octaves; k++) { n += a * ns[k](u * (cells << k), v * (cells << k)); t += a; a *= 0.5; } return n / t; };
}
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const HEX = new Map();   // (asked for once per pixel)
const hex = (h) => { let v = HEX.get(h); if (!v) { const c = new THREE.Color(h); HEX.set(h, v = [c.r * 255, c.g * 255, c.b * 255]); } return v; };

// Paint a texture pair: fn(u, v, x, y) → [height, [r, g, b]].
function paint(size, fn, { strength = 2, sizeY = size } = {}) {
  const W = size, H = sizeY, hgt = new Float32Array(W * H);
  const cc = document.createElement('canvas'); cc.width = W; cc.height = H;
  const cx = cc.getContext('2d'), img = cx.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [h, c] = fn(x / W, 1 - y / H, x, y), i = y * W + x;
    hgt[i] = h; d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  const nc = document.createElement('canvas'); nc.width = W; nc.height = H;
  const nx = nc.getContext('2d'), nimg = nx.createImageData(W, H), nd = nimg.data;
  const at = (x, y) => hgt[((y + H) % H) * W + ((x + W) % W)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const du = (at(x + 1, y) - at(x - 1, y)) * strength, dv = (at(x, y - 1) - at(x, y + 1)) * strength;   // (rows run down the image)
    const l = Math.hypot(du, dv, 1), i = (y * W + x) * 4;
    nd[i] = (-du / l * 0.5 + 0.5) * 255; nd[i + 1] = (-dv / l * 0.5 + 0.5) * 255; nd[i + 2] = (1 / l * 0.5 + 0.5) * 255; nd[i + 3] = 255;
  }
  nx.putImageData(nimg, 0, 0);
  const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  return { map: tex(cc, true), normalMap: tex(nc, false) };
}
// A material from a painted pair, with its own repeat (textures are cloned; the pictures are shared).
export function texMat({ map, normalMap }, { repeat = [1, 1], normal = 1, ...opts } = {}) {
  const m = map.clone(), n = normalMap.clone();
  m.repeat.set(...repeat); n.repeat.set(...repeat);
  return new THREE.MeshStandardMaterial({ map: m, normalMap: n, normalScale: new THREE.Vector2(normal, normal), roughness: 0.9, ...opts });
}

// ---- the set ----
let cache = null;
export function lairTextures() {
  if (cache) return cache;
  cache = {
    // Weathered granite: lumps, fine speckle, hairline cracks, faint strata, and patches of lichen.
    rock: (() => {
      const big = fbm(11, 4, 5), crack = fbm(23, 6, 3), lich = fbm(37, 5, 3), strata = fbm(41, 3, 2);
      let s = 7;
      return paint(512, (u, v) => {
        const b = big(u, v), cr = Math.pow(1 - Math.abs(crack(u, v) * 2 - 1), 40), st = Math.sin((v * 7 + strata(u, v) * 1.6) * Math.PI * 2) * 0.5 + 0.5;
        s = (s * 1103515245 + 12345) >>> 0; const sp = (s >>> 16) / 65536;
        const h = b * 0.9 + st * 0.12 - cr * 0.55 + sp * 0.04;
        let c = mixc(hex('#7a7068'), hex('#bcae9c'), clamp01(b * 1.35 - 0.2 + st * 0.12));
        c = mixc(c, hex('#d6cec2'), sp > 0.93 ? 0.5 : 0);                 // mica glints
        c = mixc(c, hex('#4a433d'), sp < 0.05 ? 0.5 : 0);                 // dark grains
        const l = clamp01((lich(u, v) - 0.6) * 6);
        c = mixc(c, mixc(hex('#8f8a52'), hex('#b4a35c'), sp), l * 0.75);  // lichen
        c = mixc(c, hex('#4a4038'), clamp01(cr * 0.7));                   // cracks
        return [h, c];
      }, { strength: 3.2 });
    })(),
    // Floorboards: long planks, butt joints, grain, the odd knot, dark gaps.
    planks: woodPaint(512, { planks: 6, base: ['#8a6238', '#76512f', '#946a3e', '#7f5933'], gaps: true, seed: 5 }),
    // Rough-sawn wood for furniture, the door, the sign.
    wood: woodPaint(256, { planks: 2, base: ['#7a5230', '#6d4828'], gaps: false, seed: 9 }),
    // Plum velvet, crushed and worn, with a fine weave.
    velvet: (() => {
      const crush = fbm(51, 4, 4);
      return paint(256, (u, v, x, y) => {
        const n = crush(u, v), w = (Math.sin(x * Math.PI) * Math.sin(y * Math.PI)) * 0.5;
        return [n * 0.6 + w * 0.08, mixc(hex('#5a2460'), hex('#9c4e9e'), clamp01(n * 1.4 - 0.15))];
      }, { strength: 2.2 });
    })(),
    // A braided rag rug: concentric braids of three strands each, in faded colours.
    rug: (() => {
      const pal = [['#7a2d2a', '#a14a3a', '#d8b04a'], ['#4a2e6b', '#2f6b33', '#c9952e'], ['#3c6fa8', '#d8b04a', '#7a2d2a'], ['#2f6b33', '#8a5a9e', '#e0cfa0']];
      const fuzz = fbm(61, 8, 3), RINGS = 11;
      return paint(512, (u, v) => {
        const dx = u - 0.5, dy = v - 0.5, r = Math.hypot(dx, dy) * 2, th = Math.atan2(dy, dx);
        if (r > 1) return [0, hex('#5a4630')];
        const q = r * RINGS, ring = Math.floor(q), t = q - ring;
        const N = Math.max(6, Math.round((ring + 0.5) * 9)), ph = (th / (Math.PI * 2)) * N + t * 1.2;
        const strand = ((Math.floor(ph) % 3) + 3) % 3, f = ph - Math.floor(ph);
        const h = Math.sin(t * Math.PI) * 0.8 + Math.sin(f * Math.PI) * 0.35 + fuzz(u, v) * 0.1;
        const cols = pal[ring % pal.length];
        let c = mixc(hex(cols[strand]), [30, 20, 15], (1 - Math.sin(t * Math.PI)) * 0.55 + (1 - Math.sin(f * Math.PI)) * 0.25);
        c = mixc(c, [240, 230, 210], (fuzz(u * 3 % 1, v * 3 % 1) - 0.5) * 0.15);
        return [h, c];
      }, { strength: 5 });
    })(),
    // A patchwork quilt: puffy squares in odd fabrics, stitched round.
    quilt: (() => {
      const cols = ['#7a2d2a', '#d8b04a', '#4a2e6b', '#2f6b33', '#3c6fa8', '#b8642e'], n = 6;
      return paint(256, (u, v, x, y) => {
        const i = Math.floor(u * n), j = Math.floor(v * n), fu = u * n - i, fv = v * n - j, k = (i * 7 + j * 3) % cols.length, pat = (i + j * 2) % 3;
        const puff = Math.sin(fu * Math.PI) * Math.sin(fv * Math.PI);
        let c = hex(cols[k]);
        if (pat === 1 && Math.hypot((fu * 4) % 1 - 0.5, (fv * 4) % 1 - 0.5) < 0.18) c = mixc(c, [245, 235, 210], 0.7);   // polka dots
        if (pat === 2 && Math.floor(fu * 8 + fv * 8) % 2) c = mixc(c, [20, 15, 10], 0.25);                                 // stripes
        const edge = Math.min(fu, fv, 1 - fu, 1 - fv), stitch = edge > 0.04 && edge < 0.07 && Math.floor((fu + fv) * 40) % 2;
        if (stitch) c = mixc(c, [240, 230, 200], 0.8);
        return [puff * 0.9 - (stitch ? 0.15 : 0), mixc(c, [20, 12, 8], (1 - puff) * 0.3)];
      }, { strength: 3 });
    })(),
    // Mattress ticking: cream and blue stripes, coarse weave.
    ticking: paint(128, (u, v, x, y) => {
      const s = Math.floor(u * 12) % 3 === 0, w = ((x + y) % 2) * 0.1;
      return [w, s ? hex('#4b6a9a') : hex('#d9ccaa')];
    }, { strength: 1.2 }),
    // Knit: rows of little Vs, for socks and the scarf-ish things.
    knit: paint(128, (u, v) => {
      const cu = (u * 16) % 1, cv = (v * 24) % 1, vv = Math.abs(cu - 0.5) * 2, h = Math.sin(Math.PI * clamp01(1 - Math.abs(cv - vv * 0.5) * 2.2));
      return [h, mixc([150, 150, 150], [255, 255, 255], h)];
    }, { strength: 3 }),
  };
  return cache;
}

function woodPaint(size, { planks, base, gaps, seed }) {
  const grain = fbm(seed, 2, 4), knotN = fbm(seed + 3, 3, 2), lum = fbm(seed + 7, 8, 3);
  const joints = Array.from({ length: planks }, (_, k) => ((Math.sin((k + seed) * 91.7) * 43758.5) % 1 + 1) % 1);
  return paint(size, (u, v) => {
    const p = Math.floor(v * planks), fv = v * planks - p;
    const uu = (u + joints[p]) % 1, joint = gaps && Math.min(uu, 1 - uu) < 0.004;
    const g = grain(uu * 1, (fv / planks + p * 0.37) % 1);
    const lines = Math.sin((fv * 9 + g * 6 + uu * 0.6) * Math.PI * 2) * 0.5 + 0.5;
    const kn = knotN(uu, (v + p * 0.13) % 1), knot = clamp01((kn - 0.72) * 8);
    let c = hex(base[p % base.length]);
    c = mixc(c, [c[0] * 0.65, c[1] * 0.6, c[2] * 0.55], lines * 0.35 + knot * 0.6);
    c = mixc(c, [c[0] * 1.15, c[1] * 1.1, c[2] * 1.05], lum(u, v) * 0.4);
    const edge = gaps ? Math.min(fv, 1 - fv) : 1;
    let h = lines * 0.12 - knot * 0.2 + clamp01(edge * 18) * 0.6;
    if (gaps && (edge < 0.035 || joint)) { c = [28, 18, 10]; h = 0; }
    return [h, c];
  }, { strength: 2.4 });
}
