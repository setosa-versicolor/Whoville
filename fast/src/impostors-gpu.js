// Impostors for the WebGPU renderer (see impostors.js for the idea). Same atlas layout and the
// same card behaviour, built from portable pieces:
//   - two atlases: colour (with coverage in alpha) and a mask (0.25 = snow, 0.5 = building, 1 = lit window),
//     photographed with ordinary renders (the WebGL path packs the mask into alpha with a
//     colour-mask trick that WebGPU doesn't have);
//   - the card is a node material: it turns to face the camera, picks the snapshot nearest the
//     viewing angle, and keeps the windows glowing at night.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, positionLocal, uv, vec2, vec3, float, uniform, texture, varying, atan, floor, mod, normalize, clamp, smoothstep, min, max, mix, abs, screenCoordinate } from 'three/tsl';

// The 4x4 ordered dither the WebGL path uses (bayer4 in impostors.js), built from two 2x2 steps.
const m2 = (v) => abs(v.x.sub(v.y)).mul(2).add(v.y);
export function bayer4() {
  const p = floor(screenCoordinate.xy);
  return m2(mod(p, 2)).mul(4).add(m2(floor(mod(p, 4).div(2)))).add(0.5).div(16);
}
// A cross-fade between a building and its card, pixel by pixel: the building keeps the pixels
// where its fade is above the dither, the card keeps the rest. (For material.maskNode: true = keep.)
export function fadeMask(card) {
  const f = varying(attribute('aFade', 'float')), b = bayer4();
  return card ? f.lessThanEqual(0.001).or(f.lessThanEqual(b)) : f.greaterThanEqual(0.999).or(f.greaterThan(b));
}

export async function buildAtlasGPU(renderer, protos, materials, { lite = false } = {}) {
  const size = lite ? 2048 : 4096;
  const VIEWS = lite ? 6 : 8;
  const TW = lite ? 64 : 96, TH = lite ? 96 : 144;
  const cols = Math.floor(size / TW), rows = Math.floor(size / TH);
  const keys = [...protos.keys()];
  if (keys.length * VIEWS > cols * rows) throw new Error('impostor atlas too small');
  // (The atlases are only copied into, never drawn into: no depth buffer, which at 4096² would be
  // 64 MB each.)
  const mk = (type) => { const rt = new THREE.RenderTarget(size, size, { type, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); rt.texture.generateMipmaps = true; return rt; };
  const rtC = mk(THREE.HalfFloatType), rtM = mk(THREE.UnsignedByteType);
  // Each view is shot into a tile-sized target, then copied into its place in the atlas.
  const tile = (type) => new THREE.RenderTarget(TW, TH, { type, depthBuffer: true });
  const tC = tile(THREE.HalfFloatType), tM = tile(THREE.UnsignedByteType);

  const studio = new THREE.Scene();
  studio.add(new THREE.HemisphereLight('#d8ecff', '#f2ecff', 1.4));
  const key = new THREE.DirectionalLight('#fff1dc', 2.2); key.position.set(30, 40, 10); studio.add(key);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const grey = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0.5, 0.5, 0.5) });
  const white = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(1, 1, 1) });
  const quarter = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0.25, 0.25, 0.25) });   // (snow, in the mask)
  const prev = { rt: renderer.getRenderTarget(), auto: renderer.autoClear, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), tone: renderer.toneMapping };
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  for (const rt of [rtC, rtM]) { renderer.setRenderTarget(rt); renderer.clear(); }

  // The same three meshes for every building, given its geometry in turn: with new meshes each time,
  // the renderer threw away its shaders after each building and built them again for the next.
  const body = new THREE.Mesh(new THREE.BufferGeometry(), materials.body), glow = new THREE.Mesh(body.geometry, materials.glow), snow = new THREE.Mesh(body.geometry, materials.snow);
  const group = new THREE.Group(); group.add(body, glow, snow); studio.add(group);
  let old = [];
  const info = new Map();
  for (const [pi, k] of keys.entries()) {
    const { geo } = protos.get(k);
    // (The finished buildings' own data, in geometries of our own: the instances' fades aren't wanted here.)
    for (const [m, g] of [[body, geo.body], [glow, geo.glow], [snow, geo.snow]]) {
      m.geometry = new THREE.BufferGeometry(); m.geometry.setIndex(g.index);
      for (const [n, a] of Object.entries(g.attributes)) if (!a.isInstancedBufferAttribute) m.geometry.setAttribute(n, a);
    }
    const box = new THREE.Box3().setFromObject(group);
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    let rxz = 0;
    for (const m of [body, snow]) { const p = m.geometry.attributes.position, ix = m.geometry.index.array; for (let i = 0; i < ix.length; i += 3) rxz = Math.max(rxz, Math.hypot(p.getX(ix[i]) - cx, p.getZ(ix[i]) - cz)); }
    const bottom = -0.4, H = box.max.y - bottom;
    const s = Math.max((2 * rxz * 1.08) / TW, (H * 1.06) / TH), fw = TW * s, fh = TH * s;
    Object.assign(cam, { left: -fw / 2, right: fw / 2, bottom: -fh / 2, top: fh / 2 }); cam.updateProjectionMatrix();
    const midY = bottom + fh / 2;
    for (let v = 0; v < VIEWS; v++) {
      const th = (v / VIEWS) * Math.PI * 2, R = 120;
      cam.position.set(cx + Math.cos(th) * R, midY + R * Math.tan(0.12), cz + Math.sin(th) * R);
      cam.lookAt(cx, midY, cz); cam.updateMatrixWorld();
      const t = pi * VIEWS + v, col = t % cols, row = Math.floor(t / cols);
      for (const [t2, rt, mask] of [[tC, rtC, false], [tM, rtM, true]]) {
        if (mask) { body.material = grey; snow.material = quarter; glow.material = white; }
        renderer.setRenderTarget(t2);
        renderer.clear();
        renderer.render(studio, cam);
        renderer.copyTextureToTexture(t2.texture, rt.texture, null, new THREE.Vector2(col * TW, row * TH));
        if (mask) { body.material = materials.body; snow.material = materials.snow; glow.material = materials.glow; }
      }
    }
    info.set(k, { tile: pi * VIEWS, width: fw, height: fh, bottom, cx, cz });
    for (const g of old) g.dispose();
    old = [body.geometry, glow.geometry, snow.geometry];
    if (pi % 8 === 7) await new Promise((r) => setTimeout(r, 0));   // let the page breathe
  }
  // Dispose the meshes too, not just their geometry: the renderer keeps a record for each mesh it has drawn,
  // hooked onto the (long-lived) materials, and only lets it go when the mesh says so; otherwise the
  // last vertex arrays stay in memory for good.
  for (const m of [body, glow, snow]) m.dispatchEvent({ type: 'dispose' });
  for (const g of old) g.dispose();
  tC.dispose(); tM.dispose();
  renderer.setRenderTarget(prev.rt);
  renderer.setViewport(0, 0, renderer.domElement.width / renderer.getPixelRatio(), renderer.domElement.height / renderer.getPixelRatio());
  renderer.setClearColor(prev.color, prev.alpha);
  renderer.autoClear = prev.auto;
  renderer.toneMapping = prev.tone;
  return { rt: rtC, maskRT: rtM, texture: rtC.texture, mask: rtM.texture, info, views: VIEWS, cols, rows, TW, TH, size };
}

// One draw call for every distant building (same attributes as impostorMesh in impostors.js).
export function impostorMeshGPU(atlas, capacity) {
  const plane = new THREE.PlaneGeometry(1, 1); plane.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = plane.index;
  geo.setAttribute('position', plane.attributes.position);
  geo.setAttribute('uv', plane.attributes.uv);
  const attr = (n) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPos', attr(3)); geo.setAttribute('aInfo', attr(4)); geo.setAttribute('aTile', attr(1)); geo.setAttribute('aTint', attr(3)); geo.setAttribute('aFade', attr(1));
  geo.instanceCount = 0;

  const U = {
    uLight: uniform(new THREE.Color(1, 1, 1)), uLift: uniform(0), uSnow: uniform(new THREE.Color(1, 1, 1)), uNight: uniform(0), uHaze: uniform(0.05), uHazeColor: uniform(new THREE.Color('#cfe0f0')), uGlow: uniform(1.6),
  };
  const aPos = attribute('aPos', 'vec3'), aInfo = attribute('aInfo', 'vec4'), aTile = attribute('aTile', 'float'), aTint = attribute('aTint', 'vec3');
  const toCam = cameraPosition.sub(aPos);
  const right = normalize(vec3(toCam.z.negate(), 0, toCam.x));
  const world = aPos.add(right.mul(positionLocal.x.mul(aInfo.y))).add(vec3(0, aInfo.w.add(positionLocal.y.mul(aInfo.z)), 0));
  // Which snapshot: the camera's angle around the building, relative to its front.
  const views = float(atlas.views), step = float(Math.PI * 2 / atlas.views);
  const az = atan(toCam.z, toCam.x).add(aInfo.x);
  const view = mod(floor(az.div(step).add(0.5)).add(views.mul(4)), views);
  const idx = aTile.add(view);
  const col = mod(idx, float(atlas.cols)), row = floor(idx.div(float(atlas.cols)));
  // WebGPU textures run top-down: flip within the tile (rows are already counted from the top).
  const tuv = clamp(vec2(float(1).sub(uv().x), float(1).sub(uv().y)), 0.005, 0.995);
  const vUv = varying(vec2(col, row).add(tuv).mul(vec2(atlas.TW / atlas.size, atlas.TH / atlas.size)));
  const vTint = varying(aTint);

  const c = texture(atlas.texture, vUv).bias(0.6);       // a little blurred, like distance
  const m = texture(atlas.mask, vUv).r;
  const lit = smoothstep(0.68, 0.9, m);
  // Snow is marked in the mask (0.25, against 0.5 for the building): it isn't tinted, and it has its
  // own light, so at night it takes the moonlit blue the real roofs have rather than the walls'
  // grey (which left it near white). Its colour is clamped to range first: the snapshots are lit
  // brightly, and a float atlas keeps snow above white.
  const snowy = smoothstep(0.3, 0.42, m).oneMinus().mul(smoothstep(0.02, 0.12, m));
  const cc = mix(c.rgb, min(c.rgb, vec3(1)), U.uNight);
  const whiteness = smoothstep(0.75, 0.95, min(cc.r, min(cc.g, cc.b)));
  const base = cc.mul(mix(vTint, vec3(1), max(whiteness, snowy)));
  const light = mix(vec3(U.uLight).add(U.uLift), vec3(U.uSnow), snowy);
  let colr = mix(base.mul(light), c.rgb.mul(U.uGlow), lit);
  colr = mix(colr, U.uHazeColor, U.uHaze);

  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: false });
  mat.positionNode = world;
  mat.colorNode = colr;
  mat.opacityNode = c.a;
  mat.alphaTest = 0.28;
  mat.maskNode = fadeMask(true);   // (dissolves as the 3D building dissolves in)
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.userData.U = U;
  return mesh;
}
