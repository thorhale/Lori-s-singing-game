// The Mirror Star: a razor-sharp, readable, tappable six-pointed star of
// hexagonal cells with D at its luminous centre.
//
// Upgrades over v1:
//   - High-resolution 256px-per-cell atlas with bold, large legible note names
//   - Gossamer recessed filler lattice so the 12 music rays and central D jewel pop unmistakably
//   - Subtle luminous vertical mirror axis along D <-> G#/Ab
//   - Direct tap raycasting (`pickCell`) that plays any note and shimmers its mirror twin!

import * as THREE from 'three';
import { MIRROR_LINES, cellLabelFor, cellPcFor, mirrorTwinPc } from './mirror.js';

const N = 6;                 // star radius in cells
const SIZE = 0.245;          // enlarged hex radius so letters stay crisp & readable
const COLS = 5, ROWS = 4;
const LABELS = [
  'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B', 'C', 'C♯',
  'D♭', 'E♭', 'G♭', 'A♭', 'B♭', 'D_CENTER', '',
];
const CENTER_TILE = LABELS.length - 2;
const BLANK = LABELS.length - 1;

function atlasTexture(maxAnisotropy = 4) {
  const T = 256;
  const c = document.createElement('canvas');
  c.width = COLS * T;
  c.height = ROWS * T;
  const g = c.getContext('2d');

  LABELS.forEach((rawLabel, i) => {
    const x0 = (i % COLS) * T;
    const y0 = Math.floor(i / COLS) * T;
    const cx = x0 + T / 2;
    const cy = y0 + T / 2;
    const isCenter = rawLabel === 'D_CENTER';
    const isBlank = rawLabel === '';
    const label = isCenter ? 'D' : rawLabel;

    const hex = (r) => {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 3;
        const x = cx + r * Math.cos(a);
        const y = cy + r * Math.sin(a);
        k ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.closePath();
    };

    if (isBlank) {
      // Gossamer structural filler hex: delicate outline so the star silhouette
      // shines without visually drowning out the 12 music rays.
      hex(T * 0.47);
      g.fillStyle = 'rgba(26, 14, 46, 0.55)';
      g.fill();
      hex(T * 0.44);
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(229, 190, 115, 0.24)';
      g.stroke();
      return;
    }

    if (isCenter) {
      // Luminous champagne-gold central D medallion
      hex(T * 0.48);
      const grad = g.createRadialGradient(cx - 18, cy - 22, 10, cx, cy, T * 0.5);
      grad.addColorStop(0, '#fff4d4');
      grad.addColorStop(0.65, '#e8bf72');
      grad.addColorStop(1, '#b8893c');
      g.fillStyle = grad;
      g.fill();

      hex(T * 0.45);
      g.lineWidth = 8;
      g.strokeStyle = '#fff7e6';
      g.stroke();

      g.fillStyle = '#180d28';
      g.font = '800 132px "Plus Jakarta Sans", "Inter", -apple-system, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('D', cx, cy + 5);
      return;
    }

    // Labeled musical ray cell: deep royal amethyst face, crisp gold rim, bold ivory-gold text.
    hex(T * 0.48);
    const face = g.createRadialGradient(cx - 16, cy - 20, 8, cx, cy, T * 0.52);
    face.addColorStop(0, '#3a1e62');
    face.addColorStop(1, '#190b2d');
    g.fillStyle = face;
    g.fill();

    hex(T * 0.44);
    g.lineWidth = 9;
    g.strokeStyle = '#e5be73';
    g.stroke();

    // Bold high-contrast lettering with dark halo so it stays crisp under glow.
    const fontSize = label.length > 1 ? 102 : 124;
    g.font = `700 ${fontSize}px "Plus Jakarta Sans", "Inter", -apple-system, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 14;
    g.strokeStyle = 'rgba(14, 7, 26, 0.85)';
    g.strokeText(label, cx, cy + 4);
    g.fillStyle = '#fcf4e3';
    g.fillText(label, cx, cy + 4);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const inStar = (q, r) => {
  const x = q, z = r, y = -x - z;
  return Math.max(x, y, z) <= N || Math.min(x, y, z) >= -N;
};

const toXY = (q, r) => [SIZE * Math.sqrt(3) * (q + r / 2), -SIZE * 1.5 * r];

export class MirrorStar {
  constructor(maxAnisotropy = 4) {
    this.group = new THREE.Group();

    const cells = new Map();
    for (let q = -2 * N; q <= 2 * N; q++) {
      for (let r = -2 * N; r <= 2 * N; r++) {
        if (!inStar(q, r)) continue;
        const [x, y] = toXY(q, r);
        cells.set(`${q},${r}`, {
          q, r, x, y, dist: Math.hypot(x, y),
          tile: BLANK, pc: -1, label: '',
          line: null, arm: null, k: 0,
          color: new THREE.Color('#e5be73'),
        });
      }
    }

    Object.assign(cells.get('0,0'), {
      tile: CENTER_TILE, pc: 2, label: 'D', arm: 'center',
      color: new THREE.Color('#fff3d6'),
    });

    for (const line of MIRROR_LINES.filter((l) => l.dirs)) {
      line.dirs.forEach(([dq, dr], side) => {
        const sign = side === 0 ? 1 : -1;
        for (let k = 1; k <= 2 * N; k++) {
          const cell = cells.get(`${k * dq},${k * dr}`);
          if (!cell) break;
          const label = cellLabelFor(line, k, sign);
          Object.assign(cell, {
            tile: LABELS.indexOf(label),
            pc: cellPcFor(line, k, sign),
            label,
            line: line.id,
            arm: sign > 0 ? 'asc' : 'desc',
            k,
            color: new THREE.Color(sign > 0 ? line.color : line.colorDesc),
          });
        }
      });
    }

    this.cells = [...cells.values()];
    this.cellIndex = new Map(this.cells.map((c, i) => [c, i]));
    this.byKey = new Map(this.cells.map((c) => [`${c.line ?? 'c'}:${c.arm}:${c.k}`, c]));
    const n = this.cells.length;
    this.maxDist = Math.max(...this.cells.map((c) => c.dist));

    // Subtle luminous vertical mirror-axis spine passing through D.
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -this.maxDist * 1.06, -0.02),
      new THREE.Vector3(0, this.maxDist * 1.06, -0.02),
    ]);
    this.axisMat = new THREE.LineBasicMaterial({
      color: 0xe5be73, transparent: true, opacity: 0,
    });
    this.group.add(new THREE.Line(axisGeo, this.axisMat));

    // Pointy-top hexagon with upright UVs matching atlasTexture() exactly
    const hexPos = new Float32Array(7 * 3);
    const hexUv = new Float32Array(7 * 2);
    hexPos[0] = 0; hexPos[1] = 0; hexPos[2] = 0;
    hexUv[0] = 0.5; hexUv[1] = 0.5;
    for (let k = 0; k < 6; k++) {
      // Pointy-top: top vertex at +90 deg (+Y in 3D = top of canvas!)
      const a = Math.PI / 2 - (k * Math.PI) / 3;
      const vx = 0.5 * Math.cos(a);
      const vy = 0.5 * Math.sin(a);
      hexPos[(k + 1) * 3] = vx;
      hexPos[(k + 1) * 3 + 1] = vy;
      hexPos[(k + 1) * 3 + 2] = 0;
      hexUv[(k + 1) * 2] = 0.5 + vx;
      hexUv[(k + 1) * 2 + 1] = 0.5 + vy;
    }
    const baseHex = new THREE.BufferGeometry();
    baseHex.setAttribute('position', new THREE.BufferAttribute(hexPos, 3));
    baseHex.setAttribute('uv', new THREE.BufferAttribute(hexUv, 2));
    baseHex.setIndex([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 5, 4, 0, 6, 5, 0, 1, 6]);

    const geo = new THREE.InstancedBufferGeometry().copy(baseHex);
    geo.instanceCount = n;
    const offsets = new Float32Array(n * 3);
    const tiles = new Float32Array(n);
    const colors = new Float32Array(n * 3);
    this.glowAttr = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    this.glowAttr.setUsage(THREE.DynamicDrawUsage);

    this.cells.forEach((c, i) => {
      offsets.set([c.x, c.y, c.pc >= 0 ? 0.01 : 0], i * 3);
      tiles[i] = c.tile;
      colors.set([c.color.r, c.color.g, c.color.b], i * 3);
    });
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    geo.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 1));
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geo.setAttribute('aGlow', this.glowAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: atlasTexture(maxAnisotropy) },
        uAlpha: { value: 0 },
        uScale: { value: SIZE * 2 * 0.94 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec3 aOffset; attribute float aTile; attribute vec3 aColor; attribute float aGlow;
        uniform float uScale;
        varying vec2 vUv; varying vec3 vColor; varying float vGlow; varying float vBlank;
        void main() {
          float col = mod(aTile, ${COLS}.0), row = floor(aTile / ${COLS}.0);
          vUv = vec2((uv.x + col) / ${COLS}.0, (uv.y + ${ROWS - 1}.0 - row) / ${ROWS}.0);
          vColor = aColor; vGlow = aGlow; vBlank = step(${BLANK - 0.5}, aTile);
          float pop = 1.0 + 0.085 * min(aGlow, 2.0);
          vec3 p = aOffset + position * uScale * mix(pop, 0.96, vBlank);
          p.z += 0.05 * min(aGlow, 1.5) * (1.0 - vBlank);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform float uAlpha;
        varying vec2 vUv; varying vec3 vColor; varying float vGlow; varying float vBlank;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < 0.05) discard;
          vec3 col = tex.rgb + vColor * vGlow * mix(0.42, 0.35, vBlank);
          float blankAlpha = mix(1.0, 0.38, vBlank);
          gl_FragColor = vec4(col, tex.a * uAlpha * blankAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.frustumCulled = false;
    this.group.add(mesh);

    this.glow = new Float32Array(n);
    this.flashes = new Float32Array(n);
    this.completed = new Set();
    this.extraLit = new Set();
    this.active = null;
    this.path = [];
    this.step = -1;
    this.finaleT = -1;
  }

  setCompleted(ids) {
    this.completed = new Set(ids);
    this.extraLit = new Set(
      MIRROR_LINES
        .filter((l) => l.cells && this.completed.has(l.id))
        .flatMap((l) => this._chordCells(l)),
    );
  }

  _chordCells(line) {
    return ['asc', 'desc'].flatMap((arm) => line.cells.map((ray) => this.byKey.get(`${ray}:${arm}:1`)));
  }

  setActive(lineId) {
    this.active = lineId;
    this.step = -1;
    this.path = [];
    const line = MIRROR_LINES.find((l) => l.id === lineId);
    if (!line) return;
    for (const arm of ['asc', 'desc']) {
      this.path.push(this.byKey.get('c:center:0'));
      if (line.cells) {
        line.cells.forEach((ray) => this.path.push(this.byKey.get(`${ray}:${arm}:1`)));
      } else {
        for (let k = 1; k <= line.arm; k++) {
          const cell = this.byKey.get(`${lineId}:${arm}:${k}`);
          if (cell) this.path.push(cell);
        }
      }
    }
  }

  setStep(i) { this.step = i; }

  flashStep(i) {
    const cell = this.path[i];
    if (cell) this.flashes[this.cellIndex.get(cell)] = 1.1;
  }

  // Flashes a tapped cell AND shimmers its mirror twin across D!
  flashCellAndTwin(cell) {
    const idx = this.cellIndex.get(cell);
    if (idx != null) this.flashes[idx] = 1.3;
    if (cell.line && cell.arm && cell.k > 0) {
      const oppArm = cell.arm === 'asc' ? 'desc' : 'asc';
      const twin = this.byKey.get(`${cell.line}:${oppArm}:${cell.k}`);
      if (twin && twin !== cell) {
        const tIdx = this.cellIndex.get(twin);
        if (tIdx != null) this.flashes[tIdx] = 0.85;
        return twin;
      }
    }
    return null;
  }

  // Intersects a world ray with the star's XY plane and returns the tapped
  // musical cell (if any), plus its mirror twin!
  pickCell(worldRay) {
    if (!this.group.visible) return null;
    const inv = this.group.matrixWorld.clone().invert();
    const localRay = worldRay.clone().applyMatrix4(inv);
    if (Math.abs(localRay.direction.z) < 1e-5) return null;
    const t = -localRay.origin.z / localRay.direction.z;
    if (t < 0) return null;
    const hx = localRay.origin.x + localRay.direction.x * t;
    const hy = localRay.origin.y + localRay.direction.y * t;

    let best = null;
    let bestD2 = (SIZE * 1.15) ** 2;
    for (const c of this.cells) {
      if (c.pc < 0) continue; // only labeled musical cells are interactive
      const d2 = (c.x - hx) ** 2 + (c.y - hy) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = c;
      }
    }
    if (!best) return null;
    const twin = this.flashCellAndTwin(best);
    return {
      cell: best,
      pc: best.pc,
      label: best.label,
      line: best.line,
      arm: best.arm,
      twinPc: twin?.pc ?? mirrorTwinPc(best.pc),
      twinLabel: twin?.label ?? null,
    };
  }

  finale() { this.finaleT = 0; }

  stopFinale() { this.finaleT = -1; }

  update(dt, t, sung, alpha) {
    this.material.uniforms.uAlpha.value = alpha;
    this.axisMat.opacity = alpha * 0.24;
    this.group.visible = alpha > 0.002;
    if (!this.group.visible) return;

    const done = new Set(this.active ? this.path.slice(0, Math.max(0, this.step)) : []);
    const target = this.active ? this.path[this.step] : null;
    const onPath = new Set(this.active ? this.path : []);

    let ringPhase = 0, ringAmt = 0, fuse = 0;
    const others = this.active ? 0.35 : 1;
    const ft = this.finaleT >= 0 ? (this.finaleT += dt) : -1;
    if (ft >= 0) {
      ringPhase = (0.6 * ft + (0.55 / 3) * ft ** 3) % 1;
      ringAmt = Math.min(1, ft / 1.2) * (ft < 5.6 ? 1 : Math.max(0, 1 - (ft - 5.6) / 0.8));
      fuse = ft < 4.6 ? 0 : ft < 6 ? (ft - 4.6) / 1.4 : Math.max(0, 1 - (ft - 7) / 2.5);
      if (ft > 10) this.finaleT = -1;
    }

    const arr = this.glowAttr.array;
    this.cells.forEach((c, i) => {
      let g = c.pc < 0 ? 0.0 : 0.14 * others;
      if ((c.line && this.completed.has(c.line)) || this.extraLit?.has(c)) g = 0.52 * others;
      if (c.arm === 'center') g = 0.55 + 0.2 * Math.sin(t * 2);
      if (this.active && (c.line === this.active || onPath.has(c))) g = Math.max(g, 0.72);
      if (done.has(c)) g = Math.max(g, 1.0);
      if (c === target) g = Math.max(g, 0.95 + 0.55 * Math.sin(t * 5));
      if (sung && c.pc === sung.pc) g = Math.max(g, 0.5 + 0.85 * sung.closeness);

      if (ft >= 0) {
        const d = c.dist / this.maxDist;
        const ring = 0.5 + 0.5 * Math.cos(2 * Math.PI * (2 * d - ringPhase));
        g += ringAmt * (c.pc < 0 ? 0.45 : 1.7) * ring ** 3 + fuse * (c.pc < 0 ? 1.0 : 2.5);
      }

      g += this.flashes[i] * 2.2;
      this.flashes[i] *= Math.exp(-2.8 * dt);
      this.glow[i] += (g - this.glow[i]) * (1 - Math.exp(-10 * dt));
      arr[i] = this.glow[i];
    });
    this.glowAttr.needsUpdate = true;
  }
}
