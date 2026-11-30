// Sanity checks for the layout: node tools/check_layout.mjs
import { readFileSync } from 'node:fs';
import { buildLayout } from '../src/layout.js';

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

console.log(`houses: ${L.houses.length}, min gap between houses: ${minGap.toFixed(1)} m`);
if (fail.length) { console.error('FAIL\n- ' + fail.join('\n- ')); process.exit(1); }
console.log('OK');
