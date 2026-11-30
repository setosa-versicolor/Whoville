// Sanity checks for the layout: node tools/check_layout.mjs
import { readFileSync } from 'node:fs';
import { buildLayout, lotsOverlap, inLot } from '../src/layout.js';

const town = JSON.parse(readFileSync(new URL('../layout/town.json', import.meta.url)));
const L = buildLayout(town);
const fail = [];
const check = (ok, msg) => { if (!ok) fail.push(msg); };

check(L.houses.length === town.total_houses, `house count ${L.houses.length} != ${town.total_houses}`);
for (const s of town.streets) {
  const n = L.houses.filter((h) => h.street === s.id).length;
  check(n === s.houses, `${s.id}: placed ${n}, spec says ${s.houses}`);
}
for (const h of L.houses) {
  check(!L.inRiver(h.x, h.y), `${h.id} is in the river`);
  check(Math.abs(L.terrainHeight(h.x, h.y) - h.z) < 0.01, `${h.id} floats/sinks: ground ${L.terrainHeight(h.x, h.y)} vs ${h.z}`);
}
let minGap = Infinity, pair = null;
for (let i = 0; i < L.houses.length; i++) for (let j = i + 1; j < L.houses.length; j++) {
  const a = L.houses[i], b = L.houses[j];
  if (a.w && b.w) continue;   // row lots are checked as rectangles below
  const d = Math.hypot(a.x - b.x, a.y - b.y) - (a.size + b.size) / 2;
  if (d < minGap) { minGap = d; pair = [a.id, b.id]; }
}
check(minGap > 0, `houses overlap: ${pair} gap ${minGap.toFixed(2)} m`);
// Every ramp leg must connect its two levels.
for (const rp of L.ramps) {
  const [x0, y0] = [rp.r * Math.cos(rp.a0), rp.r * Math.sin(rp.a0)];
  const [x1, y1] = [rp.r * Math.cos(rp.a1), rp.r * Math.sin(rp.a1)];
  check(L.surfaces(x0, y0).some((z) => Math.abs(z - rp.z0) < 0.5), `ramp ${rp.lo.id} start not at ${rp.z0}`);
  check(L.surfaces(x1, y1).some((z) => Math.abs(z - rp.z1) < 0.5), `ramp ${rp.lo.id} end not at ${rp.z1}`);
}

// Terraces: walls never go negative (an upper terrace below a lower one), and every merge
// actually brings the two streets level.
for (let i = 0; i < L.levels.length - 1; i++) {
  const lo = L.levels[i], hi = L.levels[i + 1];
  let minDiff = Infinity;
  for (let d = 0; d < 360; d += 0.5) { const a = (d * Math.PI) / 180; minDiff = Math.min(minDiff, hi.zAt(a) - lo.zAt(a)); }
  check(minDiff > -0.05, `${hi.id} dips below ${lo.id} by ${(-minDiff).toFixed(2)} m`);
}
for (const m of L.merges) check(Math.abs(m.hi.zAt(m.a) - m.lo.zAt(m.a)) < 0.05, `merge ${m.lo.id}-${m.hi.id} doesn't meet`);
// Every stair starts on the upper street and ends on the lower one.
for (const st of L.stairPaths) {
  const [a, b] = [st.pts[0], st.pts.at(-1)];
  const top = st.kind === 'spiral' ? b : a, bot = st.kind === 'spiral' ? a : b;
  check(Math.abs(L.terrainHeight(top[0], top[1]) - top[2]) < 0.6, `${st.kind} stair ${st.lo}-${st.hi} top is off the street (${top[2].toFixed(1)} vs ${L.terrainHeight(top[0], top[1]).toFixed(1)})`);
  check(Math.abs(L.terrainHeight(bot[0], bot[1]) - bot[2]) < 0.6, `${st.kind} stair ${st.lo}-${st.hi} bottom is off the street`);
}
for (let i = 0; i < L.stairPaths.length; i++) for (let j = i + 1; j < L.stairPaths.length; j++) {
  const A = L.stairPaths[i], B = L.stairPaths[j];
  const near = A.pts.some((p) => B.pts.some((q) => Math.abs(p[2] - q[2]) < 5 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 5));
  check(!near, `stairs collide: ${A.kind} ${A.lo}-${A.hi} and ${B.kind} ${B.lo}-${B.hi}`);
}
// No building may stand on a staircase or the Zig-Zag (walkways must stay open).
{
  const allLots = [...L.houses.filter((h) => h.w), ...L.fillers];
  const blocks = (x, y, z, pad) => allLots.find((b) => Math.abs(b.x - x) < 12 && Math.abs(b.y - y) < 12 && z > b.z - 3 && z < b.z + 14 && inLot(b, x, y, pad));
  for (const st of L.stairPaths) for (const p of st.pts) { const b = blocks(p[0], p[1], p[2], st.w / 2); if (b) { check(false, `${b.id} blocks the ${st.kind} stair ${st.lo}-${st.hi}`); break; } }
  for (const rp of L.ramps) for (let t = 0; t <= 1; t += 0.01) {
    const a = rp.a0 + (rp.a1 - rp.a0) * t, b = blocks(rp.r * Math.cos(a), rp.r * Math.sin(a), rp.z0 + (rp.z1 - rp.z0) * t, rp.width / 2);
    if (b) { check(false, `${b.id} blocks the Zig-Zag ${rp.lo.id}-${rp.hi.id}`); break; }
  }
}
// Nothing on the trail from Crumpit, and nothing under the summit balcony.
for (const b of [...L.houses, ...L.fillers]) {
  if (b.id === 'bricklebaum') continue;
  const r = (b.w ? Math.max(b.w, b.d) : b.size) / 2;
  check(!L.nearTrail(b.x, b.y, r + 2), `${b.id} stands on the Crumpit trail`);
  check(!L.underBalcony(b.x, b.y, r) || b.street === 'summit', `${b.id} is under the summit balcony`);
}
console.log(`stairs: ${L.stairPaths.length} (${L.stairPaths.filter((s) => s.kind === 'spiral').length} spiral), merges: ${L.merges.length}`);
// Row streets: no two lots (homes or shops) may overlap.
const lots = [...L.houses.filter((h) => h.w), ...L.fillers];
for (let i = 0; i < lots.length; i++) for (let j = i + 1; j < lots.length; j++) {
  if (Math.abs(lots[i].x - lots[j].x) > 16 || Math.abs(lots[i].y - lots[j].y) > 16 || Math.abs(lots[i].z - lots[j].z) > 12) continue;
  check(!lotsOverlap(lots[i], lots[j]), `lots overlap: ${lots[i].id} and ${lots[j].id}`);
}
for (const f of L.fillers) check(Math.abs(L.terrainHeight(f.x, f.y) - f.z) < 0.01, `${f.id} floats/sinks`);
for (const f of L.fillers) check(!L.inRiver(f.x, f.y), `${f.id} is in the river`);
console.log(`houses: ${L.houses.length}, row lots: ${lots.length} (${L.fillers.length} shops), min gap between detached houses: ${minGap.toFixed(1)} m`);
if (fail.length) { console.error('FAIL\n- ' + fail.join('\n- ')); process.exit(1); }
console.log('OK');
