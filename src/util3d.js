import * as THREE from 'three';

// World (x east, y north, z up) -> three.js (x, y up, z south).
export const V = (x, y, z = 0) => new THREE.Vector3(x, z, -y);

// Deterministic random numbers from a string seed.
export function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Give a geometry a flat vertex color so many parts can be merged into one mesh.
export function tint(geom, color) {
  const c = new THREE.Color(color);
  const n = geom.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}

// Keep only the attributes every merged part shares.
export function clean(geom) {
  const g = geom.index ? geom : geom;
  // Keep the building-material attributes (wall surface, window seed and pane coordinates).
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aSurf', 'aBand', 'aAlong', 'aWin', 'aWinUV'].includes(k)) g.deleteAttribute(k);
  return g.index ? g.toNonIndexed() : g;
}

// A flat strip following a polyline (world coords), at heights from hFn.
export function ribbon(points, width, hFn, lift = 0.05) {
  const pos = [], suv = [];   // suv: metres across the ribbon (signed) and along it, for patterns
  const pts = [];
  // Points may carry their own height ([x, y, z]); with hFn null the ribbon is level across.
  for (let i = 1; i < points.length; i++) {
    const [x0, y0, z0 = 0] = points[i - 1], [x1, y1, z1 = 0] = points[i];
    const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / 3));
    for (let k = 0; k < n; k++) pts.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, z0 + ((z1 - z0) * k) / n]);
  }
  { const [xl, yl, zl = 0] = points.at(-1); pts.push([xl, yl, zl]); }
  let along = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0, zc0] = pts[i], [x1, y1, zc1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / len) * width / 2, ny = ((x1 - x0) / len) * width / 2;
    const h = (x, y, zc) => (hFn ? hFn(x, y, zc) : zc) + lift;   // (hFn also gets the centre-line height)
    const a = V(x0 + nx, y0 + ny, h(x0 + nx, y0 + ny, zc0)), b = V(x0 - nx, y0 - ny, h(x0 - nx, y0 - ny, zc0));
    const c = V(x1 + nx, y1 + ny, h(x1 + nx, y1 + ny, zc1)), d = V(x1 - nx, y1 - ny, h(x1 - nx, y1 - ny, zc1));
    pos.push(...a.toArray(), ...b.toArray(), ...c.toArray(), ...b.toArray(), ...d.toArray(), ...c.toArray());
    const hw = width / 2, s0 = along, s1 = along + len;
    suv.push(hw, s0, -hw, s0, hw, s1, -hw, s0, -hw, s1, hw, s1);
    along = s1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aStreetUV', new THREE.Float32BufferAttribute(suv, 2));
  g.computeVertexNormals();
  return g;
}

export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function brickTexture() {
  return canvasTexture(256, 128, (g, w, h) => {
    g.fillStyle = '#8f6a5e'; g.fillRect(0, 0, w, h);
    const rows = 8, bw = 32;
    for (let r = 0; r < rows; r++) {
      for (let x = -bw; x < w + bw; x += bw) {
        const off = (r % 2) * (bw / 2);
        const shade = 150 + Math.floor(Math.random() * 40);
        g.fillStyle = `rgb(${shade + 5}, ${Math.round(shade * 0.66)}, ${Math.round(shade * 0.56)})`;
        g.fillRect(x + off + 1, r * (h / rows) + 1, bw - 2, h / rows - 2);
      }
    }
  });
}
