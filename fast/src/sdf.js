// Shapes as signed distance fields, blended softly into one another, and turned into a mesh
// (surface nets). For sculpting Chuck's parts in the studio (chuckhead.js, chuckhands.js).
import * as THREE from 'three/webgpu';

export const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
export function ellipsoid(x, y, z, c, r) {
  const px = x - c[0], py = y - c[1], pz = z - c[2];
  const k0 = len3(px / r[0], py / r[1], pz / r[2]), k1 = len3(px / (r[0] * r[0]), py / (r[1] * r[1]), pz / (r[2] * r[2]));
  return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(...r);
}
export const sphere = (x, y, z, c, r) => len3(x - c[0], y - c[1], z - c[2]) - r;
export function segment(x, y, z, a, b, r) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return len3(px - bx * h, py - by * h, pz - bz * h) - r;
}
export function torus(x, y, z, c, axis, R, r) {
  const qx = x - c[0], qy = y - c[1], qz = z - c[2], h = qx * axis[0] + qy * axis[1] + qz * axis[2];
  const rad = len3(qx - axis[0] * h, qy - axis[1] * h, qz - axis[2] * h);
  return Math.hypot(rad - R, h) - r;
}
export function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
export const smax = (a, b, k) => -smin(-a, -b, k);
export const norm = (v) => { const l = len3(...v); return v.map((c) => c / l); };

// A capsule that tapers from radius r0 at a to r1 at b.
export function cone(x, y, z, a, b, r0, r1) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return len3(px - bx * h, py - by * h, pz - bz * h) - (r0 + (r1 - r0) * h);
}
export const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- meshing (surface nets) ----------
// A vertex in each grid cell the surface passes through, at the mean of its edge crossings, then
// pulled onto the surface; a quad across each grid edge the surface crosses.
export function surfaceNets(f, min, max, h) {
  const nx = Math.ceil((max[0] - min[0]) / h) + 1, ny = Math.ceil((max[1] - min[1]) / h) + 1, nz = Math.ceil((max[2] - min[2]) / h) + 1;
  const F = new Float32Array(nx * ny * nz), at = (i, j, k) => i + nx * (j + ny * k);
  // Only the cells near the surface need the exact distance; the rest just need to know inside or
  // out. So in blocks of B: far from the surface at its middle (by twice the way to its corners, as
  // these distances are approximate), a block takes that one value throughout.
  const B = 4, mid = (B - 1) / 2, far = Math.sqrt(3) * mid * h * 2;
  for (let k0 = 0; k0 < nz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
    const m = f(min[0] + (i0 + mid) * h, min[1] + (j0 + mid) * h, min[2] + (k0 + mid) * h), skip = Math.abs(m) > far;
    for (let k = k0; k < Math.min(nz, k0 + B); k++) for (let j = j0; j < Math.min(ny, j0 + B); j++) for (let i = i0; i < Math.min(nx, i0 + B); i++) F[at(i, j, k)] = skip ? m : f(min[0] + i * h, min[1] + j * h, min[2] + k * h);
  }
  const cellV = new Int32Array(nx * ny * nz).fill(-1), pos = [];
  const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8), near = corners.map(([a, b, c]) => at(a, b, c));
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let neg = 0; const o = at(i, j, k);
    for (let c = 0; c < 8; c++) { v[c] = F[o + near[c]]; if (v[c] < 0) neg++; }
    if (neg === 0 || neg === 8) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]), A = corners[a], B = corners[b];
      sx += A[0] + (B[0] - A[0]) * t; sy += A[1] + (B[1] - A[1]) * t; sz += A[2] + (B[2] - A[2]) * t; n++;
    }
    cellV[at(i, j, k)] = pos.length / 3;
    pos.push(min[0] + (i + sx / n) * h, min[1] + (j + sy / n) * h, min[2] + (k + sz / n) * h);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, d, c, a, c, b); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s0 = F[at(i, j, k)] < 0;
    // x edge: cells round it in y and z
    if (i < nx - 1 && s0 !== (F[at(i + 1, j, k)] < 0)) quad(cellV[at(i, j, k)], cellV[at(i, j - 1, k)], cellV[at(i, j - 1, k - 1)], cellV[at(i, j, k - 1)], !s0);
    if (j < ny - 1 && s0 !== (F[at(i, j + 1, k)] < 0)) quad(cellV[at(i, j, k)], cellV[at(i, j, k - 1)], cellV[at(i - 1, j, k - 1)], cellV[at(i - 1, j, k)], !s0);
    if (k < nz - 1 && s0 !== (F[at(i, j, k + 1)] < 0)) quad(cellV[at(i, j, k)], cellV[at(i - 1, j, k)], cellV[at(i - 1, j - 1, k)], cellV[at(i, j - 1, k)], !s0);
  }
  // Onto the surface (one Newton step along the gradient), with normals from the gradient.
  const nrm = new Float32Array(pos.length), e = h * 0.5;
  for (let p = 0; p < pos.length; p += 3) {
    for (let it = 0; it < 2; it++) {
      const x = pos[p], y = pos[p + 1], z = pos[p + 2];
      const gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
      const gl = len3(gx, gy, gz) || 1, d = f(x, y, z);
      const step = Math.max(-h, Math.min(h, d)) / gl;
      if (it === 0) { pos[p] -= gx * step; pos[p + 1] -= gy * step; pos[p + 2] -= gz * step; }
      nrm[p] = gx / gl; nrm[p + 1] = gy / gl; nrm[p + 2] = gz / gl;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

