import * as THREE from 'three';
import { patchSnowFragment } from './look.js';

// A dense blanket of deformable snow that follows Chuck.
// The ground is split into tiles (8 m, ~12 cm between vertices). Tiles stay fixed in the
// world and are recycled as he moves, so vertices never "swim". Each vertex knows the
// surface under it and how deep the snow is there; the vertex shader then presses
// footprints in (and pushes rims up) from the trail map.
export class SnowLayer {
  constructor(L, trail, { tile = 8, segs = 64, span = 7 } = {}) {
    Object.assign(this, { L, trail, tile, segs, span });
    this.group = new THREE.Group();
    this.uniforms = {
      uTrail: { value: trail.texture },
      uTrailSize: { value: trail.size },
      uTrailRes: { value: trail.res },
      uCenter: { value: new THREE.Vector2() },
      uFadeR: { value: (span / 2) * tile - 2 },
    };
    this.material = this.makeMaterial();
    this.tiles = [];
    for (let i = 0; i < span * span; i++) {
      const geo = new THREE.PlaneGeometry(tile, tile, segs, segs);
      geo.rotateX(-Math.PI / 2);
      geo.setAttribute('aDepth', new THREE.BufferAttribute(new Float32Array((segs + 1) ** 2), 1));
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.userData.noWeld = true;   // (refilled vertex by vertex as Chuck moves: see weld.js)
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
      this.tiles.push({ mesh, key: null, i: 0, j: 0 });
    }
    this.first = true;
  }

  makeMaterial() {
    const mat = new THREE.MeshStandardMaterial({ color: '#f7faff', roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const U = this.uniforms;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = /* glsl */ `
attribute float aDepth;
uniform sampler2D uTrail; uniform float uTrailSize, uTrailRes, uFadeR; uniform vec2 uCenter;
varying float vPress; varying float vRim; varying float vDepth; varying vec3 vSnowWorld; varying vec3 vSnowBase;
float snowH(vec2 xz, float depth, float fade) {
  vec4 t = textureLod(uTrail, xz / uTrailSize, 0.0);
  return fade * (depth * (1.0 - 0.85 * clamp(t.r, 0.0, 1.0)) + 0.22 * clamp(t.g, 0.0, 1.5));
}
` + sh.vertexShader
        .replace('#include <beginnormal_vertex>', /* glsl */ `
  float fade = 1.0 - smoothstep(uFadeR * 0.7, uFadeR, length(position.xz - uCenter));
  float e = uTrailSize / uTrailRes * 1.5;
  float hL = snowH(position.xz - vec2(e, 0.0), aDepth, fade);
  float hR = snowH(position.xz + vec2(e, 0.0), aDepth, fade);
  float hD = snowH(position.xz - vec2(0.0, e), aDepth, fade);
  float hU = snowH(position.xz + vec2(0.0, e), aDepth, fade);
  vec3 objectNormal = normalize(vec3(hL - hR, 2.0 * e, hD - hU));`)
        .replace('#include <begin_vertex>', /* glsl */ `
  vec3 transformed = vec3(position);
  transformed.y += snowH(position.xz, aDepth, fade);
  vec4 trS = textureLod(uTrail, position.xz / uTrailSize, 0.0);
  vPress = trS.r * fade; vRim = trS.g * fade;
  vDepth = aDepth;`)
        .replace('#include <project_vertex>', '#include <project_vertex>\n  vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vSnowBase = (modelMatrix * vec4(position.x, position.y + fade * aDepth, position.z, 1.0)).xyz;');
      sh.fragmentShader = 'varying float vPress; varying float vRim; varying float vDepth; varying vec3 vSnowBase;\n' + sh.fragmentShader
        .replace('#include <clipping_planes_fragment>', /* glsl */ `#include <clipping_planes_fragment>
  // Where the blanket would stretch down a wall, there is no snow. (Judged on the snow before
  // anything pressed into it, so the sides of deep prints stay solid instead of opening up.)
  vec3 fN = normalize(cross(dFdx(vSnowBase), dFdy(vSnowBase)));
  if (abs(fN.y) < 0.4) discard;`)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
  float packedSnow = 1.0 - smoothstep(0.22, 0.32, vDepth);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.88, 0.88, 0.93), packedSnow);
  // Pressed snow is denser and bluer.
  float pr = clamp(vPress, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.72, 0.9), pr * 0.7);
  diffuseColor.rgb *= 1.0 - 0.18 * pr;                      // compacted snow scatters less light
  diffuseColor.rgb *= 1.0 + 0.06 * clamp(vRim, 0.0, 1.0);   // fresh rims catch the light`)
      // Shared snow look: relief (flattened where pressed), blue shadows, contact darkening, sparkle.
      patchSnowFragment(sh, { sparkle: '1.0 - clamp(vPress, 0.0, 1.0)', relief: '1.0 - clamp(vPress, 0.0, 1.0)', trample: 'smoothstep(0.3, 0.22, vDepth)' });
    };
    return mat;
  }

  // Fill a tile's vertices from the layout: surface height and snow depth.
  build(t) {
    const { L, tile, segs } = this;
    const pos = t.mesh.geometry.attributes.position, dep = t.mesh.geometry.attributes.aDepth;
    const x0 = t.i * tile, z0 = t.j * tile, step = tile / segs;
    let k = 0;
    for (let row = 0; row <= segs; row++) {
      for (let col = 0; col <= segs; col++, k++) {
        const x = x0 + col * step, z = z0 + row * step;     // three.js coords
        const wy = -z;                                        // world north
        let base = L.groundSurface(x, wy), d = L.snowDepthAt(x, wy);
        if (d === 0) base = -3;                               // under the river: hide
        // Stair towers and flying stair decks: the snow lies on the ground beneath them.
        const ground = L.terrainHeight(x, wy);
        if (base > ground + 0.3 && !L.onBridge(x, wy) && !L.onBalcony(x, wy)) base = ground;
        // Walls and steep banks hold no blanket of snow: tuck it out of sight inside the hill.
        if (L.slopeAt(x, wy) > 0.9) { base -= 1.5; d = 0; }
        pos.setXYZ(k, x, base, z);
        dep.setX(k, d);
      }
    }
    pos.needsUpdate = true; dep.needsUpdate = true;
    t.mesh.geometry.computeBoundingSphere();
    t.mesh.geometry.boundingSphere.radius += 1;
    t.mesh.visible = true;
  }

  update(px, pz) {
    const { tile, span } = this;
    this.uniforms.uCenter.value.set(px, pz);
    const ci = Math.floor(px / tile), cj = Math.floor(pz / tile), h = Math.floor(span / 2);
    const want = new Map();
    for (let di = -h; di <= h; di++) for (let dj = -h; dj <= h; dj++) want.set(`${ci + di},${cj + dj}`, [ci + di, cj + dj]);
    const free = this.tiles.filter((t) => !want.has(t.key));
    for (const t of this.tiles) want.delete(t.key);
    const todo = [...want.values()].sort((a, b) => Math.hypot(a[0] - ci, a[1] - cj) - Math.hypot(b[0] - ci, b[1] - cj));
    // Rebuild a few tiles per frame (all of them the first time) to avoid hitches.
    const budget = this.first ? Infinity : 6;
    for (const [i, j] of todo.slice(0, budget)) {
      const t = free.shift();
      t.key = `${i},${j}`; t.i = i; t.j = j;
      this.build(t);
    }
    this.first = false;
  }
}
