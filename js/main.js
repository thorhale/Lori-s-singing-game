// App shell: screens, settings, range finder flow, and the game loop.

import { midiToFreq, noteName } from './notes.js';
import { PitchEngine } from './pitch.js';
import { Instruments, INSTRUMENT_INFO } from './instruments.js';
import { Staff, clefForRange } from './staff.js';
import { HeldNoteDetector, buildRange, DEFAULT_RANGE } from './rangefinder.js';
import {
  LEVELS, TOLERANCES, NOTES_PER_ROUND,
  makeRound, NoteMatcher, noteScore, starsForRound, summarize,
} from './game.js';
import { ScaleStaff } from './scalestaff.js';
import {
  SCALES, ROOT_NAMES, stepPattern, buildScaleSequence, scaleTitle, pickRootMidi,
} from './theory.js';
import { NoteTorus, PC_COLORS } from './torus3d.js';
import { MIRROR_LINES, buildMirrorSequence, linePreview, pickCenterD } from './mirror.js';
import { registerWorker, offerInstall, isNativeApp } from './pwa.js';

const params = new URLSearchParams(location.search);
const TEST_MODE = params.get('test') === '1';

const $ = (id) => document.getElementById(id);
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};

if (params.get('range')) {
  const m = params.get('range').match(/^(\d+)-(\d+)$/);
  if (m) store.set('lori.range', { low: +m[1], high: +m[2] });
}

const state = {
  ctx: null,
  engine: null,
  instruments: null,
  staff: null,
  rangeStaff: null,
  mode: null, // 'range' | 'game' | null — routes pitch frames
  // Stored settings are merged over the defaults so new options get a value.
  settings: {
    instrument: 'piano', autoRef: true, tolerance: 'normal',
    solfege: true,     // show do-re-mi under note names
    challenge: false,  // hide the tuner: sing by ear
    ...store.get('lori.settings', {}),
  },
  range: store.get('lori.range', null),
  progress: store.get('lori.progress', {}),
  // game round
  level: null,
  round: [],
  noteIdx: 0,
  matcher: null,
  results: [],
  score: 0,
  streak: 0,
  refPlayingUntil: 0,
  advancing: false,
  hintTimer: null,
  // range finder
  rangePhase: null, // 'low' | 'high'
  detector: null,
  rangeLow: null,
  wakeLock: null,
  // scales & modes
  scaleStaff: null,
  scaleRoot: store.get('lori.scaleRoot', 0),
  scaleUpDown: true,
  scaleDef: null,
  scaleNotes: [],
  scaleIdx: 0,
  scaleMatcher: null,
  scaleResults: [],
  scaleAdvancing: false,
  theoryDone: store.get('lori.theoryDone', {}),
  // the practice screen is shared by scales and the Mirror Star
  practice: 'scale', // 'scale' | 'mirror'
  mirrorLine: null,
  mirrorDone: store.get('lori.mirrorDone', {}),
  finaleTimers: [],
};

function prettyName(midi, { octave = false } = {}) {
  return noteName(midi, { octave }).replace('#', '♯').replace('b', '♭');
}

// Movable-do syllables, sharps spelled ascending (di ri fi si li).
const SOLFEGE = ['do', 'di', 're', 'ri', 'mi', 'fa', 'fi', 'sol', 'si', 'la', 'li', 'ti'];
const solfege = (midi, tonicPc = 0) => SOLFEGE[(((midi - tonicPc) % 12) + 12) % 12];

// Sung the right note in the wrong octave? (cents measured to the target)
function octaveOff(cents) {
  if (cents == null || Math.abs(Math.abs(cents) - 1200) > 80) return null;
  return cents < 0 ? 'octLow' : 'octHigh';
}

const LIVE_SCREENS = new Set(['screen-game', 'screen-range', 'screen-theory']);

// The 3D Note Torus behind the UI. Null when WebGL isn't available, so every
// call goes through `torus?.`.
const torus = NoteTorus.create($('torus-canvas'));
if (!torus) document.body.classList.add('no-webgl');

const TORUS_VIEW = {
  'screen-welcome': 'hero',
  'screen-levels': 'menu',
  'screen-scales': 'menu',
  'screen-range': 'play',
  'screen-game': 'play',
  'screen-theory': 'play',
  'screen-summary': 'inside',
  'screen-mirror': 'starmenu',
};

const pcOf = (midi) => ((midi % 12) + 12) % 12;
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

function starRow(n, max = 3) {
  return '★'.repeat(n) + `<span class="dim">${'★'.repeat(Math.max(0, max - n))}</span>`;
}

// The welcome screen's open space is the torus's "stage": drag to spin it,
// tap to play a note (it lights up and pops), walking the circle of fifths.
(function torusStage() {
  const stage = document.querySelector('.welcome-space');
  if (!stage || !torus) return;
  const FIFTHS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  let x0 = null, last = null, moved = 0, step = 0;
  stage.addEventListener('pointerdown', (e) => {
    x0 = last = e.clientX; moved = 0;
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (last == null) return;
    torus.dragSpin(e.clientX - last);
    moved += Math.abs(e.clientX - last);
    last = e.clientX;
  });
  stage.addEventListener('pointerup', () => {
    if (x0 != null && moved < 8) {
      const pc = FIFTHS[step++ % 12];
      ensureAudio();
      state.instruments.play(60 + pc, state.settings.instrument, 1.2);
      torus.flash(pc);
    }
    x0 = last = null;
  });
  stage.addEventListener('pointercancel', () => { x0 = last = null; });
})();

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => {
    s.classList.toggle('active', s.id === id);
  });
  document.body.dataset.screen = id;
  const mirror = id === 'screen-theory' && state.practice === 'mirror';
  document.body.classList.toggle('mirror-mode', mirror);
  torus?.setView(mirror ? 'star' : TORUS_VIEW[id] ?? 'menu');
  if (id !== 'screen-mirror') stopFinale();
  if (!LIVE_SCREENS.has(id)) {
    state.mode = null;
    torus?.setSung(null);
    torus?.setTarget(null);
    torus?.setScale(null);
    torus?.star.setActive(null);
  }
  if (id === 'screen-game' || id === 'screen-theory') acquireWakeLock();
  else releaseWakeLock();
}

async function acquireWakeLock() {
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); }
  catch { /* not critical */ }
}
function releaseWakeLock() {
  state.wakeLock?.release().catch(() => {});
  state.wakeLock = null;
}

// ---------------------------------------------------------------- audio init

function ensureAudio() {
  if (state.ctx) return;
  state.ctx = new (window.AudioContext || window.webkitAudioContext)();
  state.instruments = new Instruments(state.ctx);
  state.instruments.loadPiano().catch(() => {
    // Samples unavailable (e.g. offline): the e-piano synth still works.
    if (state.settings.instrument === 'piano') state.settings.instrument = 'epiano';
  });
  state.engine = new PitchEngine(state.ctx, { testMode: TEST_MODE });
  state.engine.onFrame(onPitchFrame);
}

async function startListening() {
  ensureAudio();
  await state.engine.start();
}

// ------------------------------------------------------------- pitch routing

function onPitchFrame(frame) {
  if (state.mode) {
    torus?.setSung(frame?.midiFloat ?? null);
    torus?.setLevel(frame?.rms ?? 0);
  }
  if (state.mode === 'range') rangeFrame(frame);
  else if (state.mode === 'game') gameFrame(frame);
  else if (state.mode === 'theory') theoryFrame(frame);
}

// ---------------------------------------------------------------- welcome

$('btn-start').addEventListener('click', async () => {
  const err = $('mic-error');
  err.classList.add('hidden');
  try {
    await startListening();
  } catch (e) {
    err.textContent =
      'I couldn’t reach the microphone. Please allow mic access and try again.';
    err.classList.remove('hidden');
    return;
  }
  if (state.range) showLevels();
  else startRangeFinder();
});

$('btn-welcome-settings').addEventListener('click', () => openSettings());

// ------------------------------------------------------------- range finder

function startRangeFinder() {
  state.mode = 'range';
  state.rangePhase = 'low';
  state.rangeLow = null;
  state.detector = new HeldNoteDetector();
  if (!state.rangeStaff) state.rangeStaff = new Staff($('range-staff-holder'));
  $('range-title').textContent = 'Find your range';
  $('range-instructions').textContent =
    'Sing your LOWEST comfortable note — a relaxed “oooh” — and hold it steady.';
  $('range-note').textContent = '–';
  setRing($('range-ring'), 0);
  showScreen('screen-range');
}

function rangeFrame(frame) {
  const res = state.detector.update(frame);
  const noteEl = $('range-note');
  if (res.midi != null) {
    noteEl.textContent = prettyName(res.midi, { octave: true });
    const clef = res.midi < 57 ? 'bass' : 'treble';
    state.rangeStaff.setClef(clef);
    state.rangeStaff.setNote(res.midi);
    state.rangeStaff.setNoteState(res.progress > 0 ? 'good' : 'idle');
  } else {
    noteEl.textContent = '–';
    state.rangeStaff.clearNote();
  }
  setRing($('range-ring'), res.progress);

  if (!res.locked) return;

  if (state.rangePhase === 'low') {
    state.rangeLow = res.midi;
    state.rangePhase = 'pause';
    $('range-instructions').textContent =
      `Lovely — ${prettyName(res.midi, { octave: true })}! ` +
      'Now sing your HIGHEST comfortable note and hold it.';
    setTimeout(() => {
      state.detector.reset();
      state.rangePhase = 'high';
      setRing($('range-ring'), 0);
    }, 1600);
  } else if (state.rangePhase === 'high') {
    if (res.midi <= state.rangeLow + 4) {
      $('range-instructions').textContent =
        'That was close to your low note — try singing higher, and hold it.';
      state.detector.reset();
      return;
    }
    state.rangePhase = null;
    state.mode = null;
    state.range = buildRange(state.rangeLow, res.midi);
    store.set('lori.range', state.range);
    $('range-instructions').textContent =
      `Your singing range: ${prettyName(state.range.low, { octave: true })} to ` +
      `${prettyName(state.range.high, { octave: true })}. Let’s play!`;
    setTimeout(showLevels, 1800);
  }
}

$('btn-range-skip').addEventListener('click', () => {
  state.mode = null;
  state.range = { ...DEFAULT_RANGE };
  store.set('lori.range', state.range);
  showLevels();
});

function setRing(svgCircle, progress) {
  const r = svgCircle.r.baseVal.value;
  const c = 2 * Math.PI * r;
  svgCircle.style.strokeDasharray = c;
  svgCircle.style.strokeDashoffset = c * (1 - Math.min(1, progress));
  torus?.setHold(progress);
}

// ------------------------------------------------------------------- levels

function showLevels() {
  const list = $('level-list');
  list.replaceChildren();
  $('range-chip-text').textContent =
    `Range: ${prettyName(state.range.low, { octave: true })} – ` +
    prettyName(state.range.high, { octave: true });
  LEVELS.forEach((level, i) => {
    const prev = LEVELS[i - 1];
    const unlocked = i === 0 || (state.progress[prev.id]?.stars ?? 0) >= 1;
    const p = state.progress[level.id];
    const btn = document.createElement('button');
    btn.className = 'level-card' + (unlocked ? '' : ' locked');
    btn.innerHTML = `
      <span class="level-emoji">${ROMAN[i] ?? i + 1}</span>
      <span class="level-text">
        <span class="level-name">${level.name}</span>
        <span class="level-blurb">${unlocked ? level.blurb : 'Earn a star on the level before to unlock.'}</span>
      </span>
      <span class="level-stars">${p ? starRow(p.stars) : ''}</span>`;
    if (unlocked) btn.addEventListener('click', () => startLevel(level));
    list.appendChild(btn);
  });
  showScreen('screen-levels');
}

$('btn-redo-range').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  startRangeFinder();
});

$('btn-open-mirror').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  showMirror();
});

$('btn-open-scales').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  showScales();
});

// --------------------------------------------------------------------- game

function toleranceCents() {
  return TOLERANCES[state.settings.tolerance] ?? TOLERANCES.normal;
}

function startLevel(level) {
  state.level = level;
  state.round = makeRound(level, state.range.low, state.range.high);
  state.noteIdx = 0;
  state.results = [];
  state.score = 0;
  state.streak = 0;
  if (!state.staff) state.staff = new Staff($('staff-holder'));
  state.staff.setClef(clefForRange(state.range.low, state.range.high));
  $('game-level-name').textContent = level.name;
  showScreen('screen-game');
  state.mode = 'game';
  // Set the key first: ears find the "home" note before anything else, so
  // each round opens with do–mi–sol–do (C major, the key of levels 1–3).
  nextNote(playHome());
}

// Plays the home arpeggio near the middle of the singer's range and pauses
// matching meanwhile. Returns its length in seconds.
function playHome() {
  if (!state.instruments) return 0;
  const c = pickRootMidi(0, 12, state.range);
  const secs = state.instruments.playSequence(
    [c, c + 4, c + 7, c + 12], state.settings.instrument, { noteDur: 0.3, gap: 0.04 });
  state.refPlayingUntil = performance.now() + secs * 1000 + 250;
  setFeedback('home');
  return secs;
}

$('btn-home').addEventListener('click', () => {
  if (state.mode === 'game' && !state.advancing) playHome();
});

function currentTarget() { return state.round[state.noteIdx]; }

function nextNote(delaySecs = 0) {
  const midi = currentTarget();
  state.matcher = new NoteMatcher(midi, toleranceCents());
  state.advancing = false;
  state.staff.setNote(midi);
  state.staff.setNoteState('idle');
  $('note-label').innerHTML = prettyName(midi)
    + (state.settings.solfege ? ` <span class="solfege">${solfege(midi)}</span>` : '');
  $('game-progress').textContent = `Note ${state.noteIdx + 1} of ${state.round.length}`;
  $('game-score').textContent = state.score;
  $('streak').textContent = state.streak >= 2 ? `✦ ${state.streak} in a row ✦` : '';
  setFeedback(delaySecs > 0 ? 'home' : 'listen');
  setHoldBar(0);
  clearTimeout(state.hintTimer);
  state.hintTimer = setTimeout(() => {
    if (!state.advancing) setHint('Tap “Hear it” any time to listen again.');
  }, 12000);
  setHint('');
  torus?.setTarget(pcOf(midi));
  if (delaySecs > 0) {
    // The home chord is still playing: give the note right after it.
    setTimeout(() => {
      if (state.mode !== 'game' || currentTarget() !== midi) return;
      if (state.settings.autoRef) playReference(); else setFeedback('sing');
    }, delaySecs * 1000 + 150);
  } else if (state.settings.autoRef) playReference();
  else setFeedback('sing');
}

function playReference() {
  const dur = state.instruments.play(
    currentTarget(), state.settings.instrument, 1.4,
  );
  // While the speaker plays the reference the mic hears it too, so matching
  // pauses until shortly after it ends.
  state.refPlayingUntil = performance.now() + dur * 1000 + 300;
  setFeedback('listen');
}

$('btn-hear').addEventListener('click', () => {
  if (state.mode === 'game' && !state.advancing) playReference();
});

$('btn-skip').addEventListener('click', () => {
  if (state.mode !== 'game' || state.advancing) return;
  state.results.push({ midi: currentTarget(), skipped: true, timeMs: null });
  state.streak = 0;
  advance();
});

$('btn-game-back').addEventListener('click', () => {
  state.mode = null;
  clearTimeout(state.hintTimer);
  showLevels();
});

function gameFrame(frame) {
  if (state.advancing) return;
  if (performance.now() < state.refPlayingUntil) {
    // Keep "Hear home…" up while the home chord plays.
    if ($('feedback').dataset.kind !== 'home') setFeedback('listen');
    return;
  }
  const st = state.matcher.update(frame);
  setHoldBar(st.progress);
  if (st.state === 'done') {
    onNoteSuccess();
    return;
  }
  setMeter(st.cents);
  const oct = octaveOff(st.cents);
  if (st.state === 'good') {
    state.staff.setNoteState('good');
    setFeedback('good');
  } else if (oct) {
    state.staff.setNoteState('idle');
    setFeedback(oct);
  } else if (st.state === 'high') {
    state.staff.setNoteState('idle');
    setFeedback('high');
  } else if (st.state === 'low') {
    state.staff.setNoteState('idle');
    setFeedback('low');
  } else {
    state.staff.setNoteState('idle');
    setFeedback('sing');
  }
}

function onNoteSuccess() {
  state.advancing = true;
  clearTimeout(state.hintTimer);
  const timeMs = state.matcher.timeToHitMs ?? 0;
  state.streak += 1;
  state.score += noteScore(timeMs, state.streak);
  state.results.push({ midi: currentTarget(), skipped: false, timeMs });
  state.staff.setNoteState('success');
  torus?.flash(pcOf(currentTarget()));
  setFeedback('success');
  setHoldBar(1);
  $('game-score').textContent = state.score;
  state.instruments.chime();
  setTimeout(advance, 950);
}

function advance() {
  state.noteIdx += 1;
  if (state.noteIdx >= state.round.length) finishRound();
  else nextNote();
}

function finishRound() {
  state.mode = null;
  clearTimeout(state.hintTimer);
  const stars = starsForRound(state.results);
  const prev = state.progress[state.level.id] ?? { stars: 0, best: 0 };
  state.progress[state.level.id] = {
    stars: Math.max(prev.stars, stars),
    best: Math.max(prev.best, state.score),
  };
  store.set('lori.progress', state.progress);

  const sum = summarize(state.results);
  $('summary-stars').innerHTML = starRow(stars);
  $('summary-headline').textContent =
    stars === 3 ? 'Absolutely wonderful!' :
    stars === 2 ? 'Great singing!' :
    stars === 1 ? 'Nice work — keep going!' :
    'Good try — let’s try that again!';
  $('summary-score').textContent = `Score: ${state.score}`;
  const bits = [`You sang ${sum.hitCount} of ${sum.total} notes.`];
  if (sum.avgTimeMs != null) {
    bits.push(`Average ${(sum.avgTimeMs / 1000).toFixed(1)}s to find each note.`);
  }
  if (sum.needsWork.length) {
    bits.push(`Worth extra practice: ${sum.needsWork.join(', ')}.`);
  }
  $('summary-detail').textContent = bits.join(' ');
  showScreen('screen-summary');
  torus?.celebrate();
}

$('btn-again').addEventListener('click', () => startLevel(state.level));
$('btn-to-levels').addEventListener('click', showLevels);

// ---------------------------------------------------------- scales & modes

function showScales() {
  // Starting-note chips.
  const roots = $('scale-roots');
  roots.replaceChildren();
  ROOT_NAMES.forEach((name, pc) => {
    const btn = document.createElement('button');
    btn.className = 'chip' + (state.scaleRoot === pc ? ' selected' : '');
    btn.style.setProperty('--pc', PC_COLORS[pc]);
    btn.textContent = name;
    btn.addEventListener('click', () => {
      state.scaleRoot = pc;
      store.set('lori.scaleRoot', pc);
      showScales();
    });
    roots.appendChild(btn);
  });

  $('scale-updown').checked = state.scaleUpDown;

  // Scale/mode cards grouped by category.
  const list = $('scale-list');
  list.replaceChildren();
  let lastCat = null;
  SCALES.forEach((def) => {
    if (def.category !== lastCat) {
      lastCat = def.category;
      const h = document.createElement('div');
      h.className = 'scale-cat';
      h.textContent = def.category;
      list.appendChild(h);
    }
    const done = state.theoryDone[`${def.id}:${state.scaleRoot}`];
    const btn = document.createElement('button');
    btn.className = 'scale-card';
    btn.innerHTML = `
      <span class="sc-text">
        <span class="sc-name">${ROOT_NAMES[state.scaleRoot]} ${def.name}</span>
        <span class="sc-short">${def.short}</span>
      </span>
      <span class="sc-check">${done ? '✓' : ''}</span>`;
    btn.addEventListener('click', () => startScale(def));
    list.appendChild(btn);
  });

  showScreen('screen-scales');
}

$('scale-updown').addEventListener('change', (e) => {
  state.scaleUpDown = e.target.checked;
});
$('btn-scales-back').addEventListener('click', () => {
  state.mode = null;
  showLevels();
});

function startScale(def) {
  state.practice = 'scale';
  state.scaleDef = def;
  const { notes, spellings } = buildScaleSequence(state.scaleRoot, def, state.range, {
    upDown: state.scaleUpDown,
  });
  state.scaleNotes = notes;
  state.scaleSpellings = spellings;
  state.scaleIdx = 0;
  state.scaleResults = [];
  state.scaleAdvancing = false;

  if (!state.scaleStaff) state.scaleStaff = new ScaleStaff($('scale-staff-holder'));
  const clef = clefForRange(Math.min(...notes), Math.max(...notes));
  state.scaleStaff.setScale(notes, clef, spellings);

  $('theory-title').textContent = scaleTitle(state.scaleRoot, def);
  $('theory-pattern').textContent = stepPattern(def.intervals);
  $('theory-mood').textContent = def.short;
  $('theory-done').classList.add('hidden');
  $('btn-hear-scale').textContent = 'Hear scale';

  showScreen('screen-theory');
  torus?.setScale(notes.map(pcOf));
  state.mode = 'theory';
  theoryNextNote();
}

function scaleTarget() { return state.scaleNotes[state.scaleIdx]; }

function theoryNextNote() {
  const midi = scaleTarget();
  state.scaleMatcher = new NoteMatcher(midi, toleranceCents());
  state.scaleAdvancing = false;
  state.scaleStaff.setNoteState(state.scaleIdx, 'current');
  state.scaleStaff.scrollToNote(state.scaleIdx);
  const label = state.scaleSpellings?.[state.scaleIdx]?.label ?? prettyName(midi);
  $('theory-progress').textContent =
    `Note ${state.scaleIdx + 1} of ${state.scaleNotes.length} — sing ${label}`
    + (state.settings.solfege && state.practice === 'scale' ? ` (${solfege(midi, state.scaleRoot)})` : '');
  torus?.setTarget(pcOf(midi));
  torus?.star.setStep(state.scaleIdx);
  setTheoryFeedback('listen');
  setTheoryHold(0);
  if (state.settings.autoRef) theoryPlayNote();
  else setTheoryFeedback('sing');
}

function theoryPlayNote() {
  state.instruments.play(scaleTarget(), state.settings.instrument, 0.9);
  state.refPlayingUntil = performance.now() + 900 + 250;
  setTheoryFeedback('listen');
}

$('btn-hear-note').addEventListener('click', () => {
  if (state.mode === 'theory' && !state.scaleAdvancing) theoryPlayNote();
});

$('btn-hear-scale').addEventListener('click', () => {
  if (state.mode !== 'theory') return;
  const secs = state.instruments.playSequence(
    state.scaleNotes, state.settings.instrument, { noteDur: 0.42, gap: 0.08 });
  state.refPlayingUntil = performance.now() + secs * 1000 + 250;
  setTheoryFeedback('listen');
});

$('btn-theory-skip').addEventListener('click', () => {
  if (state.mode !== 'theory' || state.scaleAdvancing) return;
  state.scaleStaff.setNoteState(state.scaleIdx, 'skip');
  state.scaleResults.push({ midi: scaleTarget(), skipped: true });
  theoryAdvance();
});

$('btn-theory-back').addEventListener('click', () => {
  state.mode = null;
  if (state.practice === 'mirror') showMirror(); else showScales();
});

function theoryFrame(frame) {
  if (state.scaleAdvancing) return;
  if (performance.now() < state.refPlayingUntil) {
    setTheoryFeedback('listen');
    return;
  }
  const st = state.scaleMatcher.update(frame);
  setTheoryHold(st.progress);
  if (st.state === 'done') {
    onScaleNoteSuccess();
    return;
  }
  setTheoryMeter(st.cents);
  if (st.state === 'good') {
    state.scaleStaff.setNoteState(state.scaleIdx, 'good');
    setTheoryFeedback('good');
  } else if (octaveOff(st.cents)) {
    setTheoryFeedback(octaveOff(st.cents));
  } else if (st.state === 'high') {
    setTheoryFeedback('high');
  } else if (st.state === 'low') {
    setTheoryFeedback('low');
  } else {
    setTheoryFeedback('sing');
  }
}

function onScaleNoteSuccess() {
  state.scaleAdvancing = true;
  state.scaleResults.push({ midi: scaleTarget(), skipped: false });
  state.scaleStaff.setNoteState(state.scaleIdx, 'done');
  torus?.flash(pcOf(scaleTarget()));
  torus?.star.flashStep(state.scaleIdx);
  setTheoryFeedback('success');
  setTheoryHold(1);
  state.instruments.chime();
  setTimeout(theoryAdvance, 600);
}

function theoryAdvance() {
  state.scaleIdx += 1;
  if (state.scaleIdx >= state.scaleNotes.length) theoryFinish();
  else theoryNextNote();
}

function theoryFinish() {
  state.mode = null;
  torus?.setSung(null);
  torus?.setTarget(null);
  const hit = state.scaleResults.filter((r) => !r.skipped).length;
  const total = state.scaleResults.length;
  const perfect = hit === total;
  torus?.star.setStep(state.scaleNotes.length);
  if (state.practice === 'mirror') { mirrorFinish(perfect, hit, total); return; }
  $('btn-theory-finale').classList.add('hidden');
  if (perfect) {
    state.theoryDone[`${state.scaleDef.id}:${state.scaleRoot}`] = true;
    store.set('lori.theoryDone', state.theoryDone);
  }
  $('theory-done-emoji').innerHTML = perfect ? '★' : '✦';
  if (perfect) torus?.celebrate();
  $('theory-done-headline').textContent = perfect
    ? `You sang the whole ${state.scaleDef.name}!`
    : 'Nice practice!';
  $('theory-done-detail').textContent =
    `You nailed ${hit} of ${total} notes in ${scaleTitle(state.scaleRoot, state.scaleDef)}.`;

  const idx = SCALES.indexOf(state.scaleDef);
  const next = SCALES[idx + 1];
  const nextBtn = $('btn-theory-next');
  if (next) {
    nextBtn.textContent = `${next.name} →`;
    nextBtn.classList.remove('hidden');
  } else {
    nextBtn.classList.add('hidden');
  }
  $('theory-done').classList.remove('hidden');
}

$('btn-theory-again').addEventListener('click', () => {
  if (state.practice === 'mirror') startMirrorLine(state.mirrorLine);
  else startScale(state.scaleDef);
});
$('btn-theory-choose').addEventListener('click', () => {
  $('theory-done').classList.add('hidden');
  if (state.practice === 'mirror') showMirror(); else showScales();
});
$('btn-theory-next').addEventListener('click', () => {
  if (state.practice === 'mirror') {
    const next = MIRROR_LINES[MIRROR_LINES.indexOf(state.mirrorLine) + 1];
    if (next) startMirrorLine(next);
    return;
  }
  const next = SCALES[SCALES.indexOf(state.scaleDef) + 1];
  if (next) startScale(next);
});
$('btn-theory-finale').addEventListener('click', () => playFinale());

// ------------------------------------------------------------ mirror star

const allMirrorDone = () => MIRROR_LINES.every((l) => state.mirrorDone[l.id]);

function showMirror() {
  const list = $('mirror-list');
  list.replaceChildren();
  MIRROR_LINES.forEach((line) => {
    const done = state.mirrorDone[line.id];
    const btn = document.createElement('button');
    btn.className = 'scale-card' + (done ? ' done' : '');
    btn.style.setProperty('--line', line.color);
    btn.style.setProperty('--line-2', line.colorDesc);
    btn.innerHTML = `
      <span class="line-badge">${line.kind === 'chord' ? 'M|m' : line.step === 7 ? '5|4' : `±${line.step}`}</span>
      <span class="sc-text">
        <span class="sc-name">${line.name}</span>
        <span class="sc-short">${line.blurb}</span>
        <span class="line-notes">${linePreview(line)}</span>
      </span>
      <span class="sc-check">${done ? '✓' : ''}</span>`;
    btn.addEventListener('click', () => startMirrorLine(line));
    list.appendChild(btn);
  });
  const ready = allMirrorDone();
  $('btn-finale').disabled = !ready;
  const left = MIRROR_LINES.filter((l) => !state.mirrorDone[l.id]).length;
  $('finale-note').textContent = ready
    ? `All ${MIRROR_LINES.length} lines sung. Sound the whole star at once.`
    : `Sing ${left === MIRROR_LINES.length ? `all ${MIRROR_LINES.length} lines` : `${left} more line${left > 1 ? 's' : ''}`} to unlock the finale.`;
  torus?.star.setCompleted(MIRROR_LINES.filter((l) => state.mirrorDone[l.id]).map((l) => l.id));
  showScreen('screen-mirror');
  torus?.star.setActive(null);
}

$('btn-mirror-back').addEventListener('click', () => showLevels());
$('btn-finale').addEventListener('click', () => { if (allMirrorDone()) playFinale(); });

function startMirrorLine(line) {
  state.practice = 'mirror';
  state.mirrorLine = line;
  const { notes, spellings } = buildMirrorSequence(line, state.range);
  state.scaleNotes = notes;
  state.scaleSpellings = spellings;
  state.scaleIdx = 0;
  state.scaleResults = [];
  state.scaleAdvancing = false;

  if (!state.scaleStaff) state.scaleStaff = new ScaleStaff($('scale-staff-holder'));
  state.scaleStaff.setScale(notes, clefForRange(Math.min(...notes), Math.max(...notes)), spellings);

  $('theory-title').textContent = line.name;
  $('theory-done').classList.add('hidden');
  $('btn-hear-scale').textContent = 'Hear line';

  showScreen('screen-theory');
  torus?.star.setActive(line.id);
  state.mode = 'theory';
  theoryNextNote();
}

function mirrorFinish(perfect, hit, total) {
  const line = state.mirrorLine;
  const wasAllDone = allMirrorDone();
  if (perfect) {
    state.mirrorDone[line.id] = true;
    store.set('lori.mirrorDone', state.mirrorDone);
    torus?.star.setCompleted(MIRROR_LINES.filter((l) => state.mirrorDone[l.id]).map((l) => l.id));
    torus?.celebrate();
  }
  const unlockedNow = perfect && !wasAllDone && allMirrorDone();
  $('theory-done-emoji').innerHTML = perfect ? '✶' : '✦';
  $('theory-done-headline').textContent = unlockedNow
    ? 'The whole star is lit!'
    : perfect ? 'A perfect mirror!' : 'Nice practice!';
  $('theory-done-detail').textContent = perfect
    ? line.meet
    : `You nailed ${hit} of ${total} notes. Sing every note to light this line for good.`;

  const next = MIRROR_LINES[MIRROR_LINES.indexOf(line) + 1];
  const nextBtn = $('btn-theory-next');
  nextBtn.textContent = next ? `${next.name} →` : '';
  nextBtn.classList.toggle('hidden', !next || unlockedNow);
  $('btn-theory-finale').classList.toggle('hidden', !allMirrorDone());
  $('theory-done').classList.remove('hidden');
}

// The finale: every line sounds from its centre, faster and faster, until
// the notes fuse into one hum on D — and the star closes back into the torus.
function playFinale() {
  ensureAudio();
  stopFinale();
  $('theory-done').classList.add('hidden');
  showScreen('screen-mirror');
  torus?.star.setActive(null);
  document.body.classList.add('finale');
  torus?.setView('starfinale');
  torus?.star.finale();

  const paths = MIRROR_LINES.map((l) => buildMirrorSequence(l, state.range).notes);
  let t = 0.25, gap = 0.34;
  for (let i = 0; t < 6.4; i++) {
    const path = paths[i % paths.length];
    const note = path[Math.floor(i / paths.length) % path.length];
    state.instruments.bell(note, t, Math.max(0.014, 0.075 * Math.sqrt(gap / 0.34)));
    t += gap;
    gap = Math.max(0.024, gap * 0.92);
  }
  state.instruments.hum(pickCenterD(state.range), 5.4, 4);

  const later = (ms, fn) => state.finaleTimers.push(setTimeout(fn, ms));
  later(6000, () => $('aum').classList.remove('hidden'));
  later(7000, () => {
    torus?.setView('hero'); // close the poles: the star folds into the torus
    torus?.celebrate();
  });
  later(12800, () => {
    $('aum').classList.add('hidden');
    document.body.classList.remove('finale');
    torus?.setView('starmenu');
  });
}

function stopFinale() {
  state.finaleTimers.forEach(clearTimeout);
  state.finaleTimers = [];
  $('aum').classList.add('hidden');
  document.body.classList.remove('finale');
}

// Theory-screen feedback widgets (mirror the game's, with their own elements).
// Challenge mode sings by ear: no higher/lower hints.
const HINT_KINDS = new Set(['high', 'low', 'octLow', 'octHigh']);
const visibleKind = (kind) => (state.settings.challenge && HINT_KINDS.has(kind) ? 'sing' : kind);

function setTheoryFeedback(kind) {
  kind = visibleKind(kind);
  const f = FEEDBACK[kind];
  const el = $('theory-feedback');
  if (el.dataset.kind === kind) return;
  el.dataset.kind = kind;
  el.textContent = f.text;
  el.className = 'feedback ' + f.cls;
  if (kind === 'listen' || kind === 'sing' || kind === 'success') setTheoryMeter(null);
}

function setTheoryMeter(cents) {
  const needle = $('theory-meter-needle');
  if (cents == null) { needle.classList.add('hidden'); return; }
  needle.classList.remove('hidden');
  const clamped = Math.max(-METER_RANGE, Math.min(METER_RANGE, cents));
  needle.style.left = `${50 + (clamped / METER_RANGE) * 50}%`;
  needle.classList.toggle('in-tune', Math.abs(cents) <= toleranceCents());
  $('theory-meter-zone').style.width = `${(toleranceCents() / METER_RANGE) * 100}%`;
}

function setTheoryHold(progress) {
  $('theory-hold-bar').style.width = `${Math.min(1, progress) * 100}%`;
  torus?.setHold(progress);
}

// ----------------------------------------------------------------- feedback

const FEEDBACK = {
  listen: { text: 'Listen…', cls: 'listen' },
  sing: { text: 'Sing the note', cls: 'sing' },
  good: { text: 'Hold it right there…', cls: 'good' },
  high: { text: '↓ A little lower', cls: 'off' },
  low: { text: '↑ A little higher', cls: 'off' },
  success: { text: '✦ Beautiful ✦', cls: 'success' },
  home: { text: 'Hear home: do · mi · sol · do', cls: 'listen' },
  octLow: { text: '↑ Right note — sing it an octave higher', cls: 'off' },
  octHigh: { text: '↓ Right note — sing it an octave lower', cls: 'off' },
};

function setFeedback(kind) {
  kind = visibleKind(kind);
  const f = FEEDBACK[kind];
  const el = $('feedback');
  if (el.dataset.kind === kind) return;
  el.dataset.kind = kind;
  el.textContent = f.text;
  el.className = 'feedback ' + f.cls;
  if (kind === 'listen' || kind === 'sing' || kind === 'success') setMeter(null);
}

// Tuner meter: needle position from cents (clamped to ±METER_RANGE).
const METER_RANGE = 100;
function setMeter(cents) {
  const needle = $('meter-needle');
  if (cents == null) {
    needle.classList.add('hidden');
    return;
  }
  needle.classList.remove('hidden');
  const clamped = Math.max(-METER_RANGE, Math.min(METER_RANGE, cents));
  needle.style.left = `${50 + (clamped / METER_RANGE) * 50}%`;
  needle.classList.toggle('in-tune', Math.abs(cents) <= toleranceCents());
  $('meter-zone').style.width = `${(toleranceCents() / METER_RANGE) * 100}%`;
}

function setHoldBar(progress) {
  $('hold-bar').style.width = `${Math.min(1, progress) * 100}%`;
  torus?.setHold(progress);
}

function setHint(text) {
  $('game-hint').textContent = text;
}

// ----------------------------------------------------------------- settings

function openSettings() {
  ensureAudio();
  const sheet = $('settings-sheet');
  sheet.classList.remove('hidden');
  renderSettings();
}

function renderSettings() {
  const wrap = $('setting-instruments');
  wrap.replaceChildren();
  for (const info of INSTRUMENT_INFO) {
    const btn = document.createElement('button');
    btn.className = 'chip' + (state.settings.instrument === info.id ? ' selected' : '');
    btn.textContent = info.label;
    btn.addEventListener('click', () => {
      state.settings.instrument = info.id;
      saveSettings();
      renderSettings();
      // Preview near the middle of her range.
      const mid = state.range
        ? Math.round((state.range.low + state.range.high) / 2) : 60;
      state.instruments.play(mid, info.id, 1.2);
    });
    wrap.appendChild(btn);
  }

  const tolWrap = $('setting-tolerance');
  tolWrap.replaceChildren();
  for (const [id, label] of [['easy', 'Gentle'], ['normal', 'Normal'], ['strict', 'Precise']]) {
    const btn = document.createElement('button');
    btn.className = 'chip' + (state.settings.tolerance === id ? ' selected' : '');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      state.settings.tolerance = id;
      saveSettings();
      renderSettings();
    });
    tolWrap.appendChild(btn);
  }

  $('setting-solfege').checked = state.settings.solfege;
  $('setting-challenge').checked = state.settings.challenge;
  const auto = $('setting-autoref');
  auto.checked = state.settings.autoRef;
}

$('setting-solfege').addEventListener('change', (e) => {
  state.settings.solfege = e.target.checked;
  saveSettings();
});
$('setting-challenge').addEventListener('change', (e) => {
  state.settings.challenge = e.target.checked;
  document.body.classList.toggle('challenge', state.settings.challenge);
  saveSettings();
});

$('setting-autoref').addEventListener('change', (e) => {
  state.settings.autoRef = e.target.checked;
  saveSettings();
});

$('btn-settings-range').addEventListener('click', async () => {
  $('settings-sheet').classList.add('hidden');
  try { await startListening(); } catch { return; }
  startRangeFinder();
});

$('btn-settings-close').addEventListener('click', () => {
  $('settings-sheet').classList.add('hidden');
});
$('settings-sheet').addEventListener('click', (e) => {
  if (e.target === $('settings-sheet')) $('settings-sheet').classList.add('hidden');
});

document.querySelectorAll('.btn-open-settings').forEach((b) => {
  b.addEventListener('click', () => openSettings());
});

function saveSettings() {
  store.set('lori.settings', state.settings);
}

// --------------------------------------------------------------- test hooks

if (TEST_MODE) {
  window.__test = {
    state,
    showScreen,
    setTone: (freq, vol = 0.5) => state.engine.setTestTone(freq, vol),
    midiToFreq,
    startLevel: (i) => startLevel(LEVELS[i]),
    showScales,
    startScale: (id) => startScale(SCALES.find((s) => s.id === id)),
    showMirror,
    startMirrorLine: (id) => startMirrorLine(MIRROR_LINES.find((l) => l.id === id)),
    playFinale,
    SCALES,
    torus,
  };
}

// ------------------------------------------------------------------ boot

document.body.classList.toggle('challenge', !!state.settings.challenge);
showScreen('screen-welcome');

// Offline support, update checks and the install offer (see pwa.js). Skipped
// in test mode so tests always load fresh files.
if (!TEST_MODE) {
  registerWorker();
  offerInstall();
}
const appVersion = document.querySelector('meta[name="app-version"]')?.content ?? '';
$('app-version').textContent = 'Version ' + (appVersion.startsWith('__') ? 'dev' : appVersion)
  + (isNativeApp() ? ' · Android app' : '');
