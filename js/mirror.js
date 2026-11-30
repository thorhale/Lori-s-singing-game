// The Mirror Star: interval "lines" that climb from D on one side and fall from
// D on the mirror side.
//
// Why D? On a piano keyboard the pattern of black keys is symmetric around D
// (and around G♯/A♭ on the opposite side of the octave). So if you start on D
// and step up by some interval, then start on D again and step *down* by the
// same interval, you trace mirror images — and the two sides meet again,
// usually on G♯ = A♭, six semitones away in either direction.
//
// Ascending arms are spelled with sharps and descending arms with flats:
// that is exactly how the order of sharps and the order of flats mirror each
// other on the line of fifths.

import { diatonicStep, noteName } from './notes.js';

export const MIRROR_CENTER_PC = 2; // D

// `dirs` are axial hex-grid directions for the 3D star: [ascending, descending].
// Right-hand rays ascend, left-hand rays (their mirror images) descend; the
// tritone sits on the vertical mirror axis itself.
export const MIRROR_LINES = [
  {
    id: 'chromatic', name: 'Chromatic', step: 1, arm: 6,
    color: '#cf8ae6', colorDesc: '#cf8ae6',
    dirs: [[1, -1], [0, -1]],
    blurb: 'Half steps up one side, half steps down the other.',
    meet: 'Both sides met on G♯ = A♭ — the note opposite D, where the mirror closes.',
  },
  {
    id: 'whole', name: 'Whole tones', step: 2, arm: 3,
    color: '#5ed49d', colorDesc: '#5ed49d',
    dirs: [[2, -1], [-1, -1]],
    blurb: 'Whole steps — dreamy and floating, with no home note.',
    meet: 'Three whole steps each way, and both sides land on G♯ = A♭.',
  },
  {
    id: 'minor3', name: 'Minor thirds', step: 3, arm: 2,
    color: '#4fd2cf', colorDesc: '#4fd2cf',
    dirs: [[1, 0], [-1, 0]],
    blurb: 'Two minor thirds up, two down — they meet halfway round.',
    meet: 'Up D–F–G♯, down D–B–A♭: the same far note from both sides.',
  },
  {
    id: 'major3', name: 'Major thirds', step: 4, arm: 2,
    color: '#ee8270', colorDesc: '#ee8270',
    dirs: [[1, 1], [-2, 1]],
    blurb: 'Big bright thirds — and a surprise on the way down.',
    meet: 'Up you sang F♯ then A♯; down you sang B♭ then G♭. Same notes, opposite order!',
  },
  {
    id: 'fifths', name: 'Fifths & fourths', step: 7, arm: 6,
    color: '#f2c46d', colorDesc: '#7fa8f4',
    dirs: [[0, 1], [-1, 1]],
    blurb: 'Fifths with sharps, then fourths with flats (folded into your range).',
    meet: 'Sharps going up (D A E B F♯ C♯ G♯), flats coming down (D G C F B♭ E♭ A♭) — mirror images that meet on G♯ = A♭.',
  },
  {
    // Not a ray but a chord: D major sung up, then its mirror image around D.
    // Inverting D–F♯–A around D gives D–B♭–G, which is G minor — and the same
    // fold turns every major chord into a minor one (A→Cm, E→Fm, …).
    // On the star these are D's neighbours on the major-third and fifth rays.
    id: 'chords', name: 'Chord twins', kind: 'chord', offsets: [0, 4, 7], arm: 2,
    color: '#f2c46d', colorDesc: '#7fa8f4', cells: ['major3', 'fifths'],
    blurb: 'Sing D major up, then its mirror twin — G minor — coming down.',
    meet: 'D–F♯–A mirrored around D is D–B♭–G: G minor. Every major chord has a minor twin this way — A major ↔ C minor, E major ↔ F minor, and so on round the circle.',
  },
  {
    id: 'tritone', name: 'Tritone', step: 6, arm: 1,
    color: '#f3ead8', colorDesc: '#f3ead8',
    dirs: [[1, -2], [-1, 2]],
    blurb: 'The mirror line itself: D straight to its opposite.',
    meet: 'Six half steps up or six down — it’s the same note. That’s the mirror.',
  },
];

// Signed offset (in semitones) of step k along an arm. Wide lines like the
// fifths fold into a singable window around D.
function armOffset(line, k, sign) {
  if (line.offsets) return sign * line.offsets[k];
  if (line.step !== 7) return sign * k * line.step;
  // Fifths/fourths fold into D−6..D+6 (the far end sits below D going down).
  let o = (((sign * k * 7) % 12) + 12) % 12;
  if (o > 6 || (o === 6 && sign < 0)) o -= 12;
  return o;
}

// Chooses the D that best centres a ±6 window in the singer's range.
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

// The path the singer follows: centre, up the ascending arm, back to centre,
// down the descending arm. Each entry names the star cell it lights.
export function buildMirrorSequence(line, range) {
  const d = pickCenterD(range);
  const path = [];
  for (const [arm, sign, flats] of [['asc', 1, false], ['desc', -1, true]]) {
    for (let k = 0; k <= line.arm; k++) {
      const midi = d + armOffset(line, k, sign);
      const { step, accidental } = diatonicStep(midi, { flats });
      path.push({
        midi, arm: k === 0 ? 'center' : arm, k,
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

// Text preview like "D E F♯ G♯ · D C B♭ A♭".
export function linePreview(line) {
  const { path } = buildMirrorSequence(line, { low: 55, high: 72 });
  const half = line.arm + 1;
  const names = path.map((p) => p.spelling.label);
  return `${names.slice(0, half).join(' ')}  ·  ${names.slice(half).join(' ')}`;
}

// Label for star cell k along an arm (beyond the sung part too).
export function cellLabelFor(line, k, sign) {
  const pc = (((MIRROR_CENTER_PC + sign * k * line.step) % 12) + 12) % 12;
  return prettyLabel(pc + 60, sign < 0);
}

export function cellPcFor(line, k, sign) {
  return (((MIRROR_CENTER_PC + sign * k * line.step) % 12) + 12) % 12;
}
