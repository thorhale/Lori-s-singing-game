// The Mirror Star: a six-pointed star of hexagon cells with D at its centre.
//
// Twelve rays leave the centre. Each interval line from mirror.js owns one ray
// on the right (ascending, sharps) and its mirror image on the left
// (descending, flats); the tritone runs straight up and down the mirror axis.
// Cells along the rays carry note names; the rest of the star is plain gold
// lattice.
//
// Owned and drawn by NoteTorus (same scene, same bloom); main.js drives it
// through torus.star.

import * as THREE from 'three';
import { MIRROR_LINES, cellLabelFor, cellPcFor } from './mirror.js';

const N = 6;                 // star "radius" in cells: points sit 2N from the centre
const SIZE = 0.2;            // hex size (centre to corner) in world units
const COLS = 5, ROWS = 4;    // label atlas grid
const LABELS = ['D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B', 'C', 'C♯',
  'D♭', 'E♭', 'G♭', 'A♭', 'B♭', ''];
const BLANK = LABELS.length - 1;

function atlasTexture() {
  const T = 128;
  const c = document.createElement('canvas');
  c.width = COLS * T;
  c.height = ROWS * T;
  const g = c.getContext('2d');
  LABELS.forEach((label, i) => {
    const x0 = (i % COLS) * T, y0 = Math.floor(i / COLS) * T;
    const hex = (r) => {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 3;
        const x = x0 + T / 2 + r * Math.cos(a), y = y0 + T / 2 + r * Math.sin(a);
        k ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.closePath();
    };
    // Same tile as the torus: amethyst face, fine gold rim, gold name.
    hex(T * 0.48);
    const face = g.createRadialGradient(x0 + T * 0.4, y0 + T * 0.32, 4, x0 + T / 2, y0 + T / 2, T * 0.5);
    face.addColorStop(0, '#4a2675');
    face.addColorStop(1, '#1d0c33');
    g.fillStyle = face;
    g.fill();
    hex(T * 0.44);
    g.lineWidth = 5;
    g.strokeStyle = label ? '#c9a25f' : 'rgba(201, 162, 95, 0.45)';
    g.stroke();
    if (label) {
      g.fillStyle = '#e9c27a';
      g.font = `600 ${label.length > 1 ? 40 : 48}px "Inter", -apple-system, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, x0 + T / 2, y0 + T / 2 + 3);
    }
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Hexagram membership in cube coordinates: the union of two big triangles.
const inStar = (q, r) => {
  const x = q, z = r, y = -x - z;
  return Math.max(x, y, z) <= N || Math.min(x, y, z) >= -N;
};

const toXY = (q, r) => [SIZE * Math.sqrt(3) * (q + r / 2), -SIZE * 1.5 * r];

export class MirrorStar {
  constructor() {
    this.group = new THREE.Group();

    // --- lay out cells
    const cells = new Map(); // "q,r" -> cell
    for (let q = -2 * N; q <= 2 * N; q++) {
      for (let r = -2 * N; r <= 2 * N; r++) {
        if (!inStar(q, r)) continue;
        const [x, y] = toXY(q, r);
        cells.set(`${q},${r}`, {
          q, r, x, y, dist: Math.hypot(x, y), tile: BLANK,
          pc: -1, line: null, arm: null, k: 0, color: new THREE.Color('#e9c27a'),
        });
      }
    }
    Object.assign(cells.get('0,0'), {
      tile: 0, pc: 2, arm: 'center', color: new THREE.Color('#fff3d6'),
    });

    for (const line of MIRROR_LINES.filter((l) => l.dirs)) {
      line.dirs.forEach(([dq, dr], side) => {
        const sign = side === 0 ? 1 : -1;
        for (let k = 1; k <= 2 * N; k++) {
          const cell = cells.get(`${k * dq},${k * dr}`);
          if (!cell) break;
          Object.assign(cell, {
            tile: LABELS.indexOf(cellLabelFor(line, k, sign)),
            pc: cellPcFor(line, k, sign),
            line: line.id, arm: sign > 0 ? 'asc' : 'desc', k,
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

    // --- instanced geometry with per-cell tile / glow / colour
    const geo = new THREE.InstancedBufferGeometry().copy(new THREE.CircleGeometry(0.5, 6));
    geo.rotateZ(Math.PI / 6 + Math.PI / 2); // pointy-top, matching the atlas
    geo.instanceCount = n;
    const offsets = new Float32Array(n * 3);
    const tiles = new Float32Array(n);
    const colors = new Float32Array(n * 3);
    this.glowAttr = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    this.glowAttr.setUsage(THREE.DynamicDrawUsage);
    this.cells.forEach((c, i) => {
      offsets.set([c.x, c.y, 0], i * 3);
      tiles[i] = c.tile;
      colors.set([c.color.r, c.color.g, c.color.b], i * 3);
    });
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    geo.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 1));
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geo.setAttribute('aGlow', this.glowAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: atlasTexture() },
        uAlpha: { value: 0 },
        uScale: { value: SIZE * 2 * 0.93 },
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
          vec3 p = aOffset + position * uScale * (1.0 + 0.06 * min(aGlow, 2.0));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform float uAlpha;
        varying vec2 vUv; varying vec3 vColor; varying float vGlow; varying float vBlank;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < 0.05) discard;
          vec3 base = tex.rgb * mix(1.0, 0.75, vBlank);
          vec3 col = base + vColor * vGlow * 0.55;
          gl_FragColor = vec4(col, tex.a * uAlpha * mix(1.0, 0.75, vBlank));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.frustumCulled = false;
    this.group.add(mesh);

    // --- state
    this.glow = new Float32Array(n);
    this.flashes = new Float32Array(n);
    this.completed = new Set();
    this.extraLit = new Set();
    this.active = null;   // line id
    this.path = [];       // cells in singing order
    this.step = -1;       // index into path of the current target
    this.finaleT = -1;    // seconds since the finale started (−1 = off)
  }

  // --------------------------------------------------------------- API

  setCompleted(ids) {
    this.completed = new Set(ids);
    // Chord lines own no ray; their finished cells stay lit individually.
    this.extraLit = new Set(MIRROR_LINES
      .filter((l) => l.cells && this.completed.has(l.id))
      .flatMap((l) => this._chordCells(l)));
  }

  _chordCells(line) {
    return ['asc', 'desc'].flatMap((arm) => line.cells.map((ray) => this.byKey.get(`${ray}:${arm}:1`)));
  }

  // Highlights one line and the order its cells are sung in: centre, out
  // along the ascending ray, centre again, out along the descending ray.
  setActive(lineId) {
    this.active = lineId;
    this.step = -1;
    this.path = [];
    const line = MIRROR_LINES.find((l) => l.id === lineId);
    if (!line) return;
    for (const arm of ['asc', 'desc']) {
      this.path.push(this.byKey.get('c:center:0'));
      if (line.cells) line.cells.forEach((ray) => this.path.push(this.byKey.get(`${ray}:${arm}:1`)));
      else for (let k = 1; k <= line.arm; k++) this.path.push(this.byKey.get(`${lineId}:${arm}:${k}`));
    }
  }

  setStep(i) { this.step = i; }

  flashStep(i) {
    const cell = this.path[i];
    if (cell) this.flashes[this.cellIndex.get(cell)] = 1;
  }

  // Lights every ray from the centre outward, faster and faster.
  finale() { this.finaleT = 0; }

  // --------------------------------------------------------------- frame

  update(dt, t, sung, alpha) {
    this.material.uniforms.uAlpha.value = alpha;
    this.group.visible = alpha > 0.002;
    if (!this.group.visible) return;

    // Cells already sung on the active line (the centre counts once passed).
    const done = new Set(this.active ? this.path.slice(0, Math.max(0, this.step)) : []);
    const target = this.active ? this.path[this.step] : null;
    const onPath = new Set(this.active ? this.path : []);

    // Finale: rings race outward from D with a pulse rate that keeps
    // accelerating (rate = 0.6 + 0.55·t² rings/s), then everything fuses into
    // one bright glow and fades back out.
    let ringPhase = 0, ringAmt = 0, fuse = 0;
    // While a line is being sung, the other lines step back.
    const others = this.active ? 0.45 : 1;
    const ft = this.finaleT >= 0 ? (this.finaleT += dt) : -1;
    if (ft >= 0) {
      ringPhase = (0.6 * ft + (0.55 / 3) * ft ** 3) % 1;
      ringAmt = Math.min(1, ft / 1.2) * (ft < 5.6 ? 1 : Math.max(0, 1 - (ft - 5.6) / 0.8));
      fuse = ft < 4.6 ? 0 : ft < 6 ? (ft - 4.6) / 1.4 : Math.max(0, 1 - (ft - 7) / 2.5);
      if (ft > 10) this.finaleT = -1;
    }

    const arr = this.glowAttr.array;
    this.cells.forEach((c, i) => {
      let g = c.pc < 0 ? 0.02 : 0.1 * others;
      if ((c.line && this.completed.has(c.line)) || this.extraLit?.has(c)) g = 0.5 * others;
      if (c.arm === 'center') g = 0.6 + 0.25 * Math.sin(t * 2);
      if (this.active && (c.line === this.active || onPath.has(c))) g = Math.max(g, 0.75);
      if (done.has(c)) g = Math.max(g, 1.0);
      if (c === target) g = Math.max(g, 0.9 + 0.6 * Math.sin(t * 5));
      if (sung && c.pc === sung.pc) g = Math.max(g, 0.5 + 0.9 * sung.closeness);

      if (ft >= 0) {
        const d = c.dist / this.maxDist;
        const ring = 0.5 + 0.5 * Math.cos(2 * Math.PI * (2 * d - ringPhase));
        g += ringAmt * (c.pc < 0 ? 0.6 : 1.8) * ring ** 3 + fuse * (c.pc < 0 ? 1.4 : 2.8);
      }

      g += this.flashes[i] * 3;
      this.flashes[i] *= Math.exp(-2.6 * dt);
      this.glow[i] += (g - this.glow[i]) * (1 - Math.exp(-10 * dt));
      arr[i] = this.glow[i];
    });
    this.glowAttr.needsUpdate = true;
  }
}
