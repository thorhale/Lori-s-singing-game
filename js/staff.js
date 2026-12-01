// Studio-engraved single-note SVG staff renderer:
//   - Crisp five-line staff, Treble/Bass clefs, authentic Key Signatures
//   - Dynamic vertical auto-framing so extreme notes never clip
//   - Live sung-pitch ghost indicator gliding smoothly on the staff in real time
//   - Tappable staff card support to hear the displayed note.

import { TREBLE_CLEF_PATH, BASS_CLEF_PATH } from './clefs.js';
import {
  diatonicStep, isNatural, continuousStaffStep, accGlyph,
} from './notes.js';

const S = 18;           // distance between staff lines
const W = 380;          // viewBox width
const BASE_TOP_Y = 58;  // default y of the top staff line
const BASE_H = 196;     // default viewBox height
const NOTE_X = 242;     // x of the target note head

export const BOTTOM_LINE_STEP = { treble: 30 /* E4 */, bass: 18 /* G2 */ };

// Key signature vertical half-space positions `p` (0 = bottom line, 8 = top line).
const SHARP_POS = {
  treble: [8, 5, 9, 6, 3, 7, 4], // F5 C5 G5 D5 A4 E5 B4
  bass:   [6, 3, 7, 4, 1, 5, 2], // F3 C3 G3 D3 A2 E3 B2
};
const FLAT_POS = {
  treble: [4, 7, 3, 6, 2, 5, 1], // B4 E5 A4 D5 G4 C5 F4
  bass:   [2, 5, 1, 4, 0, 3, -1], // B2 E3 A2 D3 G2 C3 F2
};

const TREBLE_CAL = {
  minX: 127, minY: -675.4, w: 890, h: 2536,
  heightSpaces: 7.0, gLineFrac: 0.52,
};
const BASS_CAL = { x0: 1239, topLineY: 6378, spacing: 590.5 };

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl(name, attrs = {}) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

export function clefGroup(clef, s, topY, bottomY, padLeft) {
  const g = svgEl('g');
  if (clef === 'bass') {
    const scale = s / BASS_CAL.spacing;
    g.setAttribute('transform',
      `translate(${padLeft - BASS_CAL.x0 * scale}, ${topY - BASS_CAL.topLineY * scale}) scale(${scale})`);
    g.append(svgEl('path', { d: BASS_CLEF_PATH, class: 'staff-clef' }));
  } else {
    const c = TREBLE_CAL;
    const scale = (c.heightSpaces * s) / c.h;
    const gLineY = bottomY - s;
    const ty = gLineY - (c.minY + c.h * c.gLineFrac) * scale;
    g.setAttribute('transform',
      `translate(${padLeft - c.minX * scale}, ${ty}) scale(${scale})`);
    g.append(svgEl('path', { d: TREBLE_CLEF_PATH, class: 'staff-clef' }));
  }
  return g;
}

// Draws authentic sharp/flat key signature glyphs starting at `startX`.
// Returns the total horizontal width consumed.
export function keySigGroup(clef, fifths, s, bottomY, startX) {
  const g = svgEl('g', { class: 'staff-keysig' });
  const count = Math.min(7, Math.abs(fifths || 0));
  if (count === 0) return { group: g, width: 0 };

  const isSharp = fifths > 0;
  const positions = (isSharp ? SHARP_POS : FLAT_POS)[clef] ?? SHARP_POS.treble;
  const dx = s * 0.72;
  const glyph = isSharp ? '♯' : '♭';
  for (let i = 0; i < count; i++) {
    const p = positions[i];
    const y = bottomY - p * (s / 2);
    const t = svgEl('text', {
      x: startX + i * dx,
      y: y + s * (isSharp ? 0.38 : 0.36),
      class: 'staff-accidental staff-keysig-acc',
      'font-size': s * 1.95,
    });
    t.textContent = glyph;
    g.append(t);
  }
  return { group: g, width: count * dx + s * 0.45 };
}

export class Staff {
  constructor(container) {
    container.replaceChildren();
    this.svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${BASE_H}`,
      class: 'staff-svg',
      role: 'img',
      'aria-label': 'Musical staff',
    });
    container.appendChild(this.svg);

    this.clef = null;
    this.fifths = 0;
    this.topY = BASE_TOP_Y;
    this.bottomY = BASE_TOP_Y + 4 * S;
    this.height = BASE_H;
    this.currentMidi = null;
    this.currentSpelling = null;

    this.staticGroup = svgEl('g');
    this.ghostGroup = svgEl('g', { class: 'staff-ghost hidden' });
    this.noteGroup = svgEl('g', { class: 'staff-note' });
    this.svg.append(this.staticGroup, this.ghostGroup, this.noteGroup);

    // Pre-build ghost pitch indicator elements for smooth 60fps updates.
    this.ghostGuide = svgEl('line', {
      x1: NOTE_X - 46, x2: NOTE_X + 46, y1: 0, y2: 0,
      class: 'ghost-guide',
    });
    this.ghostGlow = svgEl('ellipse', {
      cx: NOTE_X - 58, cy: 0, rx: 14, ry: 9,
      class: 'ghost-halo',
    });
    this.ghostDot = svgEl('ellipse', {
      cx: NOTE_X - 58, cy: 0, rx: 8.5, ry: 5.6,
      class: 'ghost-dot',
    });
    this.ghostArrow = svgEl('text', {
      x: NOTE_X - 58, y: 0,
      class: 'ghost-arrow',
      'text-anchor': 'middle',
      'font-size': 12,
    });
    this.ghostGroup.append(this.ghostGuide, this.ghostGlow, this.ghostDot, this.ghostArrow);

    this.setClef('treble', 0);
  }

  _rebuildStatic() {
    this.staticGroup.replaceChildren();
    this.bottomY = this.topY + 4 * S;
    this.svg.setAttribute('viewBox', `0 0 ${W} ${this.height}`);

    for (let i = 0; i < 5; i++) {
      this.staticGroup.append(svgEl('line', {
        x1: 16, x2: W - 16,
        y1: this.topY + i * S, y2: this.topY + i * S,
        class: 'staff-line',
      }));
    }
    this.staticGroup.append(
      clefGroup(this.clef, S, this.topY, this.bottomY, this.clef === 'bass' ? 28 : 30),
    );
    if (this.fifths) {
      const ks = keySigGroup(this.clef, this.fifths, S, this.bottomY, 82);
      this.staticGroup.append(ks.group);
    }
  }

  setClef(clef, fifths = this.fifths) {
    if (clef === this.clef && fifths === this.fifths) return;
    this.clef = clef;
    this.fifths = fifths ?? 0;
    this._rebuildStatic();
    if (this.currentMidi != null) this.setNote(this.currentMidi, this.currentSpelling);
  }

  setKey(fifths = 0) {
    if (fifths === this.fifths) return;
    this.fifths = fifths;
    this._rebuildStatic();
  }

  clearNote() {
    this.currentMidi = null;
    this.currentSpelling = null;
    this.noteGroup.replaceChildren();
  }

  // Draws a whole note (with ledger lines & accidental as needed).
  // `spelling` optional: { step, accidental, displayAccidental }
  setNote(midi, spelling = null) {
    this.noteGroup.replaceChildren();
    this.currentMidi = midi;
    this.currentSpelling = spelling;
    if (midi == null) return;

    const sp = spelling ?? diatonicStep(midi);
    const p = sp.step - BOTTOM_LINE_STEP[this.clef];

    // Dynamically ensure extreme high/low notes always sit comfortably inside viewBox.
    const neededTop = Math.max(BASE_TOP_Y, (Math.max(8, p) - 8) * (S / 2) + 28);
    const neededBottomPad = Math.max(66, Math.max(0, -p) * (S / 2) + 32);
    const neededH = Math.max(BASE_H, neededTop + 4 * S + neededBottomPad);
    if (neededTop !== this.topY || neededH !== this.height) {
      this.topY = neededTop;
      this.height = neededH;
      this._rebuildStatic();
    }

    const y = this.bottomY - p * (S / 2);
    const rx = S * 0.78;
    const ry = S * 0.52;

    // Ledger lines below staff
    for (let lp = -2; lp >= p + (p % 2 ? 1 : 0); lp -= 2) {
      this.noteGroup.append(svgEl('line', {
        x1: NOTE_X - rx - 8, x2: NOTE_X + rx + 8,
        y1: this.bottomY - lp * (S / 2), y2: this.bottomY - lp * (S / 2),
        class: 'staff-line staff-ledger',
      }));
    }
    // Ledger lines above staff
    for (let lp = 10; lp <= p - (p % 2 ? 1 : 0); lp += 2) {
      this.noteGroup.append(svgEl('line', {
        x1: NOTE_X - rx - 8, x2: NOTE_X + rx + 8,
        y1: this.bottomY - lp * (S / 2), y2: this.bottomY - lp * (S / 2),
        class: 'staff-line staff-ledger',
      }));
    }

    const dispAcc = sp.displayAccidental !== undefined ? sp.displayAccidental : sp.accidental;
    if (dispAcc && dispAcc !== 0) {
      const t = svgEl('text', {
        x: NOTE_X - rx - 25,
        y: y + S * 0.4,
        class: 'staff-accidental',
        'font-size': S * 2.25,
      });
      t.textContent = dispAcc === 'nat' ? '♮' : accGlyph(dispAcc);
      this.noteGroup.append(t);
    }

    // Subtle target halo behind whole note (glows gently when in tune / hit)
    this.noteGroup.append(svgEl('ellipse', {
      cx: NOTE_X, cy: y, rx: rx * 1.55, ry: ry * 1.65,
      class: 'note-halo',
    }));

    const head = svgEl('g', { class: 'note-head' });
    head.append(svgEl('ellipse', { cx: NOTE_X, cy: y, rx, ry, class: 'note-outer' }));
    head.append(svgEl('ellipse', {
      cx: NOTE_X, cy: y, rx: rx * 0.52, ry: ry * 0.62,
      transform: `rotate(-52 ${NOTE_X} ${y})`,
      class: 'note-hole',
    }));
    this.noteGroup.append(head);
  }

  // Updates the live sung-pitch ghost indicator on the staff.
  setSungPitch(midiFloat, { inTune = false, hidden = false } = {}) {
    if (hidden || midiFloat == null || !Number.isFinite(midiFloat)) {
      this.ghostGroup.classList.add('hidden');
      return;
    }
    this.ghostGroup.classList.remove('hidden');
    this.ghostGroup.dataset.state = inTune ? 'good' : 'live';

    const stepFloat = continuousStaffStep(midiFloat, { flats: this.fifths < 0 });
    const p = stepFloat - BOTTOM_LINE_STEP[this.clef];
    const rawY = this.bottomY - p * (S / 2);
    const minY = 18;
    const maxY = this.height - 18;
    const clampedY = Math.max(minY, Math.min(maxY, rawY));
    const clipped = rawY < minY ? 'up' : rawY > maxY ? 'down' : null;

    this.ghostGuide.setAttribute('y1', clampedY);
    this.ghostGuide.setAttribute('y2', clampedY);
    this.ghostGlow.setAttribute('cy', clampedY);
    this.ghostDot.setAttribute('cy', clampedY);
    this.ghostArrow.setAttribute('y', clampedY + 4);
    this.ghostArrow.textContent = clipped === 'up' ? '▲' : clipped === 'down' ? '▼' : '';
  }

  // 'idle' | 'good' | 'success'
  setNoteState(state) {
    this.noteGroup.dataset.state = state;
  }
}

export function clefForRange(lowMidi, highMidi) {
  const mid = (lowMidi + highMidi) / 2;
  return mid < 57 /* A3 */ ? 'bass' : 'treble';
}

// Hysteresis clef switcher for Free Sing / Range Finder so Middle C doesn't jitter.
export function clefForLiveNote(midi, currentClef = 'treble') {
  if (currentClef === 'bass') return midi >= 60 /* C4 */ ? 'treble' : 'bass';
  return midi <= 55 /* G3 */ ? 'bass' : 'treble';
}

export { isNatural };
