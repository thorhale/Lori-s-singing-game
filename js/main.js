// App controller: Conservatory navigation, audio/pitch routing, sight-singing
// levels, Free Sing & Warm-Up Studio, Scales & Modes, Mirror Star, and Progress Insights.

import {
  midiToFreq, prettyName, solfegeName, pcOf, voiceTypeForRange,
} from './notes.js';
import { PitchEngine } from './pitch.js';
import { Instruments, INSTRUMENT_INFO } from './instruments.js';
import { Staff, clefForRange, clefForLiveNote } from './staff.js';
import { HeldNoteDetector, buildRange, DEFAULT_RANGE } from './rangefinder.js';
import {
  LEVELS, TOLERANCES, makeRound, NoteMatcher, noteScore, starsForRound, summarize,
} from './game.js';
import { ScaleStaff } from './scalestaff.js';
import {
  SCALES, WARMUPS, ROOT_NAMES, stepPattern, buildScaleSequence, scaleTitle,
  pickRootMidi, buildWarmupSequence,
} from './theory.js';
import { NoteTorus, PC_COLORS } from './torus3d.js';
import { MIRROR_LINES, buildMirrorSequence, linePreview, pickCenterD } from './mirror.js';
import { PitchRibbon } from './pitchribbon.js';
import { PianoKeyboard } from './keyboard.js';
import {
  DEFAULT_SETTINGS, createStore, recordSession, buildAnalyticsSummary,
} from './progress.js';
import { registerWorker, offerInstall, isNativeApp } from './pwa.js';

const params = new URLSearchParams(location.search);
const TEST_MODE = params.get('test') === '1';

const $ = (id) => document.getElementById(id);
const store = createStore();

if (params.get('range')) {
  const m = params.get('range').match(/^(\d+)-(\d+)$/);
  if (m) {
    const low = +m[1], high = +m[2];
    store.set('lori.range', { low, high, voiceType: voiceTypeForRange(low, high) });
  }
}

// Centralized tracked timers so leaving a screen NEVER fires stale callbacks.
class TimerBag {
  constructor() { this._ids = new Set(); }
  set(fn, ms) {
    const id = setTimeout(() => {
      this._ids.delete(id);
      fn();
    }, ms);
    this._ids.add(id);
    return id;
  }
  clear(id) {
    if (id != null) {
      clearTimeout(id);
      this._ids.delete(id);
    }
  }
  clearAll() {
    for (const id of this._ids) clearTimeout(id);
    this._ids.clear();
  }
}

const timers = new TimerBag();

const savedRange = store.get('lori.range', null);
if (savedRange && !savedRange.voiceType) {
  savedRange.voiceType = voiceTypeForRange(savedRange.low, savedRange.high);
}

const state = {
  ctx: null,
  engine: null,
  instruments: null,
  screen: 'screen-welcome',
  mode: null, // 'range' | 'game' | 'theory' | 'studio' | null
  settings: { ...DEFAULT_SETTINGS, ...store.get('lori.settings', {}) },
  range: savedRange,
  progress: store.get('lori.progress', {}),
  wakeLock: null,

  // Staffs, ribbons & piano
  staff: null,
  gamePhraseStaff: null,
  rangeStaff: null,
  scaleStaff: null,
  studioStaff: null,
  studioPiano: null,
  gameRibbon: null,
  theoryRibbon: null,
  studioRibbon: null,

  // Game round
  level: null,
  roundData: null, // { key, tonicMidi, items, notes, phraseTitle }
  noteIdx: 0,
  matcher: null,
  results: [],
  score: 0,
  streak: 0,
  refPlayingUntil: 0,
  advancing: false,
  hintTimer: null,
  quietFrames: 0,

  // Range finder
  rangePhase: null, // 'low' | 'pause' | 'high' | null
  detector: null,
  rangeLow: null,
  rangeClef: 'treble',

  // Practice stage (shared by scales, Mirror Star, and guided warm-ups)
  practice: 'scale', // 'scale' | 'mirror' | 'warmup'
  scaleRoot: store.get('lori.scaleRoot', 0),
  scaleUpDown: true,
  scaleDef: null,
  scaleNotes: [],
  scaleSpellings: [],
  scaleRootMidi: 60,
  scaleIdx: 0,
  scaleMatcher: null,
  scaleResults: [],
  scaleAdvancing: false,
  theoryDone: store.get('lori.theoryDone', {}),

  // Mirror Star
  mirrorLine: null,
  mirrorDone: store.get('lori.mirrorDone', {}),
  finaleTimers: [],

  // Vocal Studio & Warm-Ups
  studioTab: 'freesing', // 'freesing' | 'warmups'
  studioClef: 'treble',
  studioDronePc: 0,
  studioDroneOn: false,
  warmupDef: null,
  warmupRootMidi: 60,
  warmupStepIdx: 0,

  // Reset confirmation
  resetArmed: false,
};

const LIVE_SCREENS = new Set(['screen-game', 'screen-range', 'screen-theory', 'screen-studio']);

const torus = NoteTorus.create($('torus-canvas'));
if (!torus) document.body.classList.add('no-webgl');
else torus.setEnabled(state.settings.bg3d !== false);

const TORUS_VIEW = {
  'screen-welcome': 'hero',
  'screen-levels': 'menu',
  'screen-scales': 'menu',
  'screen-range': 'play',
  'screen-game': 'play',
  'screen-theory': 'play',
  'screen-studio': 'studio',
  'screen-summary': 'inside',
  'screen-mirror': 'starmenu',
};

function starRow(n, max = 3) {
  return '★'.repeat(n) + `<span class="dim">${'★'.repeat(Math.max(0, max - n))}</span>`;
}

function octaveOff(cents) {
  if (cents == null || Math.abs(Math.abs(cents) - 1200) > 85) return null;
  return cents < 0 ? 'octLow' : 'octHigh';
}

function formatCents(cents) {
  const r = Math.round(cents);
  return `${r >= 0 ? '+' : '−'}${Math.abs(r)}¢`;
}

function toleranceCents() {
  return TOLERANCES[state.settings.tolerance] ?? TOLERANCES.normal;
}

// ----------------------------------------------------------- 3D Stage Tap/Drag

(function initTorusStage() {
  const stage = document.querySelector('.welcome-space');
  if (!stage || !torus) return;
  const FIFTHS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  let x0 = null, last = null, moved = 0, step = 0, pillTimer = null;

  stage.addEventListener('pointerdown', (e) => {
    x0 = last = e.clientX;
    moved = 0;
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (last == null) return;
    torus.dragSpin(e.clientX - last);
    moved += Math.abs(e.clientX - last);
    last = e.clientX;
  });
  stage.addEventListener('pointerup', (e) => {
    if (x0 != null && moved < 9) {
      const hit = torus.pickAtClientXY(e.clientX, e.clientY);
      const pc = hit?.kind === 'torus' ? hit.pc : FIFTHS[step++ % 12];
      ensureAudio();
      const midi = 60 + pc;
      state.instruments.play(midi, state.settings.instrument, 1.3);
      torus.flash(pc);
      const pill = $('torus-tap-pill');
      if (pill) {
        pill.textContent = `Playing ${prettyName(midi, { octave: true })} · Tonnetz tile`;
        pill.classList.add('active');
        clearTimeout(pillTimer);
        pillTimer = setTimeout(() => {
          pill.textContent = 'Drag to spin · Tap any tile to play';
          pill.classList.remove('active');
        }, 2200);
      }
    }
    x0 = last = null;
  });
  stage.addEventListener('pointercancel', () => { x0 = last = null; });
})();

// Interactive Mirror Star tap-to-hear + mirror twin shimmer!
document.querySelectorAll('.star-window').forEach((win) => {
  let pillTimer = null;
  win.addEventListener('pointerdown', (e) => {
    if (!torus) return;
    const hit = torus.pickAtClientXY(e.clientX, e.clientY);
    if (!hit || hit.kind !== 'star') return;
    ensureAudio();
    const dMidi = pickCenterD(state.range ?? DEFAULT_RANGE);
    // Compute nearest octave of tapped pitch class around center D.
    let diff = (((hit.pc - 2) % 12) + 12) % 12;
    if (hit.arm === 'desc' && diff > 0) diff -= 12;
    else if (diff > 6) diff -= 12;
    const midi = dMidi + diff;
    state.instruments.play(midi, state.settings.instrument, 1.25);

    const pill = $('mirror-tap-pill');
    if (pill) {
      pill.textContent = hit.twinLabel
        ? `${hit.label} ↔ ${hit.twinLabel} · Mirror twins around D`
        : `${hit.label} · Mirror axis`;
      pill.classList.add('active');
      clearTimeout(pillTimer);
      pillTimer = setTimeout(() => {
        pill.textContent = 'D at the centre · Sharps right, Flats left';
        pill.classList.remove('active');
      }, 2600);
    }
  });
});

// ------------------------------------------------------------ Navigation

function showScreen(id, { push = true } = {}) {
  // Clean up any active playback, drone, or scheduled timers from previous screen.
  timers.clearAll();
  state.instruments?.stopPlayback();
  state.instruments?.stopDrone();
  syncDroneButtons(false);
  if (id !== 'screen-mirror') stopFinale();

  state.screen = id;
  document.querySelectorAll('.screen').forEach((s) => {
    s.classList.toggle('active', s.id === id);
  });
  document.body.dataset.screen = id;

  const mirror = id === 'screen-theory' && state.practice === 'mirror';
  document.body.classList.toggle('mirror-mode', mirror);
  torus?.setView(mirror ? 'star' : TORUS_VIEW[id] ?? 'menu');

  if (!LIVE_SCREENS.has(id)) {
    state.mode = null;
    state.engine?.pause();
    torus?.setSung(null);
    torus?.setTarget(null);
    torus?.setScale(null);
    torus?.setHold(0);
    torus?.star.setActive(null);
    releaseWakeLock();
  } else {
    state.engine?.resume();
    acquireWakeLock();
  }

  if (push && !TEST_MODE) {
    try {
      const cur = history.state?.screen;
      if (cur !== id) history.pushState({ screen: id }, '');
    } catch { /* ignore history restrictions */ }
  }
}

window.addEventListener('popstate', () => {
  if (!$('settings-sheet').classList.contains('hidden')) {
    closeSettings();
    return;
  }
  if (!$('progress-sheet').classList.contains('hidden')) {
    closeProgress();
    return;
  }
  navigateBack();
});

function navigateBack() {
  switch (state.screen) {
    case 'screen-game':
    case 'screen-scales':
    case 'screen-mirror':
    case 'screen-studio':
    case 'screen-summary':
      showLevels({ push: false });
      break;
    case 'screen-range':
      if (state.range) showLevels({ push: false });
      else showScreen('screen-welcome', { push: false });
      break;
    case 'screen-theory':
      if (state.practice === 'mirror') showMirror({ push: false });
      else if (state.practice === 'warmup') showStudio('warmups', { push: false });
      else showScales({ push: false });
      break;
    case 'screen-levels':
      showScreen('screen-welcome', { push: false });
      break;
    default:
      break;
  }
}

async function acquireWakeLock() {
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); }
  catch { /* optional */ }
}
function releaseWakeLock() {
  state.wakeLock?.release().catch(() => {});
  state.wakeLock = null;
}

// ---------------------------------------------------------------- audio init

function ensureAudio() {
  if (state.ctx) {
    if (state.ctx.state === 'suspended') state.ctx.resume().catch(() => {});
    return;
  }
  state.ctx = new (window.AudioContext || window.webkitAudioContext)();
  state.instruments = new Instruments(state.ctx);
  state.instruments.loadPiano().catch(() => {
    if (state.settings.instrument === 'piano') state.settings.instrument = 'epiano';
  });
  state.engine = new PitchEngine(state.ctx, {
    testMode: TEST_MODE,
    sensitivity: state.settings.sensitivity,
  });
  state.engine.onFrame(onPitchFrame);
}

async function startListening() {
  ensureAudio();
  await state.engine.start();
}

function syncDroneButtons(active) {
  for (const id of ['btn-game-drone', 'btn-theory-drone']) {
    const el = $(id);
    if (!el) continue;
    el.setAttribute('aria-pressed', active ? 'true' : 'false');
    el.textContent = active ? 'Drone On' : 'Drone';
  }
  const sb = $('btn-studio-drone');
  if (sb) {
    sb.setAttribute('aria-pressed', active ? 'true' : 'false');
    sb.classList.toggle('active-toggle', active);
    sb.textContent = active ? `On · ${ROOT_NAMES[state.studioDronePc]}` : 'Off';
  }
}

// ------------------------------------------------------------- pitch routing

function onPitchFrame(frame) {
  const voiced = frame?.voiced && frame.midiFloat != null;
  if (state.mode) {
    torus?.setSung(voiced ? frame.midiFloat : null);
    torus?.setLevel(frame?.rms ?? 0);
  }
  if (state.mode === 'range') rangeFrame(frame);
  else if (state.mode === 'game') gameFrame(frame);
  else if (state.mode === 'theory') theoryFrame(frame);
  else if (state.mode === 'studio') studioFrame(frame);
}

// ---------------------------------------------------------------- welcome

$('btn-start').addEventListener('click', async () => {
  const err = $('mic-error');
  err.classList.add('hidden');
  try {
    await startListening();
  } catch {
    err.textContent = 'Microphone access is needed to hear your voice. Please allow microphone permission in your browser and try again.';
    err.classList.remove('hidden');
    return;
  }
  if (state.range) showLevels();
  else startRangeFinder();
});

$('btn-welcome-studio').addEventListener('click', async () => {
  const err = $('mic-error');
  err.classList.add('hidden');
  try {
    await startListening();
  } catch {
    err.textContent = 'Please allow microphone access to open the Vocal Studio.';
    err.classList.remove('hidden');
    return;
  }
  if (!state.range) {
    state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  }
  showStudio('freesing');
});

$('btn-welcome-settings').addEventListener('click', () => openSettings());

// ------------------------------------------------------------- range finder

function startRangeFinder() {
  showScreen('screen-range');
  state.mode = 'range';
  state.rangePhase = 'low';
  state.rangeLow = null;
  state.rangeClef = 'treble';
  state.detector = new HeldNoteDetector();
  if (!state.rangeStaff) state.rangeStaff = new Staff($('range-staff-holder'));
  state.rangeStaff.setClef('treble', 0);
  state.rangeStaff.clearNote();
  state.rangeStaff.setSungPitch(null, { hidden: true });

  $('range-step').textContent = 'Step 1 of 2 · Lowest note';
  $('range-instructions').textContent =
    'Sing your LOWEST comfortable note — a relaxed “oooh” — and hold it steady.';
  $('range-note').textContent = '–';
  $('range-hint').textContent = 'Hold steady';
  setRing($('range-ring'), 0);
}

function rangeFrame(frame) {
  const micBar = $('range-mic-bar');
  if (micBar) micBar.style.width = `${Math.round((frame?.level ?? 0) * 100)}%`;

  if (state.rangePhase === 'pause' || !state.rangePhase) return;

  const res = state.detector.update(frame);
  const noteEl = $('range-note');
  if (res.midi != null) {
    noteEl.textContent = prettyName(res.midi, { octave: true });
    state.rangeClef = clefForLiveNote(res.midi, state.rangeClef);
    state.rangeStaff.setClef(state.rangeClef, 0);
    state.rangeStaff.setNote(res.midi);
    state.rangeStaff.setNoteState(res.progress > 0.15 ? 'good' : 'idle');
    $('range-hint').textContent = res.progress > 0.25 ? 'Locking in…' : 'Hold steady';
  } else {
    noteEl.textContent = '–';
    $('range-hint').textContent = 'Sing a steady note';
    state.rangeStaff.clearNote();
  }
  setRing($('range-ring'), res.progress);

  if (!res.locked) return;

  if (state.rangePhase === 'low') {
    state.rangeLow = res.midi;
    state.rangePhase = 'pause';
    state.instruments?.chime(res.midi);
    $('range-step').textContent = 'Step 2 of 2 · Highest note';
    $('range-instructions').textContent =
      `Lovely — ${prettyName(res.midi, { octave: true })} locked! Now sing your HIGHEST comfortable note and hold it.`;
    $('range-hint').textContent = 'Locked!';
    timers.set(() => {
      if (state.screen !== 'screen-range') return;
      state.detector.reset();
      state.rangePhase = 'high';
      setRing($('range-ring'), 0);
      $('range-note').textContent = '–';
      $('range-hint').textContent = 'Hold steady';
    }, 1400);
  } else if (state.rangePhase === 'high') {
    if (res.midi <= state.rangeLow + 4) {
      $('range-instructions').textContent =
        'That was very close to your low note — glide higher to a comfortable top note and hold it.';
      state.detector.reset();
      return;
    }
    state.rangePhase = null;
    state.mode = null;
    state.range = buildRange(state.rangeLow, res.midi);
    store.set('lori.range', state.range);
    state.instruments?.chime(res.midi);
    $('range-step').textContent = `Calibrated · ${state.range.voiceType}`;
    $('range-instructions').textContent =
      `Your range: ${prettyName(state.range.low, { octave: true })} to ${prettyName(state.range.high, { octave: true })} (${state.range.voiceType}). Every exercise is now tailored to your voice!`;
    $('range-hint').textContent = 'Ready!';
    timers.set(() => showLevels(), 1700);
  }
}

$('btn-range-skip').addEventListener('click', () => {
  state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  store.set('lori.range', state.range);
  showLevels();
});

$('btn-range-back').addEventListener('click', () => navigateBack());

function setRing(svgCircle, progress) {
  const r = svgCircle.r.baseVal.value;
  const c = 2 * Math.PI * r;
  svgCircle.style.strokeDasharray = c;
  svgCircle.style.strokeDashoffset = c * (1 - Math.min(1, progress));
  torus?.setHold(progress);
}

// ------------------------------------------------------------- Conservatory Hub

function showLevels(navOpts) {
  if (!state.range) {
    state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  }
  const vt = state.range.voiceType ?? voiceTypeForRange(state.range.low, state.range.high);
  $('range-chip-text').textContent =
    `${prettyName(state.range.low, { octave: true })} – ${prettyName(state.range.high, { octave: true })} · ${vt}`;

  // Update compact Practice Stats strip
  const stats = buildAnalyticsSummary(store);
  $('hub-streak').textContent = `${stats.currentStreak}d`;
  $('hub-notes').textContent = String(stats.totalNotesHit);
  $('hub-cents').textContent = stats.avgCents != null ? `±${stats.avgCents}¢` : '–';

  const list = $('level-list');
  list.replaceChildren();
  LEVELS.forEach((level, i) => {
    const prev = LEVELS[i - 1];
    const unlocked = state.settings.unlockAll || i === 0 || (state.progress[prev.id]?.stars ?? 0) >= 1;
    const p = state.progress[level.id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-card' + (unlocked ? '' : ' locked');
    btn.disabled = !unlocked;
    btn.innerHTML = `
      <span class="level-medallion">${level.roman}</span>
      <span class="level-text">
        <span class="level-name">${level.name}</span>
        <span class="level-blurb">${unlocked ? level.blurb : 'Earn a star on the previous level to unlock.'}</span>
      </span>
      <span class="level-meta">
        <span class="level-stars">${p ? starRow(p.stars) : ''}</span>
        ${p?.best ? `<span class="level-best">Best ${p.best}</span>` : ''}
      </span>`;
    if (unlocked) btn.addEventListener('click', () => startLevel(level));
    list.appendChild(btn);
  });

  showScreen('screen-levels', navOpts);
}

$('btn-redo-range').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  startRangeFinder();
});

$('btn-open-studio').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  showStudio('freesing');
});

$('btn-open-mirror').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  showMirror();
});

$('btn-open-scales').addEventListener('click', async () => {
  try { await startListening(); } catch { return; }
  showScales();
});

// ------------------------------------------------------------- Sight-Singing Game

function startLevel(level) {
  ensureAudio();
  if (!state.range) state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  showScreen('screen-game');
  state.level = level;
  state.roundData = makeRound(level, state.range.low, state.range.high);
  state.noteIdx = 0;
  state.results = [];
  state.score = 0;
  state.streak = 0;
  state.quietFrames = 0;
  state.advancing = false;

  const { key, items, notes, phraseTitle } = state.roundData;
  const clef = clefForRange(Math.min(...notes), Math.max(...notes));
  const isPhrase = level.kind === 'melody';

  $('staff-holder').classList.toggle('hidden', isPhrase);
  $('game-phrase-holder').classList.toggle('hidden', !isPhrase);
  $('game-staff-card').classList.toggle('scroll-card', isPhrase);

  if (isPhrase) {
    if (!state.gamePhraseStaff) state.gamePhraseStaff = new ScaleStaff($('game-phrase-holder'));
    state.gamePhraseStaff.setScale(
      notes,
      clef,
      items.map((it) => it.spelling),
      {
        fifths: key.fifths,
        solfegeLabels: state.settings.solfege ? items.map((it) => it.solfege) : null,
        onNoteClick: (_idx, midi) => {
          state.instruments?.play(midi, state.settings.instrument, 1.1, 0, { cancelPrevious: true });
          state.refPlayingUntil = performance.now() + 1000;
        },
      },
    );
  } else {
    if (!state.staff) state.staff = new Staff($('staff-holder'));
    state.staff.setClef(clef, key.fifths);
  }

  if (!state.gameRibbon) state.gameRibbon = new PitchRibbon($('game-ribbon'));
  state.gameRibbon.setTolerance(toleranceCents());
  state.gameRibbon.setHidden(state.settings.challenge);
  state.gameRibbon.reset();

  $('game-level-name').textContent = level.name;
  $('game-key-badge').textContent = key.label;
  if (phraseTitle) {
    $('game-context-badge').textContent = phraseTitle;
    $('game-context-badge').classList.remove('hidden');
  } else {
    $('game-context-badge').classList.add('hidden');
  }

  state.mode = 'game';
  const homeSecs = playHome();
  nextNote(homeSecs);
}

function playHome() {
  if (!state.instruments || !state.roundData) return 0;
  const c = state.roundData.tonicMidi;
  const secs = state.instruments.playSequence(
    [c, c + 4, c + 7, c + 12],
    state.settings.instrument,
    { noteDur: 0.28, gap: 0.04 },
  );
  state.refPlayingUntil = performance.now() + secs * 1000 + 240;
  setFeedback('home');
  return secs;
}

$('btn-home').addEventListener('click', () => {
  if (state.mode === 'game' && !state.advancing) playHome();
});

$('btn-game-drone').addEventListener('click', () => {
  if (state.mode !== 'game' || !state.roundData) return;
  if (state.instruments.isDroneActive()) {
    state.instruments.stopDrone();
    syncDroneButtons(false);
  } else {
    state.instruments.startDrone(state.roundData.tonicMidi);
    syncDroneButtons(true);
  }
});

// Tap single-note staff card to replay reference note
$('game-staff-card').addEventListener('click', (e) => {
  if (state.mode !== 'game' || state.advancing) return;
  if (state.level?.kind === 'melody') return; // melody staff handles individual note taps
  if (e.target.closest('button')) return;
  playReference();
});

function currentItem() { return state.roundData.items[state.noteIdx]; }
function currentTarget() { return currentItem()?.midi; }

function renderActiveGameLabel() {
  if (state.mode !== 'game' || !state.roundData) return;
  const item = currentItem();
  if (!item) return;
  $('note-label').innerHTML = item.spelling.label
    + (state.settings.solfege ? `<span class="solfege">${item.solfege}</span>` : '');
}

function nextNote(delaySecs = 0) {
  const item = currentItem();
  const midi = item.midi;
  state.matcher = new NoteMatcher(midi, toleranceCents());
  state.advancing = false;
  state.quietFrames = 0;

  if (state.level.kind === 'melody') {
    state.gamePhraseStaff.setNoteState(state.noteIdx, 'current');
    state.gamePhraseStaff.scrollToNote(state.noteIdx);
    state.gamePhraseStaff.setSungPitch(state.noteIdx, null, { hidden: true });
  } else {
    state.staff.setNote(midi, item.spelling);
    state.staff.setNoteState('idle');
    state.staff.setSungPitch(null, { hidden: true });
  }

  if (item.intervalLabel) {
    $('game-context-badge').textContent = item.intervalLabel;
    $('game-context-badge').classList.remove('hidden');
  }

  renderActiveGameLabel();
  $('game-progress').textContent = `Note ${state.noteIdx + 1} of ${state.roundData.items.length}`;
  $('game-score').textContent = String(state.score);
  $('streak').textContent = state.streak >= 2 ? `${state.streak} in a row` : '';
  setFeedback(delaySecs > 0 ? 'home' : 'listen');
  setSungPill($('game-sung-pill'), null);
  setHoldBar(0);
  state.gameRibbon?.reset();

  timers.clear(state.hintTimer);
  setHint('');
  state.hintTimer = timers.set(() => {
    if (state.mode === 'game' && !state.advancing) {
      setHint('Tap the staff or press “Hear Note” to listen again.');
    }
  }, 10000);

  torus?.setTarget(pcOf(midi));

  if (delaySecs > 0) {
    timers.clear(state.autoRefTimer);
    state.autoRefTimer = timers.set(() => {
      if (state.mode !== 'game' || currentTarget() !== midi || state.advancing) return;
      if (state.settings.autoRef) playReference();
      else setFeedback('sing');
    }, delaySecs * 1000 + 160);
  } else if (state.settings.autoRef) {
    playReference();
  } else {
    setFeedback('sing');
  }
}

function playReference() {
  timers.clear(state.autoRefTimer);
  const target = currentTarget();
  if (target == null || !state.instruments) return;
  const dur = state.instruments.play(target, state.settings.instrument, 1.35, 0, { cancelPrevious: true });
  state.refPlayingUntil = performance.now() + dur * 1000 + 260;
  setFeedback('listen');
}

$('btn-hear').addEventListener('click', () => {
  if (state.mode === 'game' && !state.advancing) playReference();
});

$('btn-skip').addEventListener('click', () => {
  if (state.mode !== 'game' || state.advancing) return;
  const item = currentItem();
  if (state.level.kind === 'melody') state.gamePhraseStaff.setNoteState(state.noteIdx, 'skip');
  state.results.push({
    midi: item.midi,
    label: item.spelling.label,
    skipped: true,
    timeMs: null,
    avgCents: null,
  });
  state.streak = 0;
  advance();
});

$('btn-game-back').addEventListener('click', () => navigateBack());

function gameFrame(frame) {
  if (state.advancing) return;
  const now = performance.now();
  if (now < state.refPlayingUntil) {
    if ($('feedback').dataset.kind !== 'home') setFeedback('listen');
    state.gameRibbon?.push(null, { micLevel: frame?.level ?? 0, now });
    return;
  }

  const st = state.matcher.update(frame, now);
  setHoldBar(st.progress);
  state.gameRibbon?.setHold(st.progress);

  if (st.state === 'done') {
    onNoteSuccess(st.avgCents);
    return;
  }

  const voiced = frame?.voiced && frame.midiFloat != null;
  const hideVisual = state.settings.challenge;
  const inTune = st.state === 'good';

  // Live ghost note on staff + pitch ribbon
  if (state.level.kind === 'melody') {
    state.gamePhraseStaff.setSungPitch(state.noteIdx, voiced ? frame.midiFloat : null, { inTune, hidden: hideVisual });
  } else {
    state.staff.setSungPitch(voiced ? frame.midiFloat : null, { inTune, hidden: hideVisual });
  }
  state.gameRibbon?.push(voiced ? st.liveCents : null, { inTune, micLevel: frame?.level ?? 0, now });

  // Live sung-note readout pill ("Singing D4 · −18¢")
  if (voiced && !hideVisual) {
    setSungPill($('game-sung-pill'), frame.midiFloat, st.liveCents, inTune);
    state.quietFrames = 0;
  } else {
    setSungPill($('game-sung-pill'), null);
    // Gentle soft-mic hint if singer is producing quiet audio below pitch gate
    if ((frame?.level ?? 0) > 0.06 && !voiced) {
      state.quietFrames += 1;
      if (state.quietFrames > 45) setHint('Sing a touch louder or adjust Mic Sensitivity in Settings.');
    }
  }

  const oct = octaveOff(st.cents);
  if (st.state === 'good') {
    if (state.level.kind === 'melody') state.gamePhraseStaff.setNoteState(state.noteIdx, 'good');
    else state.staff.setNoteState('good');
    setFeedback('good');
  } else if (oct) {
    if (state.level.kind !== 'melody') state.staff.setNoteState('idle');
    setFeedback(oct);
  } else if (st.state === 'high') {
    if (state.level.kind !== 'melody') state.staff.setNoteState('idle');
    setFeedback('high');
  } else if (st.state === 'low') {
    if (state.level.kind !== 'melody') state.staff.setNoteState('idle');
    setFeedback('low');
  } else {
    if (state.level.kind !== 'melody') state.staff.setNoteState('idle');
    setFeedback('sing');
  }
}

function onNoteSuccess(avgCents) {
  state.advancing = true;
  timers.clear(state.hintTimer);
  const item = currentItem();
  const timeMs = state.matcher.timeToHitMs ?? 0;
  state.streak += 1;
  state.score += noteScore(timeMs, state.streak, avgCents);
  state.results.push({
    midi: item.midi,
    label: item.spelling.label,
    skipped: false,
    timeMs,
    avgCents,
  });

  if (state.level.kind === 'melody') {
    state.gamePhraseStaff.setNoteState(state.noteIdx, 'done');
    state.gamePhraseStaff.setSungPitch(state.noteIdx, null, { hidden: true });
  } else {
    state.staff.setNoteState('success');
    state.staff.setSungPitch(null, { hidden: true });
  }

  torus?.flash(pcOf(item.midi));
  setFeedback('success');
  setHoldBar(1);
  $('game-score').textContent = String(state.score);
  state.instruments.chime(item.midi);
  timers.set(advance, 880);
}

function advance() {
  state.noteIdx += 1;
  if (state.noteIdx >= state.roundData.items.length) finishRound();
  else nextNote();
}

function finishRound() {
  const stars = starsForRound(state.results);
  const prev = state.progress[state.level.id] ?? { stars: 0, best: 0 };
  const isNewPB = state.score > (prev.best ?? 0) && prev.best > 0;
  state.progress[state.level.id] = {
    stars: Math.max(prev.stars, stars),
    best: Math.max(prev.best, state.score),
  };
  store.set('lori.progress', state.progress);

  const sum = summarize(state.results);
  recordSession(store, {
    mode: 'level',
    title: state.level.name,
    hit: sum.hitCount,
    total: sum.total,
    score: state.score,
    stars,
    avgCents: sum.avgCents,
    avgTimeMs: sum.avgTimeMs,
    results: state.results,
  });

  $('summary-stars').innerHTML = starRow(stars);
  $('summary-pb').classList.toggle('hidden', !isNewPB);
  $('summary-headline').textContent =
    stars === 3 ? 'Radiant Singing!' :
    stars === 2 ? 'Lovely Musicality!' :
    stars === 1 ? 'Steady Progress!' :
    'Warming Up — Try Again!';
  $('summary-score').textContent = `Score ${state.score}`;
  $('kpi-hit').textContent = `${sum.hitCount}/${sum.total}`;
  $('kpi-cents').textContent = sum.avgCents != null ? `±${sum.avgCents}¢` : '–';
  $('kpi-speed').textContent = sum.avgTimeMs != null ? `${(sum.avgTimeMs / 1000).toFixed(1)}s` : '–';

  // Interactive note-by-note accuracy breakdown (tap any pill to hear the note!)
  const breakdown = $('summary-notes');
  breakdown.replaceChildren();
  for (const r of state.results) {
    const pill = document.createElement('button');
    pill.type = 'button';
    const cls = r.skipped ? 'miss' : (r.avgCents != null && r.avgCents <= 18 ? 'great' : 'ok');
    pill.className = `note-pill ${cls}`;
    pill.innerHTML = `<span>${r.label}</span>`
      + (r.skipped
        ? '<span class="cents-sub">skip</span>'
        : (r.avgCents != null ? `<span class="cents-sub">±${r.avgCents}¢</span>` : ''));
    pill.title = 'Tap to hear this note';
    pill.addEventListener('click', () => {
      ensureAudio();
      state.instruments.play(r.midi, state.settings.instrument, 1.2);
    });
    breakdown.appendChild(pill);
  }

  $('summary-detail').textContent = sum.needsWork.length
    ? `Worth extra ear practice: ${sum.needsWork.join(', ')}. Tap any note above to hear it.`
    : 'Every note locked with confident intonation — tap any note above to replay it.';

  // Show Next Level button when unlocked!
  const nextLvl = LEVELS[LEVELS.findIndex((l) => l.id === state.level.id) + 1];
  const canAdvance = nextLvl && (stars >= 1 || state.settings.unlockAll || (state.progress[state.level.id]?.stars ?? 0) >= 1);
  const nextBtn = $('btn-next-level');
  nextBtn.classList.toggle('hidden', !canAdvance);
  if (canAdvance) {
    nextBtn.textContent = `Next: ${nextLvl.name} →`;
    nextBtn.onclick = () => startLevel(nextLvl);
  }
  $('btn-again').className = canAdvance ? 'btn secondary' : 'btn primary big';

  showScreen('screen-summary');
  torus?.celebrate();
}

$('btn-again').addEventListener('click', () => startLevel(state.level));
$('btn-to-levels').addEventListener('click', () => showLevels());

// --------------------------------------------------- Free Sing & Warm-Up Studio

function showStudio(tab = 'freesing', navOpts) {
  ensureAudio();
  if (!state.range) state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  showScreen('screen-studio', navOpts);
  state.studioTab = tab;
  state.studioClef = clefForRange(state.range.low, state.range.high);

  if (!state.studioStaff) state.studioStaff = new Staff($('studio-staff-holder'));
  state.studioStaff.setClef(state.studioClef, 0);
  state.studioStaff.clearNote();
  state.studioStaff.setSungPitch(null, { hidden: true });

  if (!state.studioRibbon) state.studioRibbon = new PitchRibbon($('studio-ribbon'));
  state.studioRibbon.setTolerance(toleranceCents());
  state.studioRibbon.setHidden(false);
  state.studioRibbon.reset();

  if (!state.studioPiano) {
    state.studioPiano = new PianoKeyboard($('studio-piano'), {
      onPlay: (midi) => {
        ensureAudio();
        state.instruments.play(midi, state.settings.instrument, 1.25);
        torus?.flash(pcOf(midi));
      },
    });
  }
  state.studioPiano.setRange(state.range.low, state.range.high);

  renderStudioDroneRoots();
  renderWarmupList();
  switchStudioTab(tab);
}

function switchStudioTab(tab) {
  state.studioTab = tab;
  const free = tab === 'freesing';
  $('tab-freesing').classList.toggle('active', free);
  $('tab-freesing').setAttribute('aria-selected', String(free));
  $('tab-warmups').classList.toggle('active', !free);
  $('tab-warmups').setAttribute('aria-selected', String(!free));
  $('pane-freesing').classList.toggle('active', free);
  $('pane-warmups').classList.toggle('active', !free);
  $('studio-sub').textContent = free ? 'Free Sing & Live Pitch Mirror' : 'Guided Vocal Warm-Ups';
  state.mode = free ? 'studio' : null;
  if (!free) {
    state.instruments?.stopDrone();
    syncDroneButtons(false);
  }
}

$('tab-freesing').addEventListener('click', () => switchStudioTab('freesing'));
$('tab-warmups').addEventListener('click', () => switchStudioTab('warmups'));
$('btn-studio-back').addEventListener('click', () => navigateBack());

function renderStudioDroneRoots() {
  const wrap = $('studio-drone-roots');
  wrap.replaceChildren();
  ROOT_NAMES.forEach((name, pc) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.studioDronePc === pc ? ' selected' : '');
    btn.style.setProperty('--pc', PC_COLORS[pc]);
    btn.textContent = name;
    btn.addEventListener('click', () => {
      state.studioDronePc = pc;
      renderStudioDroneRoots();
      if (state.instruments?.isDroneActive()) {
        state.instruments.startDrone(48 + pc);
        syncDroneButtons(true);
      }
    });
    wrap.appendChild(btn);
  });
  syncDroneButtons(!!state.instruments?.isDroneActive());
}

$('btn-studio-drone').addEventListener('click', () => {
  ensureAudio();
  if (state.instruments.isDroneActive()) {
    state.instruments.stopDrone();
    syncDroneButtons(false);
  } else {
    state.instruments.startDrone(48 + state.studioDronePc);
    syncDroneButtons(true);
  }
});

function renderWarmupList() {
  const list = $('warmup-list');
  list.replaceChildren();
  WARMUPS.forEach((w, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-card';
    btn.innerHTML = `
      <span class="level-medallion">${idx + 1}</span>
      <span class="level-text">
        <span class="level-name">${w.name}</span>
        <span class="level-blurb">${w.blurb}</span>
      </span>`;
    btn.addEventListener('click', () => startWarmup(w, state.range.low));
    list.appendChild(btn);
  });
}

function studioFrame(frame) {
  const now = performance.now();
  const voiced = frame?.voiced && frame.midiFloat != null;
  if (!voiced) {
    state.studioRibbon?.push(null, { micLevel: frame?.level ?? 0, now });
    state.studioPiano?.setSung(null);
    return;
  }

  const nearest = Math.round(frame.midiFloat);
  const cents = (frame.midiFloat - nearest) * 100;
  const inTune = Math.abs(cents) <= toleranceCents();

  state.studioClef = clefForLiveNote(nearest, state.studioClef);
  state.studioStaff.setClef(state.studioClef, 0);
  state.studioStaff.setNote(nearest);
  state.studioStaff.setNoteState(inTune ? 'good' : 'idle');
  state.studioStaff.setSungPitch(frame.midiFloat, { inTune, hidden: false });

  $('studio-note').textContent = prettyName(nearest, { octave: true });
  const cEl = $('studio-cents');
  cEl.textContent = inTune ? `In tune · ${formatCents(cents)}` : formatCents(cents);
  cEl.className = 'sung-pill ' + (inTune ? 'in-tune' : 'off');
  $('studio-hz').textContent = `${frame.freq.toFixed(1)} Hz`;

  state.studioRibbon?.push(cents, { inTune, micLevel: frame.level ?? 0, now });
  state.studioPiano?.setSung(nearest);
}

// ------------------------------------------------------------ Scales & Modes

function showScales(navOpts) {
  const roots = $('scale-roots');
  roots.replaceChildren();
  ROOT_NAMES.forEach((name, pc) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.scaleRoot === pc ? ' selected' : '');
    btn.style.setProperty('--pc', PC_COLORS[pc]);
    btn.textContent = name;
    btn.addEventListener('click', () => {
      state.scaleRoot = pc;
      store.set('lori.scaleRoot', pc);
      showScales({ push: false });
    });
    roots.appendChild(btn);
  });

  $('scale-updown').checked = state.scaleUpDown;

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
    btn.type = 'button';
    btn.className = 'scale-card';
    btn.innerHTML = `
      <span class="sc-text">
        <span class="sc-name">${scaleTitle(state.scaleRoot, def)}</span>
        <span class="sc-short">${def.short}</span>
      </span>
      <span class="sc-check">${done ? '✓' : ''}</span>`;
    btn.addEventListener('click', () => startScale(def));
    list.appendChild(btn);
  });

  showScreen('screen-scales', navOpts);
}

$('scale-updown').addEventListener('change', (e) => {
  state.scaleUpDown = e.target.checked;
});
$('btn-scales-back').addEventListener('click', () => navigateBack());

function startScale(def) {
  if (!state.range) state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  state.practice = 'scale';
  state.scaleDef = def;
  const { rootMidi, notes, spellings } = buildScaleSequence(state.scaleRoot, def, state.range, {
    upDown: state.scaleUpDown,
  });
  launchTheoryPractice({
    title: scaleTitle(state.scaleRoot, def),
    pattern: stepPattern(def.intervals),
    mood: def.short,
    hearBtnLabel: 'Hear Scale',
    rootMidi,
    tonicPc: state.scaleRoot,
    notes,
    spellings,
  });
}

function startWarmup(warmup, rootMidi) {
  if (!state.range) state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  state.practice = 'warmup';
  state.warmupDef = warmup;
  const clampedRoot = Math.max(state.range.low, Math.min(state.range.high - warmup.span, rootMidi));
  state.warmupRootMidi = clampedRoot;
  const { rootName, notes, spellings } = buildWarmupSequence(warmup, clampedRoot);
  launchTheoryPractice({
    title: `${warmup.name} · ${rootName}`,
    pattern: `Key of ${prettyName(clampedRoot, { octave: true })}`,
    mood: warmup.blurb,
    hearBtnLabel: 'Hear Pattern',
    rootMidi: clampedRoot,
    tonicPc: pcOf(clampedRoot),
    notes,
    spellings,
  });
}

function launchTheoryPractice({ title, pattern, mood, hearBtnLabel, rootMidi, tonicPc, notes, spellings }) {
  ensureAudio();
  state.scaleRootMidi = rootMidi;
  state.scaleNotes = notes;
  state.scaleSpellings = spellings;
  state.scaleIdx = 0;
  state.scaleResults = [];
  state.scaleAdvancing = false;

  if (!state.scaleStaff) state.scaleStaff = new ScaleStaff($('scale-staff-holder'));
  const clef = clefForRange(Math.min(...notes), Math.max(...notes));
  const showSol = state.settings.solfege && state.practice !== 'mirror';
  const solLabels = showSol
    ? notes.map((m, i) => solfegeName(m, tonicPc, { flats: (spellings[i]?.accidental ?? 0) < 0 }))
    : null;

  state.scaleStaff.setScale(notes, clef, spellings, {
    solfegeLabels: solLabels,
    onNoteClick: (_idx, midi) => {
      state.instruments?.play(midi, state.settings.instrument, 1.0, 0, { cancelPrevious: true });
      state.refPlayingUntil = performance.now() + 900;
    },
  });

  if (!state.theoryRibbon) state.theoryRibbon = new PitchRibbon($('theory-ribbon'));
  state.theoryRibbon.setTolerance(toleranceCents());
  state.theoryRibbon.setHidden(state.settings.challenge);
  state.theoryRibbon.reset();

  $('theory-title').textContent = title;
  $('theory-pattern').textContent = pattern;
  $('theory-mood').textContent = mood;
  $('theory-done').classList.add('hidden');
  $('btn-hear-scale').textContent = hearBtnLabel;

  showScreen('screen-theory');
  if (state.practice === 'mirror') {
    torus?.star.setActive(state.mirrorLine.id);
  } else {
    torus?.setScale(notes.map(pcOf));
  }
  state.mode = 'theory';
  theoryNextNote();
}

function scaleTarget() { return state.scaleNotes[state.scaleIdx]; }

function renderTheoryProgress() {
  if (state.mode !== 'theory') return;
  const midi = scaleTarget();
  if (midi == null) return;
  const label = state.scaleSpellings?.[state.scaleIdx]?.label ?? prettyName(midi);
  const tonicPc = state.practice === 'warmup' ? pcOf(state.warmupRootMidi) : state.scaleRoot;
  const showSol = state.settings.solfege && state.practice !== 'mirror';
  $('theory-progress').textContent =
    `Note ${state.scaleIdx + 1} of ${state.scaleNotes.length} — sing ${label}`
    + (showSol ? ` (${solfegeName(midi, tonicPc)})` : '');
}

function theoryNextNote() {
  const midi = scaleTarget();
  state.scaleMatcher = new NoteMatcher(midi, toleranceCents());
  state.scaleAdvancing = false;
  state.scaleStaff.setNoteState(state.scaleIdx, 'current');
  state.scaleStaff.scrollToNote(state.scaleIdx);
  state.scaleStaff.setSungPitch(state.scaleIdx, null, { hidden: true });
  renderTheoryProgress();
  torus?.setTarget(pcOf(midi));
  torus?.star.setStep(state.scaleIdx);
  setTheoryFeedback('listen');
  setSungPill($('theory-sung-pill'), null);
  setTheoryHold(0);
  state.theoryRibbon?.reset();

  if (state.settings.autoRef) theoryPlayNote();
  else setTheoryFeedback('sing');
}

function theoryPlayNote() {
  const target = scaleTarget();
  if (target == null) return;
  state.instruments.play(target, state.settings.instrument, 0.95, 0, { cancelPrevious: true });
  state.refPlayingUntil = performance.now() + 950 + 220;
  setTheoryFeedback('listen');
}

$('btn-hear-note').addEventListener('click', () => {
  if (state.mode === 'theory' && !state.scaleAdvancing) theoryPlayNote();
});

$('btn-hear-scale').addEventListener('click', () => {
  if (state.mode !== 'theory') return;
  const secs = state.instruments.playSequence(
    state.scaleNotes,
    state.settings.instrument,
    {
      noteDur: 0.36,
      gap: 0.06,
      onStep: (idx) => {
        if (state.mode !== 'theory') return;
        state.scaleStaff.scrollToNote(idx);
      },
    },
  );
  state.refPlayingUntil = performance.now() + secs * 1000 + 240;
  setTheoryFeedback('listen');
});

$('btn-theory-drone').addEventListener('click', () => {
  if (state.mode !== 'theory') return;
  if (state.instruments.isDroneActive()) {
    state.instruments.stopDrone();
    syncDroneButtons(false);
  } else {
    state.instruments.startDrone(state.scaleRootMidi);
    syncDroneButtons(true);
  }
});

$('btn-theory-skip').addEventListener('click', () => {
  if (state.mode !== 'theory' || state.scaleAdvancing) return;
  const sp = state.scaleSpellings[state.scaleIdx];
  state.scaleStaff.setNoteState(state.scaleIdx, 'skip');
  state.scaleResults.push({
    midi: scaleTarget(),
    label: sp?.label ?? prettyName(scaleTarget()),
    skipped: true,
    avgCents: null,
  });
  theoryAdvance();
});

$('btn-theory-back').addEventListener('click', () => navigateBack());

function theoryFrame(frame) {
  if (state.scaleAdvancing) return;
  const now = performance.now();
  if (now < state.refPlayingUntil) {
    setTheoryFeedback('listen');
    state.theoryRibbon?.push(null, { micLevel: frame?.level ?? 0, now });
    return;
  }

  const st = state.scaleMatcher.update(frame, now);
  setTheoryHold(st.progress);
  state.theoryRibbon?.setHold(st.progress);

  if (st.state === 'done') {
    onScaleNoteSuccess(st.avgCents);
    return;
  }

  const voiced = frame?.voiced && frame.midiFloat != null;
  const hideVisual = state.settings.challenge;
  const inTune = st.state === 'good';

  state.scaleStaff.setSungPitch(state.scaleIdx, voiced ? frame.midiFloat : null, { inTune, hidden: hideVisual });
  state.theoryRibbon?.push(voiced ? st.liveCents : null, { inTune, micLevel: frame?.level ?? 0, now });
  if (voiced && !hideVisual) setSungPill($('theory-sung-pill'), frame.midiFloat, st.liveCents, inTune);
  else setSungPill($('theory-sung-pill'), null);

  const oct = octaveOff(st.cents);
  if (st.state === 'good') {
    state.scaleStaff.setNoteState(state.scaleIdx, 'good');
    setTheoryFeedback('good');
  } else if (oct) {
    setTheoryFeedback(oct);
  } else if (st.state === 'high') {
    setTheoryFeedback('high');
  } else if (st.state === 'low') {
    setTheoryFeedback('low');
  } else {
    setTheoryFeedback('sing');
  }
}

function onScaleNoteSuccess(avgCents) {
  state.scaleAdvancing = true;
  const target = scaleTarget();
  const sp = state.scaleSpellings[state.scaleIdx];
  state.scaleResults.push({
    midi: target,
    label: sp?.label ?? prettyName(target),
    skipped: false,
    avgCents,
  });
  state.scaleStaff.setNoteState(state.scaleIdx, 'done');
  state.scaleStaff.setSungPitch(state.scaleIdx, null, { hidden: true });
  torus?.flash(pcOf(target));
  torus?.star.flashStep(state.scaleIdx);
  setTheoryFeedback('success');
  setTheoryHold(1);
  state.instruments.chime(target);
  timers.set(theoryAdvance, 560);
}

function theoryAdvance() {
  state.scaleIdx += 1;
  if (state.scaleIdx >= state.scaleNotes.length) theoryFinish();
  else theoryNextNote();
}

function theoryFinish() {
  state.mode = null;
  state.instruments?.stopDrone();
  syncDroneButtons(false);
  torus?.setSung(null);
  torus?.setTarget(null);
  torus?.star.setStep(state.scaleNotes.length);

  const hit = state.scaleResults.filter((r) => !r.skipped).length;
  const total = state.scaleResults.length;
  const perfect = hit === total;
  const centsVals = state.scaleResults.map((r) => r.avgCents).filter((c) => c != null);
  const avgCents = centsVals.length
    ? Math.round(centsVals.reduce((a, b) => a + b, 0) / centsVals.length)
    : null;

  recordSession(store, {
    mode: state.practice,
    title: $('theory-title').textContent,
    hit,
    total,
    avgCents,
    results: state.scaleResults,
  });

  if (state.practice === 'mirror') {
    mirrorFinish(perfect, hit, total, avgCents);
    return;
  }

  $('btn-theory-finale').classList.add('hidden');
  const nextBtn = $('btn-theory-next');

  if (state.practice === 'warmup') {
    $('theory-done-emoji').innerHTML = perfect ? '✓' : '♪';
    if (perfect) torus?.celebrate();
    $('theory-done-headline').textContent = perfect ? 'Warm & Resonant!' : 'Nice Warm-Up!';
    $('theory-done-detail').textContent =
      `You hit ${hit} of ${total} notes` + (avgCents != null ? ` (avg ±${avgCents}¢).` : '.');
    const nextRoot = state.warmupRootMidi + 1;
    const canStepUp = nextRoot + state.warmupDef.span <= state.range.high;
    nextBtn.classList.toggle('hidden', !canStepUp);
    if (canStepUp) nextBtn.textContent = `Step Up to ${prettyName(nextRoot, { octave: true })} →`;
    $('theory-done').classList.remove('hidden');
    return;
  }

  if (perfect) {
    state.theoryDone[`${state.scaleDef.id}:${state.scaleRoot}`] = true;
    store.set('lori.theoryDone', state.theoryDone);
    torus?.celebrate();
  }
  $('theory-done-emoji').innerHTML = perfect ? '✓' : '♪';
  $('theory-done-headline').textContent = perfect
    ? `Mastered ${scaleTitle(state.scaleRoot, state.scaleDef)}!`
    : 'Solid Practice!';
  $('theory-done-detail').textContent =
    `You sang ${hit} of ${total} notes`
    + (avgCents != null ? ` with ±${avgCents}¢ average accuracy.` : '.');

  const next = SCALES[SCALES.indexOf(state.scaleDef) + 1];
  nextBtn.classList.toggle('hidden', !next);
  if (next) nextBtn.textContent = `Next: ${next.name} →`;
  $('theory-done').classList.remove('hidden');
}

$('btn-theory-again').addEventListener('click', () => {
  if (state.practice === 'mirror') startMirrorLine(state.mirrorLine);
  else if (state.practice === 'warmup') startWarmup(state.warmupDef, state.warmupRootMidi);
  else startScale(state.scaleDef);
});

$('btn-theory-choose').addEventListener('click', () => {
  $('theory-done').classList.add('hidden');
  if (state.practice === 'mirror') showMirror();
  else if (state.practice === 'warmup') showStudio('warmups');
  else showScales();
});

$('btn-theory-next').addEventListener('click', () => {
  if (state.practice === 'mirror') {
    const next = MIRROR_LINES[MIRROR_LINES.indexOf(state.mirrorLine) + 1];
    if (next) startMirrorLine(next);
    return;
  }
  if (state.practice === 'warmup') {
    startWarmup(state.warmupDef, state.warmupRootMidi + 1);
    return;
  }
  const next = SCALES[SCALES.indexOf(state.scaleDef) + 1];
  if (next) startScale(next);
});

$('btn-theory-finale').addEventListener('click', () => playFinale());

// ------------------------------------------------------------ Mirror Star

const allMirrorDone = () => MIRROR_LINES.every((l) => state.mirrorDone[l.id]);

function showMirror(navOpts) {
  const list = $('mirror-list');
  list.replaceChildren();
  MIRROR_LINES.forEach((line) => {
    const done = state.mirrorDone[line.id];
    const btn = document.createElement('button');
    btn.type = 'button';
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
    ? `All ${MIRROR_LINES.length} mirror lines lit! Sound the whole star at once.`
    : `Sing ${left === MIRROR_LINES.length ? `all ${MIRROR_LINES.length} lines` : `${left} more line${left > 1 ? 's' : ''}`} to unlock the AUM finale.`;

  torus?.star.setCompleted(MIRROR_LINES.filter((l) => state.mirrorDone[l.id]).map((l) => l.id));
  showScreen('screen-mirror', navOpts);
  torus?.star.setActive(null);
}

$('btn-mirror-back').addEventListener('click', () => navigateBack());
$('btn-finale').addEventListener('click', () => { if (allMirrorDone()) playFinale(); });

function startMirrorLine(line) {
  if (!state.range) state.range = { ...DEFAULT_RANGE, voiceType: voiceTypeForRange(DEFAULT_RANGE.low, DEFAULT_RANGE.high) };
  state.practice = 'mirror';
  state.mirrorLine = line;
  const { centerMidi, notes, spellings } = buildMirrorSequence(line, state.range);
  launchTheoryPractice({
    title: line.name,
    pattern: '',
    mood: line.blurb,
    hearBtnLabel: 'Hear Line',
    rootMidi: centerMidi,
    tonicPc: 2,
    notes,
    spellings,
  });
}

function mirrorFinish(perfect, hit, total, avgCents) {
  const line = state.mirrorLine;
  const wasAllDone = allMirrorDone();
  if (perfect) {
    state.mirrorDone[line.id] = true;
    store.set('lori.mirrorDone', state.mirrorDone);
    torus?.star.setCompleted(MIRROR_LINES.filter((l) => state.mirrorDone[l.id]).map((l) => l.id));
    torus?.celebrate();
  }
  const unlockedNow = perfect && !wasAllDone && allMirrorDone();
  $('theory-done-emoji').innerHTML = perfect ? '✶' : '♪';
  $('theory-done-headline').textContent = unlockedNow
    ? 'The Whole Star Is Lit!'
    : perfect ? 'A Perfect Mirror!' : 'Nice Practice!';
  $('theory-done-detail').textContent = perfect
    ? line.meet + (avgCents != null ? ` (Avg ±${avgCents}¢)` : '')
    : `You nailed ${hit} of ${total} notes. Sing every note to light this line permanently.`;

  const next = MIRROR_LINES[MIRROR_LINES.indexOf(line) + 1];
  const nextBtn = $('btn-theory-next');
  nextBtn.textContent = next ? `${next.name} →` : '';
  nextBtn.classList.toggle('hidden', !next || unlockedNow);
  $('btn-theory-finale').classList.toggle('hidden', !allMirrorDone());
  $('theory-done').classList.remove('hidden');
}

function playFinale() {
  ensureAudio();
  stopFinale();
  $('theory-done').classList.add('hidden');
  showScreen('screen-mirror');
  torus?.star.setActive(null);
  document.body.classList.add('finale');
  torus?.setView('starfinale');
  torus?.star.finale();

  const paths = MIRROR_LINES.map((l) => buildMirrorSequence(l, state.range ?? DEFAULT_RANGE).notes);
  let t = 0.25, gap = 0.34;
  for (let i = 0; t < 6.4; i++) {
    const path = paths[i % paths.length];
    const note = path[Math.floor(i / paths.length) % path.length];
    state.instruments.bell(note, t, Math.max(0.014, 0.072 * Math.sqrt(gap / 0.34)));
    t += gap;
    gap = Math.max(0.024, gap * 0.92);
  }
  state.instruments.hum(pickCenterD(state.range ?? DEFAULT_RANGE), 5.4, 4);

  const later = (ms, fn) => state.finaleTimers.push(setTimeout(fn, ms));
  later(6000, () => $('aum').classList.remove('hidden'));
  later(7000, () => {
    torus?.setView('hero');
    torus?.celebrate();
  });
  later(12600, () => {
    $('aum').classList.add('hidden');
    document.body.classList.remove('finale');
    torus?.setView('starmenu');
  });
}

function stopFinale() {
  state.finaleTimers.forEach(clearTimeout);
  state.finaleTimers = [];
  state.instruments?.stopFinale();
  torus?.star.stopFinale();
  $('aum').classList.add('hidden');
  document.body.classList.remove('finale');
}

// ------------------------------------------------------------ Feedback Widgets

const FEEDBACK = {
  listen:  { text: 'Listen…', cls: 'listen' },
  sing:    { text: 'Sing the note', cls: 'sing' },
  good:    { text: 'Hold steady…', cls: 'good' },
  high:    { text: 'A little lower', cls: 'off' },
  low:     { text: 'A little higher', cls: 'off' },
  success: { text: 'Beautiful!', cls: 'success' },
  home:    { text: 'Home: do · mi · sol · do', cls: 'listen' },
  octLow:  { text: 'Right note — an octave higher', cls: 'off' },
  octHigh: { text: 'Right note — an octave lower', cls: 'off' },
};

const HINT_KINDS = new Set(['high', 'low', 'octLow', 'octHigh']);
const visibleKind = (kind) => (state.settings.challenge && HINT_KINDS.has(kind) ? 'sing' : kind);

function setFeedback(kind) {
  kind = visibleKind(kind);
  const f = FEEDBACK[kind];
  const el = $('feedback');
  if (el.dataset.kind === kind) return;
  el.dataset.kind = kind;
  el.textContent = f.text;
  el.className = 'feedback ' + f.cls;
}

function setTheoryFeedback(kind) {
  kind = visibleKind(kind);
  const f = FEEDBACK[kind];
  const el = $('theory-feedback');
  if (el.dataset.kind === kind) return;
  el.dataset.kind = kind;
  el.textContent = f.text;
  el.className = 'feedback ' + f.cls;
}

function setSungPill(el, midiFloat, cents, inTune) {
  if (!el) return;
  if (midiFloat == null) {
    el.classList.add('hidden');
    return;
  }
  const nearest = Math.round(midiFloat);
  el.classList.remove('hidden');
  el.textContent = inTune
    ? `${prettyName(nearest, { octave: true })} · In tune`
    : `Singing ${prettyName(nearest, { octave: true })} (${formatCents(cents)})`;
  el.className = 'sung-pill ' + (inTune ? 'in-tune' : 'off');
}

function setHoldBar(progress) {
  $('hold-bar').style.width = `${Math.min(1, progress) * 100}%`;
  torus?.setHold(progress);
}

function setTheoryHold(progress) {
  $('theory-hold-bar').style.width = `${Math.min(1, progress) * 100}%`;
  torus?.setHold(progress);
}

function setHint(text) {
  $('game-hint').textContent = text;
}

// ----------------------------------------------------------------- Settings

function openSettings() {
  ensureAudio();
  $('settings-sheet').classList.remove('hidden');
  renderSettings();
}

function closeSettings() {
  $('settings-sheet').classList.add('hidden');
}

function renderSettings() {
  const wrap = $('setting-instruments');
  wrap.replaceChildren();
  for (const info of INSTRUMENT_INFO) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.settings.instrument === info.id ? ' selected' : '');
    btn.textContent = info.label;
    btn.addEventListener('click', () => {
      state.settings.instrument = info.id;
      saveSettings();
      renderSettings();
      const mid = state.range ? Math.round((state.range.low + state.range.high) / 2) : 60;
      state.instruments.play(mid, info.id, 1.15, 0, { cancelPrevious: true });
    });
    wrap.appendChild(btn);
  }

  const tolWrap = $('setting-tolerance');
  tolWrap.replaceChildren();
  for (const [id, label] of [['easy', 'Gentle ±55¢'], ['normal', 'Normal ±35¢'], ['strict', 'Precise ±20¢']]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.settings.tolerance === id ? ' selected' : '');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      state.settings.tolerance = id;
      saveSettings();
      // Immediately apply to active matchers & pitch ribbons!
      const tol = toleranceCents();
      state.matcher?.setTolerance(tol);
      state.scaleMatcher?.setTolerance(tol);
      state.gameRibbon?.setTolerance(tol);
      state.theoryRibbon?.setTolerance(tol);
      state.studioRibbon?.setTolerance(tol);
      renderSettings();
    });
    tolWrap.appendChild(btn);
  }

  const sensWrap = $('setting-sensitivity');
  sensWrap.replaceChildren();
  for (const [id, label] of [['high', 'Soft Voice'], ['normal', 'Balanced'], ['low', 'Noisy Room']]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.settings.sensitivity === id ? ' selected' : '');
    btn.textContent = label;
    btn.addEventListener('click', () => {
      state.settings.sensitivity = id;
      saveSettings();
      state.engine?.setSensitivity(id);
      renderSettings();
    });
    sensWrap.appendChild(btn);
  }

  $('setting-autoref').checked = state.settings.autoRef;
  $('setting-solfege').checked = state.settings.solfege;
  $('setting-challenge').checked = state.settings.challenge;
  $('setting-bg3d').checked = state.settings.bg3d !== false;
  $('setting-unlockall').checked = !!state.settings.unlockAll;
}

$('setting-autoref').addEventListener('change', (e) => {
  state.settings.autoRef = e.target.checked;
  saveSettings();
});

$('setting-solfege').addEventListener('change', (e) => {
  state.settings.solfege = e.target.checked;
  saveSettings();
  // Live update active note label / theory progress immediately!
  renderActiveGameLabel();
  renderTheoryProgress();
});

$('setting-challenge').addEventListener('change', (e) => {
  state.settings.challenge = e.target.checked;
  document.body.classList.toggle('challenge', state.settings.challenge);
  state.gameRibbon?.setHidden(state.settings.challenge);
  state.theoryRibbon?.setHidden(state.settings.challenge);
  if (state.settings.challenge) {
    state.staff?.setSungPitch(null, { hidden: true });
    state.scaleStaff?.setSungPitch(state.scaleIdx, null, { hidden: true });
    setSungPill($('game-sung-pill'), null);
    setSungPill($('theory-sung-pill'), null);
  }
  saveSettings();
});

$('setting-bg3d').addEventListener('change', (e) => {
  state.settings.bg3d = e.target.checked;
  torus?.setEnabled(state.settings.bg3d);
  saveSettings();
});

$('setting-unlockall').addEventListener('change', (e) => {
  state.settings.unlockAll = e.target.checked;
  saveSettings();
  if (state.screen === 'screen-levels') showLevels({ push: false });
});

$('btn-settings-range').addEventListener('click', async () => {
  closeSettings();
  try { await startListening(); } catch { return; }
  startRangeFinder();
});

$('btn-settings-close').addEventListener('click', closeSettings);
$('settings-sheet').addEventListener('click', (e) => {
  if (e.target === $('settings-sheet')) closeSettings();
});
document.querySelectorAll('.btn-open-settings').forEach((b) => {
  b.addEventListener('click', () => openSettings());
});

function saveSettings() {
  store.set('lori.settings', state.settings);
}

// ------------------------------------------------------------ Progress Sheet

function openProgress() {
  state.resetArmed = false;
  $('btn-reset-progress').textContent = 'Reset Saved Progress';

  const stats = buildAnalyticsSummary(store);
  const range = state.range ?? DEFAULT_RANGE;
  const vt = range.voiceType ?? voiceTypeForRange(range.low, range.high);
  $('progress-range-card').innerHTML = `
    <div>
      <div class="prog-range-title">${vt} Range</div>
      <div class="prog-range-sub">${prettyName(range.low, { octave: true })} – ${prettyName(range.high, { octave: true })} (${range.high - range.low} semitones)</div>
    </div>
    <span class="meta-badge accent">${stats.totalSessions} session${stats.totalSessions === 1 ? '' : 's'}</span>`;

  $('prog-streak').textContent = `${stats.currentStreak}d`;
  $('prog-best-streak').textContent = `${stats.bestStreak}d`;
  $('prog-notes').textContent = String(stats.totalNotesHit);
  $('prog-cents').textContent = stats.avgCents != null ? `±${stats.avgCents}¢` : '–';

  const ins = $('prog-note-insights');
  ins.replaceChildren();
  if (stats.strongest.length) {
    const row = document.createElement('div');
    row.className = 'prog-insight-row';
    row.innerHTML = '<strong>Strongest:</strong> '
      + stats.strongest.map((n) => `<span class="note-pill great">${n.label}${n.cents != null ? ` ±${n.cents}¢` : ''}</span>`).join('');
    ins.appendChild(row);
  }
  if (stats.needsFocus.length) {
    const row = document.createElement('div');
    row.className = 'prog-insight-row';
    row.innerHTML = '<strong>Focus next:</strong> '
      + stats.needsFocus.map((n) => `<span class="note-pill ok">${n.label}</span>`).join('');
    ins.appendChild(row);
  }

  const hist = $('prog-history');
  hist.replaceChildren();
  if (!stats.recent.length) {
    hist.innerHTML = '<div class="hist-row"><span class="hist-sub">Complete a round, scale, warm-up, or Mirror Star line to start building your vocal history.</span></div>';
  } else {
    for (const h of stats.recent) {
      const row = document.createElement('div');
      row.className = 'hist-row';
      row.innerHTML = `
        <div>
          <div class="hist-title">${h.title}</div>
          <div class="hist-sub">${h.day} · ${h.hit}/${h.total} notes</div>
        </div>
        <div class="hist-right">${h.avgCents != null ? `±${h.avgCents}¢` : (h.score != null ? `${h.score} pts` : '✓')}</div>`;
      hist.appendChild(row);
    }
  }

  $('progress-sheet').classList.remove('hidden');
}

function closeProgress() {
  $('progress-sheet').classList.add('hidden');
  state.resetArmed = false;
}

$('btn-open-progress').addEventListener('click', openProgress);
$('btn-progress-close').addEventListener('click', closeProgress);
$('progress-sheet').addEventListener('click', (e) => {
  if (e.target === $('progress-sheet')) closeProgress();
});

$('btn-reset-progress').addEventListener('click', () => {
  if (!state.resetArmed) {
    state.resetArmed = true;
    $('btn-reset-progress').textContent = 'Tap again to confirm reset';
    return;
  }
  for (const key of ['lori.progress', 'lori.theoryDone', 'lori.mirrorDone', 'lori.history', 'lori.streak', 'lori.noteStats']) {
    store.remove(key);
  }
  state.progress = {};
  state.theoryDone = {};
  state.mirrorDone = {};
  closeProgress();
  showLevels({ push: false });
});

// --------------------------------------------------------- Keyboard Shortcuts

window.addEventListener('keydown', (e) => {
  if (e.target?.matches?.('input, textarea, select')) return;

  if (e.key === 'Escape') {
    if (!$('settings-sheet').classList.contains('hidden')) { closeSettings(); return; }
    if (!$('progress-sheet').classList.contains('hidden')) { closeProgress(); return; }
    if (!$('theory-done').classList.contains('hidden')) { $('theory-done').classList.add('hidden'); return; }
    if (state.screen !== 'screen-welcome') navigateBack();
    return;
  }

  // Only fire practice shortcuts when no modal is open.
  if (!$('settings-sheet').classList.contains('hidden') || !$('progress-sheet').classList.contains('hidden')) return;

  if (state.mode === 'game' && !state.advancing) {
    if (e.code === 'Space') { e.preventDefault(); playReference(); }
    else if (e.key.toLowerCase() === 'h') playHome();
    else if (e.key.toLowerCase() === 's') $('btn-skip').click();
    else if (e.key.toLowerCase() === 'd') $('btn-game-drone').click();
  } else if (state.mode === 'theory' && !state.scaleAdvancing) {
    if (e.code === 'Space') { e.preventDefault(); theoryPlayNote(); }
    else if (e.key.toLowerCase() === 'h') $('btn-hear-scale').click();
    else if (e.key.toLowerCase() === 's') $('btn-theory-skip').click();
    else if (e.key.toLowerCase() === 'd') $('btn-theory-drone').click();
  }
});

// --------------------------------------------------------------- Test Hooks

if (TEST_MODE) {
  window.__test = {
    state,
    showScreen,
    showLevels,
    showStudio,
    showScales,
    showMirror,
    openSettings,
    openProgress,
    setTone: (freq, vol = 0.5, opts = {}) => state.engine?.setTestTone(freq, vol, opts),
    midiToFreq,
    startLevel: (i) => startLevel(LEVELS[i]),
    startScale: (id) => startScale(SCALES.find((s) => s.id === id)),
    startWarmup: (id) => startWarmup(WARMUPS.find((w) => w.id === id), state.range?.low ?? 55),
    startMirrorLine: (id) => startMirrorLine(MIRROR_LINES.find((l) => l.id === id)),
    playFinale,
    stopFinale,
    LEVELS,
    SCALES,
    WARMUPS,
    torus,
  };
}

// ------------------------------------------------------------------ Boot

document.body.classList.toggle('challenge', !!state.settings.challenge);
showScreen('screen-welcome', { push: false });

if (!TEST_MODE) {
  registerWorker();
  offerInstall();
}

const appVersion = document.querySelector('meta[name="app-version"]')?.content ?? '';
$('app-version').textContent = 'Version ' + (appVersion.startsWith('__') ? '2.0.0-dev' : appVersion)
  + (isNativeApp() ? ' · Android app' : '');
