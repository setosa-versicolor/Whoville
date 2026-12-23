import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';
import { canvasTexture } from './util3d.js';
import { sackGeometry, SACK_MAT } from './heist.js';
import { SNOW_PATCH_GLSL, clodGeometry } from './snowcoat.js';
import { Spring, Gait, PointTracker, solveLeg, ANKLE_H } from './locomotion.js';
const lerp = (a, b, t) => a + (b - a) * t;

const TILT_Q = new THREE.Quaternion();   // (scratch)

// Our own original character: a tall, lanky, hunched green grump with shaggy fur,
// long floppy ears, big mismatched heavy-lidded eyes, a cold potato nose, a snaggle-toothed pout and a knitted mustard-and-plum scarf.
// Built from jointed parts so the walk has knees and elbows; fur is thousands of
// individual strands that sway in the wind; the scarf tails are a cloth simulation.
// Local space: feet at y = 0, facing +z, about 2.4 m tall.

const SKIN = '#5d9a34', DARK = '#3f6e22';
const rand = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

// Quirks: what he may do now and then, by what he's doing, how long each takes (s), and how
// long he goes between them (s, a random time in the range).
const QUIRKS = {
  idle: ['nose', 'ear', 'yawn', 'look', 'tap', 'drum', 'sniff', 'grumble', 'scarf'],
  walk: ['belly', 'sneeze', 'ear', 'lookback'],
  wade: ['fling', 'headshake', 'sneeze'],
  run: ['lookback'],
};
const QUIRK_DUR = { nose: 3.4, ear: 2.4, yawn: 2.6, look: 2.8, tap: 2.6, drum: 2.6, sniff: 2.0, grumble: 2.4, scarf: 2.4, belly: 2.8, sneeze: 1.8, fling: 1.8, headshake: 1.0, lookback: 1.0, brush: 1.9, dizzy: 2.4 };
const QUIRK_PACE = { idle: [2.5, 5.5], walk: [6, 13], wade: [5, 10], run: [7, 14] };
// Belly-slide styles, and how he falls (a style for each stage of a tumble).
const BELLY_STYLES = ['superman', 'penguin', 'wave', 'chin', 'swim'];
export const FALL_STYLES = { stagger: ['windmill', 'hop', 'grab'], slide: ['plough', 'starfish', 'paddle'], lie: ['flat', 'angel', 'pound', 'dazed'] };
// A random entry, not the same as last time.
function pick(list, last) { let k; do k = list[Math.floor(Math.random() * list.length)]; while (k === last && list.length > 1); return k; }

function mat(color, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.95, ...extra }); }
function capsule(r, len, color) {
  const g = new THREE.CapsuleGeometry(r, len, 6, 12);
  g.translate(0, -len / 2 - r * 0.3, 0);       // hangs down from its joint
  return new THREE.Mesh(g, color instanceof THREE.Material ? color : mat(color));
}

// A limb that tapers from its joint (radius r0) to its far end (r1), with a slight swell of
// muscle a third of the way down; it hangs down from its joint like capsule() (same extent).
function limb(r0, r1, len, material, swell = 0.12) {
  const pts = [], N = 7, M = 12;
  for (let i = 0; i <= N; i++) { const a = -Math.PI / 2 + (i / N) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r1, -len - 0.3 * r1 + Math.sin(a) * r1)); }
  for (let i = 1; i < M; i++) {
    const t = i / M, r = r1 + (r0 - r1) * Math.pow(t, 0.8) + Math.sin(Math.PI * Math.min(1, t * 1.4)) * swell * r0;
    pts.push(new THREE.Vector2(r, -len - 0.3 * r1 + t * (len - 0.3 * r0 + 0.3 * r1)));
  }
  for (let i = 0; i <= N; i++) { const a = (i / N) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.max(1e-4, Math.cos(a) * r0), -0.3 * r0 + Math.sin(a) * r0)); }
  const g = new THREE.LatheGeometry(pts, 16);
  return new THREE.Mesh(g, material instanceof THREE.Material ? material : mat(material));
}

// The undercoat: under the long strands his skin is itself dense fine fur, so nothing smooth
// shows between them. Streaks of hair running along the part (down the body, down the limbs),
// as a colour map (light tips, dark gaps) and a normal map from the same strokes.
function undercoat() {
  const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = 'rgb(150,150,150)'; g.fillRect(0, 0, W, H);
  let seed = 9871; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.lineCap = 'round';
  for (let k = 0; k < 5200; k++) {
    const x = r() * W, y = r() * H, len = 14 + r() * 40, lean = (r() - 0.5) * 8, v = 120 + r() * 135 | 0;
    g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 0.8 + r() * 1.6;
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      const x0 = x + ox, y0 = y + oy;
      if (x0 < -50 || x0 > W + 50 || y0 < -60 || y0 > H + 60) continue;
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(x0 + lean * 0.3, y0 + len * 0.5, x0 + lean, y0 + len); g.stroke();
    }
  }
  const img = g.getImageData(0, 0, W, H).data, hgt = (x, y) => img[(((y + H) % H) * W + ((x + W) % W)) * 4] / 255;
  const nc = document.createElement('canvas'); nc.width = W; nc.height = H;
  const ng = nc.getContext('2d'), nd = ng.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (hgt(x + 1, y) - hgt(x - 1, y)) * 2.2, dy = (hgt(x, y + 1) - hgt(x, y - 1)) * 2.2, l = Math.hypot(dx, dy, 1), i = (y * W + x) * 4;
    nd.data[i] = (-dx / l * 0.5 + 0.5) * 255; nd.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; nd.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; nd.data[i + 3] = 255;
  }
  ng.putImageData(nd, 0, 0);
  // Colour: lift the mid-greys so it darkens the green only in the gaps between hairs.
  const cd = g.getImageData(0, 0, W, H);
  for (let i = 0; i < cd.data.length; i += 4) { const v = 0.62 + 0.38 * (cd.data[i] / 255); cd.data[i] = cd.data[i + 1] = cd.data[i + 2] = v * 255; }
  g.putImageData(cd, 0, 0);
  const map = new THREE.CanvasTexture(c), normal = new THREE.CanvasTexture(nc);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const t of [map, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 3); t.anisotropy = 8; }
  return { map, normal };
}

// Leathery hide for the palms, fingers and soles: pebbled bumps of different sizes, as a
// colour map (darker in the creases) and a normal map.
function leather() {
  const W = 256, c = document.createElement('canvas'); c.width = c.height = W;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(70,70,70)'; g.fillRect(0, 0, W, W);
  let seed = 4421; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 1500; k++) {
    const x = r() * W, y = r() * W, rad = 2 + r() * 6, v = 150 + r() * 90 | 0;
    for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, `rgba(${v},${v},${v},1)`); gr.addColorStop(0.7, `rgba(${v},${v},${v},0.8)`); gr.addColorStop(1, 'rgba(70,70,70,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x + ox, y + oy, rad, 0, Math.PI * 2); g.fill();
    }
  }
  const img = g.getImageData(0, 0, W, W).data, hgt = (x, y) => img[(((y + W) % W) * W + ((x + W) % W)) * 4] / 255;
  const nc = document.createElement('canvas'); nc.width = nc.height = W;
  const ng = nc.getContext('2d'), nd = ng.createImageData(W, W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const dx = (hgt(x + 1, y) - hgt(x - 1, y)) * 3, dy = (hgt(x, y + 1) - hgt(x, y - 1)) * 3, l = Math.hypot(dx, dy, 1), i = (y * W + x) * 4;
    nd.data[i] = (-dx / l * 0.5 + 0.5) * 255; nd.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; nd.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; nd.data[i + 3] = 255;
  }
  ng.putImageData(nd, 0, 0);
  const cd = g.getImageData(0, 0, W, W);
  for (let i = 0; i < cd.data.length; i += 4) { const v = 0.7 + 0.3 * Math.min(1, cd.data[i] / 200); cd.data[i] = cd.data[i + 1] = cd.data[i + 2] = v * 255; }
  g.putImageData(cd, 0, 0);
  const map = new THREE.CanvasTexture(c), normal = new THREE.CanvasTexture(nc);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const t of [map, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); t.anisotropy = 8; }
  return { map, normal };
}

// ---------- fur ----------
// One strand: a thin tapering blade with a slight curl, length 1 along +y.
function strandGeometry() {
  const segs = 4, pos = [], col = [], t = [], uvs = [], idx = [];
  const root = new THREE.Color('#2f5a19'), tip = new THREE.Color('#a6d65a');
  for (let i = 0; i <= segs; i++) {
    const v = i / segs, w = 0.085 * (1 - v * 0.9), curl = 0.2 * v * v;
    for (const s of [-1, 1]) {
      pos.push(s * w, v, curl);
      const c = root.clone().lerp(tip, Math.pow(v, 0.8));
      col.push(c.r, c.g, c.b);
      t.push(v);
      uvs.push((s + 1) / 2, v);   // (across, along: for the hair-card look, chuckreal.js)
    }
    if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(t, 1));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function furMaterial(uniforms) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1 });
  m.userData.fur = uniforms;   // the WebGPU path rebuilds this as nodes (gpumats.js)
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'attribute float aT;\nuniform vec3 uWind, uInertia; uniform float uTime, uGust, uSnow, uCover;\nvarying float vSnowy;\n' + SNOW_PATCH_GLSL + sh.vertexShader.replace(
      '#include <project_vertex>', /* glsl */ `
  vec4 lp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
    float hairLen = length(instanceMatrix[1].xyz);
  #else
    float hairLen = 0.12;
  #endif
  vec4 wp = modelMatrix * lp;
  float tip = aT * aT;
  float ph = dot(wp.xyz, vec3(13.1, 7.7, 5.3));
  float ws = length(uWind);
  vec3 wd = ws > 0.01 ? uWind / ws : vec3(0.0);
  float strength = min(ws / 12.0, 1.0);
  // Streams downwind, flutters faster in gusts, droops a little, and idles when calm.
  vec3 sway = wd * strength * 0.55 * (0.75 + 0.25 * sin(uTime * (6.0 + 5.0 * uGust) + ph));
  sway += vec3(sin(uTime * 2.1 + ph), 0.0, cos(uTime * 1.7 + ph * 1.3)) * 0.06;
  sway.y -= 0.12 * strength;
  // Inertia: strands lag behind the body's accelerations and whip on after it stops.
  wp.xyz += (sway + uInertia) * tip * hairLen;
  // Snow settles on the tips of strands that point upward.
  #ifdef USE_INSTANCING
    float upness = normalize((modelMatrix * instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz).y;
  #else
    float upness = 1.0;
  #endif
  vSnowy = uSnow * smoothstep(-0.2, 0.7, upness) * smoothstep(0.35, 0.9, aT);
  // A coat of snow after a fall: whole strands go white in patches that thin out as it fades.
  #ifdef USE_INSTANCING
    vec3 pc = instanceMatrix[3].xyz;
    float patchK = snowPatch(pc) * 0.85 + fract(sin(dot(pc, vec3(129.898, 782.33, 377.19))) * 43758.5453) * 0.15;
  #else
    float patchK = 0.5;
  #endif
  // Soft, uneven frosting: neighbouring patches blend, tips whitest, roots still a little green.
  // (none at all with no cover: the patches under 0.35 started part-frosted)
  float frost = smoothstep(patchK - 0.35, patchK + 0.1, uCover * 1.1) * smoothstep(0.0, 0.05, uCover);
  vSnowy = max(vSnowy, frost * mix(0.55, 0.97, smoothstep(0.1, 0.9, aT)));
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;`);
    sh.fragmentShader = 'varying float vSnowy;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.97, 0.98, 1.0), clamp(vSnowy, 0.0, 1.0));');
  };
  return m;
}

// Grow `count` strands over a part's surface (geometry already in the parent's space). They
// grow in locks: a few strands from around one spot, combed the same way with their tips drawn
// together, each lock its own shade (some yellower, some bluer), so the coat reads as shaggy
// tufts rather than an even lawn.
export function grow(parent, geom, count, { len = [0.08, 0.14], lie = 0.45, skip = null, material, strand, lock = 5, tint = 1 }) {
  const sampler = new MeshSurfaceSampler(new THREE.Mesh(geom)).build();
  // (Room for 1024 even if there are fewer: the WebGPU renderer writes the number into the shader, so
  // patches of different sizes would each need a shader of their own, built while the game loads.)
  const inst = new THREE.InstancedMesh(strand, material, count <= 1024 ? 1024 : count);
  const p = new THREE.Vector3(), n = new THREE.Vector3(), dir = new THREE.Vector3(), lockDir = new THREE.Vector3();
  const t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), at = new THREE.Vector3();
  const q = new THREE.Quaternion(), tw = new THREE.Quaternion(), m = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0), col = new THREE.Color();
  let placed = 0, tries = 0;
  while (placed < count && tries++ < count * 20) {
    sampler.sample(p, n);
    if (skip && skip(p, n)) continue;
    // Fur lies down along the body rather than sticking straight out.
    lockDir.copy(n).multiplyScalar(1 - lie).addScaledVector(down, lie);
    lockDir.x += (rand() - 0.5) * 0.5; lockDir.z += (rand() - 0.5) * 0.5; lockDir.y += (rand() - 0.5) * 0.2;
    lockDir.normalize();
    // Across the surface, for spreading the lock's roots.
    t1.crossVectors(n, Math.abs(n.y) < 0.9 ? up : new THREE.Vector3(1, 0, 0)).normalize(); t2.crossVectors(n, t1);
    const L0 = len[0] + rand() * (len[1] - len[0]), k = Math.min(count - placed, 2 + Math.floor(rand() * (lock - 1)));
    const hue = rand(), lit = (0.8 + rand() * 0.38) * tint;
    col.setRGB(lit * (0.92 + hue * 0.2), lit * (0.97 + rand() * 0.08), lit * (1.02 - hue * 0.22));
    const spread = 0.012 + L0 * 0.16;
    for (let j = 0; j < k; j++) {
      const a = rand() * Math.PI * 2, rr = Math.sqrt(rand()) * spread;
      at.copy(p).addScaledVector(t1, Math.cos(a) * rr).addScaledVector(t2, Math.sin(a) * rr).addScaledVector(n, -0.006);
      // Tips lean in toward the middle of the lock.
      dir.copy(lockDir).addScaledVector(t1, -Math.cos(a) * rr * 3).addScaledVector(t2, -Math.sin(a) * rr * 3);
      dir.x += (rand() - 0.5) * 0.12; dir.z += (rand() - 0.5) * 0.12; dir.normalize();
      q.setFromUnitVectors(up, dir);
      tw.setFromAxisAngle(dir, rand() * Math.PI * 2);
      q.premultiply(tw);
      const L = L0 * (0.78 + rand() * 0.34);
      m.compose(at, q, new THREE.Vector3(L, L, L));
      inst.setMatrixAt(placed, m);
      const jit = 0.92 + rand() * 0.16;
      inst.setColorAt(placed, new THREE.Color(col.r * jit, col.g * jit, col.b * jit));
      placed++;
    }
  }
  inst.count = placed;
  inst.frustumCulled = false;
  parent.add(inst);
  return inst;
}

// ---------- scarf ----------
function knitTexture() {
  return canvasTexture(64, 256, (g, w, h) => {
    const stripe = 28, fringe = 26;
    for (let y = 0; y < h - fringe; y += stripe) {
      g.fillStyle = (y / stripe) % 2 ? '#7b2d5e' : '#e0a526';
      g.fillRect(0, y, w, stripe);
    }
    // Knit stitches: little V's.
    g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1.5;
    for (let y = 2; y < h - fringe; y += 6) for (let x = 0; x < w; x += 8) {
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 4, y + 4); g.lineTo(x + 8, y); g.stroke();
    }
    // Fringe: strands with gaps (cut out by alphaTest).
    g.clearRect(0, h - fringe, w, fringe);
    g.fillStyle = '#e0a526';
    for (let x = 2; x < w; x += 7) g.fillRect(x, h - fringe, 3, fringe - 2 - (x % 3) * 3);
  });
}

// A strip of cloth hanging from pinned anchor points, simulated with Verlet integration.
class ClothStrip {
  constructor(cols, rows, width, length, material) {
    Object.assign(this, { cols, rows });
    this.seg = length / (rows - 1); this.across = width / (cols - 1);
    const n = cols * rows;
    this.p = new Float32Array(n * 3); this.o = new Float32Array(n * 3);
    const pos = new Float32Array(n * 3), uv = [], idx = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      uv.push(c / (cols - 1), 1 - r / (rows - 1));
      if (r < rows - 1 && c < cols - 1) { const a = r * cols + c; idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.links = [];
    const L = (a, b, d) => this.links.push([a, b, d]);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c < cols - 1) L(i, i + 1, this.across);
      if (r < rows - 1) L(i, i + cols, this.seg);
      if (r < rows - 1 && c < cols - 1) { const d = Math.hypot(this.seg, this.across); L(i, i + cols + 1, d); L(i + 1, i + cols, d); }
      if (r < rows - 2) L(i, i + 2 * cols, this.seg * 2);           // a little bending stiffness
    }
    this.ready = false; this.t = 0;
  }

  // anchors: world positions for the top row; wind: apparent wind (m/s, world); body: [{c, r}] spheres
  update(dt, anchors, wind, body, groundY = -Infinity) {
    const { cols, rows, p, o } = this;
    if (!(dt > 0)) return;                 // first frame can have dt = 0
    if (this.ready && Math.hypot(anchors[0].x - this.p[0], anchors[0].y - this.p[1], anchors[0].z - this.p[2]) > 3) this.ready = false;
    if (!this.ready) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 3, a = anchors[c];
        p[i] = o[i] = a.x; p[i + 1] = o[i + 1] = a.y - r * this.seg; p[i + 2] = o[i + 2] = a.z + 0.02 * r;
      }
      this.ready = true;
    }
    const steps = 3, h = Math.min(dt, 1 / 30) / steps;
    const ws = wind.length();
    for (let s = 0; s < steps; s++) {
      this.t += h;
      for (let r = 1; r < rows; r++) for (let c = 0; c < cols; c++) {
        const k = r * cols + c, i = k * 3;
        const vx = (p[i] - o[i]) / h, vy = (p[i + 1] - o[i + 1]) / h, vz = (p[i + 2] - o[i + 2]) / h;
        // Air drag toward the wind, plus flutter that grows toward the free end.
        const drag = 0.8, f = (r / rows) * ws * 0.45;
        const ax = drag * (wind.x - vx) + Math.sin(this.t * 11 + k * 1.3) * f;
        const ay = -9.8 + drag * (wind.y - vy) + Math.sin(this.t * 9 + k * 0.7) * f * 0.6;
        const az = drag * (wind.z - vz) + Math.cos(this.t * 10 + k * 1.1) * f;
        for (let d = 0; d < 3; d++) {
          const a = d === 0 ? ax : d === 1 ? ay : az, cur = p[i + d];
          p[i + d] = cur + (cur - o[i + d]) * 0.985 + a * h * h;
          o[i + d] = cur;
        }
      }
      for (let c = 0; c < cols; c++) { const i = c * 3; p[i] = o[i] = anchors[c].x; p[i + 1] = o[i + 1] = anchors[c].y; p[i + 2] = o[i + 2] = anchors[c].z; }
      for (let it = 0; it < 6; it++) {
        for (const [a, b, rest] of this.links) {
          const ia = a * 3, ib = b * 3;
          const dx = p[ib] - p[ia], dy = p[ib + 1] - p[ia + 1], dz = p[ib + 2] - p[ia + 2];
          const d = Math.hypot(dx, dy, dz) || 1e-6, diff = (d - rest) / d;
          const pa = a < cols ? 0 : 0.5, pb = b < cols ? 0 : 0.5, sum = pa + pb || 1;
          p[ia] += dx * diff * (pa / sum); p[ia + 1] += dy * diff * (pa / sum); p[ia + 2] += dz * diff * (pa / sum);
          p[ib] -= dx * diff * (pb / sum); p[ib + 1] -= dy * diff * (pb / sum); p[ib + 2] -= dz * diff * (pb / sum);
        }
        // Keep the scarf outside his body.
        for (let k = cols; k < cols * rows; k++) {
          const i = k * 3;
          for (const s of body) {
            const dx = p[i] - s.c.x, dy = p[i + 1] - s.c.y, dz = p[i + 2] - s.c.z, d = Math.hypot(dx, dy, dz);
            if (d < s.r && d > 1e-6) { const m = s.r / d; p[i] = s.c.x + dx * m; p[i + 1] = s.c.y + dy * m; p[i + 2] = s.c.z + dz * m; }
          }
          // Lie on the snow rather than through it, with a little friction.
          if (p[i + 1] < groundY + 0.03) { p[i + 1] = groundY + 0.03; o[i] += (p[i] - o[i]) * 0.3; o[i + 2] += (p[i + 2] - o[i + 2]) * 0.3; o[i + 1] = p[i + 1]; }
        }
      }
    }
    const attr = this.mesh.geometry.attributes.position;
    attr.array.set(p); attr.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

// ---------- the rig ----------
export class CharacterRig {
  // fur: how many strands, relative to the full coat (the phone gets 0.45; the studio's
  // realistic look more).
  constructor({ lite = false, fur = null } = {}) {
    const furScale = fur ?? (lite ? 0.45 : 1);
    this.uniforms = { uWind: { value: new THREE.Vector3() }, uInertia: { value: new THREE.Vector3() }, uTime: { value: 0 }, uGust: { value: 0 }, uSnow: { value: 0 }, uCover: { value: 0 }, uWet: { value: 0 }, uFeetY: { value: 0 } };
    // The head's fur (and the mop and ears) gets its own inertia, so it flings when he shakes his head.
    this.headU = { ...this.uniforms, uInertia: { value: new THREE.Vector3() } };
    this.coverU = { value: 0 }; this.cover = 0;
    this.snow = 0; this.shakeT = 0;
    const strand = strandGeometry(), furMat = furMaterial(this.uniforms);
    const coat = undercoat();
    const skin = mat(SKIN, { map: coat.map, normalMap: coat.normal, normalScale: new THREE.Vector2(0.9, 0.9) });
    const hide = leather(), dark = mat(DARK, { map: hide.map, normalMap: hide.normal, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.8 });
    const claw = mat('#d9ccae', { roughness: 0.45 });
    const headFurMat = furMaterial(this.headU);
    this.skinMats = [skin, dark, furMat, headFurMat];
    const furOpts = { material: furMat, strand }, headFurOpts = { material: headFurMat, strand };
    const root = this.root = new THREE.Group();
    // The head's parts, for the studio's sculpted head (chuckhead.js) to swap out.
    const parts = this.headParts = { eyes: [], ears: [], fur: [], strand, headFurMat, skin, dark };

    // Hips and hunched torso.
    const hips = this.hips = new THREE.Group(); hips.position.y = 0.96; root.add(hips);
    const torso = this.torso = new THREE.Group(); torso.rotation.x = 0.16; hips.add(torso);
    const prof = [[0.02, -0.14], [0.27, -0.12], [0.36, 0.02], [0.41, 0.22], [0.38, 0.42], [0.33, 0.6], [0.26, 0.74], [0.16, 0.85], [0.12, 0.95]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const torsoGeo = new THREE.LatheGeometry(prof, 28); torsoGeo.scale(1, 1, 0.84);
    torso.add(new THREE.Mesh(torsoGeo, skin));
    grow(torso, torsoGeo, Math.round(2100 * furScale), { ...furOpts, len: [0.06, 0.115], lie: 0.64 });

    // Head: skull, muzzle, nose, scowl, heavy-lidded eyes, angled brows, floppy ears.
    const head = this.head = new THREE.Group(); head.position.set(0, 0.93, 0.05); torso.add(head);
    const skullGeo = new THREE.SphereGeometry(0.27, 24, 18); skullGeo.scale(1, 1.08, 1.02); skullGeo.translate(0, 0.22, 0);
    head.add(parts.skull = new THREE.Mesh(skullGeo, skin));
    const muzzleGeo = new THREE.SphereGeometry(0.17, 20, 14); muzzleGeo.scale(1.25, 0.72, 1); muzzleGeo.translate(0, 0.13, 0.19);
    const muzzleMat = this.muzzleMat = mat('#6fae42', { map: coat.map, normalMap: coat.normal, normalScale: new THREE.Vector2(0.5, 0.5) });   // (short fine fur)
    head.add(parts.muzzle = new THREE.Mesh(muzzleGeo, muzzleMat)); this.skinMats.push(muzzleMat);
    // A big lumpy potato nose, ruddy from the cold.
    const noseMat = mat('#94604c', { roughness: 0.55 });
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), noseMat); nose.scale.set(1.25, 0.92, 1); nose.position.set(0, 0.195, 0.345); head.add(nose);
    const lump = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), noseMat); lump.position.set(0.04, 0.172, 0.368); head.add(lump);
    parts.nose = [nose, lump];
    // A lopsided frown over a pouty underbite, with one snaggle tooth poking up.
    const lipMat = mat('#5c9636');
    const mouth = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.13, 0.04, 0.29), new THREE.Vector3(-0.05, 0.078, 0.338), new THREE.Vector3(0.05, 0.082, 0.338), new THREE.Vector3(0.135, 0.058, 0.295)]), 16, 0.011, 6), mat('#24381a'));
    head.add(mouth);
    const lip = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.1, 4, 10), lipMat); lip.rotation.z = Math.PI / 2; lip.scale.z = 0.7; lip.position.set(0.012, 0.052, 0.322); head.add(lip);
    const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.046, 8), mat('#f1e6c0', { roughness: 0.4 })); tooth.position.set(0.048, 0.092, 0.345); tooth.rotation.set(0.35, 0, -0.18); head.add(tooth);
    Object.assign(parts, { mouth, lip, tooth });
    // Big, mismatched, heavy-lidded eyes: one droops lower than the other, the pupils are large
    // and soft (lit, not glowing), and they drift a touch inward. Grumpy, but you'd forgive him.
    const irisMat = mat('#b07a2a', { roughness: 0.35 }), pupilMat = mat('#141008', { roughness: 0.2 });
    for (const s of [-1, 1]) {
      const big = s < 0 ? 1.08 : 1, r = 0.078 * big;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), mat('#f4f1d8', { roughness: 0.3 }));
      eye.position.set(s * 0.108, 0.295, 0.215); head.add(eye);
      const look = new THREE.Group(); look.position.copy(eye.position); look.rotation.set(0.06, -s * 0.13, 0); head.add(look);
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.043 * big, 16, 10), irisMat); iris.scale.z = 0.4; iris.position.z = r - 0.008; look.add(iris);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.027 * big, 14, 8), pupilMat); pupil.scale.z = 0.4; pupil.position.z = r + 0.002; look.add(pupil);
      // A small catchlight, so there's a spark of life in them even in the dark.
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 4), new THREE.MeshBasicMaterial({ color: '#fffbe8' }));
      glint.position.set(-0.012, 0.014, r + 0.009); look.add(glint);
      // Heavy upper lids, the right one drooping lower.
      const lid = new THREE.Mesh(new THREE.SphereGeometry(r + 0.007, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), skin);
      lid.position.copy(eye.position); lid.userData.base = s < 0 ? 0.32 : 0.62; lid.rotation.x = lid.userData.base; lid.rotation.z = s * 0.3; head.add(lid); (this.lids ??= []).push(lid);
      // Bushy brows: one scowling, the other cocked up in disbelief.
      const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.1, 4, 8), dark);
      brow.position.set(s * 0.105, s < 0 ? 0.405 : 0.385, 0.25); brow.rotation.z = Math.PI / 2 + s * (s < 0 ? 0.1 : 0.3); head.add(brow);
      // ...bushy: tufts of darker hair sprouting off them.
      const browFur = grow(brow, brow.geometry, Math.round(46 * furScale), { ...headFurOpts, len: [0.035, 0.06], lie: 0.15, lock: 4, tint: 0.62 });
      parts.eyes.push({ side: s, r, eye, look, iris, pupil, glint, lid, brow, browFur });
      // Long, rounded, floppy ears: a soft flattened oval, with a paler cupped inside.
      const earGeo = new THREE.SphereGeometry(1, 20, 14); earGeo.scale(0.088, 0.185, 0.04); earGeo.translate(0, 0.165, 0);
      const innerGeo = new THREE.SphereGeometry(1, 18, 12); innerGeo.scale(0.058, 0.135, 0.02); innerGeo.translate(0, 0.175, 0.024);
      // Each ear hangs from a pivot at its root, so it can flop on springs (see secondary()).
      const pivot = new THREE.Group(); pivot.position.set(s * 0.22, 0.36, -0.02); head.add(pivot);
      const ear = new THREE.Mesh(earGeo, skin);
      ear.rotation.set(-0.35, 0, -s * 1.35); pivot.add(ear);
      const inner = new THREE.Mesh(innerGeo, this.earInner ??= mat('#86a85a', { roughness: 0.7 })); ear.add(inner);
      parts.ears.push({ side: s, ear, inner, earGeo });
      // Fur round the rim and on the back (not in the cup), and a soft tuft at the tip.
      grow(ear, earGeo, Math.round(80 * furScale), { ...headFurOpts, len: [0.03, 0.055], lie: 0.2, skip: (p, n) => n.z > 0.55 && Math.abs(p.x) < 0.05 });
      grow(ear, earGeo, Math.round(26 * furScale), { ...headFurOpts, len: [0.05, 0.08], lie: 0, lock: 6, skip: (p) => p.y < 0.31 });
      (this.ears ??= []).push({ pivot, side: s, b: 0, bv: 0, e: 0, ev: 0 });
    }
    // Fur on the head, but not over the face; a long shaggy mop on top.
    const faceSkip = (p, n) => n.z > 0.35 && p.y < 0.42;
    parts.fur.push(grow(head, skullGeo, Math.round(700 * furScale), { ...headFurOpts, len: [0.048, 0.09], lie: 0.48, skip: faceSkip }));
    parts.fur.push(grow(head, skullGeo, Math.round(240 * furScale), { ...headFurOpts, len: [0.17, 0.3], lie: 0.5, lock: 7, skip: (p, n) => n.y < 0.58 || n.z > 0.4 }));

    // Scarf: a thick knitted ring around the neck, and two tails knotted at the front-left.
    const knit = knitTexture(); knit.wrapS = knit.wrapT = THREE.RepeatWrapping;
    const ringTex = knit.clone(); ringTex.repeat.set(1, 0.6); ringTex.rotation = Math.PI / 2; ringTex.needsUpdate = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.075, 12, 28), new THREE.MeshStandardMaterial({ map: ringTex, roughness: 1 }));
    ring.rotation.x = Math.PI / 2 - 0.15; ring.position.set(0, 0.84, 0.01); ring.scale.set(1.08, 1, 1.1);
    torso.add(ring);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), new THREE.MeshStandardMaterial({ color: '#e0a526', roughness: 1 }));
    knot.position.set(-0.11, 0.8, 0.16); torso.add(knot);
    this.scarfParts = { ring, knot };   // (for the studio's knitted scarf, chuckscarf.js)
    const scarfMat = new THREE.MeshStandardMaterial({ map: knit, side: THREE.DoubleSide, alphaTest: 0.5, roughness: 1 });
    this.tails = [new ClothStrip(3, 14, 0.15, 0.78, scarfMat), new ClothStrip(3, 12, 0.14, 0.62, scarfMat)];
    this.clothGroup = new THREE.Group();
    for (const t of this.tails) this.clothGroup.add(t.mesh);
    this.anchors = [[-0.19, -0.11, -0.03], [-0.07, 0.0, 0.05]].map(([x0, x1, dz]) =>
      [0, 1, 2].map((c) => { const o = new THREE.Object3D(); o.position.set(x0 + (x1 - x0) * (c / 2), 0.78, 0.17 + dz); torso.add(o); return o; }));
    const sphereAt = (x, y, z, r) => { const o = new THREE.Object3D(); o.position.set(x, y, z); return { o, r }; };
    this.bodySpheres = [sphereAt(0, 0.3, 0, 0.47), sphereAt(0, 0.66, 0.02, 0.36)];
    for (const s of this.bodySpheres) torso.add(s.o);
    const headSphere = sphereAt(0, 0.22, 0.04, 0.3); head.add(headSphere.o); this.bodySpheres.push(headSphere);

    // Long arms with elbows and three-fingered hands.
    this.arms = [-1, 1].map((s) => {
      const shoulder = new THREE.Group(); shoulder.position.set(s * 0.34, 0.7, 0); torso.add(shoulder);
      const upper = limb(0.074, 0.058, 0.4, skin); shoulder.add(upper);
      const upperGeo = upper.geometry;
      grow(shoulder, upperGeo, Math.round(330 * furScale), { ...furOpts, len: [0.055, 0.095], lie: 0.65 });
      const elbow = new THREE.Group(); elbow.position.y = -0.48; shoulder.add(elbow);
      const fore = limb(0.06, 0.045, 0.38, skin, 0.16); elbow.add(fore);
      grow(elbow, fore.geometry, Math.round(260 * furScale), { ...furOpts, len: [0.048, 0.08], lie: 0.65 });
      // A shaggy cuff hanging round the wrist.
      grow(elbow, fore.geometry, Math.round(90 * furScale), { ...furOpts, len: [0.06, 0.1], lie: 0.8, skip: (p) => p.y > -0.32 });
      // (Palm turned in toward his thigh, as arms hang, so the fingers curl toward his body.)
      const hand = new THREE.Group(); hand.position.y = -0.47; hand.rotation.y = -s * 1.2; elbow.add(hand);
      const palm = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), skin); palm.scale.set(1, 1.2, 0.7); hand.add(palm);
      // Tufts on the back of the hand, over the knuckles.
      grow(hand, palm.geometry.clone().scale(1, 1.2, 0.7), Math.round(40 * furScale), { ...furOpts, len: [0.035, 0.06], lie: 0.55, skip: (p, n) => n.z > -0.15 || p.y > 0.04 });   // (fingers curl to +z: the back is -z)
      // Each finger has a knuckle, so the hand can hang loose, ball into a fist or splay out.
      const fingers = [];
      for (let f = -1; f <= 1; f++) {
        const root = new THREE.Group(); root.position.set(f * 0.035, -0.06, 0.01); root.rotation.set(-0.35 + Math.abs(f) * 0.1, 0, f * 0.18); hand.add(root);
        root.add(capsule(0.022, 0.07, dark));
        const knuckle = new THREE.Group(); knuckle.position.y = -0.082; root.add(knuckle);
        knuckle.add(capsule(0.02, 0.065, dark));
        // A short curved claw on each fingertip.
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.0115, 0.042, 8), claw); c.position.set(0, -0.097, 0.008); c.rotation.x = Math.PI + 0.35; knuckle.add(c);
        fingers.push({ root, knuckle, base: root.rotation.x });
      }
      shoulder.rotation.z = s * 0.12;
      // The snowball he packs (in his right hand, while throwing).
      if (s > 0) { const ball = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), mat('#f6f9ff', { roughness: 0.8 })); ball.position.set(0, -0.09, 0.05); ball.visible = false; hand.add(ball); this.ball = ball; }
      return { shoulder, elbow, hand, fingers, side: s, curl: 0.4 };
    });

    // Bowed legs with knees and long flat feet.
    this.legs = [-1, 1].map((s) => {
      const hip = new THREE.Group(); hip.position.set(s * 0.17, 0, 0); hip.rotation.order = 'ZXY'; hips.add(hip);
      const thigh = limb(0.1, 0.07, 0.36, skin); hip.add(thigh);
      grow(hip, thigh.geometry, Math.round(330 * furScale), { ...furOpts, len: [0.055, 0.095], lie: 0.69 });
      const knee = new THREE.Group(); knee.position.y = -0.46; hip.add(knee);
      const shin = limb(0.072, 0.052, 0.36, skin, 0.18); knee.add(shin);
      grow(knee, shin.geometry, Math.round(240 * furScale), { ...furOpts, len: [0.048, 0.08], lie: 0.69 });
      // ...and round the ankle, falling over the top of the foot.
      grow(knee, shin.geometry, Math.round(120 * furScale), { ...furOpts, len: [0.07, 0.12], lie: 0.82, skip: (p) => p.y > -0.3 });
      const ankle = new THREE.Group(); ankle.position.y = -0.45; knee.add(ankle);
      const footGeo = new THREE.SphereGeometry(0.1, 14, 10); footGeo.scale(1.15, 0.6, 2.4); footGeo.translate(0, -0.02, 0.12);
      ankle.add(new THREE.Mesh(footGeo, dark));
      // A shaggy fringe over the top of the foot (not the sole, not the toes).
      grow(ankle, footGeo, Math.round(110 * furScale), { ...furOpts, len: [0.05, 0.09], lie: 0.35, skip: (p, n) => n.y < 0.35 || p.z > 0.26 });
      // The toes hinge at the ball of the foot: they trail as the foot lifts off and point up as it
      // reaches to land (see animate()).
      const toes = new THREE.Group(); toes.position.set(0, -0.03, 0.27); ankle.add(toes);
      for (let t = -1; t <= 1; t++) {
        const toe = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), dark);
        toe.position.set(t * 0.055, 0, 0.07 - Math.abs(t) * 0.03); toe.scale.set(1, 0.8, 1.3); toes.add(toe);
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.055, 8), claw);
        c.position.set(t * 0.057, -0.005, 0.135 - Math.abs(t) * 0.03); c.rotation.x = Math.PI / 2 + 0.35; toes.add(c);
      }
      // Clumps of snow that build up on the foot in powder (scaled by footSnow).
      const clumps = new THREE.Group(); ankle.add(clumps);
      for (const [cx, cy, cz, cr] of [[0.05, 0.02, 0.2, 0.06], [-0.06, 0.03, 0.08, 0.055], [0.02, 0.05, -0.02, 0.05], [-0.03, 0.0, 0.3, 0.045]]) {
        const cl = new THREE.Mesh(clodGeometry(cr, [1, 0.85, 1], cx * 90 + cz * 40, 8), new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.9 }));
        cl.position.set(cx, cy, cz); clumps.add(cl);
      }
      clumps.scale.setScalar(0.001);
      return { hip, knee, ankle, toes, side: s, clumps, toe: 0 };
    });

    root.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) { o.castShadow = true; o.receiveShadow = true; } });
    // The pile of stolen sacks on his back. It sways on a spring, more as it gets taller.
    this.stack = new THREE.Group(); this.stack.position.set(0, 0.35, -0.45); torso.add(this.stack);
    this.sackGeo = sackGeometry(); this.sackMeshes = [];
    this.sway = { x: 0, z: 0, vx: 0, vz: 0 };
    // Snow coat on skin (face, hands, feet): patches of white that fade with the fur's.
    for (const m of [skin, dark, this.muzzleMat]) {
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uCover = this.coverU;
        sh.vertexShader = 'varying vec3 vLocalP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLocalP = position;');
        sh.fragmentShader = 'uniform float uCover;\nvarying vec3 vLocalP;\n' + SNOW_PATCH_GLSL + sh.fragmentShader.replace('#include <color_fragment>',
          '#include <color_fragment>\n  float rag = sin(vLocalP.x * 71.0 + 2.1 * sin(vLocalP.y * 53.0 + vLocalP.z * 37.0)) * sin(vLocalP.y * 67.0 + 1.9 * sin(vLocalP.z * 59.0 + vLocalP.x * 41.0)) + 0.5 * sin(vLocalP.z * 143.0 + 2.3 * sin(vLocalP.x * 171.0 + vLocalP.y * 157.0));\n'
          + '  float caked = smoothstep(0.0, 0.1, uCover * 1.15 - snowPatch(vLocalP) * 0.85 + rag * 0.09) * smoothstep(0.0, 0.05, uCover);\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), caked * 0.95);');   // (a ragged edge; none at all with no cover)
      };
      m.customProgramCacheKey = () => 'chuck-skin-snow2';
      m.userData.skinSnow = this.coverU;
    }
    // Clumps of snow stuck on him, each dropping off at its own point as the coat fades.
    const clumpMat = new THREE.MeshStandardMaterial({ color: '#f6f9ff', roughness: 0.9 });
    this.clodMats = [clumpMat, ...this.legs.flatMap((l) => l.clumps.children.map((c) => c.material))];
    this.clumps = [];
    const stick = (parent, x, y, z, r, th) => {
      const g = clodGeometry(r, [1.3, 0.8, 1.12], x * 31 + y * 17 + z * 7);
      const m = new THREE.Mesh(g, clumpMat); m.position.set(x, y, z); m.rotation.set(Math.random(), Math.random() * 6, Math.random());
      m.visible = false; parent.add(m); this.clumps.push({ mesh: m, th });
    };
    stick(head, 0.02, 0.52, 0.02, 0.13, 0.15); stick(head, -0.12, 0.42, 0.18, 0.07, 0.55); stick(head, 0.05, 0.2, 0.33, 0.06, 0.75);
    stick(torso, -0.25, 0.78, 0.05, 0.11, 0.25); stick(torso, 0.26, 0.74, -0.04, 0.1, 0.4); stick(torso, 0.05, 0.45, 0.36, 0.13, 0.35);
    stick(torso, -0.1, 0.25, 0.37, 0.1, 0.65); stick(torso, 0.1, 0.55, -0.36, 0.12, 0.5); stick(torso, -0.15, 0.1, -0.34, 0.09, 0.85);
    this.arms.forEach((arm, i) => stick(arm.elbow, 0, -0.25, 0.06, 0.07, 0.45 + i * 0.3));
    this.legs.forEach((leg, i) => stick(leg.knee, 0, -0.2, 0.08, 0.08, 0.3 + i * 0.35));
    // Floppy limbs for tumbles: each joint angle is a damped spring.
    this.J = null;
    this.t = 0;
    this.tmp = new THREE.Vector3();
    // Locomotion: a gait that plants the feet, and springs for every pose change.
    this.gait = new Gait();
    this.S = null;
    this.trackBody = new PointTracker(); this.trackHead = new PointTracker();
    this.furOff = [new THREE.Vector3(), new THREE.Vector3()]; this.furVel = [new THREE.Vector3(), new THREE.Vector3()];
    this.headQ = new THREE.Quaternion(); this.headW = new THREE.Vector3(); this.headA = new THREE.Vector3(); this.headQReady = false;
  }

  // What the pile on his back looks like: sacks, or a level's own loot ({ geo, mat }; null for sacks).
  setStackLook(look) { const n = this.sackMeshes.length; this.setSacks(0); this.stackLook = look; this.setSacks(n); }
  setSacks(n) {
    while (this.sackMeshes.length < n) {
      const i = this.sackMeshes.length, m = new THREE.Mesh(this.stackLook?.geo ?? this.sackGeo, this.stackLook?.mat ?? SACK_MAT);
      // Stack in a lopsided pile: pairs side by side, each layer a bit higher and wobblier.
      const layer = Math.floor(i / 2), side = i % 2 ? 1 : -1;
      m.position.set(side * 0.2 + (Math.random() - 0.5) * 0.1, layer * 0.42, -0.1 - (layer % 2) * 0.08);
      m.rotation.set((Math.random() - 0.5) * 0.5, Math.random() * 6, (Math.random() - 0.5) * 0.5 + side * 0.2);
      m.castShadow = true;
      this.stack.add(m); this.sackMeshes.push(m);
    }
    while (this.sackMeshes.length > n) this.stack.remove(this.sackMeshes.pop());
  }

  // Sway the pile: a spring that lags behind his accelerations (forward and sideways, so it
  // swings out in turns), bounces on landings, and wobbles near the tipping point.
  updateStack(dt, accF, accL, balance) {
    const s = this.sway, n = this.sackMeshes.length;
    if (!n) { s.x = s.z = s.vx = s.vz = 0; this.stack.rotation.set(0, 0, 0); this.stack.position.y = 0.35; return; }
    const k = 30 / (1 + n * 0.08), c = 3.2 + 0.1 * n, tall = 0.6 + n * 0.06;
    s.vx += (-k * s.x - c * s.vx - accF * 0.03 * tall) * dt;
    s.vz += (-k * s.z - c * s.vz + accL * 0.03 * tall) * dt;
    s.x = Math.max(-0.6, Math.min(0.6, s.x + s.vx * dt)); s.z = Math.max(-0.6, Math.min(0.6, s.z + s.vz * dt));
    const wob = balance * balance * 0.25;
    this.stack.rotation.x = s.x - 0.15 + Math.sin(this.t * 7) * wob;
    this.stack.rotation.z = s.z + Math.sin(this.t * 5.3 + 1) * wob;
    // The pile squashes down a little and rebounds as his hips bounce.
    this.stack.position.y = 0.35 + Math.max(-0.08, Math.min(0.05, (this.S?.hipY.vel ?? 0) * -0.012));
  }

  // ---------- tumbles ----------
  // Every joint is a damped spring chasing a target angle. Each stage of a tumble sets new
  // targets (windmilling stagger, dive, limp flop, head-lift, push-up, kneel, rise), so he
  // moves between poses with natural overshoot and follow-through instead of snapping.
  joints() {
    if (this.J) return this.J;
    this.hips.rotation.set(0, 0, 0); this.torso.rotation.y = 0;
    const J = {}, add = (key, o, ax) => { J[key] = { o, ax, a: o.rotation[ax], v: 0 }; };
    this.arms.forEach((arm) => { const s = arm.side < 0 ? 'L' : 'R'; add('sh' + s + 'x', arm.shoulder, 'x'); add('sh' + s + 'z', arm.shoulder, 'z'); add('el' + s, arm.elbow, 'x'); });
    this.legs.forEach((leg) => { const s = leg.side < 0 ? 'L' : 'R'; add('hip' + s + 'x', leg.hip, 'x'); add('hip' + s + 'z', leg.hip, 'z'); add('knee' + s, leg.knee, 'x'); add('ank' + s, leg.ankle, 'x'); });
    add('headx', this.head, 'x'); add('heady', this.head, 'y'); add('torsox', this.torso, 'x'); add('torsoz', this.torso, 'z');
    J.drop = { a: 0, v: 0 };
    this.limp = {};
    for (const k of Object.keys(J)) this.limp[k] = 0;
    for (const s of ['L', 'R']) {
      const sd = s === 'L' ? -1 : 1;
      Object.assign(this.limp, { ['sh' + s + 'x']: -2.5 + Math.random() * 0.9, ['sh' + s + 'z']: sd * (0.8 + Math.random() * 0.7), ['el' + s]: -0.2 - Math.random() * 0.7,
        ['hip' + s + 'x']: 0.2 + Math.random() * 0.5, ['hip' + s + 'z']: sd * (0.25 + Math.random() * 0.3), ['knee' + s]: 0.3 + Math.random() * 1.0, ['ank' + s]: 0.6 });
    }
    this.limp.headx = -0.4; this.limp.heady = (Math.random() - 0.5) * 1.2;
    return (this.J = J);
  }

  // Target pose for a tumble stage. t: seconds into the stage; pitch: his body pitch.
  tumbleTargets(stage, t, pitch) {
    const T = { ...this.limp }, both = (f) => { for (const s of ['L', 'R']) f(s, s === 'L' ? -1 : 1); };
    const style = this.fallStyle ?? {};
    if (stage === 'stagger') {
      if (style.stagger === 'hop') {
        // Hopping on one foot, the other knee up, arms reaching out ahead to catch himself.
        both((s, sd) => { T['sh' + s + 'x'] = -1.7 + Math.sin(t * 15 + sd) * 0.35; T['sh' + s + 'z'] = sd * 0.5; T['el' + s] = -0.2; });
        Object.assign(T, { hipLx: 0.1 + Math.max(0, Math.sin(t * 15)) * 0.25, kneeL: 0.35, ankL: 0.25, hipRx: -1.5, kneeR: 1.9, ankR: 0.3, hipLz: -0.05, hipRz: 0.15, torsox: 0.3, headx: -0.35, heady: 0 });
        return { T, k: 150, c: 11 };
      }
      if (style.stagger === 'grab') {
        // Arms flung back, chest out, head thrown back: whoa-whoa-WHOA.
        both((s, sd) => { T['sh' + s + 'x'] = 0.9 + Math.sin(t * 19 + sd) * 0.3; T['sh' + s + 'z'] = sd * 0.7; T['el' + s] = -0.1; });
        Object.assign(T, { hipLx: -0.9, kneeL: 0.6, ankL: 0.3, hipRx: 0.5, kneeR: 0.7, ankR: -0.2, hipLz: -0.1, hipRz: 0.1, torsox: -0.18, headx: -0.55, heady: Math.sin(t * 13) * 0.3 });
        return { T, k: 140, c: 11 };
      }
      both((s, sd) => { T['sh' + s + 'x'] = Math.sin(t * 17 + (sd > 0 ? Math.PI : 0)) * 2.3 - 0.8; T['sh' + s + 'z'] = sd * 1.1; T['el' + s] = -0.5; });
      Object.assign(T, { hipLx: -1.0, kneeL: 0.5, ankL: 0.3, hipRx: 0.7, kneeR: 1.0, ankR: -0.2, hipLz: -0.1, hipRz: 0.1, torsox: 0.22, headx: 0.35, heady: Math.sin(t * 11) * 0.45 });
      return { T, k: 140, c: 11 };
    }
    if (stage === 'dive') {
      both((s, sd) => { T['sh' + s + 'x'] = -2.9; T['sh' + s + 'z'] = sd * 0.35; T['el' + s] = -0.1; T['hip' + s + 'x'] = 0.45; T['hip' + s + 'z'] = sd * 0.12; T['knee' + s] = 0.35; T['ank' + s] = 0.6; });
      Object.assign(T, { headx: -0.75, heady: 0, torsox: -0.1 });
      return { T, k: 110, c: 10 };
    }
    // Lying face-down, angles for a limb to lie along the ground (body pitched 90 degrees):
    // shoulder x near -PI points the arm ahead along the snow, hip x near 0 the leg behind.
    if (stage === 'slide' && style.slide === 'starfish') {
      // Spread-eagled, arms and legs stuck out wide and stiff, skimming along.
      both((s, sd) => { T['sh' + s + 'x'] = -Math.PI + 0.25; T['sh' + s + 'z'] = sd * 1.35; T['el' + s] = 0; T['hip' + s + 'x'] = 0.1; T['hip' + s + 'z'] = sd * 0.75; T['knee' + s] = 0.08; T['ank' + s] = 0.6; });
      Object.assign(T, { headx: -0.7, heady: 0, torsox: 0, torsoz: 0 });
      return { T, k: 90, c: 9 };
    }
    if (stage === 'slide' && style.slide === 'paddle') {
      // Paddling at the snow with both arms in turn, as if that would slow him down.
      both((s, sd) => {
        const a = t * 9 + (sd > 0 ? Math.PI : 0);
        T['sh' + s + 'x'] = -Math.PI + 0.9 + Math.sin(a) * 0.8; T['sh' + s + 'z'] = sd * (0.55 + Math.cos(a) * 0.25); T['el' + s] = -0.4 - Math.max(0, Math.cos(a)) * 0.6;
        T['hip' + s + 'x'] = 0.15; T['hip' + s + 'z'] = sd * 0.2; T['knee' + s] = 0.4 + Math.sin(a * 1.3) * 0.4; T['ank' + s] = 0.4;
      });
      Object.assign(T, { headx: -0.6, heady: 0, torsox: 0, torsoz: 0 });
      return { T, k: 80, c: 8 };
    }
    if (stage === 'slide') {
      // Ploughing along: arms flung forward and a little up, heels kicked up behind, flailing.
      both((s, sd) => {
        T['sh' + s + 'x'] = -Math.PI - 0.35 + Math.sin(t * 9 + sd) * 0.15; T['sh' + s + 'z'] = sd * (0.75 + Math.sin(t * 7 + sd * 2) * 0.12); T['el' + s] = -0.15;
        T['hip' + s + 'x'] = 0.3 + Math.sin(t * 8 + sd) * 0.15; T['hip' + s + 'z'] = sd * 0.25; T['knee' + s] = 0.9 + Math.sin(t * 10 + sd) * 0.3; T['ank' + s] = 0.4;
      });
      Object.assign(T, { headx: -0.55, heady: 0, torsox: 0, torsoz: 0 });
      return { T, k: 70, c: 8 };
    }
    if (stage === 'lie' && style.lie === 'angel') {
      // Might as well make a snow angel: arms and legs sweeping out and in.
      const w = 0.5 - 0.5 * Math.cos(Math.min(t, (this.lieDur ?? 1) - 0.5) * 6.5);
      both((s, sd) => {
        T['sh' + s + 'x'] = -Math.PI / 2 - 0.1; T['sh' + s + 'z'] = sd * (0.35 + 1.2 * w); T['el' + s] = 0;
        T['hip' + s + 'x'] = -0.05; T['hip' + s + 'z'] = sd * (0.12 + 0.45 * w); T['knee' + s] = 0.05; T['ank' + s] = 0.9;
      });
      Object.assign(T, { headx: -0.35, heady: 0, torsox: 0, torsoz: 0 });
      return { T, k: 60, c: 9 };
    }
    if (stage === 'lie' && style.lie === 'pound') {
      // Pounding the snow with his fists and kicking his feet: a proper tantrum.
      both((s, sd) => {
        const a = t * 15 + (sd > 0 ? Math.PI : 0);
        T['sh' + s + 'x'] = -Math.PI + 0.55 + Math.sin(a) * 0.35; T['sh' + s + 'z'] = sd * 0.6; T['el' + s] = -0.9 + Math.sin(a) * 0.6;
        T['hip' + s + 'x'] = -0.05; T['hip' + s + 'z'] = sd * 0.2; T['knee' + s] = 0.5 + Math.sin(a * 0.9 + 1) * 0.5; T['ank' + s] = 0.8;
      });
      Object.assign(T, { headx: 0.05 + Math.sin(t * 15) * 0.1, heady: Math.sin(t * 7) * 0.3, torsox: 0, torsoz: Math.sin(t * 15) * 0.05 });
      return { T, k: 110, c: 10 };
    }
    if (stage === 'lie') {
      // Flat out in the snow: arms in a loose V along the ground, legs straight, cheek on the
      // snow. Then he lifts his head and shakes the snow off his face. (Dazed: the head lolls
      // round a while first.)
      both((s, sd) => {
        T['sh' + s + 'x'] = -Math.PI + 0.1; T['sh' + s + 'z'] = sd * 0.85; T['el' + s] = 0.05;
        T['hip' + s + 'x'] = -0.08; T['hip' + s + 'z'] = sd * 0.22; T['knee' + s] = 0.06; T['ank' + s] = 0.9;
      });
      Object.assign(T, { headx: 0.15, heady: this.lieTurn ?? 1.0, torsox: 0, torsoz: 0 });
      const t0 = (this.lieDur ?? 0.95) - 0.4;
      if (style.lie === 'dazed' && t < t0) { T.headx = -0.45 + Math.cos(t * 4.5) * 0.25; T.heady = Math.sin(t * 4.5) * 0.7; }
      if (t > t0) { T.headx = -0.9; T.heady = Math.sin(t * 22) * 0.6 * Math.max(0, 1 - (t - t0) / 0.45); }
      return { T, k: 55, c: 11 };
    }
    if (stage === 'push') {
      // Arms straight down to the ground under his chest, legs straight behind.
      both((s, sd) => { T['sh' + s + 'x'] = -pitch; T['sh' + s + 'z'] = sd * 0.22; T['el' + s] = -0.12; T['hip' + s + 'x'] = 0.05; T['hip' + s + 'z'] = sd * 0.08; T['knee' + s] = 0.1; T['ank' + s] = 0.7; });
      Object.assign(T, { headx: -0.6, heady: 0, torsox: 0 });
      return { T, k: 95, c: 12 };
    }
    if (stage === 'kneel') {
      // One knee down, the other foot planted, a hand on the raised knee.
      Object.assign(T, { hipLx: -1.45, kneeL: 1.5, ankL: -0.05, hipLz: -0.08, hipRx: 0.05, kneeR: 1.95, ankR: 0.85, hipRz: 0.08,
        shLx: -1.0, shLz: -0.25, elL: -0.7, shRx: 0.35, shRz: 0.3, elR: -0.3, torsox: 0.25, headx: -0.15, heady: 0, drop: 0.5 });
      return { T, k: 90, c: 12 };
    }
    // Rise: back to standing, with a little wobble.
    for (const k of Object.keys(T)) T[k] = 0;
    T.torsox = 0.16 + Math.sin(t * 9) * 0.1 * Math.max(0, 1 - t * 2); T.torsoz = Math.sin(t * 7) * 0.08 * Math.max(0, 1 - t * 2);
    both((s, sd) => { T['sh' + s + 'z'] = sd * (0.12 + 0.5 * Math.max(0, 1 - t * 2.5)); });
    return { T, k: 70, c: 9 };
  }

  // A new tumble: a style for each stage, and how long he lies there.
  pickFall() {
    const last = this.fallStyle ?? {};
    this.fallStyle = Object.fromEntries(Object.entries(FALL_STYLES).map(([k, l]) => [k, pick(l, last[k])]));
    this.lieDur = { flat: 0.95, angel: 1.9, pound: 1.5, dazed: 1.7 }[this.fallStyle.lie];
    this.quirk = null;
  }
  tumblePose(dt, stage, t, pitch) {
    const J = this.joints(), { T, k, c } = this.tumbleTargets(stage, t, pitch);
    this.t += dt;
    for (const [key, j] of Object.entries(J)) {
      j.v += (k * ((T[key] ?? 0) - j.a) - c * j.v) * dt;
      j.a += j.v * dt;
      if (j.o) j.o.rotation[j.ax] = j.a;
    }
    this.hips.position.y = 0.96 - J.drop.a;
  }
  kickFlop(strength) { for (const j of Object.values(this.J ?? {})) j.v += (Math.random() - 0.5) * 16 * strength; }
  endFlop() { this.J = null; this.hips.position.y = 0.96; this.torso.rotation.z = 0; this.resync = true; }
  flop(dt, mode) { this.tumblePose(dt, mode === 'stand' ? 'rise' : 'slide', 0, 0); }

  // ---------- snow coat ----------
  // After a fall he's caked in snow: fur and face whitened in patches, with clumps stuck on.
  // As cover fades the patches thin out and the clumps drop off one by one.
  setCover(v) {
    const before = this.cover ?? 0;
    this.cover = Math.max(0, Math.min(1, v));
    this.uniforms.uCover.value = this.cover;
    this.coverU.value = this.cover;
    for (const cl of this.clumps) {
      const was = before > cl.th, now = this.cover > cl.th;
      cl.mesh.visible = now;
      if (was && !now) this.onClumpFall?.(cl.mesh.getWorldPosition(new THREE.Vector3()));
    }
  }

  // Where the mouth is, in world space (for breath puffs).
  mouthWorld(out = new THREE.Vector3()) { this.head.updateWorldMatrix(true, false); return out.set(0, 0.14, 0.42).applyMatrix4(this.head.matrixWorld); }

  setNight(on) {
    for (const m of this.skinMats) m.emissive.set(on ? '#1d3a12' : '#000000');
  }

  // ---------- locomotion ----------
  springs() {
    if (this.S) return this.S;
    const S = (this.S = {}), mk = (k, z, v = 0) => new Spring(v, k, z);
    Object.assign(S, {
      hipY: mk(260, 0.5, 0.93), sway: mk(45, 0.7), headBob: mk(90, 0.5), leanX: mk(60, 0.6), leanZ: mk(60, 0.6), pelvisY: mk(140, 0.7),
      squash: mk(170, 0.32), belly: mk(75, 0.75), windmill: mk(25, 0.8), haul: mk(20, 0.9), sneak: mk(18, 0.9), gazeW: mk(20, 0.9), shiver: mk(14, 1), squint: mk(30, 0.9), headZ: mk(70, 0.6), fidget: mk(30, 0.8), react: mk(40, 0.75),
      hunch: mk(80, 0.6, 0.16), torsoZ: mk(80, 0.6), headX: mk(90, 0.45), headY: mk(55, 0.75),
      ik: mk(260, 1, 1), air: mk(110, 0.75), slide: mk(120, 0.85), fall: mk(60, 0.8),
    });
    for (const arm of this.arms) {
      const s = arm.side < 0 ? 'L' : 'R';
      S['shX' + s] = mk(110, 0.5); S['shZ' + s] = mk(110, 0.5, arm.side * 0.12); S['el' + s] = mk(120, 0.6, -0.25);
    }
    return S;
  }

  // After a tumble the springs pick up from wherever the floppy joints left off, so nothing snaps.
  resyncPose() {
    const S = this.springs();
    S.hipY.set(this.hips.position.y); S.hunch.set(this.torso.rotation.x); S.torsoZ.set(this.torso.rotation.z);
    S.headX.set(this.head.rotation.x); S.headY.set(this.head.rotation.y); S.leanX.set(0); S.leanZ.set(0); S.pelvisY.set(0);
    for (const arm of this.arms) {
      const s = arm.side < 0 ? 'L' : 'R';
      S['shX' + s].set(arm.shoulder.rotation.x); S['shZ' + s].set(arm.shoulder.rotation.z); S['el' + s].set(arm.elbow.rotation.x);
    }
    this.gait.ready = false;
  }

  // A landing: the hips drop and spring back, the head nods, the arms swing down.
  land(impact) {
    const S = this.springs(), k = Math.min(impact, 14);
    S.hipY.vel -= k * 0.2; S.headX.vel += k * 0.35; S.hunch.vel += k * 0.25;
    S.squash.vel -= k * 0.045;                     // squash on impact, then spring back
    for (const s of ['L', 'R']) S['shX' + s].vel += k * 0.25;
  }

  // c: { moving, run, onGround, slide (0..1), speed, vx, vy (world m/s), heading, pos (world, feet),
  //      rootZ (model height), depth (snow), ground(x, y) -> foot height, look (rad), accF, accL
  //      (m/s², along heading and to his left), crouch (0..1, winding up a jump) }
  animate(dt, c) {
    this.t += dt;
    this.uniforms.uSnow.value = this.snow;
    if (this.shakeT > 0) this.shakeT = Math.max(0, this.shakeT - dt);
    const S = this.springs(), G = this.gait;
    if (this.resync) { this.resync = false; this.resyncPose(); }
    const mood = c.mood ?? {};
    G.update(dt, { ...c, sliding: c.slide > 0.05, lift: (mood.sneak ?? 0) * (c.run ? 0 : 0.24) });
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const run = c.run && c.moving, amp = c.moving ? clamp(c.speed / (c.run ? 14 : 6.5), 0, 1.1) : 0;
    const wade = c.moving ? clamp((c.depth - 0.2) / 0.2, 0, 1) : 0;
    const crouch = c.crouch ?? 0;
    const air = S.air.step(c.onGround ? 0 : 1, dt);
    // In the air: rising, the legs tuck; falling, they reach down for the landing.
    const fall = S.fall.step(!c.onGround && (c.vz ?? 0) < -1.5 ? 1 : 0, dt);
    const slide = S.slide.step(c.slide, dt);
    const ik = clamp(S.ik.step((c.onGround || c.skiFeet) && !c.belly ? 1 : 0, dt), 0, 1);
    // On skis (skis.js): legs to the skis in the air too, hands round the poles out in front.
    this.skiW = (this.skiW ?? 0) + ((c.skiFeet ? 1 : 0) - (this.skiW ?? 0)) * Math.min(1, dt * 10);
    const ski = this.skiW;
    // Where each foot is relative to the body (-1 behind .. 1 ahead): drives arms and pelvis.
    const fr = {};
    for (const f of G.feet) fr[f.side] = G.mode === 'walk' ? clamp(G.ahead(c, f) / 0.55, -1.2, 1.2) : 0;
    // Running (RW: 0 walking .. 1 running, k: a jog .. a sprint) the body moves to the gait's
    // own clock, not through springs that would lag a stride this quick.
    const RW = G.mode === 'walk' && c.onGround && c.moving ? G.runW : 0, kS = G.sprint;
    if (this.RW == null) this.RW = 0;
    this.RW += (RW - this.RW) * Math.min(1, dt * 8);
    const rw = this.RW;
    const footU = (side) => ((G.phase + (side > 0 ? 0.5 : 0)) % 1 + 1) % 1;

    // ---- Acting: the layer that makes him Chuck, not just a walker ----
    const A = this.acting(dt, c, mood, run);
    // Cartoon squash and stretch: a little stretch leaping up, a squash on landing (volume kept).
    const sq = S.squash.step(!c.onGround && (c.vz ?? 0) > 1.5 ? 0.09 : 0, dt);
    this.root.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
    // Belly-slide: tipped forward onto his tummy (about his feet), lifted so he rests on the snow.
    const belly = S.belly.step(c.belly ?? 0, dt);
    // (The root is the model the game places every frame, so these add to what it set: the lift
    // goes on top of his height this frame, and the tip is about his own sideways axis.)
    this.root.rotation.order = 'YXZ';
    this.root.rotation.x = (c.lay ? 1.5 : 1.35) * belly + (c.bodyPitch ?? 0);   // (on a toboggan, a little head-up: hands on its rails; on skis, flipping)
    // ...and the ground under him tilts him to lie along it, resting on it (c.lay, from the game).
    if (c.lay && belly > 0.001) { this.root.quaternion.premultiply(TILT_Q.identity().slerp(c.lay.q, belly)); this.root.position.addScaledVector(c.lay.n, c.lay.up * belly); }
    else this.root.position.y += 0.3 * belly;
    // Snow on his feet, and the wet in his fur.
    for (const leg of this.legs) leg.clumps.scale.setScalar(Math.max(0.001, (this.footSnow ?? 0) * (leg.side > 0 ? 1 : 0.85)));
    if (this.uniforms.uWet) { this.uniforms.uWet.value = this.wet ?? 0; this.uniforms.uFeetY.value = c.pos.z; }

    // Pelvis: leans into accelerations and turns, twists with the stride.
    const leanX = S.leanX.step(clamp(c.accF * 0.02, -0.28, 0.32) + (run ? 0.06 + 0.08 * G.runW * kS : 0), dt);
    const leanZ = S.leanZ.step(clamp(-c.accL * 0.016, -0.3, 0.3), dt);
    const pelvisYaw = S.pelvisY.step(-0.14 * Math.min(1, amp) * (fr[1] - fr[-1]) / 2, dt);
    // Weight shift: the hips slide over whichever foot is planted, and the free side's hip drops
    // (and the torso and head roll back against it): a heavy, rolling plod, not a glide.
    let w = 0;
    if (G.mode === 'walk' && c.onGround && c.moving) { const [L, R] = G.feet; w = (R.planted && !L.planted) ? 1 : (L.planted && !R.planted) ? -1 : 0; }
    const sway = S.sway.step(w * Math.min(1, amp) * (run ? 0.55 : 1) * (1 - slide) * (1 - belly), dt);
    this.hips.position.x = sway * 0.045;
    this.hips.rotation.set(leanX, pelvisYaw, leanZ - sway * 0.07);
    // Hip height: as high as the planted feet allow (so he rises over the stance foot and dips as
    // it reaches forward and back), lower when wading, crouching or running.
    let hy = 0.93 - (run ? 0.05 : 0) - wade * 0.06 - crouch * 0.22 - slide * 0.1 - A.drop;
    if (c.onGround || c.skiFeet) {
      let planted = 0;
      for (const f of G.feet) {
        if (!f.planted) continue;
        planted++;
        const hx = c.pos.x - Math.sin(c.heading) * f.side * 0.17, hyw = c.pos.y + Math.cos(c.heading) * f.side * 0.17;
        const horiz = Math.hypot(f.p.x - hx, f.p.y - hyw);
        hy = Math.min(hy, f.p.z + ANKLE_H - c.rootZ + Math.sqrt(Math.max(0.02, 0.87 * 0.87 - horiz * horiz)));
        if (run && G.mode === 'walk') hy -= 0.05 * Math.sin(Math.PI * f.stance);   // sink into the stance leg
      }
      if (!planted && G.mode === 'walk') hy += 0.04;                                   // floating between strides
    }
    this.hips.position.y = S.hipY.step(Math.max(0.45, hy), dt);
    if (rw > 0.001) {
      // Running: lowest as he takes his weight on the stance leg, then thrown up off the toes
      // and carried through the air to the next step (a bob of 5 or 6 cm at a sprint, more jogging).
      const u = ((2 * G.phase) % 1 + 1) % 1, ds = clamp(2 * G.duty, 0.1, 0.95);
      const bob = u < ds ? -(0.045 - 0.012 * kS) * Math.sin(Math.PI * u / ds) : (0.035 - 0.01 * kS) * Math.sin(Math.PI * (u - ds) / (1 - ds));
      const hr = 0.9 - 0.02 * kS + bob - wade * 0.06 - A.drop;
      this.hips.position.y += (Math.max(0.45, hr) - this.hips.position.y) * rw;
      S.hipY.v = this.hips.position.y;
    }
    // The head nods a beat behind the body's bob (a stomp jolts it).
    const bob = S.headBob.step(clamp(S.hipY.vel * 0.35, -0.25, 0.25), dt);

    // Torso: hunches more running and wading, leans back to brace a skid, winds up for a jump.
    const hunch = 0.16 + 0.11 * Math.min(1, amp) + (run ? 0.16 : 0) + wade * 0.16 + crouch * 0.25 - slide * (0.44 - Math.sin(this.t * 9) * 0.12) + A.hunch;
    // (Running, he straightens up to breathe and drive his arms: the lean comes from his hips.)
    this.torso.rotation.x = S.hunch.step(hunch - this.RW * (0.2 + 0.06 * kS), dt);
    this.torso.rotation.z = S.torsoZ.step(slide * Math.sin(this.t * 6.5) * 0.1 + (fr[1] - fr[-1]) * 0.02 * amp + sway * 0.1, dt) + A.shiver;
    let torsoYaw = -pelvisYaw * 1.4 + A.torsoYaw;
    // A dog-like shake to throw off the snow.
    if (this.shakeT > 0) {
      const k = this.shakeT / 0.7, w = Math.sin(this.t * 38) * k;
      torsoYaw += w * 0.35; this.torso.rotation.z += w * 0.08;
      this.head.rotation.y = -w * 0.5;
    }
    this.torso.rotation.y = torsoYaw;

    // Head: keeps his gaze level, looks into turns before his body follows, glances about idle.
    const idle = c.moving ? 0 : 1;
    this.head.rotation.x = S.headX.step(-(this.torso.rotation.x - 0.16) * 0.55 - leanX * 0.6 + (idle ? Math.sin(this.t * 0.7) * 0.04 : -0.06) + air * 0.12 + A.headX - bob, dt);
    const idleWander = idle * Math.sin(this.t * 0.31) * 0.25 * (1 - A.gazeW);
    const headY = S.headY.step(clamp(c.look * 0.6, -0.75, 0.75) + idleWander + 0.4 * pelvisYaw + A.headY, dt);
    this.head.rotation.z = S.headZ.step(A.headZ - sway * 0.05, dt);
    // Blinks: every few seconds (now and then a double), and a startled one on a hard landing.
    if ((this.blinkT = (this.blinkT ?? 2) - dt) <= 0) { this.blinkT = 1.8 + Math.random() * 3.5; this.blinkU = 0; this.blink2 = Math.random() < 0.18; }
    let shut = 0;
    if (this.blinkU != null) {
      this.blinkU += dt / 0.17; shut = Math.sin(Math.PI * Math.min(1, this.blinkU));
      if (this.blinkU >= 1) { if (this.blink2) { this.blink2 = false; this.blinkU = -0.35; } else this.blinkU = null; }
      if (this.blinkU != null && this.blinkU < 0) shut = 0;
    }
    for (const lid of this.lids ?? []) { const b = lid.userData.base + A.squint * 0.35; lid.rotation.x = b + (1.55 - b) * shut; }

    // Breathing: a slow rise and fall of the chest standing about, quick and deep after a run.
    this.puff = clamp((this.puff ?? 0) + (run ? dt * 0.25 : -dt * 0.06), 0, 1);
    this.breathP = (this.breathP ?? 0) + dt * (2 * Math.PI) / (3.4 - 2.2 * this.puff);
    const br = Math.sin(this.breathP) * (0.012 + 0.022 * this.puff) * (1 - slide) * (1 - belly);
    this.torso.scale.set(1 + br, 1 + br * 0.5, 1 + br * 1.2);
    if (this.shakeT <= 0) this.head.rotation.y = headY;

    // Arms: swing against the legs, out for balance wading or in the air, back for a jump.
    for (const arm of this.arms) {
      const s = arm.side < 0 ? 'L' : 'R', sd = arm.side;
      // (His arms don't swing alike: the right swings wider and freer, the left held in a little,
      // and neither the same twice running.)
      const odd = 1 + 0.07 * Math.sin(this.t * 0.73 + sd * 2.1) + 0.05 * Math.sin(this.t * 1.91 + sd);
      const swing = (0.3 + 0.5 * Math.min(1, amp)) * (run ? 1.3 : 1) * (sd > 0 ? 1.1 : 0.86) * odd;
      // In the air the arms fling up and out for balance (higher as he comes down).
      let x = swing * fr[arm.side] * 0.9 - wade * 0.35 + air * 0.15 + crouch * 0.8;
      let z = sd * ((sd > 0 ? 0.15 : 0.1) + wade * (sd > 0 ? 0.5 : 0.4) * odd + air * (1.25 + 0.3 * fall));
      let el = -0.25 - 0.35 * Math.min(1, amp) - (run ? 0.55 : 0) - wade * 0.3 + air * 0.1;
      x = x * (1 - slide) - 0.3 * slide;
      z = z * (1 - slide) + sd * (1.25 + Math.sin(this.t * 8 + sd) * 0.25) * slide * (1 - (c.grip ?? 0));   // (not while gripping a toboggan)
      el = el * (1 - slide) - 0.2 * slide;
      // Skiing: poles held out in front, elbows bent (lower, tucked); flung out for balance in the air.
      if (ski > 0.001) {
        const k = ski * (1 - air * 0.75), tuck = c.tuck ?? 0;
        x += (-0.5 - 0.25 * tuck + 0.1 * Math.sin(this.t * 1.3 + sd) - x) * k;
        z += (sd * (0.3 - 0.08 * tuck) - z) * k;
        el += (-1.05 - 0.35 * tuck - el) * k;
      }
      // Forward swing: the elbow bends (the forearm dragging behind); back swing: it straightens,
      // and the arm flares out a touch past his hip.
      const fwd = Math.max(0, -x) * (1 - slide) * (1 - air), back = Math.max(0, x) * (1 - slide) * (1 - air);
      el -= fwd * 0.5; x += fwd * 0.22 - back * 0.2; z += sd * back * 0.18;
      x += A.armX(sd); z += A.armZ(sd); el += A.armEl(sd);
      arm.shoulder.rotation.x = S['shX' + s].step(x, dt);
      arm.shoulder.rotation.z = S['shZ' + s].step(z, dt);
      arm.elbow.rotation.x = S['el' + s].step(el, dt);
      if (rw > 0.001) {
        // Running: the arms pump against the legs, bent at the elbow, each one forward as the
        // foot on its side pushes off behind him: driven up toward his chin, the elbow tight;
        // back past his hip, the elbow opening. Flat out, they swing hard and high.
        const fwd = Math.cos(2 * Math.PI * (footU(sd) - G.duty + 0.03)) * odd;   // 1 forward .. -1 back
        const rx = lerp(0.2, 0.15, kS) - fwd * lerp(0.6, 1.05, kS) + A.armX(sd);
        const rz = sd * (0.2 + 0.14 * Math.max(0, -fwd) + 0.05 * Math.max(0, fwd)) + A.armZ(sd);
        const re = -(lerp(1.2, 1.3, kS) + 0.35 * fwd) + A.armEl(sd);
        arm.shoulder.rotation.x += (rx - arm.shoulder.rotation.x) * rw;
        arm.shoulder.rotation.z += (rz - arm.shoulder.rotation.z) * rw;
        arm.elbow.rotation.x += (re - arm.elbow.rotation.x) * rw;
        S['shX' + s].v = arm.shoulder.rotation.x; S['shZ' + s].v = arm.shoulder.rotation.z; S['el' + s].v = arm.elbow.rotation.x;
      }
      // Hands: balled into fists running, loose at his sides walking or standing, fingers
      // splayed out sneaking (and opened a little in the air, for balance). Cupped round a snowball.
      let curl = (run ? 1 : c.moving ? 0.38 : 0.34) * (1 - A.sneak) * (1 - air * 0.6) * (1 - slide * 0.7);
      curl += (1 - curl) * ski;   // (gripping the poles)
      if (this.ball?.visible && sd > 0) curl = 0.55;
      arm.curl += (curl - arm.curl) * Math.min(1, dt * 10);
      // (Long fingers on a small palm: a fist is a loose curl, not wrapped right round.)
      for (const f of arm.fingers) { f.root.rotation.x = f.base - arm.curl * 1.0; f.knuckle.rotation.x = -arm.curl * 1.15; }
    }

    // Legs: IK to the gait's feet on the ground; tucked up in the air.
    this.root.updateMatrixWorld(true);
    const t = this.tmp;
    for (const leg of this.legs) {
      const f = G.feet[leg.side < 0 ? 0 : 1];
      // Air pose: the leading leg tucked up, the other kicked back; both reach down to land.
      const lead = leg.side > 0;
      let hx = lead ? -1.1 + 0.6 * fall : 0.3 - 0.25 * fall, hz = 0;
      let kn = lead ? 1.5 - 1.0 * fall : 0.9 - 0.4 * fall, an = lead ? -0.25 : 0.35 - 0.3 * fall;
      if (ik > 0.01) {
        // (Up on the ball of the foot, the ankle stands higher: by as much as the heel is raised.)
        t.set(f.p.x, f.p.z + ANKLE_H + 0.27 * Math.sin(Math.max(0, f.heel ?? 0)), -f.p.y);
        this.hips.worldToLocal(t).sub(leg.hip.position);
        t.y = Math.min(t.y, -0.3 + 0.06 * rw);          // never ask a foot to go above the hip (the leg would fold through him)
        const sol = solveLeg(t, 0.46, 0.45);
        sol.knee = Math.min(sol.knee, 2.2);
        const ank = clamp(f.pitch - leanX - sol.hipX - sol.knee, -1.2, 1.2);   // sole flat on the ground
        hx += (sol.hipX - hx) * ik; hz += (sol.hipZ - hz) * ik; kn += (sol.knee - kn) * ik; an += (ank - an) * ik;
      }
      an += A.ankle(leg.side);
      const bl = this.S.belly.v; hx = hx * (1 - bl) + 0.15 * bl; hz = hz * (1 - bl) + leg.side * 0.1 * bl; kn = kn * (1 - bl) + 0.15 * bl; an = an * (1 - bl) + 0.6 * bl;   // belly-sliding: legs out behind
      kn += (this.bellyKick ?? 0) * (0.65 + 0.6 * Math.sin(this.t * 7 + leg.side * 1.6));   // (kicking his feet, chin in hands or swimming)
      leg.hip.rotation.x = hx; leg.hip.rotation.z = hz; leg.knee.rotation.x = kn; leg.ankle.rotation.x = an;
      // Toes: flat while planted; trailing (curled down) as the foot peels off, then cocked up
      // as it swings through to land heel first; splayed up in the air, curled down belly-sliding.
      let toe = 0;
      if (ik > 0.01 && !f.planted) toe = f.s < 0.45 ? 0.55 * Math.sin(Math.PI * f.s / 0.45) : -0.4 * Math.sin(Math.PI * (f.s - 0.45) / 0.55);
      // (On the ball of the foot the toes bend back to stay flat on the ground.)
      if (ik > 0.01) toe = f.planted ? -Math.max(0, f.heel ?? 0) : lerp(toe, -0.2 * Math.max(0, f.heel ?? 0), rw);
      toe = toe * ik + (1 - ik) * (-0.25 * (1 - fall) + 0.3 * fall);
      toe = toe * (1 - bl) + 0.5 * bl;
      leg.toe += (toe - leg.toe) * Math.min(1, dt * 18);
      leg.toes.rotation.x = leg.toe;
    }
  }

  // Where the snowball is in his hand (world, three.js coordinates).
  handBall(out = new THREE.Vector3()) { return this.ball ? this.ball.getWorldPosition(out) : out; }

  // A reaction to play out over the next moments ('smug': rubbing his hands after a pilfer).
  react(kind) { this.reaction = { kind, t: 0, dur: kind === 'smug' ? 1.8 : 1.2 }; }

  // The acting layer, added on top of the locomotion pose. mood (from the game): sneak (0..1,
  // near a house at night), gaze ({x, y, z} he's eyeing), shiver (0..1, a cold gale), squint
  // (0..1, a bright lamp close by). Returns offsets for the body, head, arms and ankles.
  acting(dt, c, mood, run) {
    const S = this.S, t = this.t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const sneak = S.sneak.step(run ? (mood.sneak ?? 0) * 0.35 : mood.sneak ?? 0, dt);
    const moving = c.moving, idleNow = !moving && c.onGround && !(c.slide > 0.05);
    this.idleT = idleNow ? (this.idleT ?? 0) + dt : 0;
    const out = { sneak, drop: sneak * 0.13, hunch: sneak * 0.32, headX: 0, headY: 0, headZ: 0, torsoYaw: 0, shiver: 0, squint: 0, gazeW: 0 };
    const arm = { x: { [-1]: 0, [1]: 0 }, z: { [-1]: 0, [1]: 0 }, el: { [-1]: 0, [1]: 0 } };
    const addArm = (sd, x, z, el, w) => { arm.x[sd] += x * w; arm.z[sd] += z * w; arm.el[sd] += el * w; };
    // Sneaking: hands up in front, fingers trembling with greed; tiptoe.
    for (const sd of [-1, 1]) addArm(sd, -0.75 + Math.sin(t * 13 + sd * 2) * 0.05, -sd * 0.05, -1.15 + Math.sin(t * 17 + sd) * 0.08, sneak);
    let ankle = sneak * 0.32;
    // Eyeing something: the head turns to it (and back to the way ahead now and then).
    let gazeYaw = 0;
    if (mood.gaze) {
      let a = Math.atan2(mood.gaze.y - c.pos.y, mood.gaze.x - c.pos.x) - c.heading;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      if (Math.abs(a) < 2.3) gazeYaw = clamp(a, -1.15, 1.15) * (moving ? 0.6 : 0.85);
    }
    out.gazeW = S.gazeW.step(mood.gaze ? 1 : 0, dt);
    // Sneaking, he checks over his shoulder every few seconds.
    this.glanceT = (this.glanceT ?? 3) - dt * (sneak > 0.3 ? 1 : 0);
    if (this.glanceT < 0) { this.glanceT = 3 + Math.random() * 3.5; this.glance = { t: 0, side: Math.random() < 0.5 ? -1 : 1 }; }
    let glance = 0;
    if (this.glance) { this.glance.t += dt; const u = this.glance.t / 0.85; if (u >= 1) this.glance = null; else glance = Math.sin(Math.PI * u) * this.glance.side; }
    out.headY = gazeYaw * out.gazeW * (1 - Math.abs(glance)) + glance * 1.5;
    out.torsoYaw = glance * 0.35;
    // Quirks: now and then, at random, he does something of his own accord (picks his nose,
    // scratches an ear, sneezes, flings up a armful of powder...), chosen by what he's doing.
    const belly0 = S.belly.v;
    const where = c.quirks === false || sneak > 0.3 || c.throwT >= 0 || !c.onGround || belly0 > 0.05 || (c.slide ?? 0) > 0.05 || this.reaction || (mood.shiver ?? 0) > 0.3 ? null
      : !moving ? 'idle' : run ? 'run' : c.depth > 0.3 ? 'wade' : 'walk';
    const Q = this.quirkPose(dt, c, where, addArm, out);
    const tapFoot = Q.tap;
    ankle += Q.ankle;
    // A reaction: the smug hand-rub after a pilfer, head tilted, shoulders up.
    let rw = 0;
    if (this.reaction) { this.reaction.t += dt; const u = this.reaction.t / this.reaction.dur; if (u >= 1) this.reaction = null; else rw = Math.sin(Math.PI * Math.min(1, u * 1.3)); }
    rw = S.react.step(rw, dt);
    if (rw > 0.01) { for (const sd of [-1, 1]) addArm(sd, -0.85 + Math.sin(t * 16 + sd * Math.PI / 2) * 0.12, -sd * 0.38, -1.75, rw); out.headZ += 0.18 * rw; out.hunch += 0.1 * rw; out.headX += 0.12 * rw; }
    // Cold: shivering, arms hugged round him, when a gale catches him standing about.
    const shiv = S.shiver.step(moving ? (mood.shiver ?? 0) * 0.3 : mood.shiver ?? 0, dt);
    out.shiver = Math.sin(t * 41) * 0.035 * shiv;
    for (const sd of [-1, 1]) addArm(sd, -0.55, -sd * 0.35, -1.9, shiv * (1 - rw) * (moving ? 0.4 : 1));
    out.hunch += shiv * 0.12;
    out.squint = S.squint.step(mood.squint ?? 0, dt);
    out.squint = Math.max(out.squint, Q.squint);
    // Belly-slide: arms out in front like a sledding superhero; no fidgets.
    const belly = S.belly.v;
    // (On a toboggan: hands down to grip its side rails instead, elbows a little bent.)
    const grip = c.grip ?? 0;
    // (Each slide in a style of his own: superhero, penguin, waving, chin in hands, swimming.)
    if (belly < 0.15) this.bellyStyle = null;
    else if (!this.bellyStyle) this.bellyStyle = pick(BELLY_STYLES, this.lastBelly), this.lastBelly = this.bellyStyle;
    const bw = belly * (1 - grip), bs = this.bellyStyle ?? 'superman';
    this.bellyKick = 0;
    for (const sd of [-1, 1]) {
      if (bs === 'superman') addArm(sd, -2.6, -sd * 0.25, 0.15, bw);
      else if (bs === 'penguin') addArm(sd, 0.35, sd * 0.12, 0, bw);                               // arms back along his sides
      else if (bs === 'wave') sd < 0 ? addArm(sd, -2.6, -sd * 0.2, 0.15, bw) : addArm(sd, -2.0 + Math.sin(t * 10) * 0.45, sd * 1.0, -0.5 + Math.sin(t * 10 + 1) * 0.3, bw);
      else if (bs === 'chin') addArm(sd, -1.75, -sd * 0.42, -2.35, bw);                            // chin in his hands, feet kicking
      else { const a = (t * 2.6) % 1, pull = Math.sin(Math.PI * a); addArm(sd, -2.9 + pull * 1.2, sd * (0.15 + pull * 1.1), -0.2 - pull * 0.9, bw); }   // breaststroke
    }
    if (bs === 'chin' || bs === 'swim') this.bellyKick = bw;
    for (const sd of [-1, 1]) addArm(sd, -1.2, sd * 0.1, -0.35, belly * grip);
    // Slipping about on ice: arms windmill for balance.
    const wm = S.windmill.step(c.onIce && !c.belly && c.speed > 1 ? Math.min(1, c.speed / 4) : 0, dt);
    for (const sd of [-1, 1]) { const a = t * 9 + (sd > 0 ? 0 : Math.PI); addArm(sd, Math.sin(a) * 1.3, sd * (0.9 + Math.cos(a) * 0.45), -0.15, wm * (1 - belly)); }
    out.shiver += Math.sin(t * 7) * 0.08 * wm;
    // Deep in a drift: big swimming strokes to haul himself through, sunk and leaning in.
    const haul = S.haul.step(moving && c.depth > 0.55 ? Math.min(1, (c.depth - 0.55) / 0.35) : 0, dt);
    for (const sd of [-1, 1]) { const a = t * 6.5 + (sd > 0 ? 0 : Math.PI); addArm(sd, -1.2 + Math.sin(a) * 1.1, sd * (0.5 + Math.cos(a) * 0.3), -0.6, haul * (1 - belly)); }
    out.hunch += haul * 0.25; out.drop += haul * 0.08;
    // Throwing a snowball (c.throwT: seconds in, or -1): stoop and scoop up snow with both hands,
    // pack it, wind the right arm up and back with the left pointing at the target, and fling.
    if (c.throwT >= 0) {
      const u = c.throwT, bump = (a, b, r = 0.15) => clamp(Math.min((u - a) / r, (b - u) / r), 0, 1);
      const scoop = bump(0, 0.5), pack = bump(0.42, 0.72), wind = bump(0.64, 1.02, 0.1), fling = bump(0.98, 1.35, 0.08);
      out.hunch += 1.05 * scoop + 0.3 * pack - 0.2 * wind + 0.4 * fling; out.drop += 0.22 * scoop + 0.06 * pack;
      out.headX += -0.5 * scoop - 0.15 * pack + 0.2 * wind;
      for (const sd of [-1, 1]) { addArm(sd, -1.75, -sd * 0.18, -0.1, scoop); addArm(sd, -1.0 + Math.sin(t * 24 + sd) * 0.08, -sd * 0.5, -1.5, pack); }
      addArm(1, -3.0, 0.45, -1.7, wind); addArm(-1, -1.6, -0.05, -0.2, wind);
      addArm(1, -1.3, -0.05, -0.05, fling); addArm(-1, -0.3, -0.3, -0.7, fling);
      out.torsoYaw += 0.55 * wind - 0.5 * fling;
      if (this.ball) this.ball.visible = u > 0.4 && u < 1.0;
    } else if (this.ball) this.ball.visible = false;
    out.armX = (sd) => arm.x[sd]; out.armZ = (sd) => arm.z[sd]; out.armEl = (sd) => arm.el[sd];
    out.ankle = (side) => ankle + (side > 0 ? tapFoot : 0);
    return out;
  }

  // ---------- quirks ----------
  // Start one now (the game asks for one after a tumble: brushing himself off, or dizzy).
  startQuirk(kind) {
    const d = QUIRK_DUR[kind]; if (!d) return;
    this.quirk = { kind, t: 0, dur: d * (0.85 + Math.random() * 0.3), side: Math.random() < 0.5 ? -1 : 1, fired: {}, where: 'any' };
  }
  // The current quirk's pose, added through addArm and onto out (head, hunch, drop, torso).
  // where: 'idle' | 'walk' | 'wade' | 'run' | null (nothing allowed now). Each place has its own
  // list and its own pace: idle ones come every few seconds once he's been standing a moment,
  // walking ones every several seconds, and never the same one twice running.
  quirkPose(dt, c, where, addArm, out) {
    const res = { ankle: 0, tap: 0, squint: 0 }, t = this.t;
    let q = this.quirk;
    // A change of activity cuts the current one short (it eases out over a moment).
    if (q && q.where !== 'any' && q.where !== where) q.t = Math.max(q.t, q.dur - 0.3);
    if (q && !where && q.where === 'any' && !c.onGround) q.t = Math.max(q.t, q.dur - 0.3);
    if (!q) {
      if (where !== this.quirkWhere) { this.quirkWhere = where; this.quirkWait = where ? QUIRK_PACE[where][0] * (0.6 + Math.random() * 0.8) : 0; }
      if (where && (this.quirkWait -= dt) <= 0) {
        const kind = pick(QUIRKS[where], this.lastQuirk);
        this.lastQuirk = kind;
        this.startQuirk(kind); this.quirk.where = where;
        const [lo, hi] = QUIRK_PACE[where];
        this.quirkWait = lo + Math.random() * (hi - lo);
      }
      q = this.quirk;
      if (!q) return res;
    }
    q.t += dt;
    const u = q.t, D = q.dur, sd = q.side;
    if (u >= D) { this.quirk = null; return res; }
    const ss = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
    const env = ss(0, 0.3, u) * ss(0, 0.35, D - u);                     // in and out
    const win = (a, b, r = 0.15) => ss(a - r, a, u) * (1 - ss(b, b + r, u));   // a phase within it
    const fire = (name, at, info) => { if (u >= at && !q.fired[name]) { q.fired[name] = true; this.onQuirk?.(name, info ?? this); } };
    switch (q.kind) {
      case 'nose': {      // a good dig, a look at the result, and a flick
        const dig = win(0.3, D - 0.9), flick = win(D - 0.75, D - 0.4, 0.1);
        addArm(sd, -2.05, -sd * 0.85, -2.3 + Math.sin(t * 17) * 0.07 * dig, env * (1 - flick));
        addArm(sd, -1.2, sd * 0.55, -0.6, env * flick);
        out.headX += 0.14 * env; out.headY += sd * 0.12 * dig; out.headZ += -sd * 0.08 * dig; res.squint = 0.55 * dig;
        break;
      }
      case 'ear': {       // a vigorous scratch behind one ear, head leaning into it, eyes shut in bliss
        const k = win(0.35, D - 0.35);
        addArm(sd, -2.45 + Math.sin(t * 25 + 1) * 0.07 * k, sd * 0.85, -2.25 + Math.sin(t * 25) * 0.22 * k, env);
        out.headZ += sd * 0.22 * env; out.headX += 0.06 * env; res.squint = 0.9 * k;
        if (!c.moving) res.ankle += 0.1 * k;
        break;
      }
      case 'yawn': {      // a big stretch, up on his toes
        for (const s2 of [-1, 1]) addArm(s2, -2.95, s2 * 0.35, -0.2, env);
        out.hunch -= 0.24 * env; out.headX -= 0.38 * env; out.drop -= 0.03 * env; res.ankle += 0.3 * env; res.squint = env;
        fire('yawn', 0.4);
        break;
      }
      case 'look': {      // inspects his claws, then buffs them on his chest
        const buff = win(D * 0.6, D - 0.3);
        addArm(sd, -1.55, -sd * 0.45, -1.8, env * (1 - buff));
        addArm(sd, -0.7 + Math.sin(t * 16) * 0.12 * buff, -sd * 0.5, -1.9, env * buff);
        out.headX += 0.3 * env; out.headY += sd * 0.3 * env * (1 - buff);
        break;
      }
      case 'tap': res.tap = env * Math.max(0, Math.sin(t * 13)) * 0.35; out.headY += Math.sin(t * 1.3) * 0.2 * env; break;   // impatient foot
      case 'drum': for (const s2 of [-1, 1]) addArm(s2, -0.85, -s2 * 0.45, -1.7 + Math.sin(t * 22 + s2 * 1.3) * 0.12, env); break;
      case 'sniff': out.headX -= 0.3 * env; out.headY += Math.sin(t * 11) * 0.06 * env; break;
      case 'grumble': out.headY += Math.sin(t * 8) * 0.3 * env; out.hunch += 0.12 * env; for (const s2 of [-1, 1]) addArm(s2, 0, s2 * 0.25, -0.3, env); break;
      case 'scarf': addArm(1, -2.0, -0.25, -2.0 + Math.sin(t * 9) * 0.1, env); break;
      case 'belly': {     // walking along rubbing his tummy (thinking about pie)
        addArm(sd, -0.3 + Math.sin(t * 7) * 0.12, -sd * 0.55 + Math.cos(t * 7) * 0.1, -1.25, env);
        out.headX += 0.1 * env; res.squint = 0.45 * env;
        break;
      }
      case 'sneeze': {    // ah... ah... (head back, eyes screwing up) ...CHOO! (doubled over, hands to his snout)
        const wind = ss(0.05, 0.85, u) * (1 - ss(0.86, 0.92, u)), choo = win(0.9, 1.2, 0.05), after = ss(1.15, 1.6, u);
        out.headX += -0.42 * wind + 0.6 * choo; out.hunch += -0.16 * wind + 0.42 * choo; res.squint = Math.max(wind, choo);
        for (const s2 of [-1, 1]) addArm(s2, -0.35 * wind - 1.85 * choo, s2 * 0.15 * wind - s2 * 0.34 * choo, -0.4 * wind - 2.2 * choo, env);
        out.headY += Math.sin(t * 24) * 0.22 * after * env;
        fire('sneezeIn', 0.05); fire('sneeze', 0.92);
        break;
      }
      case 'fling': {     // scoops an armful of powder and flings it up over his head (and wears it)
        const scoop = win(0.05, 0.45, 0.12), up = win(0.5, 0.8, 0.1), shake = win(0.95, D - 0.2);
        for (const s2 of [-1, 1]) { addArm(s2, -0.45, s2 * 0.12, -0.25, env * scoop); addArm(s2, -3.0, s2 * 0.5, -0.15, env * up); }
        out.hunch += 0.45 * scoop - 0.22 * up; out.drop += 0.08 * scoop; out.headX -= 0.3 * up;
        out.headY += Math.sin(t * 21) * 0.45 * shake; res.squint = Math.max(up, shake);
        fire('fling', 0.62);
        fire('shake', 1.0);
        break;
      }
      case 'headshake': out.headY += Math.sin(t * 22) * 0.5 * env; out.torsoYaw += Math.sin(t * 22 + 0.5) * 0.12 * env; res.squint = env; fire('shake', 0.25); break;
      case 'lookback': out.headY += sd * 1.25 * env; out.torsoYaw += sd * 0.35 * env; break;   // a glance over his shoulder
      case 'brush': {     // after a tumble: brushing the snow off his chest and arms
        const a = Math.sin(t * 13);
        for (const s2 of [-1, 1]) addArm(s2, -0.9 + a * s2 * 0.25, -s2 * 0.42, -1.65 + Math.cos(t * 13) * 0.2, env);
        out.headX += 0.28 * env; out.hunch += 0.1 * env;
        if (((u * 3.5) | 0) !== q.lastBrush && env > 0.5) { q.lastBrush = (u * 3.5) | 0; this.onQuirk?.('brush', this); }
        break;
      }
      case 'dizzy': {     // after a tumble: head going round, swaying, arms out to steady himself
        const k = env * (1 - ss(0, D, u) * 0.6);
        out.headY += Math.sin(t * 5.5) * 0.35 * k; out.headZ += Math.cos(t * 5.5) * 0.25 * k; out.shiver += Math.sin(t * 5.5 + 1) * 0.09 * k;
        for (const s2 of [-1, 1]) addArm(s2, -0.3, s2 * 0.55, -0.2, k);
        res.squint = 0.5 * k;
        break;
      }
    }
    return res;
  }
  // A hand's world position (side -1 left, 1 right), three.js coordinates.
  handWorld(side, out = new THREE.Vector3()) { return this.arms[side < 0 ? 0 : 1].hand.getWorldPosition(out); }

  // Secondary motion: things hanging off him lag behind his movements and carry on after.
  //   fur: each region's strands are pushed opposite to that region's acceleration (a spring
  //        per region, passed to the shader as one world-space offset);
  //   ears: each ear hangs on a floppy hinge, swung by the head's acceleration and its turning,
  //        and streamed back by the apparent wind.
  secondary(dt, apparent) {
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const p = this.tmp;
    p.set(0, 0.5, 0.2); this.torso.localToWorld(p);
    const aBody = this.trackBody.update(dt, p.x, p.y, p.z);
    p.set(0, 0.45, 0.05); this.head.localToWorld(p);
    const aHead = this.trackHead.update(dt, p.x, p.y, p.z);
    [[aBody, this.uniforms], [aHead, this.headU]].forEach(([a, U], i) => {
      const o = this.furOff[i], v = this.furVel[i], K = 55, C = 2 * Math.sqrt(K) * 0.3, G = 1.4;
      for (const ax of ['x', 'y', 'z']) { v[ax] += (-K * o[ax] - C * v[ax] - a[ax] * G) * dt; o[ax] += v[ax] * dt; }
      if (o.length() > 0.9) o.setLength(0.9);
      U.uInertia.value.copy(o);
    });
    // The head's acceleration and turning, in its own frame.
    const q = this.head.getWorldQuaternion(new THREE.Quaternion());
    const inv = q.clone().invert();
    const aLocal = new THREE.Vector3(aHead.x, aHead.y, aHead.z).applyQuaternion(inv);
    const wind = apparent.clone().applyQuaternion(inv);
    if (this.headQReady) {
      const dq = inv.clone().multiply(this.headQ).invert();         // this frame's rotation, local
      const w = new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar((dq.w < 0 ? -2 : 2) / dt);
      this.headA.lerp(w.clone().sub(this.headW).divideScalar(dt), Math.min(1, dt * 30));
      this.headW.copy(w);
    }
    this.headQ.copy(q); this.headQReady = true;
    const alphaY = clamp(this.headA.y, -600, 600), omegaY = this.headW.y;
    const K = 70, C = 2 * Math.sqrt(K) * 0.22;
    for (const e of this.ears) {
      // b: swung back (+) / forward; e: raised (+) / drooped.
      const fb = aLocal.z * 1.4 - wind.z * 2.2 - e.side * alphaY * 0.8;
      const fe = -aLocal.y * 1.1 + omegaY * omegaY * 0.02 + Math.abs(wind.z) * 0.4;
      e.bv += (-K * e.b - C * e.bv + fb) * dt; e.b = clamp(e.b + e.bv * dt, -0.9, 0.9);
      e.ev += (-K * e.e - C * e.ev + fe) * dt; e.e = clamp(e.e + e.ev * dt, -0.7, 0.8);
      e.pivot.rotation.set(0, e.side * e.b, e.side * e.e);
    }
  }

  // wind: world wind (three.js m/s); vel: his own velocity (three.js m/s); groundY: the snow
  // surface under him (three.js y), which the scarf tails lie on rather than pass through.
  updateWind(dt, wind, vel, gust, groundY = -Infinity) {
    if (!(dt > 0)) return;
    const apparent = this.tmp.copy(wind).sub(vel).clone();
    this.uniforms.uWind.value.copy(apparent);
    this.uniforms.uTime.value += dt;
    this.uniforms.uGust.value = gust;
    this.root.updateMatrixWorld(true);
    this.secondary(dt, apparent);
    const body = this.bodySpheres.map((s) => ({ c: s.o.getWorldPosition(new THREE.Vector3()), r: s.r }));
    this.tails.forEach((tail, i) => tail.update(dt, this.anchors[i].map((o) => o.getWorldPosition(new THREE.Vector3())), apparent, body, groundY));
  }

}
