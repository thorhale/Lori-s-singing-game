// Scales, church modes, and guided vocal warm-ups with smart enharmonic
// root spelling and authentic ascending/descending melodic minor.

import { LETTER_NAMES, LETTER_PC, accGlyph, noteName } from './notes.js';

export const SCALES = [
  {
    id: 'major', name: 'Major', category: 'Essential Scales',
    short: 'Bright and open — the foundational “do–re–mi”.',
    intervals: [0, 2, 4, 5, 7, 9, 11, 12],
  },
  {
    id: 'natminor', name: 'Natural Minor', category: 'Essential Scales',
    short: 'Reflective, lyrical, and expressive.',
    intervals: [0, 2, 3, 5, 7, 8, 10, 12],
  },
  {
    id: 'majpent', name: 'Major Pentatonic', category: 'Essential Scales',
    short: 'Five resonant notes — joyful and effortless to sing.',
    intervals: [0, 2, 4, 7, 9, 12],
    letters: [0, 1, 2, 4, 5, 7],
  },
  {
    id: 'minpent', name: 'Minor Pentatonic', category: 'Essential Scales',
    short: 'Soulful five-note color of folk, rock, and blues.',
    intervals: [0, 3, 5, 7, 10, 12],
    letters: [0, 2, 3, 4, 6, 7],
  },
  {
    id: 'blues', name: 'Blues Scale', category: 'Essential Scales',
    short: 'Minor pentatonic infused with the expressive blue ♭5.',
    intervals: [0, 3, 5, 6, 7, 10, 12],
    letters: [0, 2, 3, 4, 4, 6, 7],
  },
  {
    id: 'harmonic', name: 'Harmonic Minor', category: 'Essential Scales',
    short: 'Minor with a dramatic augmented-second pull to the tonic.',
    intervals: [0, 2, 3, 5, 7, 8, 11, 12],
  },
  {
    id: 'melodic', name: 'Melodic Minor', category: 'Essential Scales',
    short: 'Raised 6th & 7th rising, smooth natural minor falling.',
    intervals: [0, 2, 3, 5, 7, 9, 11, 12],
    descIntervals: [12, 10, 8, 7, 5, 3, 2, 0],
  },

  {
    id: 'ionian', name: 'Ionian', category: 'The 7 Modes',
    short: 'Mode I — identical to Major. Warm and radiant.',
    intervals: [0, 2, 4, 5, 7, 9, 11, 12],
  },
  {
    id: 'dorian', name: 'Dorian', category: 'The 7 Modes',
    short: 'Mode II — minor with a hopeful, jazzy raised 6th.',
    intervals: [0, 2, 3, 5, 7, 9, 10, 12],
  },
  {
    id: 'phrygian', name: 'Phrygian', category: 'The 7 Modes',
    short: 'Mode III — dark and flamenco-tinted with a flat 2nd.',
    intervals: [0, 1, 3, 5, 7, 8, 10, 12],
  },
  {
    id: 'lydian', name: 'Lydian', category: 'The 7 Modes',
    short: 'Mode IV — cinematic and weightless with a raised 4th.',
    intervals: [0, 2, 4, 6, 7, 9, 11, 12],
  },
  {
    id: 'mixolydian', name: 'Mixolydian', category: 'The 7 Modes',
    short: 'Mode V — major with a relaxed, folk-rock flat 7th.',
    intervals: [0, 2, 4, 5, 7, 9, 10, 12],
  },
  {
    id: 'aeolian', name: 'Aeolian', category: 'The 7 Modes',
    short: 'Mode VI — identical to Natural Minor.',
    intervals: [0, 2, 3, 5, 7, 8, 10, 12],
  },
  {
    id: 'locrian', name: 'Locrian', category: 'The 7 Modes',
    short: 'Mode VII — tense and enigmatic with a diminished 5th.',
    intervals: [0, 1, 3, 5, 6, 8, 10, 12],
  },
];

// Guided vocal warm-up patterns (transpose smoothly across the singer's range).
export const WARMUPS = [
  {
    id: 'five-tone',
    name: '5-Tone Silk',
    blurb: 'Gentle stepwise 1–2–3–4–5–4–3–2–1 to wake up resonance.',
    pattern: [0, 2, 4, 5, 7, 5, 4, 2, 0],
    span: 7,
  },
  {
    id: 'triad',
    name: 'Golden Triad',
    blurb: 'Clean 1–3–5–3–1 arpeggio for crisp vocal alignment.',
    pattern: [0, 4, 7, 4, 0],
    span: 7,
  },
  {
    id: 'octave-arpeggio',
    name: 'Octave Bloom',
    blurb: 'Full 1–3–5–8–5–3–1 sweep to connect chest and head voice.',
    pattern: [0, 4, 7, 12, 7, 4, 0],
    span: 12,
  },
  {
    id: 'thirds',
    name: 'Dancing Thirds',
    blurb: 'Skipping 1–3–2–4–3–5–4–2–1 for vocal agility and precision.',
    pattern: [0, 4, 2, 5, 4, 7, 5, 2, 0],
    span: 7,
  },
];

// Candidate root spellings per pitch class so scales pick the cleanest spelling
// (minimizing double accidentals and awkward E#/B#/Fb/Cb spellings).
const ROOT_CANDIDATES = [
  [{ pc: 0, letter: 0, name: 'C' }],
  [{ pc: 1, letter: 1, name: 'D♭' }, { pc: 1, letter: 0, name: 'C♯' }],
  [{ pc: 2, letter: 1, name: 'D' }],
  [{ pc: 3, letter: 2, name: 'E♭' }, { pc: 3, letter: 1, name: 'D♯' }],
  [{ pc: 4, letter: 2, name: 'E' }],
  [{ pc: 5, letter: 3, name: 'F' }],
  [{ pc: 6, letter: 3, name: 'F♯' }, { pc: 6, letter: 4, name: 'G♭' }],
  [{ pc: 7, letter: 4, name: 'G' }],
  [{ pc: 8, letter: 5, name: 'A♭' }, { pc: 8, letter: 4, name: 'G♯' }],
  [{ pc: 9, letter: 5, name: 'A' }],
  [{ pc: 10, letter: 6, name: 'B♭' }],
  [{ pc: 11, letter: 6, name: 'B' }, { pc: 11, letter: 0, name: 'C♭' }],
];

export const ROOT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

function spellWithRoot(root, intervals, letterOffsets) {
  let penalty = 0;
  const degrees = intervals.map((iv, k) => {
    const letterIndex = (root.letter + letterOffsets[k]) % 7;
    const targetPc = (root.pc + iv) % 12;
    let acc = targetPc - LETTER_PC[letterIndex];
    if (acc > 6) acc -= 12;
    else if (acc < -6) acc += 12;
    if (Math.abs(acc) >= 2) penalty += 100;
    else if (Math.abs(acc) === 1) {
      // Penalize awkward white-key enharmonics (E#, B#, Fb, Cb).
      const isAwkward = (letterIndex === 2 && acc === 1) || (letterIndex === 6 && acc === 1)
        || (letterIndex === 3 && acc === -1) || (letterIndex === 0 && acc === -1);
      penalty += isAwkward ? 12 : 1;
    }
    return { letterIndex, acc, label: LETTER_NAMES[letterIndex] + accGlyph(acc) };
  });
  return { root, degrees, penalty };
}

function chooseBestRootSpelling(rootPc, def, intervals) {
  const candidates = ROOT_CANDIDATES[((rootPc % 12) + 12) % 12];
  const letterOffsets = def.letters ?? intervals.map((_, k) => k);
  let best = null;
  for (const cand of candidates) {
    const res = spellWithRoot(cand, intervals, letterOffsets);
    if (!best || res.penalty < best.penalty) best = res;
  }
  return best;
}

function stepFor(midi, letterIndex, acc) {
  const octave = Math.round((midi - LETTER_PC[letterIndex] - acc) / 12) - 1;
  return octave * 7 + letterIndex;
}

export function stepPattern(intervals) {
  const map = { 1: 'H', 2: 'W', 3: 'W½' };
  const steps = [];
  for (let i = 1; i < intervals.length; i++) {
    steps.push(map[intervals[i] - intervals[i - 1]] ?? `${intervals[i] - intervals[i - 1]}st`);
  }
  return steps.join('–');
}

export function pickRootMidi(rootPc, span, range) {
  const center = (range.low + range.high) / 2;
  let best = 60 + (((rootPc % 12) + 12) % 12);
  let bestCost = Infinity;
  for (let m = ((rootPc % 12) + 12) % 12; m <= 96; m += 12) {
    const under = Math.max(0, range.low - m);
    const over = Math.max(0, m + span - range.high);
    const cost = (under + over) * 5 + Math.abs(m + span / 2 - center);
    if (cost < bestCost) {
      bestCost = cost;
      best = m;
    }
  }
  return best;
}

export function buildScaleSequence(rootPc, def, range, { upDown = true } = {}) {
  const span = def.intervals[def.intervals.length - 1];
  const rootMidi = pickRootMidi(rootPc, span, range);
  const { root, degrees: ascDeg } = chooseBestRootSpelling(rootPc, def, def.intervals);

  const ascNotes = def.intervals.map((i) => rootMidi + i);
  const ascSpell = ascNotes.map((m, k) => ({
    step: stepFor(m, ascDeg[k].letterIndex, ascDeg[k].acc),
    accidental: ascDeg[k].acc,
    label: ascDeg[k].label,
  }));

  if (!upDown) {
    return { rootMidi, rootName: root.name, notes: ascNotes, spellings: ascSpell };
  }

  // Authentic descending melodic minor lowers 7th and 6th back to natural minor.
  if (def.descIntervals) {
    const descIvs = def.descIntervals.slice(1); // omit duplicate top octave
    const descLetterOffsets = [6, 5, 4, 3, 2, 1, 0];
    const { degrees: descDeg } = spellWithRoot(root, descIvs, descLetterOffsets);
    const descNotes = descIvs.map((i) => rootMidi + i);
    const descSpell = descNotes.map((m, k) => ({
      step: stepFor(m, descDeg[k].letterIndex, descDeg[k].acc),
      accidental: descDeg[k].acc,
      label: descDeg[k].label,
    }));
    return {
      rootMidi,
      rootName: root.name,
      notes: ascNotes.concat(descNotes),
      spellings: ascSpell.concat(descSpell),
    };
  }

  return {
    rootMidi,
    rootName: root.name,
    notes: ascNotes.concat(ascNotes.slice(0, -1).reverse()),
    spellings: ascSpell.concat(ascSpell.slice(0, -1).reverse()),
  };
}

export function scaleTitle(rootPc, def) {
  const { root } = chooseBestRootSpelling(rootPc, def, def.intervals);
  return `${root.name} ${def.name}`;
}

// Builds a warm-up pattern at a specific starting MIDI root.
export function buildWarmupSequence(warmup, rootMidi) {
  const rootPc = ((rootMidi % 12) + 12) % 12;
  const majorRef = SCALES[0];
  const { root, degrees } = chooseBestRootSpelling(rootPc, majorRef, majorRef.intervals);
  const ivToDeg = new Map(majorRef.intervals.map((iv, k) => [iv, degrees[k]]));

  const notes = warmup.pattern.map((iv) => rootMidi + iv);
  const spellings = notes.map((m, i) => {
    const iv = warmup.pattern[i];
    const d = ivToDeg.get(iv);
    return {
      step: stepFor(m, d.letterIndex, d.acc),
      accidental: d.acc,
      label: d.label,
    };
  });
  return { rootMidi, rootName: root.name, notes, spellings };
}

export { noteName };
