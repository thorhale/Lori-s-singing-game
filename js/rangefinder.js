// Range-finder logic: detect a steadily held note, resilient to natural
// vocal vibrato and brief microphone dropouts.

import { voiceTypeForRange } from './notes.js';

const HOLD_MS = 1100;        // cumulative steady hold time to lock
const IQR_CENTS_LIMIT = 85;  // interquartile spread tolerance (absorbs vibrato + outliers)
const SILENCE_GRACE_MS = 180;

export const DEFAULT_RANGE = { low: 55 /* G3 */, high: 74 /* D5 */ };
export const MIN_RANGE_SEMITONES = 7;

export class HeldNoteDetector {
  constructor() {
    this.frames = [];      // { t, midiFloat }
    this.locked = null;
    this.holdMs = 0;
    this._lastT = null;
    this._lastVoicedT = null;
  }

  // frame: { voiced, midiFloat, centerMidi } or { midiFloat } or null
  update(frame, now = performance.now()) {
    const dt = this._lastT == null ? 0 : Math.min(200, now - this._lastT);
    this._lastT = now;

    if (this.locked !== null) {
      return { locked: true, midi: this.locked, midiFloat: this.locked, progress: 1 };
    }

    const voiced = frame && (frame.voiced !== false) && frame.midiFloat != null;
    if (!voiced) {
      // Allow brief breath/glottal dips before decaying progress.
      if (this._lastVoicedT == null || now - this._lastVoicedT > SILENCE_GRACE_MS) {
        this.frames.length = 0;
        this.holdMs = Math.max(0, this.holdMs - dt * 1.4);
      }
      return {
        locked: false,
        midi: this.frames.length ? Math.round(this._median()) : null,
        midiFloat: this.frames.length ? this._median() : null,
        progress: this.holdMs / HOLD_MS,
      };
    }

    this._lastVoicedT = now;
    const pitch = frame.centerMidi ?? frame.midiFloat;
    this.frames.push({ t: now, midiFloat: pitch });
    while (this.frames.length && this.frames[0].t < now - 700) {
      this.frames.shift();
    }

    const vals = this.frames.map((f) => f.midiFloat).sort((a, b) => a - b);
    const n = vals.length;
    const median = vals[Math.floor(n / 2)];
    const q1 = vals[Math.floor(n * 0.2)];
    const q3 = vals[Math.min(n - 1, Math.floor(n * 0.8))];
    const spreadCents = (q3 - q1) * 100;

    if (spreadCents <= IQR_CENTS_LIMIT && Math.abs(pitch - median) * 100 <= 95) {
      this.holdMs = Math.min(HOLD_MS, this.holdMs + dt);
      if (this.holdMs >= HOLD_MS && n >= 6) {
        this.locked = Math.round(median);
        return { locked: true, midi: this.locked, midiFloat: median, progress: 1 };
      }
    } else {
      // Singer moved to a new pitch: keep only the newest 200ms and decay gently.
      this.frames = this.frames.filter((f) => f.t > now - 200);
      this.holdMs = Math.max(0, this.holdMs - dt * 1.6);
    }

    return {
      locked: false,
      midi: Math.round(median),
      midiFloat: median,
      progress: Math.min(1, this.holdMs / HOLD_MS),
    };
  }

  _median() {
    const vals = this.frames.map((f) => f.midiFloat).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  }

  reset() {
    this.frames.length = 0;
    this.locked = null;
    this.holdMs = 0;
    this._lastT = null;
    this._lastVoicedT = null;
  }
}

// Turns raw low/high locks into a comfortable exercise range (trims 1 semitone
// off each strained edge when the singer has generous range).
export function buildRange(lowMidi, highMidi) {
  let lo = Math.min(lowMidi, highMidi);
  let hi = Math.max(lowMidi, highMidi);
  let low = hi - lo >= 11 ? lo + 1 : lo;
  let high = hi - lo >= 11 ? hi - 1 : hi;
  if (high - low < MIN_RANGE_SEMITONES) {
    const mid = Math.round((low + high) / 2);
    low = mid - Math.ceil(MIN_RANGE_SEMITONES / 2);
    high = mid + Math.ceil(MIN_RANGE_SEMITONES / 2);
  }
  return {
    low,
    high,
    voiceType: voiceTypeForRange(low, high),
  };
}
