// Studio-grade HiDPI real-time scrolling pitch contour ribbon.
//
// Shows:
//   - Soft semitone grid (-2, -1, 0, +1, +2 semitones around target)
//   - Translucent in-tune tolerance band that glows gold-emerald as hold locks in
//   - Smooth continuous pitch trail over the last ~2.6 seconds (clearly reveals
//     slides into pitch and natural vocal vibrato)
//   - Live glowing pitch head + subtle mic activity bar along the left edge.

const HISTORY_MS = 2600;
const RANGE_CENTS = 250; // ±2.5 semitones vertical span

export class PitchRibbon {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.points = [];     // { t, cents, inTune } | { t, gap: true }
    this.tolerance = 35;
    this.hold = 0;
    this.micLevel = 0;
    this.hidden = false;
    this._width = 300;
    this._height = 76;
    this._dpr = 1;
    this._resize();
  }

  _resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width || this.canvas.clientWidth || 320));
    const h = Math.max(56, Math.round(rect.height || this.canvas.clientHeight || 76));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this._width && h === this._height && dpr === this._dpr) return;
    this._width = w;
    this._height = h;
    this._dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  reset() {
    this.points.length = 0;
    this.hold = 0;
    this.draw();
  }

  setTolerance(cents) {
    this.tolerance = Math.max(10, Math.min(100, cents));
    this.draw();
  }

  setHold(progress) {
    this.hold = Math.max(0, Math.min(1, progress || 0));
  }

  setHidden(hidden) {
    this.hidden = !!hidden;
    if (this.hidden) {
      this.points.length = 0;
      this.draw();
    }
  }

  // Push a frame sample: `cents` is signed offset from target (or null if silent).
  push(cents, { inTune = false, micLevel = 0, now = performance.now() } = {}) {
    this.micLevel = this.micLevel * 0.72 + (micLevel || 0) * 0.28;
    if (this.hidden) return;
    if (cents == null || !Number.isFinite(cents)) {
      const last = this.points[this.points.length - 1];
      if (!last || !last.gap) this.points.push({ t: now, gap: true });
    } else {
      this.points.push({ t: now, cents, inTune });
    }
    const cutoff = now - HISTORY_MS;
    while (this.points.length && this.points[0].t < cutoff) this.points.shift();
    this.draw(now);
  }

  draw(now = performance.now()) {
    if (!this.ctx) return;
    this._resize();
    const ctx = this.ctx;
    const w = this._width;
    const h = this._height;
    ctx.save();
    ctx.scale(this._dpr, this._dpr);
    ctx.clearRect(0, 0, w, h);

    if (this.hidden) {
      ctx.restore();
      return;
    }

    const midY = h / 2;
    const padY = 8;
    const usableHalf = (h / 2) - padY;
    const yOf = (cents) => {
      const clamped = Math.max(-RANGE_CENTS, Math.min(RANGE_CENTS, cents));
      return midY - (clamped / RANGE_CENTS) * usableHalf;
    };

    const headX = w * 0.84;
    const leftX = 14;
    const spanX = headX - leftX;

    // 1. Subtle semitone grid lines (-2, -1, +1, +2 semitones)
    ctx.strokeStyle = 'rgba(215, 198, 240, 0.09)';
    ctx.lineWidth = 1;
    for (const semi of [-200, -100, 100, 200]) {
      const y = Math.round(yOf(semi)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(w - 8, y);
      ctx.stroke();
    }

    // 2. Target tolerance ribbon band
    const bandTop = yOf(this.tolerance);
    const bandBot = yOf(-this.tolerance);
    const bandH = Math.max(4, bandBot - bandTop);
    const bandAlpha = 0.13 + this.hold * 0.2;
    ctx.fillStyle = `rgba(56, 217, 137, ${bandAlpha.toFixed(3)})`;
    ctx.fillRect(leftX, bandTop, w - leftX - 8, bandH);

    // Hold progress luminous sweep inside the band
    if (this.hold > 0.01) {
      const grad = ctx.createLinearGradient(leftX, 0, leftX + (w - leftX - 8) * this.hold, 0);
      grad.addColorStop(0, 'rgba(56, 217, 137, 0.08)');
      grad.addColorStop(1, 'rgba(235, 198, 118, 0.42)');
      ctx.fillStyle = grad;
      ctx.fillRect(leftX, bandTop, (w - leftX - 8) * this.hold, bandH);
    }

    // Center target line (0 cents)
    ctx.strokeStyle = 'rgba(232, 194, 122, 0.42)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(leftX, Math.round(midY) + 0.5);
    ctx.lineTo(w - 8, Math.round(midY) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    // Right playhead marker line
    ctx.strokeStyle = 'rgba(232, 194, 122, 0.16)';
    ctx.beginPath();
    ctx.moveTo(headX, 6);
    ctx.lineTo(headX, h - 6);
    ctx.stroke();

    // 3. Subtle live mic level indicator along left gutter
    const micH = Math.max(3, (h - 16) * Math.min(1, this.micLevel));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.roundRect(4, 8, 4, h - 16, 2);
    ctx.fill();
    if (this.micLevel > 0.02) {
      ctx.fillStyle = this.hold > 0.1 ? '#38d989' : '#e5be73';
      ctx.beginPath();
      ctx.roundRect(4, h - 8 - micH, 4, micH, 2);
      ctx.fill();
    }

    // 4. Continuous pitch contour trace
    let prev = null;
    for (let i = 0; i < this.points.length; i++) {
      const pt = this.points[i];
      if (pt.gap) {
        prev = null;
        continue;
      }
      const age = (now - pt.t) / HISTORY_MS;
      if (age > 1) continue;
      const x = headX - age * spanX;
      const y = yOf(pt.cents);
      if (prev && !prev.gap && Math.abs(pt.cents - prev.cents) < 160) {
        const fade = Math.max(0.12, 1 - age * 0.9);
        ctx.strokeStyle = pt.inTune
          ? `rgba(56, 217, 137, ${(0.95 * fade).toFixed(3)})`
          : `rgba(242, 158, 91, ${(0.88 * fade).toFixed(3)})`;
        ctx.lineWidth = pt.inTune ? 3 : 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      prev = { x, y, cents: pt.cents, inTune: pt.inTune };
    }

    // 5. Live pitch head dot
    const last = this.points[this.points.length - 1];
    if (last && !last.gap && now - last.t < 240) {
      const y = yOf(last.cents);
      const color = last.inTune ? '#38d989' : '#f29e5b';
      ctx.fillStyle = last.inTune ? 'rgba(56, 217, 137, 0.28)' : 'rgba(242, 158, 91, 0.24)';
      ctx.beginPath();
      ctx.arc(headX, y, 10 + this.hold * 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(headX, y, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#faf6ee';
      ctx.beginPath();
      ctx.arc(headX, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tiny edge axis hints
    ctx.fillStyle = 'rgba(196, 184, 214, 0.6)';
    ctx.font = '600 10px "Plus Jakarta Sans", "Inter", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('♯', w - 6, 14);
    ctx.fillText('♭', w - 6, h - 6);

    ctx.restore();
  }
}
