const clamp = (v, a = -1, b = 1) => Math.max(a, Math.min(b, v));

/* Small synthesized sound set (no audio files needed). */
export class Sound {
  constructor() { this.ctx = null; this.vol = +(localStorage.bwVol || 0.7); }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = this.vol; this.master.connect(this.ctx.destination);
    const n = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate), d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = n;
  }
  setVolume(v) { this.vol = v; localStorage.bwVol = v; if (this.master) this.master.gain.value = v; }

  out(pan) {
    const c = this.ctx;
    if (!c.createStereoPanner) return this.master;
    const p = c.createStereoPanner(); p.pan.value = clamp(pan); p.connect(this.master); return p;
  }
  burst(t, dur, type, f0, f1, gain, dest) {
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise; src.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(dest); src.start(t, Math.random() * 0.5, dur + 0.02);
  }
  tone(t, dur, f0, f1, gain, dest, type = 'sine') {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
  }

  shot(vol = 1, pan = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, d = this.out(pan);
    this.burst(t, 0.14, 'bandpass', 2400, 380, vol * 0.9, d);
    this.tone(t, 0.11, 170, 40, vol * 0.7, d, 'triangle');
  }
  click(step = 0, vol = 0.5) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, f = [1200, 900, 1600][step % 3];
    this.burst(t, 0.045, 'highpass', f, f * 0.7, vol, this.master);
    this.tone(t, 0.05, f * 0.5, f * 0.3, vol * 0.4, this.master, 'square');
  }
  hit(head) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(t, 0.07, head ? 1500 : 1000, head ? 1200 : 800, 0.25, this.master, 'square');
  }
  hurt() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(t, 0.2, 120, 50, 0.6, this.master, 'sawtooth');
    this.burst(t, 0.1, 'lowpass', 600, 200, 0.4, this.master);
  }
  beep(f = 600, len = 0.12, vol = 0.25) {
    if (!this.ctx) return;
    this.tone(this.ctx.currentTime, len, f, f, vol, this.master, 'square');
  }
}
