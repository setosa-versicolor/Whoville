// Windows for the WebGPU renderer: glass that looks like glass, and the light it lets out.
//
//   GLASS   old, slightly wavy panes that reflect what's in front of them: the snowy street
//           below (with its lamp and window pools), the dark houses opposite with their own
//           lit windows, and the sky and moon above. Reflection grows toward grazing angles
//           (Fresnel); glare streaks slide across as you move. Behind the glass is a room with
//           depth: curtains just inside and a back wall a couple of metres in, which shift
//           with your viewpoint. Frost creeps in from the pane corners.
//   LIGHT   every lit window near the ground throws a pool of warm light onto the snow in
//           front of it, shaped like the window, with the shadow of its glazing bars in it.
//           Each pool follows its own room's light (the same schedule as the glass), so it
//           comes on and goes off with the window.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, vec4, float, int, ivec2, attribute, varying, vertexColor, positionWorld, positionView, normalView, normalWorld, positionGeometry,
  cameraPosition, reference, textureLoad, mix, smoothstep, floor, fract, sin, abs, min, max, clamp, step, length, normalize, pow, dot, cross,
  dFdx, dFdy, reflect, exp, mod, atan, Loop,
} from 'three/tsl';
import { hash2, noise2, nightLight, copyBasics, setWindowLight } from './gpumats.js';
import { BUILDING_U } from './buildmat.js';
import { SNOW_UNIFORMS } from './snow/look.js';

const uT = reference('value', 'float', BUILDING_U.uTime), uN = reference('value', 'float', BUILDING_U.uNight);
const MOON = new THREE.Vector3(-1400, 1500, -3000).normalize();

// Is this room lit now? (seed: the window's aWin; bldg: its building's seed.) Returns 0..1,
// and a fire's flicker. The glass and the light pools both use it, so they agree.
export function windowOn(vWin, bldg) {
  const seed = fract(vWin.mul(7.31).add(bldg.mul(3.17)));
  const shop = step(9.5, vWin);
  const home = shop.greaterThan(0.5).select(float(1), step(0.22, fract(bldg.mul(13.7))));
  const period = fract(seed.mul(3.3)).mul(55).add(35);
  const tt = uT.add(seed.mul(211)).div(period), ep = floor(tt);
  const onNow = step(0.42, hash2(vec2(seed, ep))), onPrev = step(0.42, hash2(vec2(seed, ep.sub(1))));
  const on = max(mix(onPrev, onNow, smoothstep(0, float(2).div(period), fract(tt))), shop.mul(0.9)).mul(home);
  const fire = step(0.8, fract(seed.mul(5.7)));
  const flick = float(1).sub(fire.mul(0.18).mul(sin(uT.mul(9).add(seed.mul(40))).mul(sin(uT.mul(4.3).add(seed.mul(13)))).mul(0.5).add(0.5)));
  return { on, flick, shop, seed };
}

// ---------- the glass ----------
export function glassNodeMaterial(src) {
  const m = new THREE.MeshBasicNodeMaterial();
  copyBasics(m, src);
  m.vertexColors = false;
  const vWin = varying(attribute('aWin', 'float')).setInterpolation('flat');
  const uvW = attribute('aWinUV', 'vec2');
  const cellSeed = varying(hash2(floor(positionWorld.xz.div(12)))).setInterpolation('flat');
  const bldg = src.__instanced ? cellSeed : float(0.5);
  const warm = vertexColor().rgb;
  const camDist = length(cameraPosition.sub(positionWorld));
  const night = uN;

  m.colorNode = Fn(() => {
    // The pane's frame, from screen derivatives (before anything branches).
    const pv = positionView, N = normalize(normalView);
    const dp1 = dFdx(pv).toVar(), dp2 = dFdy(pv).toVar(), du1 = dFdx(uvW).toVar(), du2 = dFdy(uvW).toVar();
    const dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
    const Tv = normalize(dp2perp.mul(du1.x).add(dp1perp.mul(du2.x)));
    const Bv = normalize(dp2perp.mul(du1.y).add(dp1perp.mul(du2.y)));
    const V = normalize(pv.negate());
    const Vt = vec3(dot(V, Tv), dot(V, Bv), dot(V, N).max(0.15));

    // Old glass is a little wavy: bend the reflection by a slow ripple across the pane.
    const wob = vec2(noise2(uvW.mul(vec2(3, 5)).add(vWin)), noise2(uvW.mul(vec2(5, 3)).add(vWin.add(7)))).sub(0.5).mul(0.09);
    const Vw = normalize(cameraPosition.sub(positionWorld));
    const Nw0 = normalize(normalWorld);
    const up = vec3(0, 1, 0), side = normalize(cross(up, Nw0).add(vec3(1e-4, 0, 0)));
    const Nw = normalize(Nw0.add(side.mul(wob.x)).add(up.mul(wob.y)));
    const R = reflect(Vw.negate(), Nw);

    // What the glass reflects.
    // Below the horizon: the street in front, lit by its lamps and windows.
    const groundY = src.__instanced ? positionWorld.y.sub(max(positionGeometry.y, 0.4)) : positionWorld.y.sub(2.5);
    const t = positionWorld.y.sub(groundY).div(R.y.negate().max(0.03));
    const hit = positionWorld.add(R.mul(t));
    const snowNight = vec3(0.05, 0.07, 0.15), snowDay = vec3(0.78, 0.83, 0.92);
    let ground = mix(snowDay, snowNight, night).add(nightLight(hit).mul(1.3));
    // Above it: the houses across the way (dark shapes with their own lit windows), then sky.
    const az = atan(R.z, R.x);
    const roofline = noise2(vec2(az.mul(7), 3)).mul(0.12).add(0.1);
    const houses = step(R.y, roofline);
    const wcell = floor(vec2(az.mul(46), R.y.mul(70)));
    const litDots = step(0.78, hash2(wcell)).mul(step(0.25, fract(az.mul(46))).mul(step(fract(az.mul(46)), 0.75))).mul(step(0.3, fract(R.y.mul(70))));
    const houseCol = mix(vec3(0.3, 0.32, 0.4), vec3(0.025, 0.03, 0.06), night).add(vec3(1.0, 0.62, 0.3).mul(litDots).mul(night).mul(0.9));
    const skyDay = mix(vec3(0.72, 0.82, 0.95), vec3(0.3, 0.5, 0.82), R.y.max(0).pow(0.6));
    const skyNight = mix(vec3(0.07, 0.09, 0.18), vec3(0.01, 0.015, 0.05), R.y.max(0).pow(0.5));
    const mdot = max(dot(R, vec3(MOON.x, MOON.y, MOON.z)), 0);
    const moonGlint = pow(mdot, 900).mul(4).add(pow(mdot, 40).mul(0.12));
    const sunGlint = pow(max(dot(R, normalize(vec3(0.4, 0.8, 0.3))), 0), 600).mul(3);
    const sky = mix(skyDay.add(sunGlint), skyNight.add(moonGlint), night);
    const refl = R.y.lessThan(0).select(ground, mix(sky, houseCol, houses));

    // Fresnel: glass reflects little face-on and nearly everything at a grazing angle.
    const cosV = max(dot(Vw, Nw0), 0);
    const F = float(0.06).add(pow(float(1).sub(cosV), 4).mul(0.9));
    // Glare: soft bright streaks that slide across the pane as you move.
    const slide = dot(Vw, side).mul(1.6).add(Vw.y.mul(0.8));
    const streak = smoothstep(0.07, 0, abs(fract(uvW.x.mul(0.8).add(uvW.y.mul(0.55)).add(slide)).sub(0.35)))
      .add(smoothstep(0.03, 0, abs(fract(uvW.x.mul(0.8).add(uvW.y.mul(0.55)).add(slide)).sub(0.5))).mul(0.6));
    const glare = streak.mul(mix(float(0.22), float(0.07), night));

    // The room behind: curtains just inside the glass, a back wall ~1.8 m in, a floor.
    const W = windowOn(vWin, bldg);
    const lit = W.on.mul(night);
    const size = vec2(0.95, 1.4);
    const par = Vt.xy.div(Vt.z).div(size);
    const back = uvW.sub(par.mul(1.8)), curt = uvW.sub(par.mul(0.14));
    const inside = step(0, back.x).mul(step(back.x, 1)).mul(step(0, back.y)).mul(step(back.y, 1));
    const lampSpot = exp(length(back.sub(vec2(0.5, 0.72))).mul(2.4).pow(2).negate());
    let room = warm.mul(mix(vec3(0.9, 0.55, 0.28), vec3(1.0, 0.86, 0.66), clamp(back.y, 0, 1))).mul(lampSpot.mul(0.8).add(0.55));
    room = room.mul(mix(0.55, 1.0, inside));                                  // side walls and floor darker
    room = room.mul(mix(0.6, 1.0, smoothstep(-0.05, 0.12, back.y)));
    room = room.mul(W.flick);
    const curtain = clamp(smoothstep(0.22, 0.1, curt.x).add(smoothstep(0.78, 0.9, curt.x)), 0, 1);
    const folds = sin(curt.x.mul(70)).mul(0.15).add(0.85);
    // About half the windows have lace across them instead of drapes: rings, dots and little
    // rosettes, glowing creamy where the room's light comes through the threads.
    const lacy = step(0.45, fract(W.seed.mul(3.7)));
    const lc = fract(curt.mul(vec2(22, 30))).sub(0.5);
    const rings = smoothstep(0.07, 0.0, abs(length(lc).sub(0.3))).add(smoothstep(0.1, 0.0, length(lc)));
    const rp = fract(curt.mul(vec2(4, 5)).add(0.25)).sub(0.5), ra = atan(rp.y, rp.x);
    const rosette = smoothstep(0.035, 0.0, abs(length(rp).sub(sin(ra.mul(6)).mul(0.05).add(0.22))));
    const hem = smoothstep(0.1, 0.06, curt.y).mul(smoothstep(0.02, 0.0, abs(fract(curt.x.mul(12)).sub(0.5).abs().sub(0.3))).add(0.4));
    const thread = clamp(rings.mul(0.75).add(rosette).add(hem), 0, 1);
    const laceCol = vec3(0.92, 0.88, 0.8).mul(mix(float(0.4), float(1.6), lit));
    room = mix(room, warm.mul(vec3(0.85, 0.36, 0.26)).mul(0.7).mul(folds), curtain.mul(0.85).mul(lacy.oneMinus()));
    // Now and then, at night, a townsperson strolls across the room: a shadow on the curtains or lace.
    const visit = step(0.55, hash2(vec2(W.seed.mul(31), floor(uT.div(24)))));
    const cx = sin(uT.mul(0.27).add(W.seed.mul(20))).mul(0.55).add(0.5);
    const sil = uvW.sub(par.mul(1.0));
    const head = length(sil.sub(vec2(cx, 0.66)).mul(vec2(1, 0.8)));
    const tuft = length(sil.sub(vec2(cx.add(0.03), 0.8)).mul(vec2(1.6, 0.9)));
    const bodyD = length(sil.sub(vec2(cx, 0.3)).div(vec2(0.18, 0.3)));
    const person = max(max(smoothstep(0.1, 0.075, head), smoothstep(0.06, 0.04, tuft)), smoothstep(1.0, 0.85, bodyD)).mul(visit);
    const drape = max(curtain.mul(lacy.oneMinus()), lacy.mul(0.85));
    room = room.mul(float(1).sub(person.mul(mix(float(0.35), float(0.7), drape))));
    room = mix(room.mul(mix(1.0, 0.75, lacy)), laceCol, thread.mul(lacy).mul(0.8));
    // Shop windows: a display on two shelves half a metre in, shifting with the view: baubles,
    // wrapped presents, layered cakes with a cherry, toy soldiers.
    const disp = uvW.sub(par.mul(0.55));
    const shelfY = disp.y.lessThan(0.45).select(float(0.08), float(0.5)), ly = disp.y.sub(shelfY);
    const cell = floor(disp.x.mul(4.5)), fx = fract(disp.x.mul(4.5)).sub(0.5);
    const kind = hash2(vec2(cell, shelfY.mul(10)).add(W.seed.mul(13))), hue = hash2(vec2(cell.add(3), shelfY.mul(7)).add(W.seed.mul(5)));
    const pal = mix(mix(vec3(0.85, 0.12, 0.12), vec3(0.1, 0.55, 0.25), step(0.25, hue)), mix(vec3(0.95, 0.75, 0.2), mix(vec3(0.2, 0.4, 0.85), vec3(0.95, 0.5, 0.7), step(0.85, hue)), step(0.65, hue)), step(0.45, hue));
    const box = (cx2, cy, hx, hy) => step(abs(fx.sub(cx2)), hx).mul(step(abs(ly.sub(cy)), hy));
    const disc = (cx2, cy, r2) => step(length(vec2(fx.sub(cx2), ly.sub(cy).mul(1.4))), r2);
    const bauble = max(disc(0, 0.12, 0.26), box(0, 0.25, 0.05, 0.03));
    const present = box(0, 0.1, 0.34, 0.1), ribbon = max(box(0, 0.1, 0.05, 0.1), box(0, 0.1, 0.34, 0.022)).mul(present);
    const cake = max(max(box(0, 0.05, 0.38, 0.05), box(0, 0.14, 0.26, 0.045)), disc(0, 0.21, 0.06));
    const cherry = disc(0, 0.21, 0.06);
    const soldier = max(max(box(0, 0.1, 0.11, 0.1), disc(0, 0.25, 0.08)), box(0, 0.34, 0.08, 0.05));
    const k0 = step(kind, 0.25), k1 = step(0.25, kind).mul(step(kind, 0.5)), k2 = step(0.5, kind).mul(step(kind, 0.75)), k3 = step(0.75, kind);
    const itemMask = bauble.mul(k0).add(present.mul(k1)).add(cake.mul(k2)).add(soldier.mul(k3));
    const itemCol = pal.mul(k0.add(k3)).add(mix(pal, vec3(1.0, 0.92, 0.6), ribbon).mul(k1)).add(mix(vec3(1.0, 0.85, 0.88), vec3(0.85, 0.05, 0.1), cherry).mul(k2))
      .mul(float(1).add(smoothstep(0.1, 0.0, length(vec2(fx.add(0.1), ly.sub(0.18)))).mul(k0).mul(0.8)));   // a glint on the baubles
    const inDisp = step(0, disp.x).mul(step(disp.x, 1)).mul(step(0.02, disp.y)).mul(step(disp.y, 0.85));
    const shelf = step(abs(ly), 0.018).mul(inDisp);
    room = mix(room, mix(itemCol.mul(1.1), vec3(0.3, 0.18, 0.1), shelf), max(itemMask.mul(inDisp), shelf).mul(W.shop));
    const boost = mix(float(1.5), mix(float(3.2), float(2.4), W.shop), smoothstep(5, 16, camDist));
    const dark = mix(vec3(0.05, 0.06, 0.07), vec3(0.008, 0.01, 0.02), night).mul(mix(0.6, 1.0, inside));
    const interior = mix(dark, room.mul(boost), max(lit, W.shop.mul(0.45)));   // shop displays show by day too
    let col = mix(interior, refl, F.mul(lit.mul(-0.55).add(1))).add(glare.mul(lit.mul(-0.6).add(1)));

    // Frost creeping in from the corners of each pane (four panes between the bars).
    const pane = fract(uvW.mul(2)), cd = min(min(pane.x, pane.x.oneMinus()), min(pane.y, pane.y.oneMinus()));
    const frost = smoothstep(0.16, 0.0, cd.add(noise2(uvW.mul(18).add(vWin)).mul(0.12))).mul(0.75);
    col = mix(col, mix(vec3(0.82, 0.88, 0.96), vec3(0.5, 0.42, 0.36).add(room.mul(0.35)), lit), frost.mul(mix(1.0, 0.7, night)));
    // Glazing bars.
    const bars = max(step(abs(uvW.x.sub(0.5)), 0.028), step(abs(uvW.y.sub(0.52)), 0.022));
    col = mix(col, vec3(0.93, 0.9, 0.84).mul(mix(float(1), lit.mul(0.5).add(0.18), night)), bars);
    // Bulbs, lanterns and signs (aWin < 0): their own colour, shining at night.
    const glowOnly = warm.mul(night.mul(2.6).mul(smoothstep(5, 16, camDist)).add(1));
    return vWin.greaterThanEqual(0).select(col, glowOnly);
  })();
  return m;
}

// ---------- the light the windows let out ----------
// Gather every window near the ground, work out the pool of light it throws, and store them
// in a table plus a coarse top-down map of which windows reach each spot. The snow's shaders
// read them through nightLight() (gpumats.js).
export function setupWindowLight(L, houses) {
  const src = houses.glassSources?.(); if (!src) return 0;
  const wins = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  // One window per aWin seed in a geometry: its centre, outward normal, width and height.
  const scan = (geos, mtx, inst) => { for (const g of geos) scanOne(g, mtx, inst); };
  const scanOne = (g, mtx, inst) => {
    const per = new Map();
    {
      const a = g.attributes.aWin, P = g.attributes.position, Nn = g.attributes.normal; if (!a || !P) return;
      for (let i = 0; i < a.count; i++) {
        const s = a.getX(i); if (s < 0) continue;
        let w = per.get(s); if (!w) per.set(s, w = { s, sx: 0, sy: 0, sz: 0, nx: 0, nz: 0, k: 0, y0: 1e9, y1: -1e9, pts: [] });
        v.fromBufferAttribute(P, i); if (mtx) v.applyMatrix4(mtx);
        if (Nn) { n.fromBufferAttribute(Nn, i); if (mtx) n.transformDirection(mtx); w.nx += n.x; w.nz += n.z; }
        w.sx += v.x; w.sy += v.y; w.sz += v.z; w.k++; w.y0 = Math.min(w.y0, v.y); w.y1 = Math.max(w.y1, v.y); w.pts.push(v.x, v.z);
      }
    }
    for (const w of per.values()) {
      const cx = w.sx / w.k, cz = w.sz / w.k, nl = Math.hypot(w.nx, w.nz); if (nl < 1e-3) continue;
      const nx = w.nx / nl, nz = w.nz / nl;
      let wd = 0; for (let i = 0; i < w.pts.length; i += 2) wd = Math.max(wd, Math.abs((w.pts[i] - cx) * -nz + (w.pts[i + 1] - cz) * nx));
      const gx = cx + nx * 1.5, gz = cz + nz * 1.5, gy = L.topSurface(gx, -gz);
      const hb = w.y0 - gy, ht = w.y1 - gy;
      if (hb < -0.5 || hb > 7 || wd < 0.2) continue;
      // The pool: from the inside light (2.5 m in, a little above the window's top) through the
      // opening to the ground.
      const Hl = Math.max(ht + 0.3, 2.2), dn = Math.min(6, 2.5 * Math.max(hb, 0) / Math.max(Hl - Math.max(hb, 0), 0.3));
      const df = Math.min(dn + 4.5, ht >= Hl - 0.05 ? dn + 4.5 : 2.5 * ht / (Hl - ht));
      wins.push({ cx, cz, nx, nz, w: wd * 2, dn, df: Math.max(df, dn + 0.8), seed: w.s, cell: [Math.floor(cx / 12), Math.floor(cz / 12)], inst, gy, hb });
    }
  };
  for (const p of src.protos) for (const mtx of p.mtxs) scan(p.glow, mtx, 1);
  scan(src.merged, null, 0);
  if (!wins.length) return 0;

  // The table: three texels per window.
  const TW = 1024, rows = Math.ceil(wins.length / TW) * 3, tab = new Float32Array(TW * rows * 4);
  wins.forEach((w, i) => {
    const c = i % TW, r = Math.floor(i / TW) * 3, at = (k) => ((r + k) * TW + c) * 4;
    tab.set([w.cx, w.cz, w.nx, w.nz], at(0));
    tab.set([w.w, w.dn, w.df, w.seed], at(1));
    tab.set([w.cell[0], w.cell[1], w.inst, w.gy], at(2));
  });
  const table = new THREE.DataTexture(tab, TW, rows, THREE.RGBAFormat, THREE.FloatType);
  table.needsUpdate = true;
  // The map: for each 2 m cell, the two windows that light it most.
  const box = SNOW_UNIFORMS.uAOBox.value, S = 2, MX = Math.ceil(box.z / S), MZ = Math.ceil(box.w / S);
  const best = new Float32Array(MX * MZ * 4);
  wins.forEach((w, i) => {
    const reach = w.df + 1.5, half = w.w / 2 * (2.5 + reach) / 2.5 + 1;
    for (let d = -1; d <= reach; d += S / 2) for (let s = -half; s <= half; s += S / 2) {
      const x = w.cx + w.nx * d - w.nz * s, z = w.cz + w.nz * d + w.nx * s;
      const ix = Math.floor((x - box.x) / S), iz = Math.floor((z - box.y) / S);
      if (ix < 0 || iz < 0 || ix >= MX || iz >= MZ) continue;
      const k = (iz * MX + ix) * 4, strength = 1 / (1 + Math.max(d, 0) ** 2 * 0.06) / (1 + Math.max(w.hb, 0) * 0.25);
      if (best[k] === i + 1 || best[k + 1] === i + 1) continue;
      if (strength > best[k + 2]) { best[k + 1] = best[k]; best[k + 3] = best[k + 2]; best[k] = i + 1; best[k + 2] = strength; }
      else if (strength > best[k + 3]) { best[k + 1] = i + 1; best[k + 3] = strength; }
    }
  });
  const map = new THREE.DataTexture(best, MX, MZ, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;

  setWindowLight((wp) => {
    const ix = floor(wp.x.sub(box.x).div(S)), iz = floor(wp.z.sub(box.y).div(S));
    const inMap = step(0, ix).mul(step(ix, MX - 1)).mul(step(0, iz)).mul(step(iz, MZ - 1));
    const cell = textureLoad(map, ivec2(int(clamp(ix, 0, MX - 1)), int(clamp(iz, 0, MZ - 1))));
    const one = (idx) => {
      const i = idx.sub(1).max(0), c = int(mod(i, TW)), r = int(floor(i.div(TW)).mul(3));
      const t0 = textureLoad(table, ivec2(c, r)), t1 = textureLoad(table, ivec2(c, r.add(1))), t2 = textureLoad(table, ivec2(c, r.add(2)));
      const rel = wp.xz.sub(t0.xy), d = dot(rel, t0.zw), s = dot(rel, vec2(t0.w.negate(), t0.z));
      const dn = t1.y, df = t1.z, mid = dn.add(df).mul(0.5);
      const along = smoothstep(dn.sub(0.35), dn.add(0.35), d).mul(float(1).sub(smoothstep(df.sub(0.5), df.add(0.6), d)));
      const halfW = t1.x.mul(0.5).mul(d.max(0).add(2.5)).div(2.5);
      const across = float(1).sub(smoothstep(halfW.sub(0.3), halfW.add(0.4), abs(s)));
      // The shadow of the glazing bars, blurring as it falls further away.
      const bw = d.mul(0.025).add(0.05);
      const bars = float(1).sub(exp(s.div(bw).pow(2).negate()).add(exp(d.sub(mid).div(bw.mul(1.4)).pow(2).negate())).min(1).mul(0.55));
      const fall = float(1).div(d.max(0).mul(d.max(0)).mul(0.12).add(1));
      const level = float(1).sub(smoothstep(0.9, 2.2, abs(wp.y.sub(t2.w))));
      const bl = t2.z.greaterThan(0.5).select(hash2(t2.xy), float(0.5));
      const W = windowOn(t1.w, bl);
      return along.mul(across).mul(bars).mul(fall).mul(level).mul(W.on).mul(W.flick).mul(step(0.5, idx));
    };
    const I = one(cell.x).add(one(cell.y)).mul(inMap);
    return vec3(1.0, 0.64, 0.3).mul(I).mul(0.85).mul(uN);
  });
  return wins.length;
}
