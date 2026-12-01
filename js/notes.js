// Note math: MIDI numbers <-> frequencies <-> names <-> key-aware staff positions.

export const A4_MIDI = 69;
export const A4_FREQ = 440;

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const LETTER_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

// Letter (0=C..6=B) and accidental (-1, 0, +1) for each pitch class.
const SHARP_SPELLING = [
  [0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0],
  [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0],
];
const FLAT_SPELLING = [
  [0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0],
  [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0],
];

// Common vocal major keys with standard key signatures.
// `fifths` > 0 = sharps (F C G D A), < 0 = flats (B E A D G).
export const MAJOR_KEYS = [
  { id: 'C',  pc: 0,  letter: 0, fifths:  0, label: 'C major' },
  { id: 'G',  pc: 7,  letter: 4, fifths:  1, label: 'G major' },
  { id: 'D',  pc: 2,  letter: 1, fifths:  2, label: 'D major' },
  { id: 'A',  pc: 9,  letter: 5, fifths:  3, label: 'A major' },
  { id: 'E',  pc: 4,  letter: 2, fifths:  4, label: 'E major' },
  { id: 'F',  pc: 5,  letter: 3, fifths: -1, label: 'F major' },
  { id: 'Bb', pc: 10, letter: 6, fifths: -2, label: 'B♭ major' },
  { id: 'Eb', pc: 3,  letter: 2, fifths: -3, label: 'E♭ major' },
  { id: 'Ab', pc: 8,  letter: 5, fifths: -4, label: 'A♭ major' },
];

export const KEY_BY_ID = Object.fromEntries(MAJOR_KEYS.map((k) => [k.id, k]));

// Order of sharps/flats by letter index (0=C..6=B).
export const SHARP_ORDER_LETTERS = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
export const FLAT_ORDER_LETTERS = [6, 2, 5, 1, 4, 0, 3];  // B E A D G C F

export function keyAccidentalsMap(fifths = 0) {
  const map = [0, 0, 0, 0, 0, 0, 0]; // per letter 0..6
  if (fifths > 0) {
    for (let i = 0; i < Math.min(7, fifths); i++) map[SHARP_ORDER_LETTERS[i]] = 1;
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(7, -fifths); i++) map[FLAT_ORDER_LETTERS[i]] = -1;
  }
  return map;
}

export function accGlyph(acc) {
  if (acc === 2) return '𝄪';
  if (acc === -2) return '♭♭';
  if (acc === 1) return '♯';
  if (acc === -1) return '♭';
  return '';
}

export function midiToFreq(midi) {
  return A4_FREQ * Math.pow(2, (midi - A4_MIDI) / 12);
}

export function freqToMidiFloat(freq) {
  return A4_MIDI + 12 * Math.log2(freq / A4_FREQ);
}

export function centsOff(freq, targetMidi) {
  return 100 * (freqToMidiFloat(freq) - targetMidi);
}

export function pcOf(midi) {
  return ((Math.round(midi) % 12) + 12) % 12;
}

export function isNatural(midi) {
  return SHARP_SPELLING[((midi % 12) + 12) % 12][1] === 0;
}

export function noteName(midi, { flats = false, octave = true } = {}) {
  const pc = ((midi % 12) + 12) % 12;
  const name = (flats ? FLAT_NAMES : SHARP_NAMES)[pc];
  return octave ? name + (Math.floor(midi / 12) - 1) : name;
}

export function prettyName(midi, { flats = false, octave = false } = {}) {
  return noteName(midi, { flats, octave }).replace('#', '♯').replace('b', '♭');
}

// Diatonic step index: C(-1)=0, each letter counts one step. Used for staff
// geometry, where adjacent line/space positions are one step apart.
export function diatonicStep(midi, { flats = false } = {}) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1; // scientific octave: C4 = MIDI 60
  const [letter, acc] = (flats ? FLAT_SPELLING : SHARP_SPELLING)[pc];
  return { step: octave * 7 + letter, accidental: acc, letter };
}

// Spells a MIDI note cleanly inside a key signature. Returns:
//   step: diatonic staff step
//   accidental: absolute accidental (-1, 0, +1)
//   displayAccidental: accidental symbol to render given the key signature
//     (0 = covered by key sig, 1 = ♯, -1 = ♭, 'nat' = ♮ cancellation)
//   label: e.g. 'F♯', 'B♭', 'E'
export function spellInKey(midi, key = KEY_BY_ID.C, { preferFlats = null } = {}) {
  const keyObj = typeof key === 'string' ? (KEY_BY_ID[key] ?? KEY_BY_ID.C) : (key ?? KEY_BY_ID.C);
  const sigMap = keyAccidentalsMap(keyObj.fifths);
  const pc = ((midi % 12) + 12) % 12;

  // Check if pc matches a diatonic degree of this key signature first.
  for (let letter = 0; letter < 7; letter++) {
    const keyPc = ((LETTER_PC[letter] + sigMap[letter]) % 12 + 12) % 12;
    if (keyPc === pc) {
      const acc = sigMap[letter];
      const octave = Math.round((midi - LETTER_PC[letter] - acc) / 12) - 1;
      return {
        step: octave * 7 + letter,
        accidental: acc,
        displayAccidental: 0,
        label: LETTER_NAMES[letter] + accGlyph(acc),
      };
    }
  }

  // Chromatic note outside the key: choose flat vs sharp cleanly.
  const useFlats = preferFlats != null ? preferFlats : keyObj.fifths < 0;
  const [letter, acc] = (useFlats ? FLAT_SPELLING : SHARP_SPELLING)[pc];
  const octave = Math.round((midi - LETTER_PC[letter] - acc) / 12) - 1;
  const displayAccidental = acc === sigMap[letter]
    ? 0
    : acc === 0 ? 'nat' : acc;
  return {
    step: octave * 7 + letter,
    accidental: acc,
    displayAccidental,
    label: LETTER_NAMES[letter] + accGlyph(acc),
  };
}

// Continuous vertical diatonic staff step for a floating-point MIDI pitch
// (used to glide the live sung-pitch ghost indicator smoothly on the staff).
export function continuousStaffStep(midiFloat, { flats = false } = {}) {
  const lo = Math.floor(midiFloat);
  const hi = lo + 1;
  const frac = midiFloat - lo;
  const sLo = diatonicStep(lo, { flats }).step;
  const sHi = diatonicStep(hi, { flats }).step;
  return sLo + (sHi - sLo) * frac;
}

// Movable-do solfege syllables (ascending sharps or descending flats).
const SOLFEGE_SHARP = ['do', 'di', 're', 'ri', 'mi', 'fa', 'fi', 'sol', 'si', 'la', 'li', 'ti'];
const SOLFEGE_FLAT = ['do', 'ra', 're', 'me', 'mi', 'fa', 'se', 'sol', 'le', 'la', 'te', 'ti'];

export function solfegeName(midi, tonicPc = 0, { flats = false } = {}) {
  const idx = (((Math.round(midi) - tonicPc) % 12) + 12) % 12;
  return (flats ? SOLFEGE_FLAT : SOLFEGE_SHARP)[idx];
}

const INTERVAL_NAMES = [
  'Unison', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd',
  'Perfect 4th', 'Tritone', 'Perfect 5th', 'Minor 6th', 'Major 6th',
  'Minor 7th', 'Major 7th', 'Octave',
];

export function intervalName(semitones) {
  const abs = Math.abs(Math.round(semitones));
  if (abs < INTERVAL_NAMES.length) return INTERVAL_NAMES[abs];
  const octs = Math.floor(abs / 12);
  const rem = abs % 12;
  if (rem === 0) return octs === 1 ? 'Octave' : `${octs} Octaves`;
  return `${INTERVAL_NAMES[rem]} + ${octs} oct`;
}

// Friendly vocal range classification based on midpoint & bounds.
export function voiceTypeForRange(lowMidi, highMidi) {
  const mid = (lowMidi + highMidi) / 2;
  if (mid >= 70) return 'Soprano';
  if (mid >= 65.5) return 'Mezzo-Soprano';
  if (mid >= 61.5) return 'Alto';
  if (mid >= 56.5) return 'Tenor';
  if (mid >= 51.5) return 'Baritone';
  return 'Bass';
}
