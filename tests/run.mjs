// Comprehensive zero-dependency unit, DSP, music-theory, curriculum, and analytics test suite.
// Run with: npm test  (node --test tests/run.mjs)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectPitch, MIC_SENSITIVITY } from '../js/pitch.js';
import {
  midiToFreq, freqToMidiFloat, centsOff, spellInKey, KEY_BY_ID, solfegeName,
  intervalName, voiceTypeForRange,
} from '../js/notes.js';
import { HeldNoteDetector, buildRange } from '../js/rangefinder.js';
import {
  LEVELS, TOLERANCES, pickKeyForRange, levelPool, makeRound,
  NoteMatcher, noteScore, starsForRound, summarize,
} from '../js/game.js';
import {
  SCALES, WARMUPS, buildScaleSequence, buildWarmupSequence, scaleTitle, stepPattern,
} from '../js/theory.js';
import {
  MIRROR_LINES, MIRROR_CENTER_PC, buildMirrorSequence, mirrorTwinPc,
} from '../js/mirror.js';
import {
  createStore, updateStreakState, activeStreakCount, recordSession, buildAnalyticsSummary,
} from '../js/progress.js';

// Helper: synthesize periodic vocal waveform with harmonics + optional noise.
function synthBuffer(freq, {
  sampleRate = 48000,
  size = 4096,
  harmonics = [[1, 1]],
  amp = 0.2,
  noise = 0,
  dc = 0,
} = {}) {
  const buf = new Float32Array(size);
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  for (let i = 0; i < size; i++) {
    let v = dc;
    for (const [mult, weight] of harmonics) {
      v += weight * Math.sin((2 * Math.PI * freq * mult * i) / sampleRate);
    }
    buf[i] = v * amp + rand() * noise;
  }
  return buf;
}

describe('Pitch Detection DSP (FFT-YIN)', () => {
  it('detects pure tones across deep bass to high soprano within 2 cents', () => {
    const testNotes = [
      ['D2 Bass', 38],
      ['A2 Baritone', 45],
      ['G3 Alto Low', 55],
      ['C4 Middle C', 60],
      ['A4 Concert A', 69],
      ['D5 Soprano', 74],
      ['A5 High Soprano', 81],
      ['C6 High C', 84],
    ];
    for (const [label, midi] of testNotes) {
      const targetHz = midiToFreq(midi);
      for (const sr of [44100, 48000]) {
        const buf = synthBuffer(targetHz, { sampleRate: sr, amp: 0.18 });
        const res = detectPitch(buf, sr);
        assert.ok(res.freq != null, `${label} @ ${sr}Hz should detect`);
        const err = Math.abs(centsOff(res.freq, midi));
        assert.ok(err < 2.0, `${label} @ ${sr}Hz error ${err.toFixed(2)}c should be < 2c`);
        assert.ok(res.clarity > 0.95, `${label} clarity ${res.clarity} should be > 0.95`);
      }
    }
  });

  it('avoids octave errors on rich vocal harmonics (weak fundamental, strong 2nd/3rd)', () => {
    const vocalHarmonics = [[1, 0.25], [2, 1.0], [3, 0.75], [4, 0.45], [5, 0.2]];
    for (const midi of [45, 52, 57, 62, 69, 76]) {
      const buf = synthBuffer(midiToFreq(midi), { harmonics: vocalHarmonics, amp: 0.12 });
      const res = detectPitch(buf, 48000);
      assert.ok(res.freq != null, `MIDI ${midi} harmonic voice should detect`);
      const err = Math.abs(centsOff(res.freq, midi));
      assert.ok(err < 4.0, `MIDI ${midi} harmonic voice jumped/drifted by ${err.toFixed(2)}c`);
    }
  });

  it('detects soft singing voices cleanly and ignores DC offset', () => {
    const buf = synthBuffer(midiToFreq(64), {
      harmonics: [[1, 1], [2, 0.5]],
      amp: 0.015,
      dc: 0.15,
    });
    const res = detectPitch(buf, 48000, { rmsGate: MIC_SENSITIVITY.normal });
    assert.ok(res.freq != null, 'soft singing with DC offset should detect');
    assert.ok(Math.abs(centsOff(res.freq, 64)) < 2.0);
  });

  it('rejects silence, pure white noise, and sub-vocal 50Hz mains hum', () => {
    const silence = new Float32Array(4096);
    assert.equal(detectPitch(silence, 48000).freq, null);

    const whiteNoise = synthBuffer(0, { harmonics: [], amp: 0, noise: 0.12 });
    assert.equal(detectPitch(whiteNoise, 48000).freq, null);

    const mainsHum = synthBuffer(50, { amp: 0.1 });
    assert.equal(detectPitch(mainsHum, 48000).freq, null);
  });
});

describe('Vibrato-Tolerant Matching & Range Finder', () => {
  it('NoteMatcher locks cleanly on natural vocal vibrato (±45c @ 5.5Hz) even in Normal & Strict modes', () => {
    const target = 69; // A4
    const matcher = new NoteMatcher(target, TOLERANCES.strict);
    let now = 1000;
    let done = false;
    for (let i = 0; i < 80; i++) {
      now += 20; // 50 fps
      const vibCents = 42 * Math.sin(2 * Math.PI * 5.5 * (now / 1000));
      const frame = {
        voiced: true,
        midiFloat: target + vibCents / 100,
        centerMidi: target + 4 / 100, // vibrato center within ±4c of A4
      };
      const st = matcher.update(frame, now);
      if (st.state === 'done') {
        done = true;
        assert.ok(st.avgCents <= 10, `avg cents ${st.avgCents} should reflect tight center`);
        break;
      }
    }
    assert.ok(done, 'vibrato singer should lock in strict mode');
  });

  it('HeldNoteDetector locks steadily despite vibrato and occasional outlier frames', () => {
    const det = new HeldNoteDetector();
    let now = 0;
    let lockedMidi = null;
    for (let i = 0; i < 90; i++) {
      now += 20;
      const isOutlier = i === 25;
      const vib = 0.35 * Math.sin(2 * Math.PI * 5.5 * (now / 1000));
      const frame = isOutlier
        ? { voiced: true, midiFloat: 70, centerMidi: 70 }
        : { voiced: true, midiFloat: 57 + vib, centerMidi: 57 + vib * 0.25 };
      const res = det.update(frame, now);
      if (res.locked) {
        lockedMidi = res.midi;
        break;
      }
    }
    assert.equal(lockedMidi, 57);
  });

  it('buildRange trims strained edges safely and classifies voice types', () => {
    const r = buildRange(54, 75);
    assert.equal(r.low, 55);
    assert.equal(r.high, 74);
    assert.equal(r.voiceType, 'Alto');
    assert.equal(voiceTypeForRange(57, 77), 'Mezzo-Soprano');
    assert.equal(voiceTypeForRange(40, 60), 'Bass');
    assert.equal(voiceTypeForRange(60, 82), 'Soprano');
  });
});

describe('Key-Aware Curriculum & Music Theory', () => {
  it('picks a true do-re-mi-fa-sol pentachord squarely inside the singer range for Level 1', () => {
    const range = { low: 55, high: 74 }; // G3..D5
    const round = makeRound(LEVELS[0], range.low, range.high);
    assert.equal(round.items.length, 10);
    // First note starts on do (tonic)!
    assert.equal(round.items[0].solfege, 'do');
    assert.equal(round.items[0].midi, round.tonicMidi);
    for (const item of round.items) {
      assert.ok(item.midi >= range.low && item.midi <= range.high,
        `note ${item.midi} outside range [${range.low}, ${range.high}]`);
    }
  });

  it('Level 4 (Sharps & Flats) generates BOTH sharp and flat chromatic spellings', () => {
    const seenSharps = new Set();
    const seenFlats = new Set();
    for (let trial = 0; trial < 12; trial++) {
      const round = makeRound(LEVELS[3], 55, 74, 16);
      for (const item of round.items) {
        if (item.spelling.label.includes('♯')) seenSharps.add(item.spelling.label);
        if (item.spelling.label.includes('♭')) seenFlats.add(item.spelling.label);
      }
    }
    assert.ok(seenSharps.size > 0, 'Level 4 must include sharps');
    assert.ok(seenFlats.size > 0, 'Level 4 must include flats');
  });

  it('Level 5 (Intervals) and Level 6 (Melodies) stay cleanly inside vocal range', () => {
    for (const range of [{ low: 45, high: 64 }, { low: 55, high: 74 }, { low: 60, high: 81 }]) {
      const ivRound = makeRound(LEVELS[4], range.low, range.high);
      assert.equal(ivRound.items[0].intervalLabel, 'Anchor (do)');
      assert.ok(ivRound.items[1].intervalLabel.length > 0);
      for (const it of ivRound.items) {
        assert.ok(it.midi >= range.low && it.midi <= range.high);
      }

      const melRound = makeRound(LEVELS[5], range.low, range.high);
      assert.ok(melRound.phraseTitle.length > 0);
      assert.ok(melRound.items.length >= 10);
      for (const it of melRound.items) {
        assert.ok(it.midi >= range.low && it.midi <= range.high);
      }
    }
  });

  it('spells every scale & mode in all 12 keys without double-accidentals on major/minor', () => {
    const range = { low: 55, high: 74 };
    for (const def of SCALES) {
      for (let pc = 0; pc < 12; pc++) {
        const seq = buildScaleSequence(pc, def, range, { upDown: true });
        assert.equal(seq.notes.length, seq.spellings.length);
        assert.ok(scaleTitle(pc, def).length > 3);
        if (def.id === 'major' || def.id === 'natminor') {
          for (const sp of seq.spellings) {
            assert.ok(Math.abs(sp.accidental) <= 1,
              `${scaleTitle(pc, def)} should not need double accidental (got ${sp.label})`);
          }
        }
      }
    }
  });

  it('Melodic Minor lowers 7th and 6th descending when upDown=true', () => {
    const mel = SCALES.find((s) => s.id === 'melodic');
    const seq = buildScaleSequence(9 /* A */, mel, { low: 55, high: 76 }, { upDown: true });
    const labels = seq.spellings.map((s) => s.label);
    // Ascending A melodic minor: A B C D E F# G# A
    assert.deepEqual(labels.slice(0, 8), ['A', 'B', 'C', 'D', 'E', 'F♯', 'G♯', 'A']);
    // Descending natural minor: G F E D C B A
    assert.deepEqual(labels.slice(8), ['G', 'F', 'E', 'D', 'C', 'B', 'A']);
  });

  it('Guided warm-ups build valid note/spelling pairs', () => {
    for (const w of WARMUPS) {
      const seq = buildWarmupSequence(w, 60);
      assert.equal(seq.notes.length, w.pattern.length);
      assert.equal(seq.notes[0], 60);
      assert.equal(seq.notes[seq.notes.length - 1], 60);
    }
  });
});

describe('Mirror Star Symmetry', () => {
  it('mirrors every interval arm symmetrically around D with sharps up and flats down', () => {
    assert.equal(mirrorTwinPc(2), 2);  // D <-> D
    assert.equal(mirrorTwinPc(8), 8);  // G#/Ab <-> G#/Ab
    assert.equal(mirrorTwinPc(6), 10); // F# <-> Bb (D major <-> G minor!)
    assert.equal(mirrorTwinPc(9), 7);  // A <-> G

    for (const line of MIRROR_LINES) {
      const seq = buildMirrorSequence(line, { low: 55, high: 74 });
      const half = line.arm + 1;
      assert.equal(seq.path.length, half * 2);
      assert.equal(seq.path[0].midi % 12, MIRROR_CENTER_PC);
      assert.equal(seq.path[half].midi % 12, MIRROR_CENTER_PC);
      // Every ascending pitch class mirrors the corresponding descending pitch class around D!
      for (let k = 1; k <= line.arm; k++) {
        const upPc = ((seq.path[k].midi % 12) + 12) % 12;
        const dnPc = ((seq.path[half + k].midi % 12) + 12) % 12;
        assert.equal(mirrorTwinPc(upPc), dnPc, `${line.id} step ${k} should mirror around D`);
      }
    }
  });
});

describe('Progress, Streaks & Analytics', () => {
  it('computes consecutive daily streaks and resets cleanly on missed days', () => {
    let s = updateStreakState(undefined, '2026-11-28');
    assert.equal(s.current, 1);
    s = updateStreakState(s, '2026-11-28'); // same day idempotent
    assert.equal(s.current, 1);
    s = updateStreakState(s, '2026-11-29'); // next day
    assert.equal(s.current, 2);
    assert.equal(s.best, 2);
    assert.equal(activeStreakCount(s, '2026-11-30'), 2); // still active next day
    assert.equal(activeStreakCount(s, '2026-12-02'), 0); // expired after gap
    s = updateStreakState(s, '2026-12-02');
    assert.equal(s.current, 1);
    assert.equal(s.best, 2);
  });

  it('records sessions and aggregates strongest / focus notes accurately', () => {
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, v),
      removeItem: (k) => mem.delete(k),
    };
    const st = createStore(mockStorage);
    recordSession(st, {
      mode: 'level',
      title: 'First Steps',
      hit: 3,
      total: 4,
      score: 480,
      stars: 2,
      avgCents: 14,
      results: [
        { midi: 60, label: 'C', skipped: false, avgCents: 8 },
        { midi: 60, label: 'C', skipped: false, avgCents: 10 },
        { midi: 66, label: 'F♯', skipped: true, avgCents: null },
        { midi: 66, label: 'F♯', skipped: true, avgCents: null },
      ],
    }, new Date('2026-11-30T18:00:00'));

    const summary = buildAnalyticsSummary(st, new Date('2026-11-30T19:00:00'));
    assert.equal(summary.currentStreak, 1);
    assert.equal(summary.totalNotesHit, 3);
    assert.equal(summary.avgCents, 14);
    assert.equal(summary.strongest[0].label, 'C');
    assert.equal(summary.strongest.some((n) => n.label === 'F♯'), false);
    assert.equal(summary.needsFocus[0].label, 'F♯');
  });

  it('spellInKey & intervalName handle naturals, sharps, flats, and cancellations', () => {
    const fSharpInG = spellInKey(66, KEY_BY_ID.G);
    assert.equal(fSharpInG.label, 'F♯');
    assert.equal(fSharpInG.displayAccidental, 0); // already in G major key signature!
    const fNatInG = spellInKey(65, KEY_BY_ID.G);
    assert.equal(fNatInG.displayAccidental, 'nat'); // requires natural sign!
    assert.equal(intervalName(7), 'Perfect 5th');
    assert.equal(solfegeName(67, 0), 'sol');
  });
});
