// Studio-grade vocal pitch detection engine.
//
// Uses FFT-accelerated exact YIN (Cumulative Mean Normalized Difference Function,
// de Cheveigne & Kawahara 2002) over a 4096-sample buffer (W = 2048 window).
// Advantages over naive autocorrelation:
//   - No window-length decay bias (equal-length 2048-sample window at every lag)
//   - Immune to strong 2nd/3rd vocal harmonics and sub-octave jumps
//   - Cleanly covers deep bass (65 Hz) through high soprano (1250 Hz)
//   - ~15x faster than O(N^2) time-domain loops via zero-allocation radix-2 FFT
//   - Dual pitch output: fast live `midiFloat` (for smooth visual tracking) and
//     vibrato-centered `centerMidi` (for fair lock-in on natural vocal vibrato).

import { freqToMidiFloat } from './notes.js';

export const MIN_FREQ = 65;     // C2 (~65.4 Hz), below a low bass
export const MAX_FREQ = 1250;   // above a high soprano D6

const YIN_THRESHOLD = 0.14;
const YIN_FALLBACK_THRESHOLD = 0.22;
const FAST_MEDIAN_WINDOW = 3;
const CENTER_WINDOW_MS = 220;   // ~1.2 vibrato cycles at 5.5 Hz

// Sensitivity presets: base RMS gate before adaptive noise-floor clamping.
export const MIC_SENSITIVITY = {
  high:   0.0045, // very soft voices / quiet phone mics
  normal: 0.0085, // default balanced setting
  low:    0.018,  // noisier rooms / hot microphones
};

// Reusable zero-allocation radix-2 FFT workspace keyed by buffer size.
const fftWorkspaces = new Map();

function getWorkspace(N) {
  let ws = fftWorkspaces.get(N);
  if (ws) return ws;

  const bits = Math.round(Math.log2(N));
  const bitRev = new Uint32Array(N);
  for (let i = 0; i < N; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }

  const cos = new Float64Array(N >> 1);
  const sin = new Float64Array(N >> 1);
  for (let i = 0; i < (N >> 1); i++) {
    const ang = (-2 * Math.PI * i) / N;
    cos[i] = Math.cos(ang);
    sin[i] = Math.sin(ang);
  }

  ws = {
    N,
    bitRev,
    cos,
    sin,
    x: new Float64Array(N),
    prefix: new Float64Array(N + 1),
    ar: new Float64Array(N),
    ai: new Float64Array(N),
    br: new Float64Array(N),
    bi: new Float64Array(N),
    cmndf: new Float64Array((N >> 1) + 1),
  };
  fftWorkspaces.set(N, ws);
  return ws;
}

function fftInPlace(re, im, ws, inverse = false) {
  const { N, bitRev, cos, sin } = ws;
  for (let i = 0; i < N; i++) {
    const j = bitRev[i];
    if (j > i) {
      let tr = re[i]; re[i] = re[j]; re[j] = tr;
      let ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  const sign = inverse ? -1 : 1;
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let k = 0; k < half; k++) {
        const idx = k * step;
        const wr = cos[idx];
        const wi = sign * sin[idx];
        const even = i + k;
        const odd = even + half;
        const tr = wr * re[odd] - wi * im[odd];
        const ti = wr * im[odd] + wi * re[odd];
        re[odd] = re[even] - tr;
        im[odd] = im[even] - ti;
        re[even] += tr;
        im[even] += ti;
      }
    }
  }
  if (inverse) {
    const invN = 1 / N;
    for (let i = 0; i < N; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

// Pure, stateless FFT-YIN pitch detector (exported directly for unit/DSP tests).
// Accepts any power-of-2 Float32Array / Float64Array buffer (recommended 4096).
export function detectPitch(buf, sampleRate, {
  rmsGate = MIC_SENSITIVITY.normal,
  threshold = YIN_THRESHOLD,
  fallbackThreshold = YIN_FALLBACK_THRESHOLD,
  minFreq = MIN_FREQ,
  maxFreq = MAX_FREQ,
} = {}) {
  const N = buf.length;
  if (N < 512 || (N & (N - 1)) !== 0) {
    return { freq: null, rms: 0, clarity: 0 };
  }

  const ws = getWorkspace(N);
  const { x, prefix, ar, ai, br, bi, cmndf } = ws;

  // Remove DC offset and measure RMS in one pass.
  let mean = 0;
  for (let i = 0; i < N; i++) mean += buf[i];
  mean /= N;

  let energy = 0;
  prefix[0] = 0;
  for (let i = 0; i < N; i++) {
    const v = buf[i] - mean;
    x[i] = v;
    const sq = v * v;
    energy += sq;
    prefix[i + 1] = energy;
  }
  const rms = Math.sqrt(energy / N);
  if (rms < rmsGate) return { freq: null, rms, clarity: 0 };

  const W = N >> 1;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(W - 2, Math.floor(sampleRate / minFreq));
  if (maxLag <= minLag) return { freq: null, rms, clarity: 0 };

  // Compute exact cross-correlation r(tau) = sum_{j=0}^{W-1} x[j] * x[j + tau]
  // via FFT(a) * conj -> IFFT(conj(A) * B). Zero wrap-around for 0 <= tau <= W.
  for (let i = 0; i < W; i++) {
    ar[i] = x[i];
    ai[i] = 0;
  }
  for (let i = W; i < N; i++) {
    ar[i] = 0;
    ai[i] = 0;
  }
  for (let i = 0; i < N; i++) {
    br[i] = x[i];
    bi[i] = 0;
  }

  fftInPlace(ar, ai, ws, false);
  fftInPlace(br, bi, ws, false);

  // conj(A) * B = (ar - i*ai)(br + i*bi) = (ar*br + ai*bi) + i*(ar*bi - ai*br)
  for (let k = 0; k < N; k++) {
    const r = ar[k] * br[k] + ai[k] * bi[k];
    const im = ar[k] * bi[k] - ai[k] * br[k];
    ar[k] = r;
    ai[k] = im;
  }
  fftInPlace(ar, ai, ws, true);

  // YIN difference function & cumulative mean normalized difference function.
  const e0 = prefix[W];
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    const eTau = prefix[W + tau] - prefix[tau];
    const diff = Math.max(0, e0 + eTau - 2 * ar[tau]);
    runningSum += diff;
    cmndf[tau] = runningSum > 1e-12 ? (diff * tau) / runningSum : 1;
  }

  // Find the first valley below threshold (eliminates octave-down subharmonics).
  let bestTau = -1;
  let bestVal = 1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
      bestTau = tau;
      bestVal = cmndf[tau];
      break;
    }
  }

  // Fallback: accept the global minimum if strongly periodic.
  if (bestTau === -1) {
    let minVal = 1;
    let minIdx = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        minIdx = tau;
      }
    }
    if (minIdx !== -1 && minVal < fallbackThreshold) {
      bestTau = minIdx;
      bestVal = minVal;
    }
  }

  if (bestTau === -1) return { freq: null, rms, clarity: 0 };

  // Parabolic interpolation around bestTau for sub-sample precision (< 1 cent).
  let betterTau = bestTau;
  if (bestTau > minLag && bestTau < maxLag) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) betterTau = bestTau + shift;
    }
  }

  const freq = sampleRate / betterTau;
  if (!Number.isFinite(freq) || freq < minFreq || freq > maxFreq) {
    return { freq: null, rms, clarity: 0 };
  }
  const clarity = Math.max(0, Math.min(1, 1 - bestVal));
  return { freq, rms, clarity };
}

function rmsToLevel(rms) {
  if (rms <= 0.0005) return 0;
  // Perceptual curve: 0.005 -> ~0.18, 0.03 -> ~0.52, 0.15 -> ~1.0
  return Math.max(0, Math.min(1, Math.pow(rms / 0.14, 0.55)));
}

export class PitchEngine {
  constructor(audioContext, { testMode = false, sensitivity = 'normal' } = {}) {
    this.ctx = audioContext;
    this.testMode = testMode;
    this.sensitivity = sensitivity;
    this.analyser = null;
    this.stream = null;
    this.testOsc = null;
    this.testOsc2 = null;
    this.testVibOsc = null;
    this.testVibGain = null;
    this.testGain = null;
    this.testHarm2Gain = null;
    this.buf = null;

    this.fastRecent = [];    // recent raw midiFloat for responsive display
    this.voicedHistory = []; // { t, midiFloat } over CENTER_WINDOW_MS for vibrato center
    this.noiseFloor = 0.003; // adaptive ambient floor
    this.unvoicedFrames = 0;

    this.listeners = new Set();
    this.running = false;
    this.paused = false;
    this._raf = null;
  }

  setSensitivity(level) {
    if (MIC_SENSITIVITY[level] != null) this.sensitivity = level;
  }

  // Requests the microphone (or wires up the test oscillator) and starts analysis.
  async start() {
    if (!this.analyser) {
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0;
      this.buf = new Float32Array(this.analyser.fftSize);

      if (this.testMode) {
        this.testOsc = this.ctx.createOscillator();
        this.testOsc2 = this.ctx.createOscillator();
        this.testVibOsc = this.ctx.createOscillator();
        this.testVibGain = this.ctx.createGain();
        this.testHarm2Gain = this.ctx.createGain();
        this.testGain = this.ctx.createGain();

        this.testOsc.frequency.value = 220;
        this.testOsc2.frequency.value = 440;
        this.testVibOsc.frequency.value = 5.5;
        this.testVibGain.gain.value = 0;
        this.testHarm2Gain.gain.value = 0;
        this.testGain.gain.value = 0;

        this.testVibOsc.connect(this.testVibGain);
        this.testVibGain.connect(this.testOsc.frequency);
        this.testOsc.connect(this.testGain);
        this.testOsc2.connect(this.testHarm2Gain).connect(this.testGain);
        this.testGain.connect(this.analyser);

        this.testOsc.start();
        this.testOsc2.start();
        this.testVibOsc.start();
      } else {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        const src = this.ctx.createMediaStreamSource(this.stream);
        // Bandpass conditioning: removes sub-65Hz rumble/hum & harsh sibilance.
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 62;
        hp.Q.value = 0.707;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1750;
        lp.Q.value = 0.707;
        src.connect(hp).connect(lp).connect(this.analyser);
      }
    }

    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.paused = false;
    this._ensureLoop();
  }

  // Pauses CPU-heavy pitch polling when on non-singing screens while keeping
  // microphone permissions alive (avoids browser re-prompts).
  pause() {
    this.paused = true;
    this.running = false;
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    this.resetSmoothing();
  }

  resume() {
    if (!this.analyser) return;
    this.paused = false;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this._ensureLoop();
  }

  stop() {
    this.pause();
  }

  resetSmoothing() {
    this.fastRecent.length = 0;
    this.voicedHistory.length = 0;
    this.unvoicedFrames = 0;
  }

  _ensureLoop() {
    if (this.running || this.paused) return;
    this.running = true;
    const tick = () => {
      if (!this.running || this.paused) return;
      this._analyseFrame();
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  // cb receives a frame object on every tick:
  //   { voiced, freq, midiFloat, centerMidi, rms, level, clarity, vibratoCents }
  // When silent/unvoiced, `voiced` is false and pitch fields are null, while
  // `rms` and `level` still update for live mic input metering.
  onFrame(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  setTestTone(freq, volume = 0.5, { vibratoHz = 5.5, vibratoCents = 0, harmonic2 = 0 } = {}) {
    if (!this.testGain) return;
    const t = this.ctx.currentTime;
    if (freq) {
      this.testOsc.frequency.setValueAtTime(freq, t);
      this.testOsc2.frequency.setValueAtTime(freq * 2, t);
      this.testVibOsc.frequency.setValueAtTime(vibratoHz, t);
      const vibHzDev = vibratoCents > 0 ? freq * (Math.pow(2, vibratoCents / 1200) - 1) : 0;
      this.testVibGain.gain.setValueAtTime(vibHzDev, t);
      this.testHarm2Gain.gain.setValueAtTime(harmonic2, t);
    } else {
      this.testVibGain.gain.setValueAtTime(0, t);
    }
    this.testGain.gain.setValueAtTime(freq ? volume : 0, t);
  }

  _analyseFrame() {
    this.analyser.getFloatTimeDomainData(this.buf);
    const baseGate = MIC_SENSITIVITY[this.sensitivity] ?? MIC_SENSITIVITY.normal;
    // Adaptive gate rises gently in noisy rooms without exceeding 2.5x baseGate.
    const gate = this.testMode
      ? baseGate
      : Math.max(baseGate, Math.min(baseGate * 2.5, this.noiseFloor * 1.9));

    const { freq, rms, clarity } = detectPitch(this.buf, this.ctx.sampleRate, { rmsGate: gate });
    const level = rmsToLevel(rms);
    const now = performance.now();

    let frame;
    if (freq) {
      this.unvoicedFrames = 0;
      const rawMidi = freqToMidiFloat(freq);

      // Fast median for crisp, glitch-free live ribbon & ghost note.
      this.fastRecent.push(rawMidi);
      if (this.fastRecent.length > FAST_MEDIAN_WINDOW) this.fastRecent.shift();
      const sortedFast = [...this.fastRecent].sort((a, b) => a - b);
      const midiFloat = sortedFast[Math.floor(sortedFast.length / 2)];

      // Rolling ~220ms vibrato-centered pitch estimate.
      this.voicedHistory.push({ t: now, midiFloat });
      while (this.voicedHistory.length && this.voicedHistory[0].t < now - CENTER_WINDOW_MS) {
        this.voicedHistory.shift();
      }
      // Keep samples within 1.5 semitones of current pitch so glides/note jumps
      // snap quickly while natural vibrato (±50 cents) averages cleanly to center.
      const near = this.voicedHistory
        .map((h) => h.midiFloat)
        .filter((m) => Math.abs(m - midiFloat) <= 1.5)
        .sort((a, b) => a - b);
      let centerMidi = midiFloat;
      let vibratoCents = 0;
      if (near.length >= 4) {
        // Trimmed mean (drop outer 20% tails) is rock-solid on vibrato peaks.
        const trim = Math.floor(near.length * 0.2);
        const slice = near.slice(trim, near.length - trim);
        centerMidi = slice.reduce((a, b) => a + b, 0) / slice.length;
        vibratoCents = (near[near.length - 1] - near[0]) * 50; // approx ± amplitude
      }

      frame = {
        voiced: true,
        freq,
        midiFloat,
        centerMidi,
        rms,
        level,
        clarity,
        vibratoCents,
      };
    } else {
      this.unvoicedFrames += 1;
      // Gently adapt ambient noise floor during quiet frames.
      if (!this.testMode && rms < baseGate * 2.2) {
        this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
      }
      // Allow 2 dropped frames before clearing history (survives brief glottal dips).
      if (this.unvoicedFrames >= 3) {
        this.fastRecent.length = 0;
        this.voicedHistory.length = 0;
      }
      frame = {
        voiced: false,
        freq: null,
        midiFloat: null,
        centerMidi: null,
        rms,
        level,
        clarity: 0,
        vibratoCents: 0,
      };
    }

    for (const cb of this.listeners) cb(frame);
  }
}
