// Chuck, realistic: the whole look at once (the game on desktops, and the design studio).
//   chuckhead.js   his head sculpted: shape, skin, glassy eyes, brows, cupped ears, face fur
//   chuckhands.js  his hands and feet sculpted, with claws and pads
//   chuckscarf.js  his scarf knitted, with thick tails
//   chuckreal.js   hair-card fur and the olive grade (and the studio's lighting)
// Wherever the WebGPU renderer runs (phones too, in a lighter tier); where the browser has no
// WebGPU and the renderer falls back to WebGL 2, or with the old WebGL renderer, he keeps the
// game's simpler model.
import { prepRealFur, realFurMaterial, realSkinMaterial } from './chuckreal.js';
import { sculptHead } from './chuckhead.js';
import { sculptHandsFeet } from './chuckhands.js';
import { knitScarf } from './chuckscarf.js';
import { skinSnowNodeMaterial } from './gpumats.js';

// His coat's density for this look (the rig is built with it: new CharacterRig({ fur: realFur(lite) })):
// phones get half as many strands.
export const realFur = (lite) => (lite ? 0.9 : 1.8);

// Make the rig realistic, swapping its materials for WebGPU node materials. Call before the
// scene's own material conversion (which then leaves him be). lamps: the lamp uniforms for the
// fur's night backlight (as furNodeMaterial takes). furShadows: whether the fur casts shadows
// too (the studio's soft shadows; the game leaves them to the body, as before).
// lite: the phones' tier (fewer strands, coarser sculpted meshes).
export function realizeChuck(rig, { lite = false, furScale = realFur(lite), lamps = null, head = true, hands = true, scarf = true, furShadows = false } = {}) {
  if (head) sculptHead(rig, { furScale, coarse: lite });
  if (hands) sculptHandsFeet(rig, { furScale, coarse: lite });
  if (scarf) {
    const knit = knitScarf(rig), wind = rig.updateWind.bind(rig);
    rig.updateWind = (...a) => { wind(...a); knit.update(); };   // (thick tails follow the cloth)
  }
  const conv = new Map();
  rig.root.traverse((o) => {
    const m = o.material; if (!m || m.isNodeMaterial) return;
    if (m.userData?.fur) {
      const color = o.userData.furColor, key = color ? m.uuid + color.join() : m;
      prepRealFur(o, { len: color ? 1.3 : 1.55 });
      if (!conv.has(key)) conv.set(key, realFurMaterial(m, { color, lamps }));
      o.material = conv.get(key);
    } else if (m.userData?.skinSnow) {
      if (!conv.has(m)) conv.set(m, realSkinMaterial(skinSnowNodeMaterial(m)));
      o.material = conv.get(m);
    }
  });
  for (const g of [rig.root, rig.clothGroup]) g.traverse((o) => { if (o.isMesh && (furShadows || !o.isInstancedMesh)) { o.castShadow = true; o.receiveShadow = true; } });
}
