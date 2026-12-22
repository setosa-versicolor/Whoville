import * as THREE from 'three';

// Building materials, drawn procedurally in the shader so hundreds of buildings cost nothing
// in textures:
//   WALLS  every wall vertex carries a surface id (aSurf) and the shader paints its pattern
//          from the building's own coordinates: painted clapboard, board-and-batten, natural
//          wood planks, logs, brick (any colour, painted or plain), stucco (with the odd chip
//          showing brick), fish-scale shingles, rough stone, half-timbering. The vertex colour
//          is the paint, or the natural tone of the wood, brick or stone.
//   GLASS  windows carry a seed (aWin) and pane coordinates (aWinUV). By day they're glass
//          with muntins and a sky reflection; at night only some are lit, like real homes: each
//          house is home or away, each room's light comes on and goes off over time, and some
//          flicker with a fire. aWin < 0 marks things that always glow (bulbs, signs, lanterns).

// Build switches. bakeDrifts: drifts and street banks are recorded as shapes for the WebGPU
// snow map (real, deformable snow) instead of being built as meshes.
export const BUILD = { bakeDrifts: false };

export const SURF = { plain: 0, clapboard: 1, batten: 2, wood: 3, logs: 4, brick: 5, stucco: 6, shingles: 7, stone: 8, timber: 9, trim: 10, door: 11, shutter: 12, garland: 13, ice: 14 };

const NOISE = /* glsl */ `
float bHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1, 0)), u.x), mix(bHash(i + vec2(0, 1)), bHash(i + vec2(1, 1)), u.x), u.y);
}`;

const WALL_GLSL = /* glsl */ `
${NOISE}
float gH = 0.0;   // surface relief (m) the pattern leaves for the lighting: proud boards, sunken mortar
vec3 bumpNormal(vec3 surfPos, vec3 n, float h, float faceDir) {
  vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
// Brick in running bond: returns colour; c is the brick (or paint) colour.
vec3 brickAt(vec2 q, vec3 c) {
  vec2 b = vec2(0.34, 0.13);
  float row = floor(q.y / b.y);
  vec2 g = vec2(q.x / b.x + 0.5 * mod(row, 2.0), q.y / b.y);
  vec2 f = fract(g), id = floor(g);
  float h = bHash(id);
  float m = 1.0 - smoothstep(0.03, 0.09, min(min(f.x, 1.0 - f.x) * b.x / b.y, min(f.y, 1.0 - f.y)));
  vec3 brick = c * (0.8 + 0.32 * h) * (0.93 + 0.12 * bNoise(q * 9.0));
  brick = mix(brick, brick * vec3(0.72, 0.7, 0.72), step(0.93, h));    // the odd dark, over-fired brick
  gH = (1.0 - m) * 0.014 + h * 0.003;
  return mix(brick, vec3(0.78, 0.75, 0.70), m * 0.9);
}
vec3 wallPattern(float s, vec3 p, vec3 n, vec3 c, float arc) {
  // Wall-plane coordinates: distance round the building where known (lofted walls), else along
  // the wall by its dominant horizontal normal; and up.
  float along = arc >= 0.0 ? arc : (abs(n.x) > abs(n.z) ? p.z * sign(n.x) : -p.x * sign(n.z));
  vec2 q = vec2(along, p.y);
  float grain = bNoise(vec2(q.x * 0.7, q.y * 22.0));
  gH = 0.0;
  if (s < 0.5 || s > 9.5) return c * (0.96 + 0.06 * bNoise(p.xz * 3.0 + p.y));   // plain (and trim, doors, shutters: drawn in detail on WebGPU)
  if (s < 1.5) {                                           // painted clapboard
    float f = fract(q.y / 0.21);
    float lap = mix(0.74, 1.0, smoothstep(0.0, 0.22, f)) * (1.0 - 0.06 * smoothstep(0.85, 1.0, f));
    gH = (1.0 - f) * 0.022 * smoothstep(0.0, 0.05, f);   // each board's lower edge stands proud
    return c * lap * (0.97 + 0.05 * grain);
  }
  if (s < 2.5) {                                           // board and batten
    float f = fract(q.x / 0.42), bat = smoothstep(0.80, 0.84, f) * (1.0 - smoothstep(0.96, 0.99, f));
    float edge = 1.0 - 0.18 * (smoothstep(0.76, 0.8, f) - smoothstep(0.8, 0.84, f));
    gH = smoothstep(0.78, 0.82, f) * (1.0 - smoothstep(0.96, 0.99, f)) * 0.03;
    return c * (0.93 + 0.1 * bat) * edge * (0.97 + 0.05 * grain);
  }
  if (s < 3.5) {                                           // natural wood planks
    float row = floor(q.y / 0.19), f = fract(q.y / 0.19);
    float h = bHash(vec2(row, floor(q.x / 2.3 + bHash(vec2(row, 3.0)))));
    float seam = smoothstep(0.0, 0.07, f) * smoothstep(1.0, 0.93, f);
    gH = seam * 0.01 + h * 0.002;
    float knot = smoothstep(0.08, 0.0, length(vec2(fract(q.x / 1.7 + h) - 0.5, (f - 0.5) * 0.19 / 1.7) * vec2(1.0, 6.0))) * step(0.6, h);
    vec3 w = c * (0.82 + 0.3 * h) * (0.85 + 0.2 * bNoise(vec2(q.x * 1.2, q.y * 40.0)));
    return mix(w * mix(0.6, 1.0, seam), c * 0.45, knot * 0.7);
  }
  if (s < 4.5) {                                           // logs
    float f = fract(q.y / 0.34), round = sin(f * 3.14159);
    gH = pow(round, 0.5) * 0.07;
    float h = bHash(vec2(floor(q.y / 0.34), 1.0));
    return c * (0.55 + 0.5 * pow(round, 0.6)) * (0.88 + 0.2 * h) * (0.9 + 0.12 * grain);
  }
  if (s < 5.5) return brickAt(q, c);                       // brick
  if (s < 6.5) {                                           // stucco, chipped here and there to show brick
    float speck = bNoise(q * 18.0) * 0.06 + bNoise(q * 2.3) * 0.07;
    vec3 st = c * (0.92 + speck);
    gH = bNoise(q * 14.0) * 0.004 + bNoise(q * 3.0) * 0.006;
    float chip = smoothstep(0.86, 0.9, bNoise(q * 0.9 + 4.0)) * smoothstep(0.6, 0.65, bNoise(q * 3.1)) * smoothstep(0.55, 0.75, dot(c, vec3(0.299, 0.587, 0.114)));
    return mix(st, brickAt(q, vec3(0.66, 0.33, 0.25)), chip);
  }
  if (s < 7.5) {                                           // fish-scale shingles
    float row = floor(q.y / 0.24);
    vec2 g = vec2(q.x / 0.3 + 0.5 * mod(row, 2.0), q.y / 0.24);
    vec2 f = fract(g) - vec2(0.5, 0.0);
    float d = length(vec2(f.x * 1.25, f.y));
    float h = bHash(floor(g));
    float edgeS = smoothstep(0.42, 0.5, d) * (1.0 - smoothstep(0.5, 0.6, d));
    gH = f.y * 0.014 * (1.0 - smoothstep(0.45, 0.55, d));
    return c * (0.86 + 0.22 * h) * (1.0 - 0.35 * edgeS) * mix(0.82, 1.0, f.y);
  }
  if (s < 8.5) {                                           // rough coursed stone
    float rowH = 0.42;
    float row = floor(q.y / rowH);
    float len = 0.55 + 0.4 * bHash(vec2(row, 7.0));
    vec2 g = vec2(q.x / len + bHash(vec2(row, 2.0)), q.y / rowH);
    vec2 f = fract(g), id = floor(g);
    float h = bHash(id + row * 3.7);
    float m = 1.0 - smoothstep(0.04, 0.12, min(min(f.x, 1.0 - f.x) * len / rowH, min(f.y, 1.0 - f.y)));
    vec3 st = c * (0.78 + 0.34 * h) * (0.9 + 0.18 * bNoise(q * 5.0));
    gH = (1.0 - m) * (0.03 + 0.012 * bNoise(q * 4.0 + h * 9.0));   // bulging stones, deep joints
    return mix(st, c * 0.5, m);
  }
  // half-timbered: stucco infill between dark oak beams: a sill and head beam each storey,
  // posts every bay, and short knee braces in alternate bays leaning toward each other.
  float speck = bNoise(q * 16.0) * 0.05;
  vec3 infill = c * (0.95 + speck);
  vec3 oak = vec3(0.27, 0.17, 0.11) * (0.85 + 0.25 * grain);
  float storey = fract(q.y / 2.6), bayF = fract(q.x / 1.4), bayI = floor(q.x / 1.4);
  float beam = step(storey, 0.06) + step(0.95, storey);
  float post = step(abs(bayF - 0.5), 0.05);
  float side = mod(bayI, 2.0) < 1.0 ? 1.0 : -1.0;
  float kx = side > 0.0 ? bayF : 1.0 - bayF;                     // 0 at the bay's leaning-in post
  float knee = step(abs(storey - (0.06 + kx * 0.75)), 0.035) * step(kx, 0.46) * step(0.5, bHash(vec2(bayI, floor(q.y / 2.6))));
  float wood = clamp(beam + post + knee, 0.0, 1.0);
  gH = wood * 0.035 + (1.0 - wood) * bNoise(q * 14.0) * 0.004;   // beams stand proud of the plaster
  return mix(infill, oak, wood);
}`;

const GLASS_GLSL = /* glsl */ `
${NOISE}
uniform float uTime;
uniform float uNight;
flat varying float vWin;     // flat: a seed must never be interpolated before it's hashed
varying vec2 vWinUV;
flat varying float vBldg;
varying float vCamDist;
vec3 glassColour(vec3 warm) {
  vec2 uv = vWinUV;
  // Glass: the sky reflected, dark at the bottom, a soft diagonal sheen.
  vec3 sky = uNight > 0.5 ? mix(vec3(0.02, 0.03, 0.07), vec3(0.10, 0.14, 0.26), uv.y) : mix(vec3(0.16, 0.22, 0.32), vec3(0.62, 0.74, 0.88), uv.y);
  float sheen = smoothstep(0.08, 0.0, abs(fract(uv.x * 0.8 + uv.y * 0.55) - 0.35)) * (uNight > 0.5 ? 0.12 : 0.28);
  vec3 glass = sky + sheen;
  // Lit rooms: is anyone home, and is this room's light on just now? Lights come on and go off
  // at their own pace, fading over a couple of seconds.
  float seed = fract(vWin * 7.31 + vBldg * 3.17);
  float shop = step(9.5, vWin);
  float home = shop > 0.5 ? 1.0 : step(0.22, fract(vBldg * 13.7));
  float period = 35.0 + 55.0 * fract(seed * 3.3);
  float tt = (uTime + seed * 211.0) / period, ep = floor(tt);
  float onNow = step(0.42, bHash(vec2(seed, ep))), onPrev = step(0.42, bHash(vec2(seed, ep - 1.0)));
  float on = mix(onPrev, onNow, smoothstep(0.0, 2.0 / period, fract(tt)));
  on = max(on, shop * 0.9) * home;
  // Inside: warm light, brighter toward the top, curtains at the sides, some lit by a fire.
  float fire = step(0.8, fract(seed * 5.7));
  float flick = 1.0 - fire * 0.18 * (0.5 + 0.5 * sin(uTime * 9.0 + seed * 40.0) * sin(uTime * 4.3 + seed * 13.0));
  float curtain = smoothstep(0.24, 0.12, uv.x) + smoothstep(0.76, 0.88, uv.x);
  // Deep amber low in the room, softer gold toward the ceiling.
  vec3 room = warm * mix(vec3(0.95, 0.6, 0.3), vec3(1.0, 0.88, 0.7), clamp(uv.y, 0.0, 1.0)) * flick;
  room = mix(room, warm * vec3(0.8, 0.38, 0.28) * 0.75, clamp(curtain, 0.0, 1.0) * 0.7);
  // Bright enough to bloom from a distance; right in front of the camera, just warm (no glare).
  float boost = mix(1.35, mix(3.4, 2.45, shop), smoothstep(5.0, 16.0, vCamDist));
  vec3 col = mix(glass, room * boost, on * uNight);   // bright enough to bloom softly
  // Muntins: a painted cross of glazing bars.
  float bars = max(step(abs(uv.x - 0.5), 0.028), step(abs(uv.y - 0.52), 0.022));
  col = mix(col, vec3(0.93, 0.9, 0.84) * (uNight > 0.5 ? 0.18 + 0.5 * on : 1.0), bars * step(0.0, vWin));
  return col;
}`;

// The live uniforms of the current building materials (the WebGPU path's node versions read them).
export const BUILDING_U = { nightLift: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 }, relief: true };
export function makeBuildingMaterials({ relief = true } = {}) {
  const nightLift = BUILDING_U.nightLift;
  BUILDING_U.relief = relief;
  const body = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  body.onBeforeCompile = (sh) => {
    sh.uniforms.uNightLift = nightLift;
    sh.vertexShader = 'attribute float aSurf;\nattribute float aBand;\nattribute float aAlong;\nflat varying float vSurf;\nvarying float vBand;\nvarying float vAlong;\nvarying vec3 vObjPos;\nvarying vec3 vObjN;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSurf = aSurf; vBand = aBand; vAlong = aAlong; vObjPos = position; vObjN = normal;');
    sh.fragmentShader = 'uniform float uNightLift;\nflat varying float vSurf;\nvarying float vBand;\nvarying float vAlong;\nvarying vec3 vObjPos;\nvarying vec3 vObjN;\n' + WALL_GLSL + '\n' + sh.fragmentShader
      // The stone band at a wall's foot switches cleanly (its own flag), and patterns run
      // along the distance round the building, so no seam lands on a corner.
      .replace('#include <color_fragment>', `#include <color_fragment>
  {
    bool band = vBand > 0.5;
    vec3 base = band ? vec3(0.55, 0.55, 0.58) : diffuseColor.rgb;
    diffuseColor.rgb = wallPattern(band ? 8.0 : floor(vSurf + 0.5), vObjPos, normalize(vObjN), base, vAlong);
  }`)
      // The pattern's relief bends the lighting (desktop; fades out with distance against shimmer).
      .replace('#include <normal_fragment_maps>', relief ? `#include <normal_fragment_maps>
  {
    float rf = 1.0 - smoothstep(14.0, 38.0, length(vViewPosition));
    if (rf > 0.01) normal = bumpNormal(-vViewPosition, normal, gH * 2.2 * rf, faceDirection);
  }` : '#include <normal_fragment_maps>')
      // At night, lift each building by its own colour (a red house stays red).
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uNightLift;');
  };
  body.customProgramCacheKey = () => 'building-body-' + relief;
  body.userData.building = 'body';

  const glassU = { uTime: BUILDING_U.uTime, uNight: BUILDING_U.uNight };
  const glass = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  glass.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, glassU);
    sh.vertexShader = 'attribute float aWin;\nattribute vec2 aWinUV;\nflat varying float vWin;\nvarying vec2 vWinUV;\nflat varying float vBldg;\nvarying float vCamDist;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vCamDist = -mvPosition.z;').replace('#include <begin_vertex>', `#include <begin_vertex>
  vWin = aWin; vWinUV = aWinUV;
  #ifdef USE_INSTANCING
    vec3 bo = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;   // one seed per building
    vBldg = fract(sin(dot(bo.xz, vec2(12.9898, 78.233))) * 43758.5453);
  #else
    vBldg = 0.5;   // merged one-off buildings (marquees, landmarks): always someone home
  #endif`);
    sh.fragmentShader = GLASS_GLSL + '\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  if (vWin >= 0.0) diffuseColor.rgb = glassColour(diffuseColor.rgb);
  else diffuseColor.rgb *= 1.0 + 2.6 * uNight * smoothstep(5.0, 16.0, vCamDist);   // bulbs, lanterns and signs shine at night`);
  };
  glass.customProgramCacheKey = () => 'building-glass';
  glass.userData.building = 'glass';

  return {
    body, glass,
    setNight(on) { nightLift.value = on ? 0.13 : 0; glassU.uNight.value = on ? 1 : 0; },
    setTime(t) { glassU.uTime.value = t; },
  };
}

// Every geometry in a building's body list needs aSurf, and every one in its glow list needs aWin
// and aWinUV, so they can be merged; fill in defaults for parts that don't have them.
export function prepParts(parts) {
  const fill = (g, name, size, v) => {
    if (g.attributes[name]) return;
    const n = g.attributes.position.count, a = new Float32Array(n * size).fill(v);
    g.setAttribute(name, new THREE.BufferAttribute(a, size));
  };
  for (const g of parts.body) { fill(g, 'aSurf', 1, 0); fill(g, 'aBand', 1, 0); fill(g, 'aAlong', 1, -1); }
  for (const g of parts.glow) { fill(g, 'aWin', 1, -1); fill(g, 'aWinUV', 2, 0); }
  return parts;
}

// WebGPU draws a mesh from at most 8 vertex buffers (maxVertexBuffers), and three.js gives each
// separate attribute a buffer of its own. A wall carries eight per-vertex attributes, and a lot
// building's instances add a matrix and a tint, which is more than the limit: the pipeline fails
// and the walls vanish. So the WebGPU path packs the per-vertex ones into a single interleaved
// buffer (same attribute names, so the shaders don't change).
export const WALL_ATTRS = ['position', 'normal', 'color', 'aSurf', 'aBand', 'aAlong'];
export function interleaveAttributes(g, names = WALL_ATTRS) {
  if (g.userData.interleaved) return g;
  const list = names.map((n) => [n, g.attributes[n]]).filter(([, a]) => a && !a.isInterleavedBufferAttribute && !a.isInstancedBufferAttribute);
  if (list.length < 2) return g;
  const count = list[0][1].count, stride = list.reduce((s, [, a]) => s + a.itemSize, 0);
  const data = new Float32Array(count * stride);
  let off = 0;
  for (const [, a] of list) {
    for (let i = 0; i < count; i++) for (let k = 0; k < a.itemSize; k++) data[i * stride + off + k] = a.getComponent(i, k);
    off += a.itemSize;
  }
  const ib = new THREE.InterleavedBuffer(data, stride);
  off = 0;
  for (const [n, a] of list) { g.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, a.itemSize, off)); off += a.itemSize; }
  g.userData.interleaved = true;
  return g;
}

// Let a geometry swing (a hanging sign), about a horizontal line along x (out from the wall)
// through height y0 and position z0 along the wall, as building geometry is laid out. The
// hinge rides in aAlong, unused on flat parts (-1 there; lofted walls carry their distance
// round, >= 0): aAlong = -(10 + code), code packing y0 and z0 to the centimetre, exactly
// representable. Walls read no extra data at all. (Earlier, per-vertex hinge attributes on
// every wall vertex came back wrong on some phones and flung the walls away.)
export const SWING_AMP = 0.27;
export function setSwing(g, pivot) {
  const y0 = Math.round(Math.max(0, Math.min(40.95, pivot[1])) * 100), z0 = Math.round(Math.max(-20.47, Math.min(20.47, pivot[2])) * 100) + 2048;
  const code = y0 * 4096 + z0, n = g.attributes.position.count;
  g.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array(n).fill(-(10 + code)), 1));
  return g;
}
// Geometry moved into place by a matrix (one-off buildings, laid out in the world): its signs'
// hinges no longer line up with x, so they hang still.
export function moveSwing(g) {
  const A = g.attributes.aAlong; if (!A) return g;
  for (let i = 0; i < A.count; i++) if (A.getX(i) < -5) A.setX(i, -1);
  return g;
}
// Tag a geometry's vertices with one wall surface, or with a window seed and pane coordinates.
export function setSurf(g, s) { g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(s), 1)); return g; }
