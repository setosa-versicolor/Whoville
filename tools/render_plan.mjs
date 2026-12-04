// Draw a top-down plan of the town from the layout: node tools/render_plan.mjs [out.svg]
// Terrain shaded by height (walls and banks darker), streets, squares and courts, stairs, lots.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildLayout } from '../src/layout.js';

const ROOT = new URL('..', import.meta.url).pathname;
const t0 = Date.now();
const L = buildLayout(JSON.parse(readFileSync(ROOT + 'layout/town.json')));
const ms = Date.now() - t0;
const out = process.argv[2] ?? ROOT + 'docs/plan.svg';
const X0 = -620, X1 = 250, Y0 = -330, Y1 = 340, S = 1.6, W = (X1 - X0) * S, Hh = (Y1 - Y0) * S;
const P = (x, y) => [((x - X0) * S).toFixed(1), ((Y1 - y) * S).toFixed(1)];
const el = [];
el.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" font-family="Helvetica, Arial, sans-serif">`);
el.push(`<rect width="${W}" height="${Hh}" fill="#eef3f8"/>`);
// Terrain: 4 m cells, coloured by height; steep cells (walls/banks) darker.
const G = L.grid, step = 4;
for (let y = Y0; y < Y1; y += step) for (let x = X0; x < X1; x += step) {
  const z = L.terrainHeight(x + step / 2, y + step / 2), sl = L.slopeAt(x + step / 2, y + step / 2);
  if (L.inRiver(x + 2, y + 2)) { el.push(`<rect x="${P(x, y + step)[0]}" y="${P(x, y + step)[1]}" width="${step * S}" height="${step * S}" fill="#a9cfe8"/>`); continue; }
  if (z < 0.5 && sl < 0.3) continue;
  const v = Math.max(0, Math.min(1, z / 85)), c = (a, b) => Math.round(a + (b - a) * v);
  let rgb = [c(232, 196), c(238, 170), c(232, 150)];
  if (sl > 1.2) rgb = rgb.map((q) => Math.round(q * 0.7));
  el.push(`<rect x="${P(x, y + step)[0]}" y="${P(x, y + step)[1]}" width="${step * S + 0.3}" height="${step * S + 0.3}" fill="rgb(${rgb})"/>`);
}
const line = (pts, w, col, extra = '') => el.push(`<polyline points="${pts.map(([x, y]) => P(x, y).join(',')).join(' ')}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`);
// Lots.
for (const l of L.lots) {
  const c = Math.cos(l.facing), s = Math.sin(l.facing);
  const pts = [[l.d / 2, l.w / 2], [l.d / 2, -l.w / 2], [-l.d / 2, -l.w / 2], [-l.d / 2, l.w / 2]].map(([u, v]) => P(l.x + u * c - v * s, l.y + u * s + v * c).join(','));
  el.push(`<polygon points="${pts.join(' ')}" fill="${l.kind === 'home' ? '#e08a2e' : '#8a7f96'}" stroke="#4a3b3b" stroke-width="0.5"/>`);
}
// Plazas, streets, stairs.
for (const p of L.plazas) { const [x, y] = P(p.x, p.y); el.push(`<circle cx="${x}" cy="${y}" r="${p.r * S}" fill="#fff6e0" stroke="#b08a4a" stroke-width="1.5"/>`); }
for (const s of L.streets) line(s.pts, s.width * S, '#fdfdfd', 'stroke-opacity="0.95"');
for (const s of L.streets) line(s.pts, 1, '#9a8f86');
for (const st of L.stairPaths) line(st.pts.map((p) => [p[0], p[1]]), st.kind === 'spiral' ? 3 : st.w * S, st.kind === 'spiral' ? '#c0392b' : '#c0392b', st.kind === 'straight' ? 'stroke-dasharray="2 2"' : '');
for (const fp of L.footpaths ?? []) line(fp.pts.map((p) => [p[0], p[1]]), 1.7 * S, '#2e86c1');
// Labels.
for (const s of L.streets) { const p = s.pts[Math.floor(s.pts.length * 0.5)]; const [x, y] = P(p[0], p[1]); el.push(`<text x="${x}" y="${y}" font-size="10" fill="#222" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${s.name}</text>`); }
for (const p of L.plazas) { const [x, y] = P(p.x, p.y); el.push(`<text x="${x}" y="${+y + 3}" font-size="9" font-weight="bold" fill="#7a3b2e" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">${p.name}</text>`); }
const homes = L.houses.length;
el.push(`<text x="12" y="22" font-size="16" font-weight="bold">Hooville town plan · ${L.streets.length} streets · ${L.plazas.length} squares and courts · ${L.stairPaths.length} stairs · ${L.lots.length} buildings (${homes} homes, orange)</text>`);
el.push('</svg>');
writeFileSync(out, el.join('\n'));
console.log(`plan: ${out} (layout built in ${ms} ms; ${L.lots.length} lots, ${homes} homes, ${L.stairPaths.length} stairs)`);
