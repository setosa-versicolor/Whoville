import * as THREE from 'three';
import { buildLayout } from './layout.js';
import { buildWorld } from './world.js';
import { buildHouses } from './houses.js';
import { buildGrotto } from './grotto.js';
import { Player } from './chuck.js';
import { V } from './util3d.js';
import { Wind } from './snow/wind.js';
import { TrailMap } from './snow/trail.js';
import { SnowLayer } from './snow/layer.js';
import { Flakes } from './snow/flakes.js';
import { Particles } from './snow/particles.js';
import { isTouchDevice, blockPageZoom, setupTouch } from './touch.js';
import { Heist } from './heist.js';
import { SNOW_UNIFORMS } from './snow/look.js';
import { BUILD } from './buildmat.js';
import { Game, LEVELS, bestLevel, starsFor } from './game.js';
import { Markers } from './markers.js';
import { Townsfolk } from './townsfolk.js';
import { Snowballs } from './snowballs.js';
import { Sound } from './audio.js';
import { Missions } from './missions.js';
import { SkiRun } from './skis.js';
import { warmUp, freeUploaded } from './gpumem.js';
import { makeStory } from './story.js';
import { makeFlyCam } from './flycam.js';
import { chunkStatic } from './chunks.js';
import { weldStatic } from './weld.js';
import { BodyContact } from './snow/contact.js';

blockPageZoom();
const params = new URLSearchParams(location.search);
const touch = isTouchDevice();
// Phones and tablets get a lighter version automatically; ?full forces the full one.
const lite = params.has('lite') || (touch && !params.has('full'));

// Same version tag as this module (set by tools/stamp.mjs), so the data is never stale either.
const loadStep = (t, f) => window.__load?.(t, f) ?? Promise.resolve();
await loadStep('Unrolling the town plan…', 0.05);
const town = await (await fetch(`layout/town.json${new URL(import.meta.url).search}`)).json();
const L = buildLayout(town);

const canvas = document.getElementById('game');
// ?gpu=1: the WebGPU renderer (being brought up; see gpu.js). Otherwise WebGL, as before.
const GPU = params.get('gpu') !== '0';   // WebGPU (falling back to WebGL 2 by itself); ?gpu=0 for the old WebGL renderer
const gpuMod = GPU ? await import('./gpu.js') : null;
const renderer = GPU ? await gpuMod.makeGpuRenderer(canvas, { lite }) : new THREE.WebGLRenderer({ canvas, antialias: true });
// Chuck's realistic look (chuckrealize.js: sculpted, hair-card fur, knitted scarf) wherever WebGPU
// runs, phones too; where the browser has no WebGPU and the renderer falls back
// to WebGL 2, or with ?gpu=0, his simpler model. ?chuck=game for the simpler one anywhere,
// ?chuck=real for the realistic one even on the fallback.
const REAL_CHUCK = GPU && params.get('chuck') !== 'game' && (params.get('chuck') === 'real' || !!renderer.backend?.isWebGPUBackend);
const realMod = REAL_CHUCK ? await import('./chuckrealize.js') : null;
renderer.setPixelRatio(Math.min(devicePixelRatio, lite ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 9000);
let post = null;
let gpuBreath = null;   // Chuck's breath in the cold (WebGPU)   // post-processing (made once the scene exists)

// ---------- light: day and night ----------
const hemi = new THREE.HemisphereLight('#d8ecff', '#f2ecff', 1.4);
const sun = new THREE.DirectionalLight('#fff1dc', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(lite ? 1024 : 2048, lite ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -140, right: 140, top: 140, bottom: -140, near: 10, far: 900 });
sun.shadow.bias = -0.0008;
scene.add(hemi, sun, sun.target);
const sunLazy = lite && params.get('shadowrate') !== '0', sunShadowPos = new THREE.Vector3(1e9, 0, 0);
let sunShadowAt = -1e9, sunShadowMode = null;
if (sunLazy) { sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true; }
let player, houses;
const MODES = {
  day: { sky: '#bcdcf5', fog: 0.00045, hemi: ['#d8ecff', '#f2ecff', 1.4], sun: ['#fff1dc', 2.4], dir: [0.45, 0.8, 0.35], exposure: 1.05 },
  // Night: genuinely dark and blue, so the pools of warm lamp and window light stand out.
  night: { sky: '#0a1330', fog: 0.0012, hemi: ['#3d5488', '#161c31', 0.5], sun: ['#9db4ff', 0.5], dir: [-0.3, 0.9, 0.4], exposure: 1.2 },
};
let mode = 'night';
function applyMode() {
  const m = MODES[mode];
  scene.background = new THREE.Color(m.sky);
  scene.fog = new THREE.FogExp2(m.sky, m.fog);
  hemi.color.set(m.hemi[0]); hemi.groundColor.set(m.hemi[1]); hemi.intensity = m.hemi[2];
  sun.color.set(m.sun[0]); sun.intensity = m.sun[1];
  renderer.toneMappingExposure = m.exposure;
  player?.rig.setNight(mode === 'night');
  houses?.setNight(mode === 'night');
  if (window.__nightLights) window.__nightLights.visible = mode === 'night';
  SNOW_UNIFORMS.uNight.value = mode === 'night' ? 1 : 0;
  post?.setNight(mode === 'night');
}
applyMode();

// Day to night and back (and the trip up to the ski run): the GPU rebuilds its shaders for the
// new light, which can freeze the screen for a few seconds on a phone. So the loading screen
// comes up first (no frames drawn until it's shown), then the shaders are built by drawing a few
// frames behind it while nothing moves, and it fades away.
let busy = null, menuUp = false, menuSkip = false;   // null, or { stage: 'hold' (nothing drawn) | 'warm' (drawn, not moving) }
function changeMode(m, text, always = false) {
  const changed = mode !== m;
  if (changed) { mode = m; applyMode(); syncTopbar?.(); }
  if (!changed && !always) return;
  if (busy) { busy.again = true; if (text) $('loadStep').textContent = text; return; }   // (already up: it draws a few more frames before it goes)
  const el = $('loading');
  $('loadStep').textContent = text ?? (m === 'night' ? 'Night falls on Hooville…' : 'The sun comes up over Hooville…');
  el.classList.add('busy'); el.classList.remove('off');
  busy = { stage: 'hold' };
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  (async () => {
    void el.offsetWidth; el.classList.remove('gone');   // (fade in from where it is)
    await new Promise((r) => setTimeout(r, 220)); await nextFrame();
    // The first frames drawn build what they need: the stall, behind the loading screen. (Not
    // compileAsync: it sets up a second copy of the frame's targets and every object's GPU state,
    // about 12 MB and 600 buffers more on a phone, which the post-processed frames never use.)
    await warmLights?.(m === 'night');
    busy.stage = 'warm';
    do { busy.again = false; for (let i = 0; i < 4; i++) await nextFrame(); } while (busy.again);
    busy = null; el.classList.add('gone');
    setTimeout(() => { if (!busy) el.classList.add('off'); }, 400);
  })();
}

// ---------- world ----------
BUILD.bakeDrifts = GPU;   // WebGPU: drifts and banks become part of the deformable snow
await loadStep('Carving the hill and paving the streets…', 0.18);
const { world, colliders, animated, nightLights, lampGlobes, trees, wallTops, skiTrees } = buildWorld(L, { lite });
if (params.get('weld') !== '0') weldStatic(world);   // (at once, before there's more: a phone hasn't the memory for the town as it's first built)
nightLights.visible = mode === 'night';
window.__nightLights = nightLights;
await loadStep('Building 223 houses…', 0.35);
houses = await buildHouses(L, { lite, renderer, impostors: GPU ? 'gpu' : true });
scene.add(world, houses.group);
const grotto = buildGrotto(L); if (grotto) scene.add(grotto);   // (after the houses: its roof clears the tallest)

// Moon and stars for the night sky.
const moon = new THREE.Mesh(new THREE.SphereGeometry(60, 24, 16), new THREE.MeshBasicMaterial({ color: '#fff8e0', fog: false }));
moon.position.set(-1400, 1500, -3000);
const starGeo = new THREE.BufferGeometry();
const sp = [];
for (let i = 0; i < 1500; i++) {
  const a = Math.random() * Math.PI * 2, e = 0.15 + Math.random() * 1.3;
  sp.push(Math.cos(a) * Math.cos(e) * 6000, Math.sin(e) * 6000, Math.sin(a) * Math.cos(e) * 6000);
}
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 2, sizeAttenuation: false, fog: false }));
scene.add(moon, stars);

// ---------- snow ----------
const wind = new Wind();
if (params.has('wind')) wind.override = +params.get('wind');
let frameNo = 0, gpuSnowFx = null;
const trail = new TrailMap(64, lite ? 512 : 1024);
trail.wind = wind;   // (prints fill faster while it snows hard)
const snowLayer = new SnowLayer(L, trail, { span: lite ? 5 : 7, segs: lite ? 40 : 64 });
const flakes = new Flakes(wind, lite ? { flakes: 6000, drift: 2500, near: 200 } : {});
flakes.lamps = lampGlobes;

// Real lights from the street lamps nearest Chuck, so he, the walls and the house fronts
// catch warm lamplight as he passes (the rest of the town uses the baked light map).
// Light falls off gently (decay 1.3, reaching 40 m), so a lamp's glow carries down the street. The
// nearest lamp is a downward spotlight that casts shadows (posts, Chuck, benches on the snow).
const lampLights = [];
for (let i = 0; i < (lite ? (GPU ? 4 : 3) : GPU ? 10 : 6); i++) {   // WebGPU handles more lights well
  const pl = new THREE.PointLight('#ffad5c', 0, 40, 1.3);   // a gentler fall-off: the glow carries several lamps' worth
  scene.add(pl); lampLights.push(pl);
}
const lampSpot = new THREE.SpotLight('#ffb468', 0, 40, 1.3, 0.8, 1.3);
lampSpot.castShadow = !lite;
lampSpot.shadow.mapSize.set(1024, 1024); lampSpot.shadow.bias = -0.0006; lampSpot.shadow.camera.near = 0.3;
scene.add(lampSpot, lampSpot.target);
const nearLamps = [], lampTmp = new THREE.Vector3();
const bulbLights = [], BULB_REACH = 9;
let bulbTick = 0, bulbT = 0, bulbWant = [];
if (GPU) for (let i = 0; i < (lite ? 2 : 4); i++) { const bl = new THREE.PointLight('#ffffff', 0, BULB_REACH, 1.6); scene.add(bl); bulbLights.push(bl); }
// By day the lights above are all at intensity 0, but the renderer still works through every
// one of them for every pixel. So when none of them is lit (by day, outside the shops, with no
// constable's beacon or lair lantern burning) they leave the scene altogether, and come back the
// moment one is needed. Only two sets ever occur (all of them, or none), and the shaders
// for each are made ready behind a loading screen (warmLights), so the switch doesn't stall. ?dayoff=0 keeps
// them in all day.
const dayOff = params.get('dayoff') !== '0', nightSet = [];
let nightOn = true, nightHold = 0;
function collectNightLights() {   // (every lamp, bulb, beacon and lantern light: not the sun or the sky)
  nightSet.length = 0;
  scene.traverse((o) => { if ((o.isPointLight || o.isSpotLight) && (o.layers.mask & 1)) nightSet.push(o); });
}
function showNightLights(on) { if (on === nightOn) return; nightOn = on; for (const l of nightSet) l.visible = on; }
function updateNightLights() {
  if (!dayOff) return;
  if (!nightSet.length) collectNightLights();
  let lit = mode === 'night' || !!indoorLights;
  for (let i = 0; !lit && i < nightSet.length; i++) lit = nightSet[i].intensity > 0.001;
  if (busy && mode === 'day' && !indoorLights) { lit = false; nightHold = 0; }   // (behind the loading screen, draw it as it'll be: lamps don't fade there)
  const now = performance.now();
  if (lit) nightHold = now + 2000;   // (out a couple of seconds after the last one goes dark)
  showNightLights(now < nightHold);
}
let warmLights = null;   // (made at the end of loading)
let indoorLights = null;   // (inside a shop: its own lights, borrowed from the pool)
function updateLampLights(time) {
  if (indoorLights) {
    const [top, ...rest] = indoorLights;
    lampSpot.position.copy(top.pos); if (top.target) lampSpot.target.position.copy(top.target); else lampSpot.target.position.copy(top.pos).add(lampTmp.set(0, -6, 0)); lampSpot.target.updateMatrixWorld();
    lampSpot.color.set(top.color); lampSpot.intensity = top.intensity; lampSpot.angle = top.angle ?? 1.3; lampSpot.penumbra = top.penumbra ?? 0.8; lampSpot.distance = top.distance;
    lampLights.forEach((pl, i) => {
      const l = rest[i];
      if (!l) { pl.intensity = 0; return; }
      pl.position.copy(l.pos); pl.color.set(l.color); pl.intensity = l.intensity; pl.distance = l.distance; pl.decay = l.decay;
    });
    return;
  }
  lampSpot.color.set('#ffb468'); lampSpot.angle = 0.8; lampSpot.penumbra = 0.8; lampSpot.distance = 40;
  for (const pl of lampLights) { pl.color.set('#ffad5c'); pl.distance = 40; pl.decay = 1.3; }
  const night = mode === 'night';
  nearLamps.length = 0;
  if (night) {
    const P0 = story?.focus ?? player.pos, p = V(P0.x, P0.y, P0.z);   // (the opening: the lamps where the camera is)
    for (const g of lampGlobes) { const d = g.distanceToSquared(p); if (d < 45 * 45) nearLamps.push([d, g]); }
    nearLamps.sort((a, b) => a[0] - b[0]);
  }
  const flickAt = (i) => 0.93 + 0.07 * Math.sin(time * 13 + i * 2.1) * Math.sin(time * 7.3 + i);
  const fade = (hit) => Math.max(0, 1 - Math.sqrt(hit[0]) / 45);
  // The nearest lamp: the shadow-casting spotlight, shining down and out from the globe.
  const h0 = nearLamps[0];
  if (h0) {
    lampSpot.position.copy(h0[1]); lampSpot.target.position.copy(h0[1]).add(lampTmp.set(0, -6, 0)); lampSpot.target.updateMatrixWorld();
    lampSpot.intensity = 26 * flickAt(0) * fade(h0);
  } else lampSpot.intensity = 0;
  lampLights.forEach((pl, i) => {
    const hit = nearLamps[i + 1];
    if (!hit) { pl.intensity = 0; return; }
    pl.position.copy(hit[1]);
    pl.intensity = 15 * flickAt(i + 1) * fade(hit);
  });
  updateBulbLights(time, night);
  // The baked pools breathe a touch too.
  if (night) SNOW_UNIFORMS.uNight.value = 0.95 + 0.05 * Math.sin(time * 3.1) * Math.sin(time * 1.7);
}
// The nearest Christmas bulbs (WebGPU) as small coloured lights, so Chuck and the walls under a
// string of lights catch its colours. (The snow has them all, painted in: gpulights.js.) They're
// picked a little ahead of him, and each light fades out before it moves to another bulb and
// fades in there, so nothing pops as he passes.
function updateBulbLights(time, night) {
  const bulbs = scene.userData.bulbs, dt = Math.min(0.1, Math.max(0, time - bulbT)); bulbT = time;
  if (!bulbs || !bulbLights.length) return;
  if (!night) bulbWant = [];
  if ((bulbTick = (bulbTick + 1) % 8) === 0) {
    bulbWant = [];
    if (night) {
      const ahead = (v) => Math.max(-5, Math.min(5, v * 0.6));
      const px = player.pos.x + ahead(player.vel?.x ?? 0), py = player.pos.z + 1.2, pz = -player.pos.y + ahead(player.vel?.z ?? 0), best = [];   // (vel is in three.js axes)
      for (const b of bulbs) {
        const d = Math.hypot(b[0] - px, b[1] - py, b[2] - pz);
        if (d < BULB_REACH + 2) best.push([d - (bulbLights.some((l) => l.userData.bulb === b) ? 1.5 : 0), b]);   // (one that's lit stays unless another is plainly nearer)
      }
      best.sort((a, b) => a[0] - b[0]);
      for (const [, b] of best) {   // (a few metres apart, so they light him from different sides)
        if (bulbWant.length >= bulbLights.length) break;
        if (bulbWant.every((o) => Math.hypot(o[0] - b[0], o[1] - b[1], o[2] - b[2]) > 2.5)) bulbWant.push(b);
      }
    }
  }
  for (const l of bulbLights) {
    const u = l.userData; u.k ??= 0;
    u.k = Math.max(0, Math.min(1, u.k + (u.bulb && bulbWant.includes(u.bulb) ? 2.5 : -2.5) * dt));
    if (busy && !night) u.k = 0;   // (morning comes behind the loading screen: out at once, or the last of the fade would bring all the night's shaders back after it)
    if (u.k === 0) {
      const b = u.bulb = bulbWant.find((w) => !bulbLights.some((o) => o.userData.bulb === w)) ?? null;
      if (b) { l.position.set(b[0], b[1], b[2]); l.color.setRGB(b[3], b[4], b[5]); }
    }
    l.intensity = 5 * u.k * u.k * (3 - 2 * u.k);
  }
}
if (params.has('snow')) wind.snowOverride = +params.get('snow');
const puffs = new Particles(L, wind, trail, lite ? 2500 : 6000);
scene.add(snowLayer.group, flakes.group, puffs.points);

// ---------- Chuck ----------
player = new Player(L, colliders, [...L.houses, ...L.fillers], camera, canvas, { lite, fur: REAL_CHUCK ? realMod.REAL_FUR : null });
player.wind = wind;
scene.add(player.model, player.rig.clothGroup);

// Sound (audio.js): starts on the first tap or key press.
const sound = new Sound();
window.__sound = sound;
{
  const add = player.addSack.bind(player);
  player.addSack = () => { add(); sound.grab(); };
}
player.onJump = () => sound.jump();
// Footprints, the furrow he plows through deep powder, and snow kicked up as he goes.
player.onStep = (x, y, z, heading, side, run) => {
  sound.step(run, player.indoors ? 0 : L.snowDepthAt(x, y), !!player.indoors);
  if (Math.abs(L.topSurface(x, y) - z) > 0.4) return;            // e.g. walking under a ramp
  const d = L.snowDepthAt(x, y);
  if (d <= 0) return;
  // No two prints alike: a little turn of the foot, size and depth; a toed-out stance.
  const j = () => Math.random() - 0.5;
  trail.stamp(x, -y, heading + j() * 0.2 + side * 0.12, (run ? 0.62 : 0.5) * (1 + j() * 0.16), 0.26 * (1 + j() * 0.2), 0.9 + j() * 0.2, (0.3 + d * 0.6) * (1 + j() * 0.3), { side, kick: run ? 1 : 0.2 });
  puffs.kick(x, -y, z + d * 0.6, heading, run, Math.round((run ? 12 : 6) * Math.min(2.6, d / 0.25)));   // more spray the deeper it is
};
// Wading: the snow he moves is wherever his body touches it (snow/contact.js), not a set trench.
const contact = new BodyContact(player.rig, L, trail);
let plowT = 0;
player.onMove = (x, y, z, heading, dist) => {
  plowT += dist;
  if (plowT < 0.3 || !player.onGround) return;
  plowT = 0;
  const T = contact.touching;
  if (T.leg + T.body + T.arm > 0) sound.plow(L.snowDepthAt(x, y));
};
player.onLand = (x, y, z, impact) => {
  sound.land(impact);
  if (player.indoors) return;
  const d = L.snowDepthAt(x, y);
  if (d <= 0) return;
  const s = Math.min(1, impact / 12);
  trail.stamp(x, -y, player.heading, 0.9 + s * 0.5, 0.8 + s * 0.4, 1, 0.6);
  puffs.burst(x, -y, z + d * 0.6, Math.round(20 + 40 * s), 0.6 + s);
};
let promptText = '';
const clamp01 = (v) => Math.max(0, Math.min(1, v));
let nearRoofs = [], nearTrees = [], nearWalls = [], roofTimer = 0;
// Skidding: a spray of snow (or ice crystals) and skid marks behind his feet.
player.onSlide = (x, y, z, dir, speed, ice) => {
  if (player.indoors) return;
  if (!ice) {
    const d = L.snowDepthAt(x, y);
    // Belly-sliding leaves a body-wide groove (a furrow joined up behind him); skids a narrower one.
    if (d > 0) { if (player.belly) trail.furrow(x - Math.cos(dir) * 0.4, -(y - Math.sin(dir) * 0.4), x, -y, 0.95, 0.8, 0.35 + d * 0.6); else trail.stamp(x, -y, dir, 0.9, 0.55, 0.75, 0.3 + d * 0.6); }
    puffs.kick(x, -y, z + d * 0.5, dir, true, Math.round(4 + speed * 0.8));
  } else if (Math.random() < 0.5) puffs.kick(x, -y, z + 0.05, dir, false, 3);
};
player.onShake = (x, y, z, amount) => puffs.shakeOff(x, -y, z, amount);
player.onBreath = (mouth, heading) => puffs.breath(mouth, heading, mode === 'night');
const SPOTS = {
  Digit1: [L.overlook.pos[0], L.overlook.pos[1] - 10, -90],
  Digit2: [L.bridge.x, L.bridge.y1 + 8, -90],
  Digit3: [L.square.pos[0] + 30, L.square.pos[1] - 30, 135],
  Digit4: [0, -26, -90],
};
// Test-only free camera: &cam=x,y,z&look=x,y,z in world coords (x east, y north, z up).
const freeCam = params.has('cam') ? [params.get('cam'), params.get('look') ?? '0,0,0'].map((v) => { const [x, y, z] = v.split(',').map(Number); return V(x, y, z); }) : null;
const start = SPOTS['Digit' + (params.get('spot') ?? '1')] ?? SPOTS.Digit1;
player.spawn(...start);
applyMode();
if (params.has('yaw')) player.yaw = (+params.get('yaw') * Math.PI) / 180;
if (params.has('pitch')) player.pitch = +params.get('pitch');
if (params.has('dist')) player.dist = +params.get('dist');
if (params.get('mode') === 'day') { mode = 'day'; applyMode(); }

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
// Per-frame HUD text: written only when it changes (each write makes the browser lay the page out again).
const setText = (id, text) => { const e = $(id); if (e.__text !== text) { e.__text = text; e.textContent = text; } };
const setHTML = (id, html) => { const e = $(id); if (e.__html !== html) { e.__html = html; e.innerHTML = html; } };
let paused = true, playMode = null;
let lairInside = false, lairFound = false, lairSnow, lairDim = 0, jumpLabel = 'jump';
let houseTags = null, sackTags = null;   // (menus up: Chuck waits)
let game = null;
const minimap = $('minimap'), mctx = minimap.getContext('2d');
let stolen = 0;
const NIGHT_SECONDS = (town.heist.real_minutes ?? 35) * 60, NIGHT_HOURS = town.heist.darkness_hours ?? 7;
// The night runs only while he's out in it, roaming free (not in menus, levels or by day). At dawn
// the haul is counted up; N starts another night.
let clock = 0, dawn = null, usedTown = false;   // dawn: the haul, once the night's over; usedTown: a level has had the town since
const HAULS = [[223, 'Every last home in Hooville! They’ll sing about this one.'], [150, 'A legendary haul!'], [100, 'You stole the night!'], [50, 'A sneaky night’s work.'], [1, 'A start! There’s always tomorrow night.'], [0, 'Not one sack? Humbug.']];
const nextHaul = (n) => HAULS.map(([k]) => k).reverse().find((k) => k > Math.max(1, n));
function newNight() { game.onReset(); clock = 0; dawn = null; usedTown = false; }

const SPOT_NAMES = { Digit1: 'Curmudgeon Overlook', Digit2: 'North Bridge', Digit3: 'Town Square', Digit4: 'Summit' };
let toastTimer = 0;
function toast(text) {
  $('toast').textContent = text; $('toast').classList.add('on'); placeTopPanels();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), Math.max(1600, text.length * 60));
}
let spotIndex = +(params.get('spot') ?? 1) - 1;
function travel(code) {
  if (player.load > 0) { toast('No shortcuts with sacks on your back: walk them to the sled'); return; }
  if (player.tumble) return;
  player.spawn(...SPOTS[code]); toast(SPOT_NAMES[code]);
}
const actions = {
  jump: () => player.jump(),
  pilfer: () => {
    if (!paused && curMission()?.interact()) return;   // (a level's own action: enter, grab, hide…)
    if (!near || player.tumble) return;
    if (player.load >= player.maxLoad) { toast('Too many sacks! Get them to the sled'); return; }
    near.stolen = true; stolen++;
    player.rig.react('smug');
    heist.origins.push(near); player.addSack();
    houses.markStolen(L.houses.indexOf(near));
    $('count').textContent = `${stolen} / ${L.houses.length}`;
    if (near === L.cindyLou) toast("Cindy Lou's house!");
  },
  night: () => { if (playMode !== 'free' && playMode !== 'ski') return; if (dawn != null && playMode === 'free') { newNight(); toast('Night falls again. Every home is stocked up afresh!'); return; } changeMode(mode === 'day' ? 'night' : 'day'); },
  snowball: () => { if (!paused) player.throwSnowball(); },
  map: () => minimap.classList.toggle('big'),
  travel: () => { if (playMode !== 'free') return; spotIndex = (spotIndex + 1) % 4; travel(`Digit${spotIndex + 1}`); },
};
addEventListener('keydown', (e) => {
  if (paused) return;
  if (fly?.on && e.code !== 'KeyN' && e.code !== 'KeyM') return;   // (flying: Chuck's keys rest)
  if (e.code === 'KeyN') actions.night();
  if (e.code === 'KeyM') toggleMap();
  if (e.code === 'Slash') openIntro();
  if (SPOTS[e.code] && playMode === 'free') { spotIndex = +e.code.slice(-1) - 1; travel(e.code); }
  if (e.code === 'KeyE') actions.pilfer();
  if (e.code === 'KeyF' && !e.repeat) actions.snowball();
});
// Backup: if detection missed a touch screen, switch the touch controls on at the first touch.
let touchReady = false;
const enableTouch = () => { if (!touchReady) { touchReady = true; setupTouch(player, canvas, actions); } };
if (touch) enableTouch();
else addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') enableTouch(); }, { capture: true });

let near = null;
function nearestHouse() {
  let best = null, bd = 7;
  for (const h of L.houses) {
    if (h.stolen || Math.abs(h.z - player.pos.z) > 3 || (game && !game.canPilfer(h))) continue;
    const d = Math.hypot(h.door.x - player.pos.x, h.door.y - player.pos.y);
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}

function whereAmI() {
  const { x, y, z } = player.pos;
  if (player.indoors) return 'Inside the Tiered Bakery';
  if (L.inLair?.(x, y)) return "Chuck's cave";
  if (L.cindyLou && Math.hypot(x - L.cindyLou.x, y - L.cindyLou.y) < 12 && Math.abs(z - L.cindyLou.z) < 3) return "Outside Cindy Lou's house";
  if (L.onBalcony(x, y)) return 'Summit balcony';
  if (L.onIce(x, y)) return player.sliding ? 'Frozen river · wheee!' : 'Frozen river';
  if (L.onBridge(x, y)) return 'North Bridge';
  const up = z > 3 ? ` · ${Math.round(z)} m up` : '';
  if (L.onStair(x, y)) {
    const st = L.stairPaths.find((s) => L.nearStair(x, y, 0.5) && s === s);
    return `Stairs${st?.hiName ? ` up to ${st.hiName}` : ''}${up}`;
  }
  const pz = L.plazaAt(x, y);
  if (pz) return pz.name + up;
  const ns = L.nearestStreet(x, y, 18);
  if (ns) return ns.s.name + up;
  if (Math.hypot(x, y) < L.hillRadius) return `The hillside${up}`;
  if (Math.hypot(x - L.overlook.pos[0], y - L.overlook.pos[1]) < 150) return 'Curmudgeon Overlook';
  if (y > 700) return 'Mount Curmudgeon';
  return 'The woods';
}

const minimapBase = { key: null, canvas: null };
// Its size, kept up to date by the browser: reading clientWidth every frame, just after the HUD's
// text has changed, made the browser lay out the whole page there and then, once a frame.
const minimapSize = { w: 0, h: 0 };
new ResizeObserver(() => { minimapSize.w = minimap.clientWidth; minimapSize.h = minimap.clientHeight; }).observe(minimap);
function drawMinimap() {
  if (!minimap.classList.contains('on')) return;   // hidden (tap the map button)
  const { w, h } = minimapSize, dpr = Math.min(devicePixelRatio, 2);
  if (!w || !h) return;
  if (minimap.width !== w * dpr) { minimap.width = w * dpr; minimap.height = h * dpr; }
  const c = mctx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const s = (w / 900) * (minimap.classList.contains('big') ? 1.3 : 1);
  const cx = w / 2 + 185 * s, cy = h / 2 - 5 * s;
  const P = (x, y) => [cx + x * s, cy - y * s];
  // The static plan (terrain, river, streets, squares) is drawn once into an offscreen canvas.
  const key = `${w}x${h}x${s}`;
  if (minimapBase.key !== key) {
    const off = document.createElement('canvas'); off.width = w * dpr; off.height = h * dpr;
    const o = off.getContext('2d'); o.setTransform(dpr, 0, 0, dpr, 0, 0);
    const step = Math.max(3, 2 / s);
    for (let py = 0; py < h; py += 2) for (let px2 = 0; px2 < w; px2 += 2) {
      const x = (px2 - cx) / s, y = (cy - py) / s;
      if (L.inRiver(x, y)) { o.fillStyle = '#7fb6de'; o.fillRect(px2, py, 2, 2); continue; }
      const zz = L.terrainHeight(x, y);
      if (zz < 0.5) continue;
      const v = Math.min(1, zz / 85), sl = L.slopeAt(x, y);
      o.fillStyle = `rgba(${Math.round(232 - 60 * v)}, ${Math.round(180 - 70 * v)}, ${Math.round(160 - 70 * v)}, ${sl > 1.1 ? 0.85 : 0.45})`;
      o.fillRect(px2, py, 2, 2);
    }
    void step;
    o.lineCap = 'round'; o.lineJoin = 'round';
    for (const st of L.streets) {
      o.strokeStyle = st.kind === 'lane' ? '#d9d4dc' : '#f4f1f6'; o.lineWidth = Math.max(1.5, st.width * s);
      o.beginPath(); st.pts.forEach(([x, y], i) => (i % 3 && i !== st.len ? null : i ? o.lineTo(cx + x * s, cy - y * s) : o.moveTo(cx + x * s, cy - y * s))); o.stroke();
    }
    o.fillStyle = 'rgba(255, 246, 224, 0.85)';
    for (const pz of L.plazas) { o.beginPath(); o.arc(cx + pz.x * s, cy - pz.y * s, Math.max(2, pz.r * s), 0, 7); o.fill(); }
    o.strokeStyle = '#d9534f'; o.lineWidth = Math.max(1, 2 * s);
    for (const st of L.stairPaths) { o.beginPath(); st.pts.forEach(([x, y], i) => (i ? o.lineTo(cx + x * s, cy - y * s) : o.moveTo(cx + x * s, cy - y * s))); o.stroke(); }
    minimapBase.canvas = off; minimapBase.key = key;
  }
  c.drawImage(minimapBase.canvas, 0, 0, w, h);
  // In a level: only what the mission is about (its houses, its own markers, where the compass
  // points); free roam shows every house and the sled.
  const lv = playMode === 'game' ? game?.level : null, goal = lv ? heist.guide?.() : null;
  // The sled and any dropped sacks.
  if (!lv || lv.goals.deliver) {
    const close = heist.nearestSled();
    for (const sled of heist.sleds) {
      const [sx, sy] = P(sled.x, sled.y), pulse = 1 + 0.35 * Math.sin(performance.now() / 180);
      if (player.load > 0 && !goal?.force && sled === close) {   // a dotted line from you to the sled
        const [gx0, gy0] = P(player.pos.x, player.pos.y);
        c.save(); c.setLineDash([3, 3]); c.strokeStyle = 'rgba(255, 210, 122, 0.9)'; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(gx0, gy0); c.lineTo(sx, sy); c.stroke(); c.restore();
      }
      c.fillStyle = 'rgba(255, 210, 122, 0.35)'; c.beginPath(); c.arc(sx, sy, 7 * pulse, 0, 7); c.fill();
      c.fillStyle = '#e2504f'; c.fillRect(sx - 4, sy - 3, 8, 6); c.strokeStyle = '#fff'; c.lineWidth = 1; c.strokeRect(sx - 4, sy - 3, 8, 6);
    }
  }
  c.fillStyle = '#f2994a';
  for (const s of heist.sacks) { const [sx, sy] = P(s.p.x, -s.p.z); c.beginPath(); c.arc(sx, sy, 2.5, 0, 7); c.fill(); }
  c.fillStyle = '#2f7d46';
  c.beginPath(); c.arc(...P(L.square.pos[0], L.square.pos[1]), Math.max(3, 12 * s), 0, 7); c.fill();
  c.fillStyle = '#8b93a6';
  for (const f of L.fillers) { const [px, py] = P(f.x, f.y); c.fillRect(px - 1, py - 1, 2, 2); }
  if (!lv) for (const hs of L.houses) {
    c.fillStyle = hs.stolen ? '#62d84e' : '#fff3c4';
    const [px, py] = P(hs.x, hs.y); c.fillRect(px - 1.5, py - 1.5, 3, 3);
  }
  else {
    // The level's houses: gold to pilfer, a green tick once done.
    for (const hs of game.targets) {
      const [px, py] = P(hs.x, hs.y);
      if (hs.stolen) { c.strokeStyle = '#62d84e'; c.lineWidth = 2; c.beginPath(); c.moveTo(px - 3, py); c.lineTo(px - 1, py + 2.5); c.lineTo(px + 3.5, py - 2.5); c.stroke(); }
      else { c.fillStyle = '#ffd166'; c.strokeStyle = '#3a2a00'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(px, py - 5); c.lineTo(px + 4, py); c.lineTo(px, py + 5); c.lineTo(px - 4, py); c.closePath(); c.fill(); c.stroke(); }
    }
    for (const m of game.mission?.markers?.() ?? []) {
      const [px, py] = P(m.x, m.y); c.fillStyle = m.color; c.strokeStyle = '#fff'; c.lineWidth = 1.2;
      c.beginPath(); c.arc(px, py, 4, 0, 7); c.fill(); c.stroke();
    }
    // Where the compass points: a pulsing ring.
    if (goal) { const [px, py] = P(goal.x, goal.y), r = 7 + 2.5 * Math.sin(performance.now() / 200); c.strokeStyle = 'rgba(255, 209, 102, 0.95)'; c.lineWidth = 2; c.beginPath(); c.arc(px, py, r, 0, 7); c.stroke(); }
  }
  // Chuck.
  // Chuck (pinned to the map's edge when he's off it).
  let [gx, gy] = P(player.pos.x, player.pos.y);
  gx = Math.max(8, Math.min(w - 8, gx)); gy = Math.max(8, Math.min(h - 8, gy));
  c.save(); c.translate(gx, gy); c.rotate(-player.heading);
  c.fillStyle = '#8fd14f'; c.strokeStyle = '#1b2a12'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(8, 0); c.lineTo(-5, 5); c.lineTo(-2, 0); c.lineTo(-5, -5); c.closePath(); c.fill(); c.stroke();
  c.restore();
  c.fillStyle = '#fff'; c.font = '11px system-ui'; c.fillText('N ↑', 8, 16);
}

await loadStep('Painting walls, glazing windows, stringing lights…', 0.62);
post = GPU ? gpuMod.makeGpuPost(renderer, scene, camera, { lite }) : (await import('./post.js')).makePost(renderer, scene, camera, { lite, params });
// Town-wide merged meshes cut into tiles, so the parts out of view (or out of a shadow's view)
// aren't drawn (chunks.js). ?chunks=0 keeps them whole.
if (params.get('chunks') !== '0') { const t0 = performance.now(), r = chunkStatic(scene); console.log(`split ${r.split} town-wide meshes into ${r.tiles} tiles (${Math.round(performance.now() - t0)} ms): ${r.which.join(", ")}`); }
if (realMod) { let lamps = null; scene.traverse((o) => { const u = o.material?.uniforms; if (!lamps && o.isPoints && u?.uLamps && u?.uFall) lamps = u; }); realMod.realizeChuck(player.rig, { lamps }); }   // (before the scene's conversion; lamps: as convertMaterials finds them, for the fur's night glow)
if (GPU) { await gpuMod.portSnow(trail, snowLayer); console.log('materials converted:', await gpuMod.convertMaterials(scene, renderer, { lite, L, houses })); await loadStep('Letting it snow…', 0.85); const fxMod = await import('./gpufx.js'); console.log('effects ported:', fxMod.portFx(scene)); gpuBreath = fxMod.breathFx(scene); if (params.get('newsnow') !== '0') gpuSnowFx = await gpuMod.gpuSnow(L, trail, snowLayer, scene, camera, renderer, { lite }); /* the snow redesign (?newsnow=0 for the old layer) */ gpuMod.noAOWrites(scene); gpuMod.hideUnported(scene); console.log('renderer:', renderer.backendName); }
// Each distinct vertex stored once (see weld.js): about two thirds less vertex memory, same picture.
// (The hill, the streets and the houses are already, from when they were built; this gets the rest,
// and what the tiles and the conversion repeated.)
if (params.get('weld') !== '0') { const t0 = performance.now(), r = weldStatic(scene); console.log(`welded ${r.welded} geometries, ${Math.round(r.savedMB)} MB less vertex data (${Math.round(performance.now() - t0)} ms)`); }
post.setNight(mode === 'night');
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  post.setSize(w, h);
  camera.aspect = w / h;
  camera.fov = w / h < 1 ? 72 : 60;   // a wider view on a phone held upright
  camera.updateProjectionMatrix();
}
visualViewport?.addEventListener('resize', resize);
addEventListener('resize', resize);
resize();

// ---------- adaptive resolution ----------
// Full sharpness (up to 2 pixels per screen point) whenever the machine keeps up. When a heavy
// stretch (a gale over the lit square at night, say) holds the frame rate under ~40 fps, the
// resolution steps down a notch, and steps back up once frames are quick again. A notch that
// proved too slow is only retried after a while, waiting longer each time, so it doesn't see-saw.
// ?dpr=1.5 (or any number) pins the resolution instead.
const DPR_MAX = Math.min(devicePixelRatio, lite ? 1.5 : 2), DPR_MIN = Math.min(DPR_MAX, Math.max(1, DPR_MAX * 0.6));
const dprPinned = Number(params.get('dpr')) > 0 ? Number(params.get('dpr')) : 0;
const res = { dpr: renderer.getPixelRatio(), ft: 1 / 60, slow: 0, fast: 0, hold: 5, last: 0, failed: new Map(), check: null, noDropUntil: 0 };
if (dprPinned) { res.dpr = dprPinned; renderer.setPixelRatio(dprPinned); resize(); }
function adaptResolution() {
  const now = performance.now(), raw = res.last ? (now - res.last) / 1000 : 0;
  res.last = now;
  if (dprPinned || document.hidden || raw <= 0 || raw > 0.5) return;   // (a hidden tab, or a one-off hitch)
  if ((res.hold -= raw) > 0) return;                                   // settling: just loaded, or just changed
  res.ft += (raw - res.ft) * Math.min(1, raw / 0.75);                  // frame time, smoothed over ~¾ s
  res.slow = res.ft > (coolMode ? 1 / 22 : 1 / 40) ? res.slow + raw : 0;
  res.fast = res.ft < (coolMode ? 1 / 27 : 1 / 52) ? res.fast + raw : 0;
  const set = (v) => {
    res.dpr = Math.round(v * 100) / 100; res.slow = res.fast = 0; res.hold = 2.5; res.ft = coolMode ? 1 / 30 : 1 / 60;
    renderer.setPixelRatio(res.dpr); resize();
  };
  // A step down that didn't make frames quicker (the slowness wasn't from drawing pixels: too much
  // going on for the processor, say) only blurred the picture: undo it, and don't try again for a minute.
  if (res.check && (res.check.t -= raw) <= 0) {
    const { from, ft } = res.check; res.check = null;
    if (res.ft > ft * 0.9) { res.noDropUntil = now + 60000; set(from); return; }
  }
  if (!res.check && res.slow > 1.5 && res.dpr > DPR_MIN + 0.01 && !(now < res.noDropUntil)) {
    const f = res.failed.get(res.dpr), from = res.dpr, ft = res.ft;
    res.failed.set(res.dpr, { at: now, wait: Math.min(240, f ? f.wait * 2 : 20) });
    set(Math.max(DPR_MIN, res.dpr - 0.25));
    res.check = { from, ft, t: 2 };                                    // judged 2 s after the settling hold
  } else if (res.fast > 4 && res.dpr < DPR_MAX - 0.01) {
    const up = Math.min(DPR_MAX, res.dpr + 0.25), f = res.failed.get(Math.round(up * 100) / 100);
    if (!f || now - f.at > f.wait * 1000) set(up);
  }
}

// ---------- loop ----------
const timer = new THREE.Clock();
// Cool mode (in Settings, remembered; on unless turned off on phones): see frame().
let coolMode = false, coolAt = 0;
function setCool(on, keep = true) {
  coolMode = on; res.ft = on ? 1 / 30 : 1 / 60; res.slow = res.fast = 0; res.hold = Math.max(res.hold, 2.5); res.check = null;
  $('setCool').setAttribute('aria-checked', on);
  if (keep) try { localStorage.setItem('hooville.cool30', on ? '1' : '0'); } catch { /* private mode */ }
}
{ let v = params.get('cool'); if (v == null) try { v = localStorage.getItem('hooville.cool30'); } catch { /* private mode */ } setCool(v == null ? lite : v === '1', false); }
let t = 0;
function frame() {
  // (Behind the loading screen while shaders are built: nothing drawn, the clock held.)
  if (busy?.stage === 'hold') { timer.getDelta(); requestAnimationFrame(frame); return; }
  // Behind a menu (dimmed and blurred, the game paused) half the frames are enough: the GPU and
  // the phone get a rest. (The resolution isn't judged meanwhile: these gaps aren't slowness.)
  if (menuUp) { res.hold = Math.max(res.hold, 1); if ((menuSkip = !menuSkip)) { requestAnimationFrame(frame); return; } }
  // Cool mode: 30 frames a second, about half the work, so a phone stays cooler.
  if (coolMode && !busy) {
    const now = performance.now();
    if (now - coolAt < 1000 / 30 - 5) { requestAnimationFrame(frame); return; }
    coolAt = now;
  }
  // One bad frame shouldn't stop the game: report it on screen and keep going.
  try { frameBody(); gpuFails = 0; } catch (e) {
    // (Several in a row from the GPU itself: it's gone, and every frame after will fail too.)
    if (/command ?encoder|unable to (make|finish)|device.*(lost|invalid)|(lost|invalid).*device/i.test(e?.message ?? e)) { if (++gpuFails >= 4) { gpuDied(e.message); return; } }
    window.__report?.('Frame error: ' + (e?.message ?? e) + ' @ ' + (e?.stack ?? '').split('\n').slice(1, 3).join(' | '));
  }
  requestAnimationFrame(frame);
}
// iOS sometimes shuts down a page's graphics (short of memory, or too hot) while the page itself
// lives on: nothing can be drawn again until it's loaded afresh. So note where he is and what
// he's taken, reload behind the loading screen, and pick up from there (see resume, at the end).
// If it dies again within two minutes, ask first rather than going round in circles.
const RESUME = 'hooville.resume';
let gpuFails = 0, gpuGone = false;
function gpuDied(why) {
  if (gpuGone) return;
  gpuGone = true;
  let last = null; try { last = JSON.parse(sessionStorage.getItem(RESUME) ?? 'null'); } catch { /* none */ }
  const again = last && Date.now() - last.at < 120000;
  window.__flight?.dead(why);
  const P = player.pos, homes = L.houses.map((h, i) => (h.stolen ? i : -1)).filter((i) => i >= 0);
  const s = { at: Date.now(), used: false, play: playMode, level: playMode === 'game' ? game.level?.id : null, night: mode === 'night', pos: [P.x, P.y, (player.heading * 180) / Math.PI], clock, dawn,
    homes, load: heist.origins.map((h) => L.houses.indexOf(h)).filter((i) => i >= 0), safe: heist.safe + heist.flying.length + heist.sacks.length };   // (sacks lying about count as delivered)
  try { sessionStorage.setItem(RESUME, JSON.stringify(s)); } catch { /* private mode: from the menu, then */ }
  document.getElementById('errbox')?.remove();
  const el = $('loading'); el.classList.remove('off', 'gone'); el.classList.add('busy');
  $('loadStep').textContent = again ? 'Your phone’s graphics stopped again. Tap to carry on (closing other tabs may help).' : 'Your phone’s graphics stopped. Picking up where you left off…';
  if (again) el.addEventListener('pointerdown', () => location.reload(), { once: true });
  else setTimeout(() => location.reload(), 1200);
}
{ const lost = renderer.onDeviceLost; if (lost) renderer.onDeviceLost = (i) => { if (i?.reason !== 'destroyed') { console.warn('GPU lost', i?.message); gpuDied(i?.message || i?.reason || 'device lost'); } }; }
// Back after that: the same mode, place, time of night and haul. True if there was something to resume.
function resume() {
  let s = null; try { s = JSON.parse(sessionStorage.getItem(RESUME) ?? 'null'); } catch { /* none */ }
  if (!s || s.used || Date.now() - s.at > 300000 || !s.play) return false;
  try { sessionStorage.setItem(RESUME, JSON.stringify({ at: s.at, used: true })); } catch { /* private mode */ }
  if (s.play === 'game') { startLevel(s.level); return true; }
  if (s.play === 'ski') { startSki(); return true; }
  startFree();
  for (const i of s.homes) { const h = L.houses[i]; if (h && !h.stolen) { h.stolen = true; stolen++; houses.markStolen(i); } }
  for (const i of s.load) { heist.origins.push(L.houses[i]); player.addSack(); }
  heist.safe = s.safe; heist.sled.count = s.safe; heist.sled.heap.count = Math.min(240, s.safe); heist.sled.heap.instanceMatrix.needsUpdate = true;
  $('count').textContent = `${stolen} / ${L.houses.length}`;
  clock = s.clock; dawn = s.dawn;
  player.spawn(...s.pos);
  if (!s.night) changeMode('day');
  toast('Your phone’s graphics stopped, so the game restarted. You’re back where you were.');
  return true;
}
function frameBody() {
  adaptResolution();
  const dt = busy ? (timer.getDelta(), 1e-4) : Math.min(timer.getDelta(), 0.05);   // (warming up behind the loading screen: still)
  t += dt;
  if (playMode === 'free' && !paused && !busy && mode === 'night' && dawn == null && (clock += dt) >= NIGHT_SECONDS) {
    dawn = heist.safe;
    changeMode('day', 'The sun comes up over Hooville…');
    toast(`Dawn! ${dawn} sack${dawn === 1 ? '' : 's'} safe. ${HAULS.find(([k]) => dawn >= k)[1]}`);
  }
  wind.update(dt);
  // Sound: the wind outdoors; inside the Music Hall, the band (fading as each loud bit ends).
  {
    const mh = game?.mission?.song && player.indoors ? game.mission : null, S = mh?.song;
    const band = S && S.loud && !(mh.rumbleT > 0) ? Math.min(1, S.t / 0.15, (S.len - S.t) / 2) : 0;
    sound.update(dt, { outdoors: !player.indoors && !lairInside, bandVol: Math.max(0, band) });
  }
  if ((!paused || story.active) && !fly.on) player.update(dt);   // (in the opening he stands and breathes)
  if (!player.indoors && !player.ride) contact.update(player.pos.z); else contact.reset();
  // The jump button says what it would do: in the air it's a dive into a belly slide; sliding, getting up.
  { const a = player.jumpAction; if (a !== jumpLabel) { jumpLabel = a; $('btnJump').textContent = a === 'slide' ? 'Slide' : a === 'up' ? 'Get up' : 'Jump'; $('btnJump').classList.toggle('alt', a !== 'jump'); } }
  // The lair: the lantern lights up as he nears it, no snow falls indoors, and the first visit gets a cheer.
  if (L.lairGroup) {
    const inside = L.inLair(player.pos.x, player.pos.y), near = Math.hypot(player.pos.x - L.lair.x, player.pos.y - L.lair.y) < 16;
    L.lairGroup.userData.lairOn += ((near ? 1 : 0) - L.lairGroup.userData.lairOn) * Math.min(1, dt * 1.5);
    // Under the rock the open sky's light fades (it otherwise tints every up-facing stone blue).
    lairDim += ((inside ? 1 : 0) - lairDim) * Math.min(1, dt * 2);
    hemi.intensity = MODES[mode].hemi[2] * (1 - 0.75 * lairDim);
    if (inside !== lairInside) { lairInside = inside; if (inside) { lairSnow = wind.snowOverride; wind.snowOverride = 0; if (!lairFound) { lairFound = true; toast('You found the lair! Home, sweet humbug.'); } } else wind.snowOverride = lairSnow; }
  }
  else player.updateCamera?.(dt);
  // Floating tags: gold over houses to pilfer (the level's, or the nearest in free roam),
  // coral over dropped sacks (seen through walls, bigger far away).
  if (houseTags && fly.on) { houseTags.set([], t); sackTags.set([], t, camera); }
  else if (houseTags) {
    const P = player.pos, cand = [];
    for (const h of game?.level ? game.targets : L.houses) {
      if (h.stolen || !h.door) continue;
      const d = Math.hypot(h.door.x - P.x, h.door.y - P.y);
      if (game?.level || d < 45) cand.push([d, h]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    houseTags.set(cand.slice(0, 26).map(([, h]) => ({ x: h.door.x, y: h.z + 3.4, z: -h.door.y, seed: h.x })), t);
    sackTags.set(heist.sacks.filter((s) => s.resting || s.age > 1.5).map((s, i) => ({ x: s.p.x, y: s.p.y + 1.6, z: s.p.z, seed: i * 1.7 })), t, camera);
  }
  if (playMode === 'ski' && !paused) skiRun.update(dt);
  if (game?.level && !paused) {
    const r = game.update(dt, t);
    updateHud();
    if (r) showResult(r);
  }
  if (freeCam) { camera.position.copy(freeCam[0]); camera.lookAt(freeCam[1]); }
  fly.update(dt, !paused);
  story.update(dt);
  { const nf = flakes.near.pts.userData.portedTo ?? flakes.near.pts; nf.visible = !story.closeUp; }   // (the WebGPU copy, if it was ported)
  if (window.__folk) { __folk.setNight(mode === 'night'); __folk.update(dt, camera, !paused); __balls.update(dt); }
  houses.updateLOD(camera, t);
  updateLampLights(t);
  // The opening's close-up: the spotlight lends Chuck a warm key light, as if from a lantern.
  const key = story.key;
  if (key) { lampSpot.position.copy(key.pos); lampSpot.target.position.copy(key.target); lampSpot.target.updateMatrixWorld(); lampSpot.color.set('#ffc27a'); lampSpot.angle = 0.55; lampSpot.penumbra = 1; lampSpot.distance = 14; lampSpot.intensity = Math.max(lampSpot.intensity, key.k * 16); }
  // An unlit spotlight casts no shadow worth drawing: skip its shadow map (a whole extra pass over
  // the town) by day and away from the lamps. (Turning castShadow itself off would rebuild every shader.)
  lampSpot.shadow.autoUpdate = lampSpot.intensity > 0.001;
  updateNightLights();
  heist.update(dt);
  setText('sacks', `Sacks: ${player.load} on your back · ${heist.safe} safe in the sled${heist.sacks.length ? ` · ${heist.sacks.length} dropped` : ''}`);
  $('balance').classList.toggle('on', player.load > 0);
  // Compass to the nearest sled (while carrying, or with sacks lying about), or else to wherever a
  // level's guide points (e.g. the bakery, until he has the pie).
  {
    // Roaming free with empty hands, it still points to the nearest sled: a way to get your bearings.
    const roam = playMode === 'free' && !lairInside, toSled = player.load > 0 || heist.sacks.length > 0 || roam, g = playMode === 'game' ? heist.guide?.() : null;
    const to = g?.force ? g : toSled ? heist.nearestSled() : g;   // (force: the level says where the loot goes)
    $('compass').classList.toggle('on', !!to);
    if (to) {
      const dx = to.x - player.pos.x, dy = to.y - player.pos.y, d = Math.hypot(dx, dy);
      // Angle of the sled relative to where the camera looks (world angles; screen up = ahead).
      const rel = Math.atan2(dy, dx) - player.yaw;
      $('compassArrow').style.transform = `rotate(${-rel * 180 / Math.PI - 90}deg)`;
      setText('compassText', d < 6 ? `${to.name}: right here!` : `${to.name} · ${Math.round(d)} m`);
    }
  }
  $('balanceFill').style.width = `${Math.min(100, player.balance * 100)}%`;
  houses.smoke.update(t, wind, mode === 'night');
  roofTimer -= dt;
  if (roofTimer <= 0) {
    roofTimer = 0.5;
    const F = story.focus ?? player.pos;   // (the opening's flight: wherever the camera is looking)
    nearRoofs = [...L.houses, ...L.fillers].filter((h) => Math.hypot(h.x - F.x, h.y - F.y) < (lite ? 40 : 60) && Math.abs(h.z - F.z) < 40);
    const px = F.x, pz = -F.y;
    nearTrees = trees.filter((t) => Math.hypot(t[0] - px, t[1] - pz) < (lite ? 45 : 70));
    nearWalls = wallTops.filter((w) => Math.hypot(w[0] - px, w[1] - pz) < (lite ? 40 : 60));
  }
  puffs.roofs(nearRoofs, dt);
  puffs.trees(nearTrees, dt);
  puffs.walls(nearWalls, dt);
  const F = story.focus ?? player.pos;
  puffs.whirls(dt, { x: F.x, z: -F.y });
  puffs.update(dt);
  trail.update(renderer, dt);
  gpuSnowFx?.tick(dt);
  gpuBreath?.update(dt, player, wind);
  if (GPU && (frameNo = (frameNo + 1) % 90) === 0) gpuMod.hideUnported(scene);
  snowLayer.update(F.x, -F.y);
  flakes.update(dt, camera, renderer, F.z, mode === 'night');
  puffs.setScale(camera, renderer, mode === 'night');
  for (const f of animated) f(t);
  // Shadows follow Chuck.
  const d = MODES[mode].dir, p = story.active ? V(F.x, F.y, F.z) : player.model.position;
  sun.position.set(p.x + d[0] * 400, p.y + d[1] * 400, p.z + d[2] * 400);
  sun.target.position.copy(p);
  moon.visible = stars.visible = mode === 'night';
  // On a phone its shadow map is redrawn about 30 times a second, not every frame: it's half of all
  // the triangles, and a shadow hardly moves in between. (When Chuck's going so fast that his would
  // trail by more than a dot of the map, as on skis, it's every frame. ?shadowrate=0: always.)
  if (sunLazy) {
    const now = performance.now();
    if (now - sunShadowAt > 31 || sunShadowMode !== mode || sunShadowPos.distanceToSquared(p) > 0.07) { sun.shadow.needsUpdate = true; sunShadowAt = now; sunShadowMode = mode; sunShadowPos.copy(p); }
  }

  near = nearestHouse();
  // His mood, for the rig's acting: sneaking up on an unrobbed house at night (eyeing its door),
  // shivering in a gale, squinting under a bright lamp.
  {
    const night = mode === 'night', P = player.pos;
    let eye = null, ed = 16;
    if (night) for (const h of L.houses) {
      if (h.stolen || Math.abs(h.z - P.z) > 4) continue;
      const d = Math.hypot(h.door.x - P.x, h.door.y - P.y);
      if (d < ed) { ed = d; eye = h; }
    }
    let lampD = 99;
    if (night) for (const g of lampGlobes) lampD = Math.min(lampD, Math.hypot(g.x - P.x, g.y - P.z - 3.5, -g.z - P.y));
    player.mood = {
      sneak: player.indoors ? 0.8 : eye ? Math.min(1, (16 - ed) / 6) : 0,
      gaze: eye ? { x: eye.door.x, y: eye.door.y, z: eye.z + 1.5 } : null,
      shiver: Math.max(0, Math.min(1, (wind.gust - 0.55) / 0.3)),
      squint: night ? Math.max(0, Math.min(1, (6 - lampD) / 3)) : 0.15,
    };
  }
  // The action button: a level's own action (enter, grab, hide…) or pilfer.
  const mp = curMission() && !paused ? curMission().prompt() : null, ptext = mp ? `Press <b>E</b> to ${mp.text}` : 'Press <b>E</b> to pilfer';
  if (ptext !== promptText) { promptText = ptext; $('prompt').innerHTML = ptext; $('btnPilfer').textContent = mp ? mp.btn : 'Pilfer'; }
  $('prompt').style.display = near || mp ? 'block' : 'none';
  $('btnPilfer').style.display = near || mp ? 'grid' : 'none';
  // A level's meter (the baker's sleep, the guards' suspicion).
  {
    const m = curMission()?.meter?.() ?? null;
    $('meter').classList.toggle('on', !!m);
    if (m) { if ($('meterLabel').textContent !== m.label) $('meterLabel').textContent = m.label; $('meterFill').style.width = `${Math.round(clamp01(m.value) * 100)}%`; $('meter').classList.toggle('warn', !!m.warn); }
  }
  const hrs = Math.min(NIGHT_HOURS, (clock / NIGHT_SECONDS) * NIGHT_HOURS);
  const total = 22 * 60 + hrs * 60, hh = Math.floor(total / 60) % 24, mm = Math.floor(total % 60);
  setText('clock', dawn != null ? `Dawn! ${dawn} sack${dawn === 1 ? '' : 's'} safe last night (${touch ? 'tap ☾' : 'press N'} for another night)` : mode === 'day' ? 'Daytime: the heist waits for dark (press N)' : `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh >= 12 && hh < 24 ? 'PM' : 'AM'} · ${(NIGHT_HOURS - hrs).toFixed(1)} h of dark left${nextHaul(heist.safe) ? ` · next goal: ${nextHaul(heist.safe)} sacks` : ''}`);
  setText('where', `${whereAmI()} · ${wind.describe()}`);
  drawMinimap();
  if (performance.now() > topT) { topT = performance.now() + 250; placeTopPanels(); }
  const lookedOut = missions.beforeRender(renderer, camera, dt);   // (views through windows into somewhere else: the bakery's)
  // From inside the bakery its windows show the town, drawn just now with this frame's shadow
  // maps. Those don't depend on the camera, so the main view reuses them rather than drawing
  // the sun's and the lamp's shadows a second time.
  const sunAuto = sun.shadow.autoUpdate, spotAuto = lampSpot.shadow.autoUpdate;
  if (lookedOut) sun.shadow.autoUpdate = lampSpot.shadow.autoUpdate = false;
  post.render(dt);
  sun.shadow.autoUpdate = sunAuto; lampSpot.shadow.autoUpdate = spotAuto;
  // Things first drawn just now: let go of their JavaScript copies too (gpumem.js).
  if (memSave && (sweepT += dt) > 4) { sweepT = 0; freedMB += Math.round(freeUploaded(scene, renderer) / 1048576); }
}
let sweepT = 0;
// The panels centred along the top (a level's meter, the compass, messages) keep clear of the level box in
// the corner (on a phone it wraps to several lines and reaches across the middle) and of each other.
let topT = 0;
function placeTopPanels() {
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 ? r : null; };
  // The level box stops short of the buttons along the top (it wraps instead).
  { const tb = shown($('topbar')), h = $('hud'), r0 = shown(h); if (tb && r0) { const w = `${Math.max(110, tb.left - r0.left - 8)}px`; if (h.style.maxWidth !== w) h.style.maxWidth = w; } }
  const hr = shown($('hud'));
  let below = 0;
  for (const el of [$('meter'), $('compass'), $('toast')]) {
    el.style.top = '';
    const r = shown(el); if (!r) continue;
    let top = r.top;
    if (hr && hr.right + 6 > r.left && hr.bottom > r.top - 6) top = Math.max(top, hr.bottom + 8);
    top = Math.max(top, below);
    if (top !== r.top) el.style.top = `${top}px`;
    below = top + r.height + 8;
  }
}
$('count').textContent = `0 / ${L.houses.length}`;
// ---------- the heist: sacks, tumbles, the sled ----------
const heist = new Heist({ scene, L, player, puffs, trail, colliders });
heist.onDeliver = (n) => (sound.deliver(n), toast(`${n} sack${n > 1 ? 's' : ''} safe in the sled!`));
player.onTumble = (reason, had) => (game?.note('tumble'), had && game?.note('spill'), sound.tumble(), playMode !== 'ski' && toast(reason === 'fall' ? 'Oof! Too far to fall.' : reason === 'trip' ? 'Face-first into the powder!' : player.load ? 'Whoops!' : 'Whoa, whoa… whoops!'));
player.onTumbleImpact = (x, y, z, speed, ice) => {
  if (ice) { puffs.kick(x, -y, z + 0.1, player.heading, true, 14); return; }
  // A belly flop: a big crater and a burst of powder, and he ends up caked in snow.
  trail.stamp(x + Math.cos(player.heading) * 0.8, -(y + Math.sin(player.heading) * 0.8), player.heading, 2.2, 1.1, 1, 1.2);
  puffs.burst(x, -y, z + 0.3, 80, 1.5);
};
// While he slides, his whole body ploughs a continuous groove: stamped every 15 cm, centred on
// his torso (about 1.1 m ahead of his feet when lying), as long as he is.
player.onTumbleSlide = (x, y, z, heading, speed, ice) => {
  if (ice) { if (Math.random() < 0.3) puffs.kick(x, -y, z + 0.05, heading, false, 2); return; }
  const cx = x + Math.cos(heading) * 1.1, cy = y + Math.sin(heading) * 1.1;
  trail.stamp(cx, -cy, heading, 2.3, 0.9, 0.85, 0.55);
  if (speed > 0.6 && Math.random() < 0.5) puffs.kick(cx + Math.cos(heading) * 1.1, -(cy + Math.sin(heading) * 1.1), z + 0.2, heading, true, 4);
};
// Where he comes to rest: a full body print, a little deeper, with the arms' V ahead.
player.onTumbleRest = (x, y, z, heading, ice) => {
  if (ice) return;
  const at = (d, side = 0) => [x + Math.cos(heading) * d - Math.sin(heading) * side, -(y + Math.sin(heading) * d + Math.cos(heading) * side)];
  trail.stamp(...at(1.1), heading, 2.4, 1.0, 1, 0.7);
  for (const s of [-1, 1]) trail.stamp(...at(2.35, s * 0.55), heading + s * 0.75, 1.1, 0.35, 1, 0.5);
};
// Chuck's quirks (character.js): the sneeze's spray, the powder he flings up, snow dusted off.
player.rig.onQuirk = (name) => {
  const r = player.rig, rnd = Math.random, outdoors = !player.indoors;
  if (name === 'sneezeIn') sound.sneezeIn();
  if (name === 'yawn') sound.yawn();
  if (name === 'sneeze') {
    sound.sneeze();
    const m = r.mouthWorld(), fx = Math.cos(player.heading), fz = -Math.sin(player.heading);
    for (let k = 0; k < 26; k++) {
      const s = 1.5 + rnd() * 2.5;
      puffs.spawn(m.x, m.y, m.z, fx * s + (rnd() - 0.5) * 1.2, -0.4 + rnd(), fz * s + (rnd() - 0.5) * 1.2, 0.5 + rnd() * 0.6, 0.05 + rnd() * 0.08, mode === 'night' ? 0.3 : 0.45, 2, 2.5);
    }
  }
  if (name === 'fling' && outdoors) {
    // Up it goes, and most of it comes down on him.
    for (const sd of [-1, 1]) {
      const p = r.handWorld(sd);
      for (let k = 0; k < 18; k++) puffs.spawn(p.x, p.y + 0.1, p.z, (rnd() - 0.5) * 2, 3 + rnd() * 2.5, (rnd() - 0.5) * 2, 1.3 + rnd(), 0.08 + rnd() * 0.12, 0.85, 6, 1.0);
    }
    r.snow = Math.min(0.17, r.snow + 0.15);   // (a dusting: under what makes him stop to shake)
    sound.plow(0.7);
  }
  if (name === 'shake' && outdoors) puffs.shakeOff(player.pos.x, -player.pos.y, player.pos.z, 0.2);
  if (name === 'brush' && (r.cover > 0.05 || r.snow > 0.05)) {
    for (const sd of [-1, 1]) { const p = r.handWorld(sd); for (let k = 0; k < 4; k++) puffs.spawn(p.x, p.y, p.z, (rnd() - 0.5) * 1.5, rnd(), (rnd() - 0.5) * 1.5, 0.7, 0.06 + rnd() * 0.06, 0.8, 5, 1.2); }
    r.setCover(r.cover * 0.85); r.snow *= 0.8;
  }
};
// Clumps of snow dropping off him as his coat fades.
player.rig.onClumpFall = (p) => {
  puffs.spawn(p.x, p.y, p.z, (Math.random() - 0.5) * 0.6, 0.3, (Math.random() - 0.5) * 0.6, 3, 0.18 + Math.random() * 0.1, 0.95, 9.8, 0.2, 0);
  puffs.burst(p.x, p.z, p.y, 6, 0.25);
};
// ---------- the townsfolk ----------
await loadStep('Waking the townsfolk…', 0.95);
const folk = await Townsfolk.create({ L, scene, player, heist, lite, trees, colliders });
folk.onAlarm = (why) => {
  sound.shriek(); game?.note('alarm');
  const lv = game?.level;
  if (lv?.maxSeen && (!lv.mission || lv.streetSpots)) {   // (in the Music Hall and Clockworks, only being caught inside counts)
    const n = game.spotted(); toast(n >= lv.maxSeen ? (lv.spotLast ?? 'Spotted again! Lights are coming on all down the street…') : lv.spotMsg ? lv.spotMsg(n, why) : `A neighbour spotted your sacks and ran off shrieking! (${n} of ${lv.maxSeen})`); }
  else toast(folk.rules.cops ? 'A townsperson saw your sacks! They’re running for the constable…' : 'A townsperson saw your sacks and ran off shrieking!');
};
folk.onCaught = (why) => (sound.caught(), game?.note('caught'), 0) || game?.mission?.onCaught?.(why) || toast(why === 'bother' ? '“That’s quite enough bothering the townsfolk!”' : 'Nabbed by the constable! Your sacks go flying.');
folk.onBothered = (a, how) => { if (how === 'complain') toast('That one’s in a huff: off to fetch the constable…'); else if (how === 'cop') toast('You’ve hit a constable. He’s coming for you!'); };
const balls = new Snowballs({ scene, L, heist, puffs, folk, player });
// Others' marks in the snow: the townsfolk's boots, and the dent a snowball leaves where it lands.
folk.onStep = (x, y, z, heading, side, run, officer) => {
  if (Math.abs(L.topSurface(x, y) - z) > 0.4) return;
  const d = L.snowDepthAt(x, y);
  if (d <= 0) return;
  const j = () => Math.random() - 0.5;
  trail.stamp(x, -y, heading + side * 0.08 + j() * 0.15, (officer ? 0.5 : 0.44) * (1 + j() * 0.1), 0.2 * (1 + j() * 0.15), 0.85 + j() * 0.15, (0.25 + d * 0.5) * (1 + j() * 0.3), { side, kick: run ? 1 : 0.2, boot: true });
};
balls.onGround = (x, y, dir, speed) => {
  if (L.snowDepthAt(x, y) <= 0) return;
  const k = Math.min(1, speed / 18);
  trail.stamp(x, -y, dir, 0.3 + 0.25 * k, 0.26, 0.45 + 0.35 * k, 0.4 + 0.4 * k, { kick: k, boot: true });
};
balls.onHit = () => game?.note('hit');
// A constable giving chase (he's seen the sacks, or been snowballed): noted for the stars.
{ const al = folk.alert.bind(folk); folk.alert = (cop, ...a) => { const was = cop.alarm; al(cop, ...a); if (cop.alarm && cop.alarm !== was && cop.alarm.kind === 'whistle') game?.note('chase'); }; }
player.onThrowStart = () => balls.aim();
player.onThrow = () => { balls.launch(); sound.throw(); };
{ const sp = balls.splat.bind(balls); balls.splat = (...a) => { sound.splat(); return sp(...a); }; }
folk.sound = sound;
player.onNoSnow = () => toast('No snow in here to make a snowball!');
// Levels with their own goings-on (missions.js). Going indoors: no snowfall, a short view.
let indoorSnow = 0, fadeBusy = false;
// keep: a room with no windows (the Music Hall, the Clockworks): nothing outside can be seen from
// it, so the whole town stops being drawn while he's in there (millions of triangles a phone was
// still drawing, all of them beyond the walls). Lights stay as they are (toggling them would
// rebuild every shader).
let hiddenTown = [];
const holdsLight = (o) => { let l = false; o.traverse((c) => { if (c.isLight) l = true; }); return l; };
function setIndoors(on, keep = null) {
  for (const o of hiddenTown) o.visible = true;
  hiddenTown = [];
  if (on && keep) {
    const stay = new Set([keep, player.model, player.rig.clothGroup, camera]);
    // Hide whatever holds no lights; open up what does and hide the rest inside it.
    const hide = (list) => { for (const o of list) { if (!o.visible || stay.has(o) || o.isLight) continue; if (holdsLight(o)) hide(o.children); else { o.visible = false; hiddenTown.push(o); } } };
    hide(scene.children);
  }
  flakes.group.visible = !on;
  if (on) { indoorSnow = wind.snowOverride; wind.snowOverride = 0; camera.far = 60; } else { wind.snowOverride = indoorSnow; camera.far = 9000; }
  camera.updateProjectionMatrix();
}
function fade(fn) {
  if (fadeBusy) return; fadeBusy = true;
  $('fade').classList.add('on');
  setTimeout(() => { try { fn(); } finally { $('fade').classList.remove('on'); fadeBusy = false; } }, 240);
}
const portal = GPU ? gpuMod.portalKit() : (await import('./portal.js')).portalKit();   // (the bakery's windows)
// A level in broad daylight (Market Day): the sun up, and the daytime crowds out.
const setDay = (on) => { folk.setNight(!on); changeMode(on ? 'day' : 'night'); };
const missions = new Missions({ setDay, balls, sound, L, scene, player, heist, folk, puffs, trail, camera, toast, fade, setIndoors, lite, portal, indoorLights: (l) => { indoorLights = l; } });
window.__missions = missions;
// Ski mode (skis.js): down the Curmudgeon Run on skis, crashing as spectacularly as you like.
const skiRun = new SkiRun({ L, scene, player, puffs, trail, trees: skiTrees, toast, fade, touch });
window.__ski = skiRun;
// Whatever's running its own show: ski mode, or a level's mission.
function curMission() { return playMode === 'ski' ? skiRun : game?.mission; }
folk.onEscape = () => toast('You gave the constable the slip!');
// After a catch, the constable gathers up the dropped sacks one by one and takes them back.
folk.onCollect = (a, n, done) => {
  if (done) toast(`The constable is taking ${n === 1 ? 'the sack' : `all ${n} sacks`} back. Knock him down with a snowball to make him drop them!`);
  else if (n === 1) toast('The constable is gathering up your sacks! Knock him over with a snowball, then grab them first.');
};
folk.onReturn = (froms) => {
  let n = 0, gifts = 0;
  for (const h of froms) {
    if (h === 'gift') { gifts++; continue; }
    if (!h || !h.door) continue;
    n++; if (h.stolen) { h.stolen = false; stolen = Math.max(0, stolen - 1); houses.markFresh(L.houses.indexOf(h)); }
  }
  $('count').textContent = `${stolen} / ${L.houses.length}`;
  if (game?.level || playMode === 'free') { if (n) toast(`The constable put ${n === 1 ? 'a sack' : `${n} sacks`} back. ${n === 1 ? 'That house is' : 'Those houses are'} waiting to be pilfered again.`); else if (gifts) toast('The constable handed the presents back to their owners.'); }
};
window.__folk = folk; window.__balls = balls;
// ---------- menus, game mode, the top bar ----------
houseTags = new Markers(scene, { color: '#ffd166', count: 26 });
sackTags = new Markers(scene, { color: '#ff7a6b', size: 0.8, count: 20, xray: true });
game = new Game({ L, scene, player, heist, houses, onReset: () => {
  player.clearSacks();
  for (const [i, h] of L.houses.entries()) if (h.stolen) { h.stolen = false; houses.markFresh(i); }
  stolen = 0; $('count').textContent = `0 / ${L.houses.length}`;
  folk.reset(); balls.reset();
  heist.reset(); player.clearSacks();
  changeMode('night');
} });
game.missions = missions; game.folk = folk; missions.ctx.game = game;
const overlays = ['menu', 'settings', 'levels', 'intro', 'result', 'brief'];
const show = (id) => { for (const o of overlays) $(o).classList.toggle('on', o === id); paused = !!id || !playMode; menuUp = !!id; };
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function syncTopbar() {
  document.body.classList.toggle('free', playMode === 'free');
  document.body.classList.toggle('game', playMode === 'game');
  document.body.classList.toggle('ski', playMode === 'ski');
  $('tbNight').textContent = mode === 'night' ? '☀︎' : '☾';
  $('setSound').setAttribute('aria-checked', sound.on);
  $('tbMap').classList.toggle('on', minimap.classList.contains('on'));
  $('setInfo').setAttribute('aria-checked', $('status').classList.contains('on'));
}
function toggleMap() { minimap.classList.toggle('on'); minimap.classList.remove('big'); syncTopbar(); }
function updateHud() {
  const lv = game.level; if (!lv) return;
  setText('hudTime', fmt(game.timeLeft));
  $('hudTime').classList.toggle('low', game.timeLeft < 20);
  setText('hudName', `Level ${lv.id} · ${lv.name}`);
  setHTML('hudGoals', game.progress().map((p) => `<span class="g">${p.label} <b>${p.have}/${p.need}</b></span>`).join('')
    + (lv.maxSeen ? `<span class="g">${lv.seenLabel ?? 'Spotted'} <b>${game.seen}/${lv.maxSeen}</b></span>` : ''));
}
function openMenu() { show('menu'); }
// Stars: a row of ★ (earned) and ☆; the list of a level's challenges, earned or not (and new).
const starRow = (got, n) => Array.from({ length: n }, (_, i) => (got[i] ? '★' : '<i>☆</i>')).join('');
const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function starList(el, lv, got, fresh = []) {
  el.innerHTML = (lv.stars ?? []).map(([text], i) => `<li class="${got[i] ? 'got' : ''} ${fresh[i] ? 'fresh' : ''}">${esc(text)}${fresh[i] ? '<span class="new">NEW!</span>' : ''}</li>`).join('');
  el.style.display = lv.stars ? '' : 'none';
}
function openIntro() { $('ctlTouch').style.display = touch ? '' : 'none'; $('ctlKeys').style.display = touch ? 'none' : ''; show('intro'); }
function startFree() {
  story.stop(); game.stop(); skiRun.stop(); playMode = 'free';
  if (usedTown) newNight();   // (a level's been played since: the town starts afresh)
  heist.useSleds(heist.freeSpots());
  syncTopbar(); show(null); }
function startSki() {
  story.stop(); game.stop(); playMode = 'ski';
  // (Always behind the loading screen: by day, and the first time up the mountain, its snow and
  // trees are new to the GPU too.)
  folk.setNight(false); changeMode('day', 'Riding the lift up Mount Curmudgeon…', true);
  syncTopbar(); show(null); skiRun.start();
}   // (by day, to see the snow fly; ☾ for night)
function openLevels() {
  const best = bestLevel();
  let stars = 0, total = 0;
  $('levelList').innerHTML = LEVELS.map((lv) => {
    const open = !lv.soon && lv.id <= best + 1;
    const got = starsFor(lv.id), n = got.filter(Boolean).length;
    if (!lv.soon) { stars += n; total += lv.stars?.length ?? 0; }
    const tag = lv.soon ? 'coming soon' : lv.id <= best ? (lv.stars ? starRow(got, lv.stars.length) : '★ beaten') : open ? fmt(lv.time) : 'locked';
    return `<button class="big ${open ? '' : 'locked'}" data-level="${lv.id}" ${open ? '' : 'disabled'}><span class="tag ${lv.id <= best && lv.stars ? 'stars' : ''}" ${lv.id <= best && lv.stars ? `title="${n} of ${lv.stars.length} stars"` : ''}>${tag}</span><b>${lv.id}. ${lv.name ?? ''}</b><span>${lv.blurb}</span></button>`;
  }).join('');
  $('levelsTotal').textContent = stars ? `★ ${stars} of ${total} stars` : '';
  for (const b of $('levelList').querySelectorAll('[data-level]')) tapScroll(b, () => startLevel(+b.dataset.level));
  show('levels');
}
// The level's briefing stays up (and the clock waits) until you tap OK. quiet skips it (for tests).
function startLevel(id, quiet) {
  story.stop();
  const lv = LEVELS.find((l) => l.id === id); if (!lv || lv.soon) return;
  skiRun.stop();
  playMode = 'game'; usedTown = true; minimap.classList.remove('on'); syncTopbar();
  game.start(lv); updateHud();
  if (quiet) { show(null); return; }
  $('briefTitle').textContent = `Level ${lv.id}: ${lv.name}`; $('briefText').textContent = lv.blurb;
  starList($('briefStars'), lv, starsFor(lv.id));
  show('brief');
}
function showResult(r) {
  if (r === 'won') sound.win(); else sound.lose();
  const lv = game.level, next = LEVELS.find((l) => l.id === lv.id + 1 && !l.soon);
  const seen = r !== 'won' && game.why === 'seen';
  $('resTitle').textContent = r === 'won' ? `Level ${lv.id} beaten!` : seen ? 'Spotted!' : 'Out of time!';
  const sr = r === 'won' ? game.starResult : null, sn = sr ? sr.now.filter(Boolean).length : 0;
  const starNote = !sr?.now.length ? '' : sn === sr.now.length ? 'All three stars this run! ' : sn ? `${sn} star${sn > 1 ? 's' : ''} this run. ` : '';
  $('resText').textContent = r === 'won' ? `Done in ${fmt(lv.time - game.timeLeft)}, with ${fmt(game.timeLeft)} to spare. ${starNote}${next ? 'Ready for the next one?' : 'More levels are on the way!'}` : seen ? (lv.seenText ?? 'Too many neighbours saw your sacks, and now the whole street is awake. Try again, and keep to the shadows?') : 'The townsfolk are stirring. Try again?';
  $('resNext').style.display = r === 'won' && next ? '' : 'none';
  // The stars: this run's (lit), the ones from before (lit too), and the new ones popping in.
  starList($('resStars'), lv, sr ? sr.got : starsFor(lv.id), sr?.fresh);
  show('result');
}
// Buttons act on press, for touch and mouse alike.
function tap(el, fn) { el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(); }); }
// In a scrolling list a press might be the start of a scroll: act on release instead, and only if
// the finger stayed put (a scroll moves it, or the browser cancels the pointer to take over).
function tapScroll(el, fn) {
  let down = null;
  el.addEventListener('pointerdown', (e) => { e.stopPropagation(); down = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointermove', (e) => { if (down?.id === e.pointerId && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) down = null; });
  el.addEventListener('pointercancel', () => { down = null; });
  el.addEventListener('pointerleave', () => { down = null; });
  el.addEventListener('pointerup', (e) => { if (down?.id !== e.pointerId) return; down = null; e.preventDefault(); e.stopPropagation(); fn(); });
}
tap($('pickFree'), startFree);
tap($('pickSki'), startSki);
tap($('pickGame'), openLevels);
tap($('levelsBack'), openMenu);
tap($('introOk'), () => { try { localStorage.setItem('hooville.intro', '1'); } catch { /* private mode */ } playMode ? show(null) : openMenu(); });
tap($('briefOk'), () => show(null));
addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && $('brief').classList.contains('on')) { e.preventDefault(); show(null); } });
tap($('resRetry'), () => startLevel(game.level.id));
tap($('resNext'), () => startLevel(game.level.id + 1));
tap($('resMenu'), () => { game.stop(); playMode = null; syncTopbar(); openLevels(); });
tap($('tbSettings'), () => show('settings'));
// (On release: the card scrolls on a phone held sideways.)
tapScroll($('setSound'), () => { sound.unlock(); sound.setOn(!sound.on); syncTopbar(); });
tapScroll($('setCool'), () => setCool(!coolMode));
tapScroll($('setInfo'), () => { $('status').classList.toggle('on'); syncTopbar(); });
tapScroll($('setHelp'), openIntro);
tapScroll($('setDone'), () => show(null));
tap($('tbMap'), toggleMap);
tap($('tbTravel'), () => actions.travel());
tap($('tbNight'), () => actions.night());
tap($('tbMenu'), () => { game.stop(); skiRun.stop(); playMode = null; syncTopbar(); openMenu(); });
// The opening: the poem, flying over the town to Chuck (story.js). First visit, or Menu → The story.
const story = makeStory({ L, camera, player });
// The hidden fly-over camera for lining up screenshots (?fly; flycam.js).
const fly = makeFlyCam({ camera, player, L, getMode: () => mode });
tap($('pickStory'), () => { show(null); paused = true; story.start(openMenu); });
// WebGPU: send the town to the GPU a slice at a time behind the loading screen, letting go of
// the JavaScript copies as we go (gpumem.js), instead of all at once on the first frame.
houses.releaseBuild?.();   // (the house build pieces: drawn from the merged meshes now)
const memSave = GPU && !params.has('keepgeo');
if (GPU && lite && params.get('shadowlod') !== '0') {
  const t0 = performance.now(), s = (await import('./shadowlod.js')).lightenShadows(scene, sun);
  console.log(`shadow triangles: ${Math.round(s.before / 1000)}k -> ${Math.round(s.after / 1000)}k in ${s.meshes} meshes (${Math.round(performance.now() - t0)} ms)`);
}
let freedMB = 0;
if (dayOff) collectNightLights();   // (all of them exist by now)
// Draw everything once, a slice a frame, so its shaders are built (and its data sent to the GPU) behind the
// loading screen. The shaders depend on which lights are on: only the set this time of day uses is
// made ready now, and the other when it's needed, behind its own loading screen (changeMode). (Every time: the
// renderer lets go of one set's shaders as it builds the other's.)
let warmed = null;
warmLights = async (night, onStep) => {
  if (warmed === night) return 0;
  warmed = night;
  if (dayOff) showNightLights(night);
  // (A small picture will do: it's the shaders that matter, and nobody sees it.)
  const dpr = renderer.getPixelRatio();
  renderer.setPixelRatio(Math.min(dpr, 240 / Math.max(innerWidth, innerHeight))); resize();
  const draw = () => { sun.shadow.needsUpdate = true; post.render(0); };   // (its shadows too, though a phone's aren't redrawn every frame)
  try {
    if (!(memSave && renderer.backend?.isWebGPUBackend)) { draw(); return 0; }   // (at least what's in view)
    return await warmUp(scene, renderer, draw, onStep);
  } catch (e) { window.__report?.('Warm-up error: ' + (e?.message ?? e)); return 0; }
  finally { renderer.setPixelRatio(dpr); resize(); }
};
if (memSave || dayOff) { freedMB = Math.round(await warmLights(mode === 'night', (k) => loadStep('Lighting the lamps…', 0.96 + 0.04 * k)) / 1048576); console.log('warm-up freed', freedMB, 'MB'); }
await loadStep('Almost ready…', 1);
// Loaded: fade the loading screen, then the intro (first visit) or the menu.
// (?play=free or ?level=N skips straight in, for testing and links.)
// The flight recorder (index.html): what the game is doing, for crash reports.
window.__flightState = () => {
  const i = renderer.info, P = player.pos;
  return { mode: playMode, level: game?.level?.id ?? null, night: mode === 'night', paused, lite, gpu: renderer.backendName ?? (GPU ? 'webgpu?' : 'webgl'),
    pos: [Math.round(P.x), Math.round(P.y), Math.round(P.z)], indoors: !!player.indoors, load: player.load, folk: folk.agents.filter((a) => a.active).length,
    canvas: `${canvas.width}x${canvas.height}`, dpr: res.dpr, cool: coolMode,
    mem: { geo: i.memory?.geometries, tex: i.memory?.textures, calls: i.render?.calls, tris: i.render?.triangles, freedMB } };
};
window.__flight?.phase('playing');
canvas.addEventListener('webglcontextlost', () => window.__flight?.note('WebGL context lost'));
// Menu link to the crash reports (only once there are some), and a heads-up after a crash.
window.__flightMenu = () => { const n = window.__crashes?.count() ?? 0; $('crashBtn').style.display = n ? '' : 'none'; $('crashBtn').textContent = `Crash reports (${n})`; };
window.__flightMenu();
$('crashBtn').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); window.__crashes?.show(); });
if (window.__crashes?.fresh && !window.__crashes.fresh.dead) setTimeout(() => toast('Hooville closed unexpectedly last time. A crash report was saved (Menu → Crash reports).'), 1500);   // (the first frames still take a moment to draw)
$('loading').classList.add('gone'); setTimeout(() => { if (!busy) $('loading').classList.add('off'); }, 700);   // (kept, hidden, for changeMode)
let seenIntro = false; try { seenIntro = !!(localStorage.getItem('hooville.intro') ?? localStorage.getItem('whoville.intro')); } catch { /* private mode */ }
if (fly.enabled) { startFree(); player.updateCamera(0.016); fly.enter(fly.start); }   // (?fly=x,y,z,heading,pitch,fov, or just ?fly: from where Chuck's camera is)
else if (resume()) { /* back where he was when the graphics stopped */ }
else if (params.get('play') === 'free') startFree();
else if (params.has('level')) startLevel(+params.get('level'));
else if (!seenIntro || params.has('story')) story.start(() => (seenIntro ? openMenu() : openIntro()));
else openMenu();
syncTopbar();
window.__hooville = { fly, L, player, scene, wind, trail, puffs, snowLayer, houses, renderer, camera, trees, wallTops, heist, game, startFree, startLevel, startSki, story, setDay, contact };
requestAnimationFrame(frame);
