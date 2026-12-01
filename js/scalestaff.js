// Studio-engraved horizontally scrolling multi-note staff:
//   - Dynamic vertical auto-sizing: note labels NEVER collide with low notes or ledger lines
//   - Authentic key signatures inside the pinned clef cap
//   - Optional movable-do solfege sub-labels
//   - Live sung-pitch ghost dot next to the active note
//   - Tappable notes to preview any individual note in a scale, melody, or mirror line.

import { clefGroup, keySigGroup, svgEl as el, BOTTOM_LINE_STEP } from './staff.js';
import { diatonicStep, continuousStaffStep, noteName, accGlyph } from './notes.js';

const LINE = 15;             // staff line spacing (px)
const NOTE_DX = 64;          // horizontal spacing between notes
const RX = 10.5, RY = 7.2;   // note-head radii

export class ScaleStaff {
  constructor(container) {
    container.replaceChildren();
    this.root = document.createElement('div');
    this.root.className = 'scale-staff';

    this.scroller = document.createElement('div');
    this.scroller.className = 'scale-scroll';
    this.svg = el('svg', { class: 'scale-svg', role: 'img', 'aria-label': 'Musical phrase staff' });
    this.scroller.appendChild(this.svg);

    this.cap = el('svg', { class: 'scale-cap' });

    this.root.append(this.scroller, this.cap);
    container.appendChild(this.root);

    this.noteEls = [];
    this.noteXs = [];
    this.clef = 'treble';
    this.fifths = 0;
    this.topY = 50;
    this.bottomY = 110;
    this.height = 190;
    this.capW = 80;
    this.noteX0 = 110;
    this.ghostEl = null;
  }

  _staffLines(group, width) {
    for (let i = 0; i < 5; i++) {
      group.append(el('line', {
        x1: 0, x2: width, y1: this.topY + i * LINE, y2: this.topY + i * LINE,
        class: 'staff-line',
      }));
    }
  }

  setScale(notes, clef = 'treble', spellings = null, {
    fifths = 0,
    solfegeLabels = null,
    onNoteClick = null,
  } = {}) {
    this.clef = clef;
    this.fifths = fifths ?? 0;
    this.noteEls = [];
    this.noteXs = [];

    // Compute exact vertical bounds across ALL notes BEFORE placing labels so
    // labels never overlap low notes or ledger lines and high notes never clip.
    const steps = notes.map((midi, i) => {
      const sp = spellings?.[i] ?? diatonicStep(midi);
      return sp.step - BOTTOM_LINE_STEP[clef];
    });
    const minP = Math.min(0, ...steps);
    const maxP = Math.max(8, ...steps);

    const topExtra = Math.max(0, maxP - 8) * (LINE / 2);
    const bottomExtra = Math.max(0, -minP) * (LINE / 2);
    this.topY = Math.round(Math.max(42, topExtra + 26));
    this.bottomY = this.topY + 4 * LINE;

    const labelY = Math.round(this.bottomY + Math.max(30, bottomExtra + 26));
    const hasSolfege = Array.isArray(solfegeLabels) && solfegeLabels.some(Boolean);
    const solfegeY = labelY + 16;
    this.height = (hasSolfege ? solfegeY : labelY) + 14;

    const ksCount = Math.min(7, Math.abs(this.fifths));
    const ksWidth = ksCount ? ksCount * (LINE * 0.72) + 10 : 0;
    this.capW = Math.round(74 + ksWidth);
    this.noteX0 = this.capW + 28;
    const width = Math.max(320, this.noteX0 + notes.length * NOTE_DX + 24);

    this.svg.setAttribute('width', width);
    this.svg.setAttribute('height', this.height);
    this.svg.setAttribute('viewBox', `0 0 ${width} ${this.height}`);
    this.svg.replaceChildren();
    this._staffLines(this.svg, width);

    // Subtle hairline separator above label rail for visual cleanliness.
    notes.forEach((midi, i) => {
      const x = this.noteX0 + i * NOTE_DX;
      this.noteXs[i] = x;
      const g = this._noteGroup(midi, x, i, spellings?.[i], labelY, hasSolfege ? solfegeLabels[i] : null, solfegeY);
      if (onNoteClick) {
        g.classList.add('clickable');
        g.addEventListener('click', () => onNoteClick(i, midi));
      }
      this.svg.append(g);
    });

    // Live sung-pitch ghost indicator that slides vertically along active note column.
    this.ghostEl = el('g', { class: 'scale-ghost hidden' });
    this.ghostHalo = el('circle', { cx: 0, cy: 0, r: 10, class: 'ghost-halo' });
    this.ghostDot = el('circle', { cx: 0, cy: 0, r: 5.2, class: 'ghost-dot' });
    this.ghostEl.append(this.ghostHalo, this.ghostDot);
    this.svg.append(this.ghostEl);

    // Pinned left cap: matching staff lines + clef + key signature.
    this.cap.setAttribute('width', this.capW);
    this.cap.setAttribute('height', this.height);
    this.cap.setAttribute('viewBox', `0 0 ${this.capW} ${this.height}`);
    this.cap.replaceChildren();
    this._staffLines(this.cap, this.capW);
    this.cap.append(clefGroup(clef, LINE, this.topY, this.bottomY, clef === 'bass' ? 12 : 14));
    if (this.fifths) {
      const ks = keySigGroup(clef, this.fifths, LINE, this.bottomY, 58);
      this.cap.append(ks.group);
    }

    this.scroller.scrollLeft = 0;
  }

  _noteGroup(midi, x, i, spelling, labelY, solfegeText, solfegeY) {
    const sp = spelling ?? diatonicStep(midi);
    const p = sp.step - BOTTOM_LINE_STEP[this.clef];
    const y = this.bottomY - p * (LINE / 2);
    const g = el('g', { class: 'snote', 'data-state': 'upcoming', 'data-index': i });

    // Invisible generous hit-target rect so tapping a note is effortless.
    g.append(el('rect', {
      x: x - NOTE_DX / 2 + 4, y: 4, width: NOTE_DX - 8, height: this.height - 8,
      fill: 'transparent', class: 'snote-hit',
    }));

    // Subtle column highlight behind active note.
    g.append(el('rect', {
      x: x - 22, y: Math.max(6, this.topY - 22), width: 44, height: (labelY + 10) - Math.max(6, this.topY - 22),
      rx: 10, class: 'snote-col',
    }));

    // Ledger lines below staff
    for (let lp = -2; lp >= p + (p % 2 ? 1 : 0); lp -= 2) {
      g.append(el('line', {
        x1: x - RX - 6, x2: x + RX + 6,
        y1: this.bottomY - lp * (LINE / 2), y2: this.bottomY - lp * (LINE / 2),
        class: 'staff-line staff-ledger',
      }));
    }
    // Ledger lines above staff
    for (let lp = 10; lp <= p - (p % 2 ? 1 : 0); lp += 2) {
      g.append(el('line', {
        x1: x - RX - 6, x2: x + RX + 6,
        y1: this.bottomY - lp * (LINE / 2), y2: this.bottomY - lp * (LINE / 2),
        class: 'staff-line staff-ledger',
      }));
    }

    const dispAcc = sp.displayAccidental !== undefined ? sp.displayAccidental : sp.accidental;
    if (dispAcc && dispAcc !== 0) {
      const t = el('text', {
        x: x - RX - 14, y: y + LINE * 0.38,
        class: 'staff-accidental', 'font-size': LINE * 1.9,
      });
      t.textContent = dispAcc === 'nat' ? '♮' : accGlyph(dispAcc);
      g.append(t);
    }

    const head = el('ellipse', { cx: x, cy: y, rx: RX, ry: RY, class: 'snote-head' });
    head.setAttribute('transform', `rotate(-12 ${x} ${y})`);
    g.append(head);

    const label = el('text', { x, y: labelY, class: 'snote-label' });
    label.textContent = sp.label ?? noteName(midi, { octave: false }).replace('#', '♯');
    g.append(label);

    if (solfegeText) {
      const sol = el('text', { x, y: solfegeY, class: 'snote-solfege' });
      sol.textContent = solfegeText;
      g.append(sol);
    }

    this.noteEls[i] = g;
    return g;
  }

  // state: 'upcoming' | 'current' | 'good' | 'done' | 'skip' | 'preview'
  setNoteState(i, state) {
    const g = this.noteEls[i];
    if (g) g.setAttribute('data-state', state);
  }

  setSungPitch(activeIdx, midiFloat, { inTune = false, hidden = false } = {}) {
    if (!this.ghostEl) return;
    const x = this.noteXs[activeIdx];
    if (hidden || x == null || midiFloat == null || !Number.isFinite(midiFloat)) {
      this.ghostEl.classList.add('hidden');
      return;
    }
    this.ghostEl.classList.remove('hidden');
    this.ghostEl.dataset.state = inTune ? 'good' : 'live';
    const stepFloat = continuousStaffStep(midiFloat, { flats: this.fifths < 0 });
    const p = stepFloat - BOTTOM_LINE_STEP[this.clef];
    const y = Math.max(12, Math.min(this.height - 28, this.bottomY - p * (LINE / 2)));
    this.ghostHalo.setAttribute('cx', x - 20);
    this.ghostHalo.setAttribute('cy', y);
    this.ghostDot.setAttribute('cx', x - 20);
    this.ghostDot.setAttribute('cy', y);
  }

  scrollToNote(i) {
    const x = this.noteXs[i];
    if (x == null) return;
    const visibleW = Math.max(1, this.scroller.clientWidth - this.capW);
    const target = x - this.capW - visibleW * 0.42;
    this.scroller.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }
}
