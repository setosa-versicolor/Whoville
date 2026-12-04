// The old WebGL renderer's version of gpu.js's portalKit: a render target, and a material that
// shows it at each pixel's place on screen.
import * as THREE from 'three';
export function portalKit() {
  const res = new THREE.Vector2();
  return {
    target: (w, h) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }),
    material(rt, tint = [1, 1, 1]) {
      const m = new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { map: { value: rt.texture }, res: { value: res }, tint: { value: new THREE.Vector3(...tint) } },
        vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform sampler2D map; uniform vec2 res; uniform vec3 tint; void main() { gl_FragColor = vec4(texture2D(map, gl_FragCoord.xy / res).rgb * tint, 1.0); }',
      });
      m.onBeforeRender = (renderer) => { const t = renderer.getRenderTarget(); if (t) res.set(t.width, t.height); else renderer.getDrawingBufferSize(res); };
      return m;
    },
  };
}
