// Sound: everything made on the spot with Web Audio (no sound files). Crunchy footsteps, thumps,
// jingles, shrieks and whistles, the wind outdoors, and the band at the Music Hall playing a carol.
// Browsers (iPhones especially) only let sound start from a tap or key press: unlock() runs on the
// first one. The Sound switch in Settings turns it all off and on (remembered).

const KEY = 'hooville.sound';
const NOTE = (n) => 440 * 2 ** ((n - 69) / 12);
// "Deck the Halls" (traditional): [midi note, beats]. Lines A A B A.
const A = [[67, 1.5], [65, 0.5], [64, 1], [62, 1], [60, 1], [62, 1], [64, 1], [60, 1], [62, 0.5], [64, 0.5], [65, 0.5], [62, 0.5], [64, 1.5], [62, 0.5], [60, 1], [59, 1], [60, 2]];
const B = [[62, 1.5], [64, 0.5], [65, 1], [62, 1], [64, 1.5], [65, 0.5], [67, 1], [62, 1], [64, 0.5], [66, 0.5], [67, 1], [69, 0.5], [71, 0.5], [72, 1], [71, 1], [69, 1], [67, 2]];
const TUNE = [...A, ...A, ...B, ...A];
// Bass roots, one every two beats (each line of the tune is 16 beats): C for the A lines, G (with
// its D) for the B line.
const BASS_A = [48, 48, 48, 43, 48, 43, 48, 48];
const BASS_B = [43, 43, 43, 50, 43, 38, 50, 43];

export class Sound {
  constructor() {
    this.ctx = null;
    try { this.on = localStorage.getItem(KEY) !== '0'; } catch { this.on = true; }
    this.band = { want: 0, i: 0, t: 0, beat: 0, bass: 0 };
    this.windLevel = 0;
    const unlock = () => this.unlock();
    for (const ev of ['pointerdown', 'touchend', 'keydown']) addEventListener(ev, unlock, { capture: true, passive: true });
  }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      try { this.ctx = new AC(); } catch { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = this.on ? 0.8 : 0; this.master.connect(c.destination);
      this.sfx = c.createGain(); this.sfx.gain.value = 1; this.sfx.connect(this.master);
      this.music = c.createGain(); this.music.gain.value = 0; this.music.connect(this.master);
      // A couple of seconds of white noise, for crunches, thumps, wind and whooshes.
      const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      // The wind: noise, low-passed, its gain and pitch wandering.
      const w = c.createBufferSource(); w.buffer = buf; w.loop = true;
      this.windF = c.createBiquadFilter(); this.windF.type = 'lowpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.7;
      this.windG = c.createGain(); this.windG.gain.value = 0;
      w.connect(this.windF).connect(this.windG).connect(this.master); w.start();
    }
    if (this.ctx.state !== 'running') this.ctx.resume?.().catch(() => {});
  }
  setOn(v) {
    this.on = v;
    try { localStorage.setItem(KEY, v ? '1' : '0'); } catch {}
    if (this.ctx) this.master.gain.setTargetAtTime(v ? 0.8 : 0, this.ctx.currentTime, 0.05);
  }
  get ready() { return this.ctx && this.on && this.ctx.state === 'running'; }

  // ---------- building blocks ----------
  burst({ t = 0, dur = 0.1, f = 1200, q = 1, type = 'bandpass', gain = 0.3, attack = 0.004, to = null, rate = 1 }) {
    const c = this.ctx, t0 = c.currentTime + t, s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; s.playbackRate.value = rate;
    fl.type = type; fl.frequency.setValueAtTime(f, t0); fl.Q.value = q;
    if (to) fl.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + attack); g.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
    s.connect(fl).connect(g).connect(this.sfx);
    s.start(t0, Math.random() * 1.5); s.stop(t0 + dur + 0.05);
  }
  tone({ t = 0, f = 440, to = null, dur = 0.2, type = 'sine', gain = 0.2, attack = 0.005, out = this.sfx, curve = 'exp' }) {
    const c = this.ctx, t0 = c.currentTime + t, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0);
    if (to) (curve === 'lin' ? o.frequency.linearRampToValueAtTime(to, t0 + dur) : o.frequency.exponentialRampToValueAtTime(to, t0 + dur));
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + attack); g.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
    o.connect(g).connect(out); o.start(t0); o.stop(t0 + dur + 0.05);
    return o;
  }
  bell(t, f, gain = 0.12, dur = 0.9) {
    // A little sleigh bell / glockenspiel: a bright partial or two over the note.
    this.tone({ t, f, dur, gain });
    this.tone({ t, f: f * 2.76, dur: dur * 0.4, gain: gain * 0.4 });
    this.tone({ t, f: f * 5.4, dur: dur * 0.2, gain: gain * 0.2 });
  }

  // ---------- Chuck ----------
  step(run, depth, indoors) {
    if (!this.ready) return;
    const v = run ? 1 : 0.7;
    if (indoors) { this.tone({ f: 110 + Math.random() * 30, to: 60, dur: 0.09, gain: 0.12 * v }); this.burst({ dur: 0.05, f: 900, q: 0.8, gain: 0.03 * v }); return; }
    if (depth > 0.25) {
      // Deep powder: no crunch, a soft muffled whumph as the leg sinks in, and a hiss of powder.
      const k = Math.min(1, (depth - 0.25) / 0.4);
      this.burst({ dur: 0.22 + 0.1 * k, f: 260 + Math.random() * 80, q: 0.7, gain: (0.16 + 0.08 * k) * v, type: 'lowpass', attack: 0.03, rate: 0.6 });
      this.tone({ f: 75 + Math.random() * 15, to: 50, dur: 0.16, gain: 0.07 * v, attack: 0.02 });
      this.burst({ t: 0.05, dur: 0.25, f: 900 + Math.random() * 300, to: 500, q: 0.6, gain: 0.03 * v });
    } else if (depth > 0.02) {
      // Crunch: a couple of quick grainy bursts.
      const f = 1400 + Math.random() * 900;
      this.burst({ dur: 0.07 + depth * 0.1, f, q: 0.9, gain: 0.09 * v, rate: 0.8 + Math.random() * 0.4 });
      this.burst({ t: 0.025, dur: 0.06, f: f * 0.6, q: 1.2, gain: 0.05 * v });
    } else this.burst({ dur: 0.05, f: 2600, q: 1.5, gain: 0.05 * v, type: 'highpass' });   // stone or ice: a scuff
  }
  // Wading: the bow wave of powder shoved aside as he plows on (every 0.3 m in deep snow).
  plow(depth) {
    if (!this.ready || Math.random() < 0.4) return;
    const k = Math.min(1, depth / 0.6);
    this.burst({ dur: 0.35, f: 500 + Math.random() * 300, to: 250, q: 0.5, gain: 0.05 + 0.05 * k, type: 'lowpass', attack: 0.08, rate: 0.5 });
  }
  jump() { if (this.ready) { this.burst({ dur: 0.18, f: 600, to: 2200, q: 0.8, gain: 0.05 }); this.tone({ f: 300, to: 520, dur: 0.14, type: 'triangle', gain: 0.04 }); } }
  land(impact) {
    if (!this.ready) return;
    const s = Math.min(1, impact / 12);
    this.tone({ f: 90, to: 45, dur: 0.18 + s * 0.15, gain: 0.25 + s * 0.3 });
    this.burst({ dur: 0.2 + s * 0.2, f: 700, q: 0.6, gain: 0.12 + s * 0.15, type: 'lowpass' });
  }
  tumble() {
    if (!this.ready) return;
    // Whoa… whoops: a slide whistle down, then the flop.
    this.tone({ f: 900, to: 260, dur: 0.55, type: 'triangle', gain: 0.08 });
    this.tone({ t: 0.5, f: 80, to: 40, dur: 0.3, gain: 0.35 });
    this.burst({ t: 0.5, dur: 0.4, f: 900, q: 0.5, gain: 0.2, type: 'lowpass' });
  }
  // Chuck's quirks: the build-up of a sneeze (ah… ah…), the sneeze, and a big yawn.
  sneezeIn() { if (this.ready) { this.tone({ f: 330, to: 470, dur: 0.32, type: 'triangle', gain: 0.03 }); this.tone({ t: 0.4, f: 360, to: 560, dur: 0.38, type: 'triangle', gain: 0.04 }); } }
  sneeze() { if (this.ready) { this.burst({ dur: 0.28, f: 2600, to: 1200, q: 0.6, gain: 0.22 }); this.tone({ f: 520, to: 190, dur: 0.16, type: 'square', gain: 0.035 }); } }
  yawn() { if (this.ready) { this.tone({ f: 200, to: 290, dur: 0.6, type: 'triangle', gain: 0.05 }); this.tone({ t: 0.6, f: 290, to: 150, dur: 0.8, type: 'triangle', gain: 0.045 }); } }
  grab() {
    if (!this.ready) return;
    // Rustle of a sack, and a sly little two-note pluck.
    this.burst({ dur: 0.18, f: 3000, q: 0.7, gain: 0.06 });
    this.tone({ t: 0.04, f: NOTE(64), dur: 0.18, type: 'triangle', gain: 0.1 });
    this.tone({ t: 0.13, f: NOTE(71), dur: 0.3, type: 'triangle', gain: 0.1 });
  }
  deliver(n = 1) {
    if (!this.ready) return;
    // Sleigh bells, and a rising arpeggio.
    for (let i = 0; i < 8; i++) this.burst({ t: i * 0.06, dur: 0.08, f: 6000 + Math.random() * 2000, q: 4, gain: 0.05 });
    [72, 76, 79, 84].slice(0, 2 + Math.min(2, n)).forEach((m, i) => this.bell(0.05 + i * 0.1, NOTE(m), 0.1));
  }
  throw() { if (this.ready) this.burst({ dur: 0.22, f: 500, to: 2500, q: 0.7, gain: 0.07 }); }
  splat() { if (this.ready) { this.burst({ dur: 0.16, f: 1100, q: 0.6, gain: 0.18, type: 'lowpass' }); this.tone({ f: 160, to: 70, dur: 0.1, gain: 0.12 }); } }

  // ---------- the Clockworks ----------
  // The great clock's tick (and tock, a little lower): a dry wooden click.
  clockTick(tock) {
    if (!this.ready) return;
    this.burst({ dur: 0.035, f: tock ? 1900 : 2900, q: 9, gain: 0.09, attack: 0.001 });
    this.tone({ f: tock ? 820 : 1150, dur: 0.03, type: 'triangle', gain: 0.012, attack: 0.001 });
  }
  // The works winding up to strike: a ratchet clicking faster and faster over a rising whirr.
  clockWhirr(dur = 3.2) {
    if (!this.ready) return;
    let t = 0, gap = 0.14;
    while (t < dur - 0.1) { this.burst({ t, dur: 0.025, f: 3400 + Math.random() * 600, q: 6, gain: 0.07, attack: 0.001 }); t += gap; gap = Math.max(0.028, gap * 0.93); }
    this.burst({ dur, f: 300, to: 1400, q: 3, gain: 0.05, attack: dur * 0.7 });
    this.tone({ f: 70, to: 140, dur, type: 'sawtooth', gain: 0.018, attack: dur * 0.6, curve: 'lin' });
  }
  // The strike: a deep, slow gong, with the shimmer of its overtones.
  clockStrike(t = 0) {
    if (!this.ready) return;
    const f = NOTE(43);
    this.tone({ t, f, dur: 2.6, gain: 0.16, attack: 0.004 });
    this.tone({ t, f: f * 2.01, dur: 1.8, gain: 0.07 });
    this.tone({ t, f: f * 2.92, dur: 1.1, gain: 0.04 });
    this.tone({ t, f: f * 4.15, dur: 0.6, gain: 0.025 });
    this.burst({ t, dur: 0.05, f: 900, q: 1, gain: 0.08, type: 'lowpass' });
  }
  // "Cu-ckoo!": two breathy pipe notes, falling a major third.
  cuckooCall(t = 0) {
    if (!this.ready) return;
    for (const [dt, m, d] of [[0, 76, 0.2], [0.27, 72, 0.34]]) {
      const f = NOTE(m);
      this.tone({ t: t + dt, f: f * 1.01, to: f, dur: d, type: 'triangle', gain: 0.11, attack: 0.025 });
      this.tone({ t: t + dt, f: f * 2, dur: d * 0.6, gain: 0.015, attack: 0.025 });
      this.burst({ t: t + dt, dur: d * 0.8, f, q: 14, gain: 0.05, attack: 0.02 });   // (the breath in the pipe)
    }
  }
  // Spotted: the cuckoo shrieks, a harsh, wobbling squawk.
  cuckooSquawk(t = 0.15) {
    if (!this.ready) return;
    for (const [dt, f0, f1] of [[0, 1500, 900], [0.2, 1700, 1000], [0.42, 1900, 700]]) {
      const o = this.tone({ t: t + dt, f: f0, to: f1, dur: 0.18, type: 'sawtooth', gain: 0.05, attack: 0.01 });
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 38; lg.gain.value = 140;
      lfo.connect(lg).connect(o.frequency); const t0 = this.ctx.currentTime + t + dt; lfo.start(t0); lfo.stop(t0 + 0.25);
      this.burst({ t: t + dt, dur: 0.15, f: 2400, q: 2, gain: 0.06 });
    }
  }
  // The pendulum bob clouting him: a heavy BONG.
  bong() {
    if (!this.ready) return;
    this.tone({ f: NOTE(50), dur: 1.4, gain: 0.18 }); this.tone({ f: NOTE(50) * 2.4, dur: 0.6, gain: 0.06 });
    this.tone({ f: 120, to: 50, dur: 0.25, gain: 0.25 });
  }

  // ---------- the townsfolk ----------
  shriek() {
    if (!this.ready) return;
    // "Eeeek!": a high wavering cry.
    const o = this.tone({ f: 1100, to: 1500, dur: 0.6, type: 'sawtooth', gain: 0.045, curve: 'lin', attack: 0.03 });
    const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 11; lg.gain.value = 60;
    lfo.connect(lg).connect(o.frequency); lfo.start(); lfo.stop(this.ctx.currentTime + 0.7);
    this.tone({ t: 0.03, f: 2200, to: 3000, dur: 0.5, gain: 0.03, curve: 'lin' });
  }
  whistle() {
    if (!this.ready) return;
    // A constable's pea whistle: two blasts, trilling.
    for (const [t, dur] of [[0, 0.22], [0.3, 0.55]]) {
      const o = this.tone({ t, f: 2400, dur, gain: 0.07, attack: 0.01 });
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain(); lfo.frequency.value = 28; lg.gain.value = 180;
      lfo.connect(lg).connect(o.frequency); const t0 = this.ctx.currentTime + t; lfo.start(t0); lfo.stop(t0 + dur + 0.05);
    }
  }
  caught() { if (this.ready) { this.tone({ f: 300, to: 140, dur: 0.35, type: 'square', gain: 0.05 }); this.tone({ t: 0.3, f: 70, to: 40, dur: 0.3, gain: 0.3 }); } }
  poof() { if (this.ready) this.burst({ dur: 0.45, f: 1500, to: 300, q: 0.5, gain: 0.2, type: 'lowpass' }); }
  win() { if (this.ready) [60, 64, 67, 72, 76, 79, 84].forEach((m, i) => this.bell(i * 0.09, NOTE(m), 0.1, 1.4)); }
  lose() { if (this.ready) [67, 63, 60, 55].forEach((m, i) => this.tone({ t: i * 0.22, f: NOTE(m), dur: 0.4, type: 'triangle', gain: 0.12 })); }

  // ---------- each frame: the wind, and the band ----------
  // outdoors: wind on; bandVol 0..1 (the Music Hall's band, inside, when it plays).
  update(dt, { outdoors = true, bandVol = 0, wind = 0.5 } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const c = this.ctx, now = c.currentTime;
    // Wind: a soft bed outdoors, gusting.
    this.windT = (this.windT ?? 0) + dt;
    const gust = 0.6 + 0.4 * Math.sin(this.windT * 0.37) * Math.sin(this.windT * 0.13 + 1);
    this.windG.gain.setTargetAtTime(outdoors ? (0.02 + 0.05 * wind) * gust : 0, now, 0.4);
    this.windF.frequency.setTargetAtTime(300 + 500 * gust * (0.5 + wind), now, 0.5);
    // The band: fades with bandVol; notes scheduled a little ahead.
    this.music.gain.setTargetAtTime(bandVol * 0.55, now, bandVol > (this.lastBand ?? 0) ? 0.08 : 0.25);
    this.lastBand = bandVol;
    const B = this.band;
    if (bandVol <= 0.01) { B.next = null; return; }
    const beat = 60 / 150;
    if (!B.next || B.next < now - 0.2) B.next = now + 0.05;
    while (B.next < now + 0.25) {
      const [m, len] = TUNE[B.i];
      this.voice(B.next, NOTE(m), len * beat);
      // Bass and the off-beat chord, every two beats.
      const bar = Math.floor(B.beat / 2) % 32, halfLine = Math.floor(bar / 8) === 2 ? BASS_B : BASS_A;
      for (let b = Math.ceil(B.beat / 2) * 2; b < B.beat + len; b += 2) {
        const tb = B.next + (b - B.beat) * beat, root = halfLine[Math.floor(b / 2) % 8];
        this.tone({ t: tb - now, f: NOTE(root), dur: beat * 0.9, type: 'triangle', gain: 0.22, out: this.music });
        for (const iv of [12 + 4, 12 + 7]) this.tone({ t: tb - now + beat, f: NOTE(root + iv), dur: beat * 0.5, type: 'triangle', gain: 0.05, out: this.music });
      }
      B.beat += len; B.next += len * beat; B.i = (B.i + 1) % TUNE.length;
      if (B.i === 0) B.beat = 0;
    }
  }
  // The tune: a reedy square softened by a filter, with a glockenspiel an octave up.
  voice(t0, f, dur) {
    const c = this.ctx, o = c.createOscillator(), fl = c.createBiquadFilter(), g = c.createGain();
    o.type = 'square'; o.frequency.value = f; fl.type = 'lowpass'; fl.frequency.value = 1800;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.06, t0 + 0.02); g.gain.setTargetAtTime(0.035, t0 + 0.05, 0.1); g.gain.setTargetAtTime(0, t0 + dur * 0.85, 0.04);
    o.connect(fl).connect(g).connect(this.music); o.start(t0); o.stop(t0 + dur + 0.3);
    const b = c.createOscillator(), bg = c.createGain(); b.frequency.value = f * 2;
    bg.gain.setValueAtTime(0, t0); bg.gain.linearRampToValueAtTime(0.05, t0 + 0.005); bg.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.6);
    b.connect(bg).connect(this.music); b.start(t0); b.stop(t0 + 0.7);
  }
}
