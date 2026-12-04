// Phone and tablet play: a floating thumbstick on the left half of the screen, drag to look
// and pinch to zoom on the right half, plus on-screen buttons. Also stops the page itself
// from zooming (pinch, double-tap, Safari gestures, ctrl+wheel, ctrl +/-).

export const isTouchDevice = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

export function blockPageZoom() {
  const stop = (e) => e.preventDefault();
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, stop, { passive: false });
  // No scrolling or pinch-zoom, except a one-finger scroll inside a menu card that has more to show.
  document.addEventListener('touchmove', (e) => {
    const card = e.touches.length === 1 && e.target.closest?.('.card');
    if (!card || card.scrollHeight <= card.clientHeight + 1) e.preventDefault();
  }, { passive: false });
  document.addEventListener('dblclick', stop, { passive: false });
  let lastEnd = 0;
  document.addEventListener('touchend', (e) => { const now = Date.now(); if (now - lastEnd < 350) e.preventDefault(); lastEnd = now; }, { passive: false });
  addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code)) e.preventDefault();
  });
}

export function setupTouch(player, canvas, actions) {
  document.body.classList.add('touch');
  player.touchMode = true;
  const $ = (id) => document.getElementById(id);
  const stickEl = $('stick'), knob = $('knob');
  const R = 60;                     // thumbstick travel, px
  const pointers = new Map();       // pointerId -> { role, x, y, bx, by }
  let pinch = 0;

  const lookPointers = () => [...pointers.values()].filter((p) => p.role === 'look');

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    canvas.setPointerCapture(e.pointerId);
    const hasStick = [...pointers.values()].some((p) => p.role === 'stick');
    if (e.clientX < innerWidth * 0.45 && !hasStick) {
      pointers.set(e.pointerId, { role: 'stick', x: e.clientX, y: e.clientY, bx: e.clientX, by: e.clientY });
      stickEl.style.left = `${e.clientX}px`; stickEl.style.top = `${e.clientY}px`;
      stickEl.classList.add('on');
      $('stickHint').classList.add('gone');
      knob.style.transform = 'translate(-50%, -50%)';
    } else {
      pointers.set(e.pointerId, { role: 'look', x: e.clientX, y: e.clientY });
      const lp = lookPointers();
      if (lp.length === 2) pinch = Math.hypot(lp[0].x - lp[1].x, lp[0].y - lp[1].y);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (p.role === 'stick') {
      let dx = e.clientX - p.bx, dy = e.clientY - p.by;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      player.stick.x = dx / R; player.stick.y = -dy / R;
      p.x = e.clientX; p.y = e.clientY;
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    const lp = lookPointers();
    if (lp.length >= 2) {
      // Pinch zooms the camera, not the page.
      const d = Math.hypot(lp[0].x - lp[1].x, lp[0].y - lp[1].y);
      if (pinch > 0 && d > 0) player.zoom(pinch / d);
      pinch = d;
    } else {
      player.look(dx * 0.006, dy * 0.005);
    }
  });

  const end = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (p.role === 'stick') { player.stick.x = 0; player.stick.y = 0; stickEl.classList.remove('on'); }
    if (lookPointers().length < 2) pinch = 0;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  // Buttons act on press (not click), so they respond instantly and never trigger zoom.
  for (const btn of document.querySelectorAll('[data-act]')) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      actions[btn.dataset.act]?.();
      btn.classList.add('pressed');
      setTimeout(() => btn.classList.remove('pressed'), 150);
    });
  }
  $('minimap').addEventListener('pointerdown', (e) => { e.preventDefault(); actions.map(); });
}
