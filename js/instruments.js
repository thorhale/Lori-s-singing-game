// Reference-tone playback: a real sampled grand piano plus two synthesized
// alternatives (warm electric piano, soft flute).

import { midiToFreq } from './notes.js';

// Salamander Grand Piano samples (CC-BY Alexander Holm), spaced a minor third
// apart so no note is shifted more than 1.5 semitones from a real recording.
const PIANO_SAMPLES = {
  42: 'Fs2', 45: 'A2', 48: 'C3', 51: 'Ds3', 54: 'Fs3', 57: 'A3',
  60: 'C4', 63: 'Ds4', 66: 'Fs4', 69: 'A4', 72: 'C5', 75: 'Ds5',
  78: 'Fs5', 81: 'A5', 84: 'C6',
};

export const INSTRUMENT_INFO = [
  { id: 'piano', label: 'Grand piano', emoji: '🎹' },
  { id: 'epiano', label: 'Warm e-piano', emoji: '🎛️' },
  { id: 'flute', label: 'Soft flute', emoji: '🪈' },
];

export class Instruments {
  constructor(audioContext, { sampleBase = 'assets/samples/' } = {}) {
    this.ctx = audioContext;
    this.sampleBase = sampleBase;
    this.buffers = new Map(); // sample midi -> AudioBuffer
    this.master = audioContext.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(audioContext.destination);
    this._loading = null;
  }

  loadPiano() {
    this._loading ??= Promise.all(
      Object.entries(PIANO_SAMPLES).map(async ([midi, name]) => {
        const res = await fetch(this.sampleBase + name + '.mp3');
        const data = await res.arrayBuffer();
        this.buffers.set(Number(midi), await this.ctx.decodeAudioData(data));
      }),
    );
    return this._loading;
  }

  // Plays the given MIDI note on the chosen instrument. Returns duration (s).
  play(midi, instrument = 'piano', duration = 1.6) {
    if (this.ctx.state !== 'running') this.ctx.resume();
    if (instrument === 'piano' && this.buffers.size > 0) {
      this._playPiano(midi, duration);
    } else if (instrument === 'flute') {
      this._playFlute(midi, duration);
    } else {
      this._playEPiano(midi, duration);
    }
    return duration;
  }

  // Plays a list of notes one after another as a reference. Returns the total
  // duration in seconds so the caller can pause pitch matching meanwhile.
  playSequence(midis, instrument = 'piano', { noteDur = 0.5, gap = 0.12 } = {}) {
    if (this.ctx.state !== 'running') this.ctx.resume();
    let t = 0;
    for (const m of midis) {
      const at = t;
      setTimeout(() => this.play(m, instrument, noteDur), at * 1000);
      t += noteDur + gap;
    }
    return t;
  }

  // Short two-note sparkle for a correctly sung note.
  chime() {
    const t = this.ctx.currentTime;
    [[1319, 0], [1760, 0.09]].forEach(([f, dt]) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t + dt);
      g.gain.linearRampToValueAtTime(0.12, t + dt + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dt + 0.35);
      osc.connect(g).connect(this.master);
      osc.start(t + dt);
      osc.stop(t + dt + 0.4);
    });
  }

  // A soft, short bell tone scheduled `when` seconds from now. Quiet enough
  // that dozens can overlap (used by the Mirror Star finale).
  bell(midi, when = 0, amp = 0.07) {
    const t = this.ctx.currentTime + when;
    const f = midiToFreq(midi);
    for (const [mult, a, decay] of [[1, amp, 0.9], [2.01, amp * 0.35, 0.4], [3.0, amp * 0.12, 0.25]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * mult;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(a, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + decay + 0.05);
    }
  }

  // A warm drone on D (octaves plus a fifth) that swells in at `when`,
  // holds, and fades: the "AUM" the finale's notes fuse into.
  hum(rootMidi, when = 0, hold = 3.5) {
    const t = this.ctx.currentTime + when;
    const out = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(400, t);
    lp.frequency.linearRampToValueAtTime(1600, t + 1.6);
    lp.frequency.linearRampToValueAtTime(500, t + hold + 3);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.32, t + 1.2);
    out.gain.setValueAtTime(0.32, t + hold);
    out.gain.linearRampToValueAtTime(0, t + hold + 3);
    lp.connect(out).connect(this.master);
    for (const [semi, a, type] of [[-24, 0.5, 'sine'], [-12, 0.4, 'triangle'],
      [-5, 0.18, 'sine'], [0, 0.22, 'sine'], [12, 0.08, 'sine']]) {
      for (const detune of [-4, 4]) {
        const osc = this.ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = midiToFreq(rootMidi + semi);
        osc.detune.value = detune;
        const g = this.ctx.createGain();
        g.gain.value = a / 2;
        osc.connect(g).connect(lp);
        osc.start(t);
        osc.stop(t + hold + 3.1);
      }
    }
  }

  _playPiano(midi, duration) {
    let best = null;
    for (const m of this.buffers.keys()) {
      if (best === null || Math.abs(m - midi) < Math.abs(best - midi)) best = m;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.get(best);
    src.playbackRate.value = Math.pow(2, (midi - best) / 12);
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(1, t);
    g.gain.setValueAtTime(1, t + duration);
    g.gain.linearRampToValueAtTime(0, t + duration + 0.25);
    src.connect(g).connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.3);
  }

  _playEPiano(midi, duration) {
    const f = midiToFreq(midi);
    const t = this.ctx.currentTime;
    const out = this.ctx.createGain();
    out.gain.value = 0;
    out.connect(this.master);
    // A few decaying harmonics with a hint of detune gives a Rhodes-ish tone.
    const partials = [
      { mult: 1, amp: 0.55, decay: duration },
      { mult: 1.001, amp: 0.2, decay: duration },
      { mult: 2, amp: 0.14, decay: duration * 0.6 },
      { mult: 3, amp: 0.05, decay: duration * 0.35 },
      { mult: 4.05, amp: 0.025, decay: duration * 0.2 },
    ];
    for (const p of partials) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * p.mult;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(p.amp, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + p.decay);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + duration + 0.3);
    }
    out.gain.setValueAtTime(1, t);
    out.gain.setValueAtTime(1, t + duration);
    out.gain.linearRampToValueAtTime(0, t + duration + 0.25);
  }

  _playFlute(midi, duration) {
    const f = midiToFreq(midi);
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = f;
    const vibrato = this.ctx.createOscillator();
    vibrato.frequency.value = 5;
    const vibGain = this.ctx.createGain();
    vibGain.gain.value = f * 0.004; // ~7 cents of gentle vibrato
    vibrato.connect(vibGain).connect(osc.frequency);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.09);
    g.gain.setValueAtTime(0.35, t + duration - 0.1);
    g.gain.linearRampToValueAtTime(0, t + duration + 0.15);
    osc.connect(g).connect(this.master);
    osc.start(t);
    vibrato.start(t);
    osc.stop(t + duration + 0.2);
    vibrato.stop(t + duration + 0.2);
  }
}
