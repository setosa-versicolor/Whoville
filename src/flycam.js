// Hidden fly-over camera for lining up screenshots (?fly in the URL; not in any menu).
//
// Chuck steps aside and the camera flies freely, drone-style: WASD / arrows (or the thumbstick)
// move level with the ground, E / Space climb, Q / C sink, Shift goes fast, [ and ] change the
// speed, Z / X narrow and widen the lens, mouse drag (double-click locks the mouse) or touch drag
// looks around, the wheel or a pinch dollies forward and back. H hides every bit of UI for a
// clean shot (or tap the faint dot in the corner); V (or the 🎥 button) hands back to Chuck.
//
// The panel shows the camera's exact spot (world x east, y north, z up), the ground under it,
// its compass heading, pitch and lens, and "Copy link" makes a URL that opens on that exact view:
//   ?fly=x,y,z,heading,pitch,fov&mode=day|night
// heading in degrees clockwise from north, pitch in degrees (negative looks down).
import * as THREE from 'three';

const DEG = Math.PI / 180;
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function makeFlyCam({ camera, player, L, getMode, onToggle }) {
  const params = new URLSearchParams(location.search);
  const enabled = params.has('fly');
  const S = { on: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60, speed: 12, up: 0, hidden: false };
  const $ = (id) => document.getElementById(id);
  let restoreFov = null;

  // Where the camera is and where it points, in world terms (works whoever drives it).
  function pose() {
    const p = camera.position, d = camera.getWorldDirection(new THREE.Vector3());
    const dx = d.x, dy = -d.z, dz = d.y;
    let heading = Math.atan2(dx, dy) / DEG; if (heading < 0) heading += 360;
    return { x: p.x, y: -p.z, z: p.y, heading, pitch: Math.asin(Math.max(-1, Math.min(1, dz))) / DEG, fov: camera.fov };
  }

  // The fly camera takes over the player's look and zoom (the mouse, touch and wheel handlers call them).
  const look0 = player.look.bind(player), zoom0 = player.zoom.bind(player);
  player.look = (dYaw, dPitch) => {
    if (!S.on) return look0(dYaw, dPitch);
    S.yaw -= dYaw * 0.8; S.pitch = Math.max(-1.55, Math.min(1.55, S.pitch + dPitch * 0.8));
  };
  player.zoom = (f) => {
    if (!S.on) return zoom0(f);
    const k = (1 - f) * 30 * Math.max(0.3, S.speed / 12), cp = Math.cos(S.pitch);
    S.x += Math.cos(S.yaw) * cp * k; S.y += Math.sin(S.yaw) * cp * k; S.z -= Math.sin(S.pitch) * k;
  };

  function enter(at) {
    const p = pose();
    S.x = p.x; S.y = p.y; S.z = p.z; S.yaw = (90 - p.heading) * DEG; S.pitch = -p.pitch * DEG; S.fov = Math.round(p.fov);
    if (at) {
      const [x, y, z, h, pi, fov] = at;
      if (Number.isFinite(x)) S.x = x; if (Number.isFinite(y)) S.y = y; if (Number.isFinite(z)) S.z = z;
      if (Number.isFinite(h)) S.yaw = (90 - h) * DEG; if (Number.isFinite(pi)) S.pitch = -pi * DEG; if (Number.isFinite(fov)) S.fov = fov;
    }
    restoreFov = camera.fov;
    S.on = true;
    player.model.visible = false; player.rig.clothGroup.visible = false;
    player.keys.clear(); player.stick.x = player.stick.y = 0;
    document.body.classList.add('flying'); $('flyToggle')?.classList.add('on');
    onToggle?.(true);
  }
  function exit() {
    S.on = false;
    player.model.visible = true; player.rig.clothGroup.visible = true;
    player.keys.clear(); player.pressJump = false;
    if (restoreFov) { camera.fov = restoreFov; camera.updateProjectionMatrix(); }
    document.body.classList.remove('flying'); $('flyToggle')?.classList.remove('on');
    setHidden(false);
    onToggle?.(false);
  }
  function setHidden(h) { S.hidden = h; document.body.classList.toggle('shot', h); }

  function update(dt, active) {
    if (S.on) {
      const k = player.keys, st = player.stick;
      if (active) {
        let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) + st.y;
        let side = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + st.x;
        const up = (k.has('KeyE') || k.has('Space') ? 1 : 0) - (k.has('KeyQ') || k.has('KeyC') ? 1 : 0) + S.up;
        const sp = S.speed * (k.has('ShiftLeft') || k.has('ShiftRight') ? 4 : 1);
        fwd = Math.max(-1, Math.min(1, fwd)); side = Math.max(-1, Math.min(1, side));
        S.x += (Math.cos(S.yaw) * fwd + Math.sin(S.yaw) * side) * sp * dt;
        S.y += (Math.sin(S.yaw) * fwd - Math.cos(S.yaw) * side) * sp * dt;
        S.z += up * sp * 0.6 * dt;
        if (k.has('KeyZ')) S.fov = Math.max(10, S.fov - 30 * dt);
        if (k.has('KeyX')) S.fov = Math.min(110, S.fov + 30 * dt);
      }
      S.z = Math.max(S.z, L.terrainHeight(S.x, S.y) + 0.3);   // (never under the snow)
      const cp = Math.cos(S.pitch);
      camera.position.set(S.x, S.z, -S.y);
      camera.lookAt(S.x + Math.cos(S.yaw) * cp, S.z - Math.sin(S.pitch), -(S.y + Math.sin(S.yaw) * cp));
      if (Math.abs(camera.fov - S.fov) > 1e-3) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
    }
    if (enabled) readout();
  }

  // ---------- the panel ----------
  let lastText = '';
  function link() {
    const p = pose(), q = new URLSearchParams(location.search);
    for (const k of ['cam', 'look', 'play', 'level', 'story', 'spot', 'yaw', 'pitch', 'dist']) q.delete(k);
    q.set('fly', [p.x.toFixed(2), p.y.toFixed(2), p.z.toFixed(2), p.heading.toFixed(1), p.pitch.toFixed(1), p.fov.toFixed(0)].join(','));
    q.set('mode', getMode());
    return `${location.origin}${location.pathname}?${q.toString().replace(/%2C/g, ',')}`;
  }
  function readout() {
    const p = pose(), g = L.terrainHeight(p.x, p.y), top = L.topSurface?.(p.x, p.y) ?? g;
    const f = (v, n = 1) => v.toFixed(n);
    const text = `x ${f(p.x)}  y ${f(p.y)}  z ${f(p.z)}\n`
      + `ground ${f(g)} · ${f(p.z - g)} m up${top > g + 0.5 ? ` (${f(p.z - top)} over roof/stair)` : ''}\n`
      + `heading ${f(p.heading)}° ${COMPASS[Math.round(p.heading / 45) % 8]} · pitch ${f(p.pitch)}° · fov ${f(p.fov, 0)}°\n`
      + (S.on ? `speed ${f(S.speed, 0)} m/s` : 'Chuck’s camera');
    if (text !== lastText) { lastText = text; $('flyText').textContent = text; }
  }

  if (enabled) {
    const panel = document.createElement('div');
    panel.id = 'flyPanel';
    panel.innerHTML = `<pre id="flyText"></pre>
      <div class="row"><button id="flyToggle">🎥 Fly</button><button id="flyCopy">Copy link</button><button id="flyHide">Hide UI</button></div>
      <div class="row flyonly"><button id="flyUp">▲ Up</button><button id="flyDown">▼ Down</button><button id="flySlow">−</button><button id="flyFast">+</button></div>
      <input id="flyLink" readonly>`;
    document.body.appendChild(panel);
    const dot = document.createElement('button'); dot.id = 'flyDot'; dot.title = 'Show the UI'; document.body.appendChild(dot);
    const style = document.createElement('style');
    style.textContent = `
      #flyPanel { position: fixed; z-index: 30; left: calc(10px + var(--sl, 0px)); top: calc(10px + var(--st, 0px)); background: rgba(12, 18, 34, 0.72); color: #fff; border: 1px solid rgba(255,255,255,0.25); border-radius: 10px; padding: 8px 10px; font: 12px/1.45 ui-monospace, Menlo, monospace; max-width: min(360px, calc(100vw - 20px)); backdrop-filter: blur(4px); }
      @media (max-width: 720px) { #flyPanel { top: calc(58px + var(--st, 0px)); font-size: 11px; padding: 6px 8px; } #flyPanel button { padding: 7px 10px; } }
      #flyPanel pre { margin: 0 0 6px; font: inherit; white-space: pre-wrap; user-select: text; -webkit-user-select: text; }
      #flyPanel .row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
      #flyPanel button { font: 600 12px system-ui, sans-serif; color: #fff; background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.3); border-radius: 7px; padding: 6px 9px; cursor: pointer; touch-action: none; }
      #flyPanel button.on { background: rgba(143, 209, 79, 0.55); }
      #flyPanel .flyonly { display: none; }
      body.flying #flyPanel .flyonly { display: flex; }
      #flyLink { display: none; width: 100%; box-sizing: border-box; margin-top: 6px; font: 11px ui-monospace, monospace; }
      #flyLink.on { display: block; }
      #flyDot { display: none; position: fixed; z-index: 40; left: calc(6px + var(--sl, 0px)); top: calc(6px + var(--st, 0px)); width: 16px; height: 16px; border-radius: 50%; border: 0; padding: 0; background: rgba(255,255,255,0.22); }
      body.shot #flyDot { display: block; }
      body.shot > :not(#game):not(#flyDot):not(script):not(style) { visibility: hidden !important; }
      body.flying #touch .tbtn, body.flying #prompt, body.flying #compass, body.flying #stickHint { display: none !important; }`;
    document.head.appendChild(style);
    const press = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
    const hold = (id, v) => {
      $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); S.up = v; });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $(id).addEventListener(ev, () => { if (S.up === v) S.up = 0; });
    };
    press('flyToggle', () => (S.on ? exit() : enter()));
    press('flyHide', () => setHidden(true));
    dot.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); setHidden(false); });
    hold('flyUp', 1); hold('flyDown', -1);
    press('flySlow', () => { S.speed = Math.max(1, S.speed / 1.5); });
    press('flyFast', () => { S.speed = Math.min(200, S.speed * 1.5); });
    // (A click, not a press: the clipboard needs a real tap on iPhone.)
    $('flyCopy').addEventListener('pointerdown', (e) => e.stopPropagation());
    $('flyCopy').addEventListener('click', async (e) => {
      e.preventDefault();
      const url = link(), box = $('flyLink');
      box.value = url; box.classList.add('on');
      try { await navigator.clipboard.writeText(url); $('flyCopy').textContent = 'Copied!'; }
      catch { box.focus(); box.select(); $('flyCopy').textContent = 'Select & copy ↓'; }
      setTimeout(() => { $('flyCopy').textContent = 'Copy link'; }, 1800);
    });
    addEventListener('keydown', (e) => {
      if (e.target?.id === 'flyLink') return;
      if (e.code === 'KeyV' || e.code === 'Backquote') { S.on ? exit() : enter(); }
      if (e.code === 'KeyH') setHidden(!S.hidden);
      if (!S.on) return;
      if (e.code === 'BracketLeft') S.speed = Math.max(1, S.speed / 1.5);
      if (e.code === 'BracketRight') S.speed = Math.min(200, S.speed * 1.5);
    });
  }

  // ?fly=x,y,z,heading,pitch,fov: the exact view to open on (just ?fly: start where Chuck's camera is).
  const start = enabled ? (params.get('fly') || '').split(',').filter((s) => s !== '').map(Number) : null;
  return {
    enabled, start,
    get on() { return S.on; },
    enter, exit,
    update,
  };
}
