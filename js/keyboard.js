// Interactive touch/mouse mini piano keyboard centered on the singer's range.
// Supports tapping, glissando sliding, target-note markers, and live sung pitch highlight.

import { isNatural, prettyName } from './notes.js';

export class PianoKeyboard {
  constructor(container, { onPlay = null } = {}) {
    this.container = container;
    this.onPlay = onPlay;
    this.keys = new Map(); // midi -> HTMLElement
    this.targetMidi = null;
    this.sungMidi = null;
    this._dragging = false;
    this._lastPlayed = null;

    this.root = document.createElement('div');
    this.root.className = 'piano-keys';
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Interactive reference piano');
    container.replaceChildren(this.root);

    this.root.addEventListener('pointerup', () => { this._dragging = false; this._lastPlayed = null; });
    this.root.addEventListener('pointercancel', () => { this._dragging = false; this._lastPlayed = null; });
    this.root.addEventListener('pointerleave', () => { this._dragging = false; this._lastPlayed = null; });
  }

  // Builds a crisp ~20-semitone keyboard starting on C or F that cleanly wraps `range`.
  setRange(lowMidi, highMidi) {
    const mid = Math.round((lowMidi + highMidi) / 2);
    // Start on the C below mid (or F if closer) for natural keyboard orientation.
    let start = Math.floor((mid - 10) / 12) * 12; // C
    start = Math.max(36, Math.min(60, start));
    const end = Math.min(84, start + 24); // two full octaves (C..C)

    this.root.replaceChildren();
    this.keys.clear();

    const whiteKeys = [];
    for (let m = start; m <= end; m++) {
      if (isNatural(m)) whiteKeys.push(m);
    }
    const whiteCount = whiteKeys.length;

    // Render white keys first as flex row, then black keys positioned cleanly on top.
    const whiteWrap = document.createElement('div');
    whiteWrap.className = 'piano-whites';
    const whiteIdxByMidi = new Map();

    whiteKeys.forEach((m, idx) => {
      whiteIdxByMidi.set(m, idx);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pkey white';
      btn.dataset.midi = m;
      const pc = ((m % 12) + 12) % 12;
      const label = pc === 0 ? prettyName(m, { octave: true }) : '';
      btn.setAttribute('aria-label', prettyName(m, { octave: true }));
      if (label) {
        const span = document.createElement('span');
        span.className = 'pkey-label';
        span.textContent = label;
        btn.appendChild(span);
      }
      this._wireKey(btn, m);
      whiteWrap.appendChild(btn);
      this.keys.set(m, btn);
    });

    const blackWrap = document.createElement('div');
    blackWrap.className = 'piano-blacks';

    for (let m = start; m <= end; m++) {
      if (isNatural(m)) continue;
      const prevWhiteIdx = whiteIdxByMidi.get(m - 1);
      if (prevWhiteIdx == null) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pkey black';
      btn.dataset.midi = m;
      btn.setAttribute('aria-label', prettyName(m, { octave: true }));
      // Position black key centered over the seam between white keys.
      const leftPct = ((prevWhiteIdx + 1) / whiteCount) * 100;
      btn.style.left = `${leftPct}%`;
      btn.style.width = `${(0.64 / whiteCount) * 100}%`;
      this._wireKey(btn, m);
      blackWrap.appendChild(btn);
      this.keys.set(m, btn);
    }

    this.root.append(whiteWrap, blackWrap);
    this.setTarget(this.targetMidi);
    this.setSung(this.sungMidi);
  }

  _wireKey(btn, midi) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._dragging = true;
      this._trigger(midi);
    });
    btn.addEventListener('pointerenter', () => {
      if (this._dragging && this._lastPlayed !== midi) this._trigger(midi);
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this._trigger(midi);
      }
    });
  }

  _trigger(midi) {
    this._lastPlayed = midi;
    this.pulseKey(midi);
    this.onPlay?.(midi);
  }

  pulseKey(midi) {
    const el = this.keys.get(midi);
    if (!el) return;
    el.classList.add('pressed');
    clearTimeout(el._pulseTimer);
    el._pulseTimer = setTimeout(() => el.classList.remove('pressed'), 260);
  }

  setTarget(midi) {
    if (this.targetMidi != null) this.keys.get(this.targetMidi)?.classList.remove('target');
    this.targetMidi = midi;
    if (midi != null) this.keys.get(midi)?.classList.add('target');
  }

  setSung(midi) {
    const rounded = midi == null ? null : Math.round(midi);
    if (this.sungMidi === rounded) return;
    if (this.sungMidi != null) this.keys.get(this.sungMidi)?.classList.remove('sung');
    this.sungMidi = rounded;
    if (rounded != null) this.keys.get(rounded)?.classList.add('sung');
  }
}
