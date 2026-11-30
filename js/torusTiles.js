// The torus's tiles: one instanced mesh of bevelled bronze hexagons whose
// positions are computed on the GPU from their place on a flat sheet.
//
// That sheet is the Tonnetz lattice laid flat. Two uniforms fold it:
//   uRoll  0 → 1  rolls the sheet into a tube (its top and bottom edges meet)
//   uBend  0 → 1  bends the tube into a ring (its two ends meet: the poles close)
// so the same tiles can be a wall, a tube, or the finished torus — which is
// how the torus "reveals itself" and how it unrolls for the Mirror Star.
//
// Each tile's place and orientation on the folded surface depends only on the
// fold, so it is computed once per tile on the CPU (update()), and only while
// the fold changes; the vertex shader then just places the hexagon. (Doing it
// per vertex cost a third of the frame rate on slow GPUs.)
//
// Per pitch class (12 uniforms each): uGlow lights a note's tiles in its
// colour, uPop lifts them off the surface. uOpen lifts every tile apart (the
// torus "opening up" while a note is held in tune). uReveal flips tiles in,
// staggered, when the app starts.

import * as THREE from 'three';

export const RING = 2.45;   // ring radius (centre of the tube)
export const TUBE = 1.22;   // tube radius
export const U = 48;        // tiles around the ring (multiple of 12: fifths close)
export const V = 24;        // tiles around the tube (V/2 ≡ 0 mod 12: thirds close)

function hexPrism() {
  const shape = new THREE.Shape();
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 6 + (k * Math.PI) / 3; // pointy-top, like the lattice
    const x = Math.cos(a), y = Math.sin(a);
    k ? shape.lineTo(x, y) : shape.moveTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.1, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.16, bevelSegments: 2,
  });
  geo.scale(0.84, 0.84, 1); // leave a seam between neighbours
  return geo;
}

export class TorusTiles {
  constructor(pcColors) {
    // --- lay out the lattice on the flat sheet
    const cells = [], pcs = [], delays = [];
    const tStep = (2 * Math.PI * RING) / U, sStep = (2 * Math.PI * TUBE) / V;
    for (let v = 0; v < V; v++) {
      for (let u = 0; u < U; u++) {
        const q = u - Math.floor(v / 2); // offset rows → axial coordinates
        pcs.push((((7 * q + 4 * v) % 12) + 12) % 12);
        const t = (u + (v % 2) * 0.5) * tStep - Math.PI * RING; // centred on the sheet
        const s = v * sStep - Math.PI * TUBE + sStep / 2;
        cells.push(t, s);
        // Reveal order: from the middle of the sheet outward, a little jitter.
        delays.push(Math.min(1, Math.hypot(t / (Math.PI * RING), s / (Math.PI * TUBE)) * 0.8 + Math.random() * 0.2));
      }
    }
    const n = U * V;
    // Hex circumradius that fits the lattice spacing on the sheet.
    this.size = Math.min(tStep / Math.sqrt(3), sStep / 1.5) * 1.0;

    const geo = new THREE.InstancedBufferGeometry().copy(hexPrism());
    geo.instanceCount = n;
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 2));
    geo.setAttribute('aPc', new THREE.InstancedBufferAttribute(new Float32Array(pcs), 1));
    geo.setAttribute('aDelay', new THREE.InstancedBufferAttribute(new Float32Array(delays), 1));
    // Per-tile frame on the folded surface, refreshed by update().
    this.cells = new Float32Array(cells);
    this.aPS = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); // position + ring stretch
    this.aT = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);  // along the ring
    this.aN = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);  // surface normal
    for (const a of [this.aPS, this.aT, this.aN]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPS', this.aPS);
    geo.setAttribute('aT', this.aT);
    geo.setAttribute('aN', this.aN);
    this._fold = null;

    this.uniforms = {
      uOpen: { value: 0 }, uReveal: { value: 0 },
      uSize: { value: this.size }, uTime: { value: 0 },
      uWave: { value: 0 }, uWavePhase: { value: 0 },
      uGlow: { value: new Float32Array(12) },
      uPop: { value: new Float32Array(12) },
      uColors: { value: pcColors.map((c) => new THREE.Color(c)) },
    };

    const mat = new THREE.MeshStandardMaterial({
      color: 0x8a6a3c, metalness: 0.88, roughness: 0.3, envMapIntensity: 1.0,
      transparent: true,
    });
    mat.onBeforeCompile = (shader) => this._patch(shader);
    this.material = mat;

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.update(0, 0);
  }

  // The folded sheet at c = (t along the ring, s along the tube), arc lengths.
  static surf(t, s, roll, bend, out) {
    const mv = Math.max(roll, 1e-3), rho = TUBE / mv, phi = s / rho;
    const y = rho * Math.sin(phi);
    const radial = rho * (Math.cos(phi) - 1) + TUBE;
    const mu = Math.max(bend, 1e-3), rhoU = RING / mu, th = t / rhoU;
    out[0] = (rhoU + radial) * Math.sin(th);
    out[1] = y;
    out[2] = (rhoU + radial) * Math.cos(th) - rhoU + RING * bend;
  }

  // Recomputes every tile's frame for a fold (roll, bend). Cheap no-op when
  // the fold has not changed since last time.
  update(roll, bend) {
    if (this._fold && Math.abs(this._fold[0] - roll) < 1e-4 && Math.abs(this._fold[1] - bend) < 1e-4) return;
    this._fold = [roll, bend];
    const p = [0, 0, 0], a = [0, 0, 0], b = [0, 0, 0], e = 0.01;
    const PS = this.aPS.array, T = this.aT.array, N = this.aN.array, c = this.cells;
    for (let i = 0, n = c.length / 2; i < n; i++) {
      const t = c[i * 2], s = c[i * 2 + 1];
      TorusTiles.surf(t, s, roll, bend, p);
      TorusTiles.surf(t + e, s, roll, bend, a);
      TorusTiles.surf(t, s + e, roll, bend, b);
      const tx = a[0] - p[0], ty = a[1] - p[1], tz = a[2] - p[2];
      const sx = b[0] - p[0], sy = b[1] - p[1], sz = b[2] - p[2];
      const tl = Math.hypot(tx, ty, tz);
      let nx = ty * sz - tz * sy, ny = tz * sx - tx * sz, nz = tx * sy - ty * sx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      PS[i * 4] = p[0]; PS[i * 4 + 1] = p[1]; PS[i * 4 + 2] = p[2]; PS[i * 4 + 3] = tl / e;
      T[i * 3] = tx / tl; T[i * 3 + 1] = ty / tl; T[i * 3 + 2] = tz / tl;
      N[i * 3] = nx / nl; N[i * 3 + 1] = ny / nl; N[i * 3 + 2] = nz / nl;
    }
    this.aPS.needsUpdate = this.aT.needsUpdate = this.aN.needsUpdate = true;
  }

  _patch(shader) {
    Object.assign(shader.uniforms, this.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
attribute vec2 aCell;
attribute float aPc;
attribute float aDelay;
attribute vec4 aPS;
attribute vec3 aT;
attribute vec3 aN;
uniform float uOpen, uReveal, uSize, uTime, uWave, uWavePhase;
uniform float uGlow[12];
uniform float uPop[12];
uniform vec3 uColors[12];
varying vec3 vGlow;
varying float vFace;

mat3 rotAxis(vec3 a, float ang) {
  float s = sin(ang), c = cos(ang), o = 1.0 - c;
  return mat3(o*a.x*a.x + c,     o*a.x*a.y + a.z*s, o*a.z*a.x - a.y*s,
              o*a.x*a.y - a.z*s, o*a.y*a.y + c,     o*a.y*a.z + a.x*s,
              o*a.z*a.x + a.y*s, o*a.y*a.z - a.x*s, o*a.z*a.z + c);
}`)
      .replace('#include <beginnormal_vertex>', /* glsl */`
// Frame of this tile on the folded surface (computed per tile on the CPU).
vec3 P0 = aPS.xyz;
float stretch = aPS.w;                            // ring squeeze on the inner side
vec3 Nn = aN;
vec3 Tt = aT;
vec3 Bb = cross(Nn, Tt);
int pc = int(aPc + 0.5);
// Reveal: each tile flips in about its ring axis, staggered from the centre.
float rv = smoothstep(aDelay * 0.65, aDelay * 0.65 + 0.35, uReveal);
mat3 flip = rotAxis(vec3(1.0, 0.0, 0.0), (1.0 - rv) * 3.14159);
// Opening: tiles twist a little as they lift apart.
mat3 twist = rotAxis(vec3(0.0, 0.0, 1.0), uOpen * (aDelay - 0.5) * 1.6);
mat3 local = twist * flip;
mat3 frame = mat3(Tt, Bb, Nn);
vec3 objectNormal = frame * (local * normal);
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif`)
      .replace('#include <begin_vertex>', /* glsl */`
float sz = uSize * min(1.0, stretch) * rv;
float lift = uPop[pc] + uOpen * (0.35 + 0.5 * aDelay) + (1.0 - rv) * 0.8;
vec3 transformed = P0 + Nn * lift + frame * (local * (position * vec3(sz, sz, sz)));
// Glow: the note's colour, plus the celebration wave travelling round.
float d = abs(mod(aCell.x / ${RING.toFixed(4)} - uWavePhase + 3.14159, 6.28318) - 3.14159);
float wave = uWave * 1.6 * exp(-d * d * 10.0);
vGlow = uColors[pc] * (uGlow[pc] + wave);
// 1 on the flat top of the tile, 0 on its bevel and sides.
vFace = smoothstep(0.75, 0.97, normal.z);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGlow;
varying float vFace;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// Dark bronze top, bright gold bevel: the rim catches the light.
diffuseColor.rgb *= mix(vec3(1.55, 1.25, 0.8), vec3(0.42, 0.36, 0.3), vFace);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += vGlow * (0.3 + 0.7 * vFace);`);
  }
}
