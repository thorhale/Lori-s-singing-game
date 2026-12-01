// Studio-grade reference audio engine:
//   - Sampled Salamander Grand Piano (CC-BY Alexander Holm) + warm E-piano + soft Flute
//   - Sample-accurate Web Audio clock scheduling (zero setTimeout jitter)
//   - Instant, click-free cancellation via stopPlayback() & stopFinale()
//   - Subtle procedural concert-hall reverb + safety dynamics limiter
//   - Musical in-key reward chime & warm toggleable tonic drone.

import { midiToFreq } from './notes.js';

// Salamander Grand Piano samples, spaced a minor third apart (max +/-1.5 st shift).
const PIANO_SAMPLES = {
  42: 'Fs2', 45: 'A2', 48: 'C3', 51: 'Ds3', 54: 'Fs3', 57: 'A3',
  60: 'C4', 63: 'Ds4', 66: 'Fs4', 69: 'A4', 72: 'C5', 75: 'Ds5',
  78: 'Fs5', 81: 'A5', 84: 'C6',
};

export const INSTRUMENT_INFO = [
  { id: 'piano', label: 'Grand Piano' },
  { id: 'epiano', label: 'Warm E-Piano' },
  { id: 'flute', label: 'Soft Flute' },
];

// Procedural warm acoustic room impulse response (~1.1s stereo tail).
function buildHallImpulse(ctx, seconds = 1.15) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // Smooth exponential envelope with brief pre-delay and warm damping.
      const env = i < sr * 0.012 ? 0 : Math.pow(1 - t, 2.8);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.72 + white * 0.28;
      data[i] = lp * env * 0.65;
    }
  }
  return buf;
}

export class Instruments {
  constructor(audioContext, { sampleBase = 'assets/samples/' } = {}) {
    this.ctx = audioContext;
    this.sampleBase = sampleBase;
    this.buffers = new Map();
    this.pianoReady = false;
    this._loading = null;

    // Master output stage: dry + subtle hall reverb -> soft limiter -> destination.
    this.limiter = audioContext.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 4;
    this.limiter.attack.value = 0.005;
    this.limiter.release.value = 0.12;
    this.limiter.connect(audioContext.destination);

    this.master = audioContext.createGain();
    this.master.gain.value = 0.88;
    this.master.connect(this.limiter);

    // Warm hall send (~18% wet).
    try {
      this.reverb = audioContext.createConvolver();
      this.reverb.buffer = buildHallImpulse(audioContext);
      this.reverbSend = audioContext.createGain();
      this.reverbSend.gain.value = 0.18;
      this.master.connect(this.reverbSend).connect(this.reverb).connect(this.limiter);
    } catch {
      // Convolver optional on stripped environments.
    }

    // Trackable playback buses so navigation / re-triggering cancels cleanly.
    this._seqBus = null;
    this._seqSources = new Set();
    this._seqTimers = [];

    this._finaleBus = null;
    this._finaleSources = new Set();

    // Persistent tonic drone state.
    this._drone = null; // { midi, bus, oscs[] }
  }

  loadPiano() {
    if (this.pianoReady) return Promise.resolve();
    this._loading ??= Promise.all(
      Object.entries(PIANO_SAMPLES).map(async ([midi, name]) => {
        const res = await fetch(this.sampleBase + name + '.mp3');
        if (!res.ok) throw new Error(`Sample ${name} HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(data);
        this.buffers.set(Number(midi), decoded);
      }),
    ).then(() => {
      this.pianoReady = this.buffers.size > 0;
    }).catch((err) => {
      this._loading = null;
      throw err;
    });
    return this._loading;
  }

  _ensureRunning() {
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _freshSeqBus() {
    this.stopPlayback();
    const bus = this.ctx.createGain();
    bus.gain.value = 1;
    bus.connect(this.master);
    this._seqBus = bus;
    return bus;
  }

  // Smoothly cancels any active reference sequence / arpeggio / note preview.
  stopPlayback() {
    for (const id of this._seqTimers) clearTimeout(id);
    this._seqTimers = [];

    const oldBus = this._seqBus;
    const oldSources = this._seqSources;
    this._seqBus = null;
    this._seqSources = new Set();

    if (oldBus) {
      const t = this.ctx.currentTime;
      try {
        oldBus.gain.cancelScheduledValues(t);
        oldBus.gain.setValueAtTime(oldBus.gain.value, t);
        oldBus.gain.linearRampToValueAtTime(0, t + 0.03);
      } catch { /* ignore */ }
      setTimeout(() => {
        for (const s of oldSources) {
          try { s.stop(); } catch { /* already stopped */ }
        }
        try { oldBus.disconnect(); } catch { /* ignore */ }
      }, 50);
    }
  }

  // Plays one MIDI note. `when` is seconds from now. `cancelPrevious` cancels
  // any running reference sequence when true.
  play(midi, instrument = 'piano', duration = 1.4, when = 0, {
    bus = this.master,
    gain = 1,
    trackSet = null,
    cancelPrevious = false,
  } = {}) {
    this._ensureRunning();
    const targetBus = cancelPrevious ? this._freshSeqBus() : bus;
    const tracker = cancelPrevious ? this._seqSources : trackSet;
    const startAt = this.ctx.currentTime + Math.max(0, when);

    if (instrument === 'piano' && this.buffers.size > 0) {
      this._playPiano(midi, duration, startAt, targetBus, gain, tracker);
    } else if (instrument === 'flute') {
      this._playFlute(midi, duration, startAt, targetBus, gain, tracker);
    } else {
      this._playEPiano(midi, duration, startAt, targetBus, gain, tracker);
    }
    return duration;
  }

  // Plays a softly rolled chord (e.g. tonic home chord).
  playChord(midis, instrument = 'piano', duration = 1.6, { roll = 0.03, cancelPrevious = true } = {}) {
    this._ensureRunning();
    const bus = cancelPrevious ? this._freshSeqBus() : this.master;
    const tracker = cancelPrevious ? this._seqSources : null;
    const gain = Math.min(0.85, 1.35 / Math.sqrt(Math.max(1, midis.length)));
    midis.forEach((m, i) => {
      this.play(m, instrument, duration, i * roll, { bus, gain, trackSet: tracker });
    });
    return duration + Math.max(0, midis.length - 1) * roll;
  }

  // Sample-accurate scheduled sequence (zero setTimeout audio jitter) with
  // full cancellation support and optional visual step callback.
  playSequence(midis, instrument = 'piano', { noteDur = 0.45, gap = 0.08, onStep = null } = {}) {
    this._ensureRunning();
    const bus = this._freshSeqBus();
    let t = 0;
    midis.forEach((m, idx) => {
      this.play(m, instrument, noteDur, t, { bus, gain: 0.95, trackSet: this._seqSources });
      if (onStep) {
        const ms = Math.round(t * 1000);
        this._seqTimers.push(setTimeout(() => onStep(idx, m), ms));
      }
      t += noteDur + gap;
    });
    return t;
  }

  // Musical harmonic sparkle tuned relative to the note the singer just nailed!
  chime(targetMidi = 69) {
    this._ensureRunning();
    // Place the sparkle comfortably in the upper treble register (E5..E6).
    let base = targetMidi;
    while (base < 76) base += 12;
    while (base > 88) base -= 12;
    const t = this.ctx.currentTime;
    const notes = [
      [midiToFreq(base), 0, 0.09, 0.42],
      [midiToFreq(base + 7), 0.065, 0.085, 0.48],
      [midiToFreq(base + 12), 0.13, 0.06, 0.55],
    ];
    for (const [f, dt, amp, decay] of notes) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t + dt);
      g.gain.linearRampToValueAtTime(amp, t + dt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dt + decay);
      osc.connect(g).connect(this.master);
      osc.start(t + dt);
      osc.stop(t + dt + decay + 0.05);
    }
  }

  // ----------------------------------------------------------------- drone

  startDrone(midi) {
    this._ensureRunning();
    if (this._drone && this._drone.midi === midi) return;
    this.stopDrone();

    const t = this.ctx.currentTime;
    const bus = this.ctx.createGain();
    bus.gain.setValueAtTime(0, t);
    bus.gain.linearRampToValueAtTime(0.18, t + 0.65);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 680;
    lp.Q.value = 0.7;
    lp.connect(bus).connect(this.master);

    // Place drone comfortably in low-mid anchor register (C3..B3).
    let root = midi;
    while (root > 59) root -= 12;
    while (root < 45) root += 12;

    const oscs = [];
    const layers = [
      [0, 0.45, 'triangle', -2.5],
      [0, 0.45, 'sine', 2.5],
      [7, 0.22, 'sine', 0],      // pure fifth warmth
      [12, 0.14, 'sine', -1.5],  // gentle octave halo
    ];
    for (const [semi, amp, type, detune] of layers) {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = midiToFreq(root + semi);
      osc.detune.value = detune;
      const g = this.ctx.createGain();
      g.gain.value = amp;
      osc.connect(g).connect(lp);
      osc.start(t);
      oscs.push(osc);
    }
    this._drone = { midi, root, bus, oscs };
  }

  stopDrone() {
    if (!this._drone) return;
    const { bus, oscs } = this._drone;
    this._drone = null;
    const t = this.ctx.currentTime;
    try {
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.linearRampToValueAtTime(0, t + 0.25);
    } catch { /* ignore */ }
    setTimeout(() => {
      for (const o of oscs) {
        try { o.stop(); } catch { /* ignore */ }
      }
      try { bus.disconnect(); } catch { /* ignore */ }
    }, 300);
  }

  isDroneActive() {
    return !!this._drone;
  }

  // ----------------------------------------------------------------- finale

  _ensureFinaleBus() {
    if (!this._finaleBus) {
      const bus = this.ctx.createGain();
      bus.gain.value = 1;
      bus.connect(this.master);
      this._finaleBus = bus;
    }
    return this._finaleBus;
  }

  stopFinale() {
    const oldBus = this._finaleBus;
    const oldSources = this._finaleSources;
    this._finaleBus = null;
    this._finaleSources = new Set();
    if (!oldBus) return;
    const t = this.ctx.currentTime;
    try {
      oldBus.gain.cancelScheduledValues(t);
      oldBus.gain.setValueAtTime(oldBus.gain.value, t);
      oldBus.gain.linearRampToValueAtTime(0, t + 0.12);
    } catch { /* ignore */ }
    setTimeout(() => {
      for (const s of oldSources) {
        try { s.stop(); } catch { /* ignore */ }
      }
      try { oldBus.disconnect(); } catch { /* ignore */ }
    }, 160);
  }

  // Soft bell tone scheduled `when` seconds from now (routed through finaleBus).
  bell(midi, when = 0, amp = 0.065) {
    this._ensureRunning();
    const bus = this._ensureFinaleBus();
    const t = this.ctx.currentTime + when;
    const f = midiToFreq(midi);
    for (const [mult, a, decay] of [[1, amp, 0.9], [2.005, amp * 0.32, 0.4], [3.0, amp * 0.1, 0.24]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * mult;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(a, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
      osc.connect(g).connect(bus);
      osc.start(t);
      osc.stop(t + decay + 0.05);
      this._finaleSources.add(osc);
      osc.onended = () => this._finaleSources.delete(osc);
    }
  }

  // Warm drone on D (octaves + fifth) that swells in and fades: the AUM hum.
  hum(rootMidi, when = 0, hold = 3.5) {
    this._ensureRunning();
    const bus = this._ensureFinaleBus();
    const t = this.ctx.currentTime + when;
    const out = this.ctx.createGain();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(380, t);
    lp.frequency.linearRampToValueAtTime(1500, t + 1.6);
    lp.frequency.linearRampToValueAtTime(480, t + hold + 3);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.3, t + 1.2);
    out.gain.setValueAtTime(0.3, t + hold);
    out.gain.linearRampToValueAtTime(0, t + hold + 3);
    lp.connect(out).connect(bus);
    for (const [semi, a, type] of [[-24, 0.45, 'sine'], [-12, 0.38, 'triangle'],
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
        this._finaleSources.add(osc);
        osc.onended = () => this._finaleSources.delete(osc);
      }
    }
  }

  // -------------------------------------------------------------- voices

  _track(src, tracker) {
    if (!tracker) return;
    tracker.add(src);
    src.onended = () => tracker.delete(src);
  }

  _playPiano(midi, duration, t, bus, gain, tracker) {
    let best = null;
    for (const m of this.buffers.keys()) {
      if (best === null || Math.abs(m - midi) < Math.abs(best - midi)) best = m;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.get(best);
    src.playbackRate.value = Math.pow(2, (midi - best) / 12);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.006);
    g.gain.setValueAtTime(gain, t + Math.max(0.02, duration));
    g.gain.linearRampToValueAtTime(0, t + duration + 0.28);
    src.connect(g).connect(bus);
    src.start(t);
    src.stop(t + duration + 0.32);
    this._track(src, tracker);
  }

  _playEPiano(midi, duration, t, bus, gain, tracker) {
    const f = midiToFreq(midi);
    const out = this.ctx.createGain();
    out.gain.setValueAtTime(0.001, t);
    out.gain.linearRampToValueAtTime(gain, t + 0.008);
    out.gain.setValueAtTime(gain, t + Math.max(0.02, duration));
    out.gain.linearRampToValueAtTime(0, t + duration + 0.28);
    out.connect(bus);
    const partials = [
      { mult: 1, amp: 0.52, decay: duration + 0.1 },
      { mult: 1.0012, amp: 0.18, decay: duration + 0.1 },
      { mult: 2, amp: 0.13, decay: duration * 0.65 },
      { mult: 3, amp: 0.045, decay: duration * 0.35 },
      { mult: 4.03, amp: 0.02, decay: duration * 0.2 },
    ];
    for (const p of partials) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * p.mult;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(p.amp, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(0.08, p.decay));
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + duration + 0.32);
      this._track(osc, tracker);
    }
  }

  _playFlute(midi, duration, t, bus, gain, tracker) {
    const f = midiToFreq(midi);
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = f;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(3500, f * 3.5);
    const vibrato = this.ctx.createOscillator();
    vibrato.frequency.value = 5.2;
    const vibGain = this.ctx.createGain();
    vibGain.gain.setValueAtTime(0, t);
    vibGain.gain.linearRampToValueAtTime(f * 0.0035, t + 0.25);
    vibrato.connect(vibGain).connect(osc.frequency);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.36 * gain, t + 0.09);
    g.gain.setValueAtTime(0.36 * gain, t + Math.max(0.12, duration - 0.1));
    g.gain.linearRampToValueAtTime(0, t + duration + 0.18);
    osc.connect(lp).connect(g).connect(bus);
    osc.start(t);
    vibrato.start(t);
    osc.stop(t + duration + 0.22);
    vibrato.stop(t + duration + 0.22);
    this._track(osc, tracker);
    this._track(vibrato, tracker);
  }
}
