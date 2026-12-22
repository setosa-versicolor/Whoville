// The opening: a flight over Hooville while the poem plays, a couplet at a time, ending face to
// face with Chuck at the Curmudgeon Overlook, where he breathes a moment before the game begins.
//
// The camera runs through keyframes (world coordinates: x east, y north, z up) on a smooth curve;
// a monotone spline maps time to keyframe, so the speed eases between them without overshooting.
import * as THREE from 'three';
import { V } from './util3d.js';

const POEM = [
  ['Very many a child and parent alike', 'Has heard of a grouch on a cold winter night,'],
  ['Oh how he despised and disdained all the cheer', 'That rang through the valley at Christmas each year.'],
  ['But I beg of your pardon, my friend, did you know', 'Of the town where the grouch and his kinfolk would grow?'],
  ['For that grouch had a cousin so crammed full of spite', 'That the blackest of blizzards looked cheerful and bright.'],
  // The last couplet is timed to the flight: its first line while he's a speck at the far-off
  // Overlook, then the start of the second as he comes into view, then the rest a word at a time
  // as the camera closes in on his face. ([text, seconds] pieces of the second line.)
  ['If contempt had a flavor, if scorn tasted yuck,', [["You'd be tasting it now,", 33.6],
    ['for', 36.2], ["you've", 36.7], ['just', 37.2], ['met', 37.7], ['our', 38.2], ['Chuck.', 38.9]]],
];
// When each couplet comes and goes (seconds). The last one stays to the end.
const SHOW = [[0.8, 7.2], [8, 14.2], [15, 21.4], [22.4, 30.6], [31, Infinity]];
const END = 41.5;          // the beat of him breathing, then the game
const LINE_GAP = 1.1;      // the second line of a couplet follows the first

// Fritsch–Carlson monotone cubic through (xs[i], ys[i]): smooth, never overshoots.
function monotone(xs, ys) {
  const n = xs.length, d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const s = 3 / Math.sqrt(h); m[i] = s * a * d[i]; m[i + 1] = s * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

export function makeStory({ L, camera, player }) {
  // The page: letterbox bars, the poem, a skip button.
  const el = document.createElement('div');
  el.id = 'story';
  el.innerHTML = '<div class="bar top"></div><div class="bar bot"></div><div class="shade"></div><div class="poem"><p class="l1"></p><p class="l2"></p></div><button class="skip">Skip ›</button>';
  document.body.appendChild(el);
  const l1 = el.querySelector('.l1'), l2 = el.querySelector('.l2');

  let active = false, t = 0, shown = -1, onDone = null, path = null;
  const focus = { x: 0, y: 0, z: 0 };
  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  const key = { pos: new THREE.Vector3(), target: new THREE.Vector3(), k: 0 };

  function build() {
    // Where his face is, and which way he's looking (he stands at the Overlook, facing the town).
    player.update(1 / 60);
    const head = player.rig.mouthWorld(new THREE.Vector3()).add(new THREE.Vector3(0, 0.12, 0));
    const fx = Math.cos(player.heading), fy = Math.sin(player.heading);   // world facing
    const hw = [head.x, -head.z, head.y];                                  // head in world coords
    const front = (d, up) => [hw[0] + fx * d, hw[1] + fy * d, hw[2] + up];
    // A warm key light for the close-up: in front, off to his right, above.
    key.pos.copy(V(hw[0] + fx * 3.2 + fy * 1.6, hw[1] + fy * 3.2 - fx * 1.6, hw[2] + 2.2)); key.target.copy(V(hw[0], hw[1], hw[2] - 0.5));
    // [time, camera position, looking at] — world coordinates.
    const K = [
      [0, [-960, -70, 115], [-260, 0, 28]],         // wide, from the west, the whole town ahead
      [6.5, [-730, -30, 82], [-360, 0, 22]],        // drifting in toward the square
      [10.5, [-440, -2, 50], [-340, 0, 18]],        // the giant tree rises ahead
      [13.2, [-358, 0, 45], [-285, -3, 6]],         // over its star, tipping down to Main Street
      [16.2, [-300, -2.5, 11.5], [-248, 5, 6]],      // down among the houses
      [19.2, [-248, 5, 11], [-200, 2, 7]],         // along the street's bend
      [21.6, [-200, 2, 13], [-150, 0, 26]],         // the Hill Gate, and the hill beyond
      [24.6, [-150, -3, 34], [-60, 0, 64]],         // up the hillside
      [27.4, [-78, 8, 80], [-20, 70, 88]],          // over the rooftops, round past the clock tower
      [30.2, [-42, 112, 78], [-22, 215, 18]],       // the summit behind: down to the bridge and the river
      [32.8, [-62, 300, 84], hw],                   // over the river, eyes up to the Overlook (and him, in a pool of light)
      [35.4, front(17, 4), hw],                     // there he is
      [37.8, front(2.9, -0.15), hw],                // face to face
      [END, front(2.5, -0.2), hw],                  // (a slow push while he breathes)
    ];
    const P = K.map(([, p]) => V(...p)), Q = K.map(([, , q]) => V(...q));
    path = {
      pos: new THREE.CatmullRomCurve3(P, false, 'centripetal'),
      look: new THREE.CatmullRomCurve3(Q, false, 'centripetal'),
      s: monotone(K.map(([kt]) => kt), K.map((_, i) => i / (K.length - 1))),
    };
  }

  function setLines(i) {
    shown = i;
    l1.classList.remove('on'); l2.classList.remove('on');
    if (i < 0) return;
    l1.textContent = POEM[i][0];
    const second = POEM[i][1];
    if (typeof second === 'string') { l2.textContent = second; return; }
    // Timed pieces: all laid out now (hidden), so the line doesn't reflow as they appear.
    l2.textContent = '';
    second.forEach(([text, at], k) => {
      if (k) l2.append(' ');
      const w = document.createElement('span'); w.className = 'w'; w.textContent = text; w.dataset.at = at; l2.append(w);
    });
  }

  function finish(quiet = false) {
    if (!active) return;
    active = false;
    document.body.classList.remove('story');
    el.classList.remove('on');
    setLines(-1);
    player.keys.clear(); player.pressJump = false;
    player.yaw = player.heading; player.snapCamera = true;   // the game's camera picks up behind him
    const f = onDone; onDone = null; if (!quiet) f?.();
  }
  const skip = (e) => { e?.preventDefault?.(); finish(); };
  el.querySelector('.skip').addEventListener('pointerdown', skip);   // (only the button: a stray tap shouldn't end it)
  el.addEventListener('pointerdown', (e) => e.preventDefault());
  addEventListener('keydown', (e) => { if (active && (e.code === 'Escape' || e.code === 'Space' || e.code === 'Enter')) skip(e); });

  return {
    get active() { return active; },
    // The point the flight is looking at: the snow detail, shadows and drifting powder follow it
    // (they normally follow Chuck), so the town is dressed wherever the camera is.
    get focus() { return active ? focus : null; },
    // The close-up: no big out-of-focus flakes drifting across his face.
    get closeUp() { return active && t > 34.5; },
    // The close-up's key light (fading up as the camera arrives), or null.
    get key() { if (!active) return null; key.k = Math.min(1, Math.max(0, (t - 30) / 5)); return key.k > 0 ? key : null; },
    start(done) {
      build();
      onDone = done; t = 0; active = true; setLines(-1);
      document.body.classList.add('story');
      el.classList.add('on');
    },
    skip: () => finish(),
    stop: () => finish(true),   // (a level or free roam starting: no menu afterwards)
    // Each frame, after Chuck's own update: place the camera, bring the lines in and out.
    update(dt) {
      if (!active) return;
      t += dt;
      player.keys.clear(); player.stick.x = player.stick.y = 0;   // he stands and breathes
      const u = path.s(t);
      path.pos.getPoint(u, pos); path.look.getPoint(u, look);
      // Never below the ground (or a rooftop walk) under the camera.
      const g = L.topSurface(pos.x, -pos.z);
      if (Number.isFinite(g) && pos.y < g + 1.2) pos.y = g + 1.2;
      camera.position.copy(pos); camera.lookAt(look);
      focus.x = look.x; focus.y = -look.z; focus.z = look.y;
      // The poem.
      let want = -1;
      for (let i = 0; i < SHOW.length; i++) if (t >= SHOW[i][0] && t < SHOW[i][1]) want = i;
      if (want !== shown) setLines(want);
      if (shown >= 0) {
        l1.classList.add('on');
        const second = POEM[shown][1];
        if (typeof second === 'string') { if (t >= SHOW[shown][0] + LINE_GAP) l2.classList.add('on'); }
        else {
          if (t >= second[0][1]) l2.classList.add('on');
          for (const w of l2.children) if (t >= +w.dataset.at) w.classList.add('on');
        }
      }
      if (t >= END) finish();
    },
  };
}
