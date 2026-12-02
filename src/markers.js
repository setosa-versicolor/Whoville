// Floating indicators: a bobbing, turning tag (a downward point under a ring) over things to
// find. A fixed pool of meshes is handed out each frame to whatever needs marking.
//   houses  gold tags over houses that can be pilfered (in game mode: the level's targets;
//           in free roam: the nearest unpilfered houses close by)
//   sacks   coral tags, drawn through walls and growing with distance, over dropped sacks
import * as THREE from 'three';

export class Markers {
  constructor(scene, { color, size = 1, count = 24, xray = false }) {
    const tag = new THREE.ConeGeometry(0.35 * size, 0.7 * size, 4); tag.rotateX(Math.PI); tag.translate(0, 0.35 * size, 0);
    const ring = new THREE.TorusGeometry(0.55 * size, 0.07 * size, 6, 24).rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color, depthTest: !xray, transparent: xray, opacity: xray ? 0.9 : 1, fog: false });
    this.pool = [];
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(tag, mat), new THREE.Mesh(ring, mat));
      g.visible = false; g.renderOrder = xray ? 10 : 0;
      g.traverse((o) => { o.renderOrder = g.renderOrder; o.frustumCulled = false; });
      scene.add(g); this.pool.push(g);
    }
  }
  // points: [{ x, y (three.js), z, seed }] in three.js coordinates; cam: to grow far tags.
  set(points, t, cam = null) {
    this.pool.forEach((g, i) => {
      const p = points[i];
      g.visible = !!p; if (!p) return;
      const k = cam ? Math.max(1, cam.position.distanceTo(g.position) / 18) : 1;
      g.position.set(p.x, p.y + Math.sin(t * 2.4 + p.seed) * 0.25 * k, p.z);
      g.rotation.y = t * 1.5 + p.seed; g.scale.setScalar(k);
    });
  }
}
