// Wobble Hollow: a pocket dug back into the bank off Wobble Way, roofed by a great brow of rock
// jutting from the cliff. The houses tucked under it have their own little courtyard; the
// roof is solid (walk out onto it from the bank above), hung with icicles and lanterns.
// Built after the houses, so it can clear the tallest of them.
import * as THREE from 'three';
import { lairTextures, texMat } from './lairmats.js';
import { applySnowLook } from './snow/look.js';
import { V, rng } from './util3d.js';

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x, y) => {   // smooth value noise in [-1, 1]
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * 2 - 1;
};
const fbm = (x, y) => noise(x, y) * 0.6 + noise(x * 2.1 + 5, y * 2.1 - 3) * 0.3 + noise(x * 4.3 - 7, y * 4.3 + 1) * 0.1;

export function buildGrotto(L) {
  const G = L.grotto; if (!G) return null;
  const group = new THREE.Group(); group.name = 'grotto';
  const hmax = Math.max(9, ...G.lots.map((l) => l.height ?? 0));
  const zc0 = G.z + hmax + 1.6;                         // the underside, clear of every roof
  const xb = G.x1 + 8, ya = G.y0 - 1, yb = G.y1 + 1, my = (ya + yb) / 2, hy = (yb - ya) / 2, DMAX = 9.5;
  // The lip in plan: deepest in the middle, wobbling, shallower toward the ends. In elevation, an
  // arch: the ceiling runs level over the houses and curves down at both ends into rock legs.
  const tt = (y) => Math.abs((y - my) / hy);
  const fade = (y) => Math.pow(Math.max(0, 1 - tt(y) ** 3), 0.6);
  const lipX = (y) => G.x1 + 0.9 - DMAX * (0.5 + 0.5 * fade(y)) - fade(y) * (0.9 * Math.sin(y * 0.9) + 0.5 * Math.sin(y * 2.3 + 1));
  const topZ = (y) => Math.max(L.terrainHeight(G.x1 + 3, y), zc0 + 3) + 0.25;
  const archF = (y) => { const a = (tt(y) - 0.68) / 0.3; return a <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - a * a)); };
  const ceil = (x, y) => {
    const flat = zc0 + 0.45 * fbm(x * 0.35, y * 0.35) + 0.6 * Math.max(0, (x - lipX(y)) / DMAX), floor = G.z - 0.6;   // (vaults up a touch inside)
    return Math.min(floor + (flat - floor) * archF(y), L.terrainHeight(x, y) - 0.8 + (x > G.x1 + 0.3 ? 0 : 99));       // (and grown into the bank behind)
  };

  // The rock: a box bent to that shape, roughened everywhere but its top and back.
  const NU = 18, NV = 56, NW = 18;
  const geo = new THREE.BoxGeometry(1, 1, 1, NU, NW, NV);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5, w = pos.getY(i) + 0.5, v = 0.5 - pos.getZ(i);
    const y = ya + v * (yb - ya), xl = lipX(y);
    let x = xl + u * (xb - xl);
    const zt = topZ(y), zb = ceil(x, y);
    let z = zb + w * (zt - zb);
    if (u < 0.01) x -= Math.sin(Math.PI * Math.min(1, w * 1.15)) * 1.3 + 0.7 * fbm(y * 0.5, z * 0.4);             // a rounded, knobbly nose
    if (w < 0.01 && u > 0.02 && z > G.z + 1) z += 0.35 * fbm(x * 0.8 + 3, y * 0.8);                              // lumpy underside
    if (v < 0.01 || v > 0.99) x += 0.8 * fbm(z * 0.3, x * 0.3);                                                    // (rough legs)
    pos.setXYZ(i, ...V(x, y, z).toArray());
  }
  geo.computeVertexNormals();
  // Texture coordinates projected per face (top and underside from above, the rest from the side),
  // world-scaled, so the steep bits don't streak. (Shading keeps the smooth normals.)
  const flat = geo.toNonIndexed(), fp = flat.attributes.position, fuv = flat.attributes.uv;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < fp.count; i += 3) {
    a.fromBufferAttribute(fp, i); b.fromBufferAttribute(fp, i + 1); c.fromBufferAttribute(fp, i + 2);
    const fn = b.clone().sub(a).cross(c.clone().sub(a)), ax = Math.abs(fn.x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
    for (let k = 0; k < 3; k++) { const X = fp.getX(i + k), Y = fp.getY(i + k), Z = fp.getZ(i + k);
      if (ay >= ax && ay >= az) fuv.setXY(i + k, X / 7, Z / 7); else if (ax >= az) fuv.setXY(i + k, Z / 7, Y / 7); else fuv.setXY(i + k, X / 7, Y / 7); }
  }
  const tex = lairTextures();
  const rock = texMat(tex.rock, { repeat: [1, 1], normal: 1.2, color: '#eceef4', emissive: '#8a8580', emissiveIntensity: 0.45 });
  rock.emissiveMap = rock.map;
  rock.map.wrapS = rock.map.wrapT = rock.normalMap.wrapS = rock.normalMap.wrapT = THREE.RepeatWrapping;
  const snow = applySnowLook(new THREE.MeshStandardMaterial({ color: '#f4f8ff', roughness: 0.95 }), { wall: true });
  // (Box groups: +x back, -x lip, +y top, -y underside, ±z ends.)
  const body = new THREE.Mesh(flat, [rock, rock, snow, rock, rock, rock]);
  body.castShadow = body.receiveShadow = true; group.add(body);

  // A snow cornice curling over the lip.
  const corn = [];
  for (let y = ya + 1; y <= yb - 1; y += 0.5) {
    corn.push(V(lipX(y) - 0.75, y, topZ(y) - 0.05));
  }
  if (corn.length > 3) {
    const curve = new THREE.CatmullRomCurve3(corn);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, corn.length * 2, 0.55, 8, false), snow);
    tube.castShadow = true; group.add(tube);
  }

  // Icicles along the lip's underside.
  const r = rng('grotto-ice'), ice = [];
  for (let y = ya + 1; y <= yb - 1; y += 0.45) {
    if (archF(y) < 0.97) continue;
    const x = lipX(y) - 0.4 + r() * 0.8, len = 0.35 + r() * r() * 2.2;
    ice.push([x, y, ceil(x, y) + 0.15, len, 0.06 + r() * 0.1]);
  }
  const icicles = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 6).rotateX(Math.PI).translate(0, -0.5, 0),
    new THREE.MeshStandardMaterial({ color: '#e4f4ff', roughness: 0.15, metalness: 0, emissive: '#8fb8e8', emissiveIntensity: 0.18, transparent: true, opacity: 0.88 }), ice.length);
  const m4 = new THREE.Matrix4();
  ice.forEach(([x, y, z, len, rad], i) => icicles.setMatrixAt(i, m4.compose(V(x, y, z), new THREE.Quaternion(), new THREE.Vector3(rad, len, rad))));
  group.add(icicles);

  // Lanterns on chains from the ceiling, over the courtyard.
  const lampMat = new THREE.MeshStandardMaterial({ color: '#ffd27a', emissive: '#ffb347', emissiveIntensity: 3 });
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2b2620', roughness: 0.6, metalness: 0.4 });
  for (const [x, y] of [[G.x1 - 4.5, my], [G.x1 - 8.5, my], [G.x0 + 3.2, my - 5], [G.x0 + 3.2, my + 5]]) {
    if (x < lipX(y) + 0.6) continue;
    const zTop = ceil(x, y), zL = zTop - 4;
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, zTop - zL), ironMat);
    chain.position.copy(V(x, y, (zTop + zL) / 2 + 0.2)); group.add(chain);
    const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.75, 6), lampMat); cage.position.copy(V(x, y, zL)); group.add(cage);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.35, 6), ironMat); cap.position.copy(V(x, y, zL + 0.55)); group.add(cap);
  }

  // Solid, so he can walk out onto it from the bank above (and nothing sees the floor beneath as its top).
  for (let y = ya + 0.5; y < yb; y += 1) {
    const xl = lipX(y) - 1.5;
    let low = 1e9; for (let k = 0; k <= 8; k++) low = Math.min(low, ceil(xl + (xb - xl) * k / 8, y));
    L.addSolid({ x: (xl + xb) / 2, y, facing: 0, hu: (xb - xl) / 2, hv: 0.5, top: topZ(y), low: low - 0.3, kind: 'rock', overhead: true });
  }
  return group;
}
