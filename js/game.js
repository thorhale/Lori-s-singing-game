// Key-aware 6-level sight-singing curriculum, melodic phrases, intervals,
// vibrato-friendly pitch matching, and accuracy analytics.

import {
  MAJOR_KEYS, KEY_BY_ID, spellInKey, prettyName, solfegeName, intervalName,
} from './notes.js';

export const NOTES_PER_ROUND = 10;
export const HOLD_TARGET_MS = 850;
export const TOLERANCES = { easy: 55, normal: 35, strict: 20 };

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_PENTACHORD = [0, 2, 4, 5, 7];

export const LEVELS = [
  {
    id: 1,
    roman: 'I',
    name: 'First Steps',
    blurb: 'Five-note do–re–mi–fa–sol in your natural key, moving stepwise.',
    kind: 'pentachord',
    notesCount: 10,
    maxLeap: 1,
  },
  {
    id: 2,
    roman: 'II',
    name: 'Full Octave',
    blurb: 'The complete major scale from do to high do, smooth and melodic.',
    kind: 'scale',
    notesCount: 10,
    maxLeap: 2,
  },
  {
    id: 3,
    roman: 'III',
    name: 'Triads & Skips',
    blurb: 'Chord arpeggios and playful 3rds, 4ths & 5ths across your range.',
    kind: 'skips',
    notesCount: 10,
    maxLeap: 4,
  },
  {
    id: 4,
    roman: 'IV',
    name: 'Sharps & Flats',
    blurb: 'Chromatic colors — both sharps rising and flats falling.',
    kind: 'chromatic',
    notesCount: 10,
    maxLeap: 4,
  },
  {
    id: 5,
    roman: 'V',
    name: 'Interval Ear',
    blurb: 'Named musical intervals from 2nds to octaves to train relative pitch.',
    kind: 'intervals',
    notesCount: 10,
  },
  {
    id: 6,
    roman: 'VI',
    name: 'Melodies',
    blurb: 'Sight-sing real musical phrases on a full staff — read ahead and sing the tune.',
    kind: 'melody',
    notesCount: 8,
  },
];

// Curated musical sight-singing phrases as scale-degree offsets (0=do..7=do', -1=low ti, -3=low sol).
const MELODY_TEMPLATES = [
  {
    title: 'Morning Walk',
    degrees: [0, 1, 2, 4, 2, 1, 0, 2, 4, 3, 2, 1, 0],
  },
  {
    title: 'Pastoral Arch',
    degrees: [0, 2, 4, 5, 4, 2, 1, 2, 4, 2, 1, 0],
  },
  {
    title: 'Bell Tower',
    degrees: [0, 4, 3, 2, 4, 5, 4, 2, 1, 2, 0],
  },
  {
    title: 'Gentle Climb',
    degrees: [0, 1, 2, 3, 4, 5, 4, 2, 3, 2, 1, 0],
  },
  {
    title: 'Evening Lullaby',
    degrees: [4, 2, 0, 1, 2, 4, 3, 2, 1, 2, 0],
  },
  {
    title: 'Golden Triad',
    degrees: [0, 2, 4, 7, 5, 4, 2, 3, 1, 0],
  },
];

// Chooses the best major key & tonic MIDI so that `do..sol` (or `do..do'`) sits
// comfortably centered inside [lowMidi, highMidi] with zero strain.
export function pickKeyForRange(lowMidi, highMidi, { span = 12, preferredKeyId = null } = {}) {
  const center = (lowMidi + highMidi) / 2;
  const candidates = preferredKeyId && KEY_BY_ID[preferredKeyId]
    ? [KEY_BY_ID[preferredKeyId]]
    : MAJOR_KEYS;

  let best = null;
  for (const key of candidates) {
    for (let oct = 2; oct <= 5; oct++) {
      const tonic = (oct + 1) * 12 + key.pc;
      const top = tonic + span;
      // Strongly prefer keys whose full span fits inside [lowMidi, highMidi].
      const under = Math.max(0, lowMidi - tonic);
      const over = Math.max(0, top - highMidi);
      const outsidePenalty = (under + over) * 6;
      const centerDist = Math.abs((tonic + top) / 2 - center);
      // Slight preference for fewer accidentals (C, G, F, D, Bb) when tied.
      const accPenalty = Math.abs(key.fifths) * 0.45;
      const cost = outsidePenalty + centerDist + accPenalty;
      if (!best || cost < best.cost) {
        best = { key, tonicMidi: tonic, cost };
      }
    }
  }
  return { key: best.key, tonicMidi: best.tonicMidi };
}

// Builds the note pool for a given level inside [lowMidi, highMidi].
export function levelPool(level, lowMidi, highMidi, keyChoice = null) {
  const span = level.kind === 'pentachord' ? 7 : 12;
  const { key, tonicMidi } = keyChoice ?? pickKeyForRange(lowMidi, highMidi, { span });

  if (level.kind === 'pentachord') {
    const notes = MAJOR_PENTACHORD
      .map((semi) => tonicMidi + semi)
      .filter((m) => m >= lowMidi && m <= highMidi);
    return notes.length >= 3 ? notes : MAJOR_PENTACHORD.map((s) => tonicMidi + s);
  }

  if (level.kind === 'scale') {
    const notes = [...MAJOR_SCALE, 12]
      .map((semi) => tonicMidi + semi)
      .filter((m) => m >= lowMidi && m <= highMidi);
    if (notes.length >= 5) return notes;
    // Narrow range fallback: take diatonic notes in range.
  }

  if (level.kind === 'chromatic') {
    const all = [];
    for (let m = lowMidi; m <= highMidi; m++) all.push(m);
    return all.length ? all : [tonicMidi];
  }

  // Diatonic notes in the chosen key across the singer's full range.
  const diatonicSet = new Set(MAJOR_SCALE.map((s) => (key.pc + s) % 12));
  const pool = [];
  for (let m = lowMidi; m <= highMidi; m++) {
    if (diatonicSet.has(((m % 12) + 12) % 12)) pool.push(m);
  }
  return pool.length ? pool : [tonicMidi];
}

// Helper: turn a scale degree (0..7 or negative) into MIDI from tonicMidi.
function degreeToMidi(tonicMidi, deg) {
  const oct = Math.floor(deg / 7);
  const idx = ((deg % 7) + 7) % 7;
  return tonicMidi + oct * 12 + MAJOR_SCALE[idx];
}

// Builds a complete round descriptor:
//   { key, tonicMidi, items: [{ midi, spelling, solfege, intervalLabel? }], phraseTitle? }
export function makeRound(level, lowMidi, highMidi, count = level.notesCount ?? NOTES_PER_ROUND) {
  const span = level.kind === 'pentachord' ? 7 : 12;
  const { key, tonicMidi } = pickKeyForRange(lowMidi, highMidi, { span });

  // --- Level 6: Musical sight-singing phrase
  if (level.kind === 'melody') {
    const template = MELODY_TEMPLATES[Math.floor(Math.random() * MELODY_TEMPLATES.length)];
    const notes = template.degrees.map((d) => {
      let m = degreeToMidi(tonicMidi, d);
      while (m > highMidi && m - 12 >= lowMidi) m -= 12;
      while (m < lowMidi && m + 12 <= highMidi) m += 12;
      return m;
    });
    const items = notes.map((midi) => {
      const spelling = spellInKey(midi, key);
      return {
        midi,
        spelling,
        solfege: solfegeName(midi, key.pc, { flats: spelling.accidental < 0 }),
      };
    });
    return { key, tonicMidi, items, notes, phraseTitle: template.title };
  }

  // --- Level 5: Named musical intervals
  if (level.kind === 'intervals') {
    const pool = levelPool({ kind: 'skips' }, lowMidi, highMidi, { key, tonicMidi });
    const targetIntervals = [2, 3, 4, 5, 7, 8, 9, 12]; // M2, m3, M3, P4, P5, m6, M6, P8
    const notes = [];
    // Always anchor first note on tonic (or closest pool note).
    let prev = pool.includes(tonicMidi) ? tonicMidi : pool[Math.floor(pool.length / 2)];
    notes.push(prev);

    for (let i = 1; i < count; i++) {
      const candidates = [];
      for (const iv of targetIntervals) {
        for (const sign of [1, -1]) {
          const m = prev + sign * iv;
          if (m >= lowMidi && m <= highMidi) candidates.push(m);
        }
      }
      const next = candidates.length
        ? candidates[Math.floor(Math.random() * candidates.length)]
        : pool[Math.floor(Math.random() * pool.length)];
      notes.push(next);
      prev = next;
    }

    const items = notes.map((midi, i) => {
      const diff = i === 0 ? null : midi - notes[i - 1];
      const preferFlats = diff != null ? diff < 0 : key.fifths < 0;
      const spelling = spellInKey(midi, key, { preferFlats });
      const dir = diff == null ? '' : diff > 0 ? '↑ ' : diff < 0 ? '↓ ' : '';
      return {
        midi,
        spelling,
        solfege: solfegeName(midi, key.pc, { flats: spelling.accidental < 0 }),
        intervalLabel: diff == null ? 'Anchor (do)' : `${dir}${intervalName(diff)}`,
      };
    });
    return { key, tonicMidi, items, notes };
  }

  // --- Levels 1-4: Musical random walk starting on tonic (or center)
  const pool = levelPool(level, lowMidi, highMidi, { key, tonicMidi });
  const notes = [];
  let idx = pool.indexOf(tonicMidi);
  if (idx === -1) idx = Math.floor(pool.length / 2);

  // For chromatic level, ensure at least 40% chromatic (out-of-key) notes with
  // BOTH rising sharps and falling flats so the singer truly practices both!
  const diatonicPcs = new Set(MAJOR_SCALE.map((s) => (key.pc + s) % 12));

  for (let i = 0; i < count; i++) {
    notes.push(pool[idx]);
    if (pool.length === 1) continue;
    const maxLeap = level.maxLeap ?? 2;
    const candidates = [];
    for (let j = 0; j < pool.length; j++) {
      if (j === idx) continue;
      if (Math.abs(j - idx) <= maxLeap) candidates.push(j);
    }
    if (level.kind === 'chromatic' && i % 2 === 0) {
      const chrom = candidates.filter((j) => !diatonicPcs.has(pool[j] % 12));
      if (chrom.length) {
        idx = chrom[Math.floor(Math.random() * chrom.length)];
        continue;
      }
    }
    idx = candidates[Math.floor(Math.random() * candidates.length)] ?? idx;
  }

  // Spell each note cleanly: chromatic notes rising use sharps, falling use flats!
  const items = notes.map((midi, i) => {
    const prev = i > 0 ? notes[i - 1] : midi;
    const preferFlats = level.kind === 'chromatic'
      ? (midi < prev ? true : midi > prev ? false : i % 2 === 1)
      : null;
    const spelling = spellInKey(midi, key, { preferFlats });
    return {
      midi,
      spelling,
      solfege: solfegeName(midi, key.pc, { flats: spelling.accidental < 0 }),
    };
  });

  return { key, tonicMidi, items, notes };
}

// Tracks one note attempt: vibrato-friendly in-tune hold accumulation plus
// intonation accuracy tracking (mean absolute cents while locked on pitch).
export class NoteMatcher {
  constructor(targetMidi, toleranceCents, { holdTargetMs = HOLD_TARGET_MS } = {}) {
    this.target = targetMidi;
    this.tol = toleranceCents;
    this.holdTargetMs = holdTargetMs;
    this.holdMs = 0;
    this.startTime = null;
    this.done = false;
    this._lastT = null;
    this.inTuneSamples = []; // absolute cents recorded while in tune
  }

  setTolerance(toleranceCents) {
    this.tol = toleranceCents;
  }

  // frame: { voiced, midiFloat, centerMidi } or { midiFloat } or null
  update(frame, now = performance.now()) {
    const dt = this._lastT == null ? 0 : Math.min(200, now - this._lastT);
    this._lastT = now;
    if (this.done) {
      return { state: 'done', progress: 1, cents: 0, liveCents: 0, avgCents: this.avgCentsError };
    }

    const voiced = frame && (frame.voiced !== false) && frame.midiFloat != null;
    if (!voiced) {
      // Gentle decay on brief dips instead of punishing instantaneous drops.
      this.holdMs = Math.max(0, this.holdMs - dt * 0.95);
      return {
        state: 'silent',
        progress: this.holdMs / this.holdTargetMs,
        cents: null,
        liveCents: null,
      };
    }

    if (this.startTime === null) this.startTime = now;
    const liveCents = 100 * (frame.midiFloat - this.target);
    const centerCents = frame.centerMidi != null
      ? 100 * (frame.centerMidi - this.target)
      : liveCents;

    // Vibrato-friendly evaluation: in tune if EITHER live pitch OR vibrato center
    // is within tolerance (and live pitch isn't wildly off by > 1.8x tol).
    const liveIn = Math.abs(liveCents) <= this.tol;
    const centerIn = Math.abs(centerCents) <= this.tol && Math.abs(liveCents) <= Math.max(75, this.tol * 2.1);

    if (liveIn || centerIn) {
      const effectiveCents = Math.abs(centerCents) < Math.abs(liveCents) ? centerCents : liveCents;
      this.inTuneSamples.push(Math.abs(effectiveCents));
      this.holdMs += dt;
      if (this.holdMs >= this.holdTargetMs) {
        this.done = true;
        return {
          state: 'done',
          progress: 1,
          cents: effectiveCents,
          liveCents,
          avgCents: this.avgCentsError,
        };
      }
      return {
        state: 'good',
        progress: this.holdMs / this.holdTargetMs,
        cents: effectiveCents,
        liveCents,
      };
    }

    this.holdMs = Math.max(0, this.holdMs - dt * 1.1);
    return {
      state: liveCents > 0 ? 'high' : 'low',
      progress: this.holdMs / this.holdTargetMs,
      cents: liveCents,
      liveCents,
    };
  }

  get timeToHitMs() {
    return this.startTime === null ? null : Math.max(0, this._lastT - this.startTime);
  }

  get avgCentsError() {
    if (!this.inTuneSamples.length) return null;
    const sum = this.inTuneSamples.reduce((a, b) => a + b, 0);
    return Math.round(sum / this.inTuneSamples.length);
  }
}

export function noteScore(timeToHitMs, streak, avgCents = null) {
  const speedBonus = timeToHitMs == null
    ? 0
    : Math.max(0, Math.round(45 - timeToHitMs / 220));
  const precisionBonus = avgCents == null
    ? 0
    : Math.max(0, Math.round(25 - avgCents));
  return 100 + speedBonus + precisionBonus + Math.min(50, streak * 10);
}

export function starsForRound(results) {
  const hit = results.filter((r) => !r.skipped);
  if (hit.length === 0) return 0;
  const hitRatio = hit.length / results.length;
  const avgTime = hit.reduce((a, r) => a + (r.timeMs ?? 3000), 0) / hit.length;
  if (hitRatio === 1 && avgTime < 4500) return 3;
  if (hitRatio >= 0.8) return 2;
  return 1;
}

export function summarize(results) {
  const hit = results.filter((r) => !r.skipped);
  const centsVals = hit.map((r) => r.avgCents).filter((c) => c != null);
  const slowest = [...hit].sort((a, b) => (b.timeMs ?? 0) - (a.timeMs ?? 0)).slice(0, 2);
  const skippedNotes = results.filter((r) => r.skipped).map((r) => r.label ?? prettyName(r.midi));
  const slowNotes = slowest
    .filter((r) => (r.timeMs ?? 0) > 4500)
    .map((r) => r.label ?? prettyName(r.midi));
  const needsWork = [...new Set([...skippedNotes, ...slowNotes])].slice(0, 3);

  return {
    hitCount: hit.length,
    total: results.length,
    avgTimeMs: hit.length
      ? hit.reduce((a, r) => a + (r.timeMs ?? 0), 0) / hit.length
      : null,
    avgCents: centsVals.length
      ? Math.round(centsVals.reduce((a, b) => a + b, 0) / centsVals.length)
      : null,
    needsWork,
  };
}
