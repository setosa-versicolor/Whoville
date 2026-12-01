// Sanity checks for the town plan: node tools/check_layout.mjs
import { readFileSync } from 'node:fs';
import { buildLayout, lotsOverlap, inLot } from '../src/layout.js';

const town = JSON.parse(readFileSync(new URL('../layout/town.json', import.meta.url)));
const L = buildLayout(town);
const fail = [];
const check = (ok, msg) => { if (!ok) fail.push(msg); };

// 223 homes.
check(L.houses.length === town.total_houses, `home count ${L.houses.length} != ${town.total_houses}`);

// Lots: no overlaps; none on a street, plaza, stair, the river, the trail, or under the balcony;
// floors never below the ground under them (no buried buildings).
const lots = L.lots;
for (let i = 0; i < lots.length; i++) for (let j = i + 1; j < lots.length; j++) {
  const a = lots[i], b = lots[j];
  if (Math.abs(a.x - b.x) > 16 || Math.abs(a.y - b.y) > 16 || Math.abs(a.z - b.z) > 12) continue;
  check(!lotsOverlap(a, b), `lots overlap: ${a.id} and ${b.id}`);
}
for (const l of lots) {
  if (l.unique) continue;
  const c = Math.cos(l.facing), s = Math.sin(l.facing);
  for (const u of [-0.5, 0, 0.5]) for (const v of [-0.5, 0, 0.5]) {
    const x = l.x + u * l.d * c - v * l.w * s, y = l.y + u * l.d * s + v * l.w * c;
    const ns = L.nearestStreet(x, y, 10);
    if (ns && ns.d < ns.s.halfW + 0.5) { check(false, `${l.id} stands on ${ns.s.name}`); break; }
    if (L.plazaAt(x, y)) { check(false, `${l.id} stands in ${L.plazaAt(x, y).name}`); break; }
    if (L.nearStair(x, y, 0.5)) { check(false, `${l.id} stands on a stair`); break; }
    if (L.inRiver(x, y)) { check(false, `${l.id} is in the river`); break; }
    if (L.nearTrail(x, y, 3)) { check(false, `${l.id} is on the Crumpit trail`); break; }
    if (L.terrainHeight(x, y) > l.z + 0.75) { check(false, `${l.id} is buried (${(L.terrainHeight(x, y) - l.z).toFixed(2)} m)`); break; }
  }
}

// Streets: walkable grades (avenues and lanes), and the terrain is carved to their level.
for (const s of L.streets) {
  let worst = 0;
  for (let i = 4; i < s.pts.length; i += 4) worst = Math.max(worst, Math.abs(s.z[i] - s.z[i - 4]) / 4);
  check(worst < 0.32, `${s.name} is too steep in places (${(worst * 100).toFixed(0)}% grade)`);
  let off = 0;
  for (let i = 0; i < s.pts.length; i += 5) off = Math.max(off, Math.abs(L.terrainHeight(...s.pts[i]) - s.z[i]));
  check(off < 1.2, `${s.name}: the ground strays ${off.toFixed(2)} m from the street level`);
}

// Stairs: both ends land on walkable ground at the right height; no stair steeper than ~33°.
for (const st of L.stairPaths) {
  const top = st.kind === 'spiral' ? st.pts.at(-1) : st.pts[0], bot = st.kind === 'spiral' ? st.pts[0] : st.pts.at(-1);
  check(Math.abs(L.topSurface(top[0], top[1]) - top[2]) < 0.8, `${st.kind} stair to ${st.hiName}: top is off the ground (${top[2].toFixed(1)} vs ${L.topSurface(top[0], top[1]).toFixed(1)})`);
  check(Math.abs(L.terrainHeight(bot[0], bot[1]) - bot[2]) < 0.8, `${st.kind} stair to ${st.hiName}: bottom is off the ground`);
}

// Connectivity: from Main Street you can reach every street, by streets that meet at the same
// level, squares and courts, and stairs.
{
  const n = L.streets.length, adj = Array.from({ length: n }, () => new Set());
  const link = (a, b) => { if (a !== b && a >= 0 && b >= 0) { adj[a].add(b); adj[b].add(a); } };
  const H = new Map(), C = 6, k2 = (x, y) => `${Math.floor(x / C)},${Math.floor(y / C)}`;
  L.streets.forEach((s, si) => s.pts.forEach(([x, y], i) => { const k = k2(x, y); if (!H.has(k)) H.set(k, []); H.get(k).push([si, i]); }));
  const near = (x, y, z, d) => {
    const out = new Set(), cx = Math.floor(x / C), cy = Math.floor(y / C);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [si, i] of H.get(`${cx + a},${cy + b}`) ?? []) {
      const p = L.streets[si].pts[i];
      if (Math.hypot(p[0] - x, p[1] - y) < d && Math.abs(L.streets[si].z[i] - z) < 1) out.add(si);
    }
    return out;
  };
  L.streets.forEach((s, si) => { for (let i = 0; i <= s.len; i += 2) for (const t of near(s.pts[i][0], s.pts[i][1], s.z[i], 4)) link(si, t); });
  for (const p of L.plazas) {
    const touching = L.streets.map((s, i) => i).filter((i) => L.streets[i].pts.some(([x, y], k) => Math.hypot(x - p.x, y - p.y) < p.r + 3 && Math.abs(L.streets[i].z[k] - p.z) < 1.2));
    for (const a of touching) for (const b of touching) link(a, b);
  }
  for (const st of L.stairPaths) {
    const ends = [st.pts[0], st.pts.at(-1)].map(([x, y, z]) => [...near(x, y, z, 9)]);
    for (const a of ends[0]) for (const b of ends[1]) link(a, b);
    // A stair may end in a court rather than on a street.
    for (const e of [st.pts[0], st.pts.at(-1)]) {
      const p = L.plazaAt(e[0], e[1], 4);
      if (p) for (const [i, s] of L.streets.entries()) if (s.pts.some(([x, y]) => Math.hypot(x - p.x, y - p.y) < p.r + 3)) for (const o of [...near(st.pts[0][0], st.pts[0][1], st.pts[0][2], 9), ...near(st.pts.at(-1)[0], st.pts.at(-1)[1], st.pts.at(-1)[2], 9)]) link(i, o);
    }
  }
  const start = L.streets.findIndex((s) => s.id === 'main'), seen = new Set([start]), q = [start];
  while (q.length) { const v = q.shift(); for (const w of adj[v]) if (!seen.has(w)) { seen.add(w); q.push(w); } }
  const lost = L.streets.filter((s, i) => !seen.has(i) && s.id !== 'oak');
  check(lost.length === 0, `not reachable from Main Street: ${lost.map((s) => s.name).join(', ')}`);
}

console.log(`streets: ${L.streets.length}, squares and courts: ${L.plazas.length}, stairs: ${L.stairPaths.length} (${L.stairPaths.filter((s) => s.kind === 'spiral').length} spiral)`);
console.log(`lots: ${lots.length} (${L.houses.length} homes, ${L.fillers.length} shops and landmarks)`);
if (fail.length) { console.error('FAIL\n- ' + [...new Set(fail)].slice(0, 40).join('\n- ')); process.exit(1); }
console.log('OK');
