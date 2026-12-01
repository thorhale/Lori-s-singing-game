// The Mirror Star: interval "lines" that climb from D on one side and fall from
// D on the mirror side (inspired by Aureo Puerta Carreno's "The Secret Pattern of Music").

import { diatonicStep, noteName } from './notes.js';

export const MIRROR_CENTER_PC = 2; // D

export const MIRROR_LINES = [
  {
    id: 'chromatic', name: 'Chromatic', step: 1, arm: 6,
    color: '#d494ee', colorDesc: '#d494ee',
    dirs: [[1, -1], [0, -1]],
    blurb: 'Half steps up one side, half steps down the other.',
    meet: 'Both sides met on G♯ = A♭ — the note opposite D, where the mirror closes.',
  },
  {
    id: 'whole', name: 'Whole Tones', step: 2, arm: 3,
    color: '#5ad8a0', colorDesc: '#5ad8a0',
    dirs: [[2, -1], [-1, -1]],
    blurb: 'Whole steps — dreamy and floating, with no home note.',
    meet: 'Three whole steps each way, and both sides land on G♯ = A♭.',
  },
  {
    id: 'minor3', name: 'Minor Thirds', step: 3, arm: 2,
    color: '#52d6d3', colorDesc: '#52d6d3',
    dirs: [[1, 0], [-1, 0]],
    blurb: 'Two minor thirds up, two down — they meet halfway round.',
    meet: 'Up D–F–G♯, down D–B–A♭: the same far note from both sides.',
  },
  {
    id: 'major3', name: 'Major Thirds', step: 4, arm: 2,
    color: '#f28c7a', colorDesc: '#f28c7a',
    dirs: [[1, 1], [-2, 1]],
    blurb: 'Big bright thirds — and a surprise on the way down.',
    meet: 'Up you sang F♯ then A♯; down you sang B♭ then G♭. Same notes, opposite order!',
  },
  {
    id: 'fifths', name: 'Fifths & Fourths', step: 7, arm: 6,
    color: '#f0c674', colorDesc: '#80aef8',
    dirs: [[0, 1], [-1, 1]],
    blurb: 'Fifths with sharps, then fourths with flats (folded into your range).',
    meet: 'Sharps going up (D A E B F♯ C♯ G♯), flats coming down (D G C F B♭ E♭ A♭) — mirror images that meet on G♯ = A♭.',
  },
  {
    id: 'chords', name: 'Chord Twins', kind: 'chord', offsets: [0, 4, 7], arm: 2,
    color: '#f0c674', colorDesc: '#80aef8', cells: ['major3', 'fifths'],
    blurb: 'Sing D major up, then its mirror twin — G minor — coming down.',
    meet: 'D–F♯–A mirrored around D is D–B♭–G: G minor. Every major chord has a minor twin across D!',
  },
  {
    id: 'tritone', name: 'Tritone Axis', step: 6, arm: 1,
    color: '#faf2e1', colorDesc: '#faf2e1',
    dirs: [[1, -2], [-1, 2]],
    blurb: 'The mirror line itself: D straight to its opposite.',
    meet: 'Six half steps up or six down — it’s the exact same note. That’s the mirror axis.',
  },
];

// Mirrors any pitch class across D (pc = 2): 2*2 - pc (mod 12).
export function mirrorTwinPc(pc) {
  return (((4 - pc) % 12) + 12) % 12;
}

function armOffset(line, k, sign) {
  if (line.offsets) return sign * line.offsets[k];
  if (line.step !== 7) return sign * k * line.step;
  let o = (((sign * k * 7) % 12) + 12) % 12;
  if (o > 6 || (o === 6 && sign < 0)) o -= 12;
  return o;
}

export function pickCenterD(range) {
  const center = (range.low + range.high) / 2;
  let best = 62;
  for (let m = MIRROR_CENTER_PC; m <= 96; m += 12) {
    if (Math.abs(m - center) < Math.abs(best - center)) best = m;
  }
  return best;
}

function prettyLabel(midi, flats) {
  return noteName(midi, { flats, octave: false }).replace('#', '♯').replace('b', '♭');
}

export function buildMirrorSequence(line, range) {
  const d = pickCenterD(range);
  const path = [];
  for (const [arm, sign, flats] of [['asc', 1, false], ['desc', -1, true]]) {
    for (let k = 0; k <= line.arm; k++) {
      const midi = d + armOffset(line, k, sign);
      const { step, accidental } = diatonicStep(midi, { flats });
      path.push({
        midi,
        arm: k === 0 ? 'center' : arm,
        k,
        spelling: { step, accidental, label: prettyLabel(midi, flats) },
      });
    }
  }
  return {
    centerMidi: d,
    path,
    notes: path.map((p) => p.midi),
    spellings: path.map((p) => p.spelling),
  };
}

export function linePreview(line) {
  const { path } = buildMirrorSequence(line, { low: 55, high: 72 });
  const half = line.arm + 1;
  const names = path.map((p) => p.spelling.label);
  return `${names.slice(0, half).join(' ')}  ·  ${names.slice(half).join(' ')}`;
}

export function cellLabelFor(line, k, sign) {
  const pc = (((MIRROR_CENTER_PC + sign * k * line.step) % 12) + 12) % 12;
  return prettyLabel(pc + 60, sign < 0);
}

export function cellPcFor(line, k, sign) {
  return (((MIRROR_CENTER_PC + sign * k * line.step) % 12) + 12) % 12;
}
