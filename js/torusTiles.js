// The Note Torus's tiles: an instanced mesh of bevelled royal-amethyst &
// burnished-gold hexagons forming a hexagonal Tonnetz lattice on a torus.
//   - Moving around the ring = perfect fifth (+7 semitones)
//   - Moving across the tube = major third (+4 semitones)
//   - Diagonal = minor third (-3 semitones)

import * as THREE from 'three';

export const RING = 2.45;
export const TUBE = 1.22;
export const U = 48; // tiles around the ring (multiple of 12)
export const V = 24; // tiles around the tube (V/2 multiple of 12)

function hexPrism() {
  const shape = new THREE.Shape();
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 6 + (k * Math.PI) / 3;
    const x = Math.cos(a), y = Math.sin(a);
    k ? shape.lineTo(x, y) : shape.moveTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.16,
    bevelSegments: 2,
  });
  geo.scale(0.85, 0.85, 1);
  return geo;
}

export class TorusTiles {
  constructor(pcColors) {
    const cells = [];
    const pcs = [];
    const delays = [];
    const tStep = (2 * Math.PI * RING) / U;
    const sStep = (2 * Math.PI * TUBE) / V;

    for (let v = 0; v < V; v++) {
      for (let u = 0; u < U; u++) {
        const q = u - Math.floor(v / 2);
        pcs.push((((7 * q + 4 * v) % 12) + 12) % 12);
        const t = (u + (v % 2) * 0.5) * tStep - Math.PI * RING;
        const s = v * sStep - Math.PI * TUBE + sStep / 2;
        cells.push(t, s);
        delays.push(
          Math.min(1, Math.hypot(t / (Math.PI * RING), s / (Math.PI * TUBE)) * 0.75 + Math.random() * 0.25),
        );
      }
    }

    const n = U * V;
    this.count = n;
    this.pcs = new Uint8Array(pcs);
    this.size = Math.min(tStep / Math.sqrt(3), sStep / 1.5);

    const geo = new THREE.InstancedBufferGeometry().copy(hexPrism());
    geo.instanceCount = n;
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 2));
    geo.setAttribute('aPc', new THREE.InstancedBufferAttribute(new Float32Array(pcs), 1));
    geo.setAttribute('aDelay', new THREE.InstancedBufferAttribute(new Float32Array(delays), 1));

    this.cells = new Float32Array(cells);
    this.aPS = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.aT = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.aN = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    for (const a of [this.aPS, this.aT, this.aN]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPS', this.aPS);
    geo.setAttribute('aT', this.aT);
    geo.setAttribute('aN', this.aN);
    this._fold = null;

    this.uniforms = {
      uOpen: { value: 0 },
      uReveal: { value: 1 },
      uSize: { value: this.size },
      uTime: { value: 0 },
      uWave: { value: 0 },
      uWavePhase: { value: 0 },
      uDim: { value: 1 },
      uGlow: { value: new Float32Array(12) },
      uPop: { value: new Float32Array(12) },
      uColors: { value: pcColors.map((c) => new THREE.Color(c)) },
    };

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.82,
      roughness: 0.28,
      envMapIntensity: 1.05,
      transparent: true,
    });
    mat.onBeforeCompile = (shader) => this._patch(shader);
    this.material = mat;

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    // Start fully formed as a finished torus so frame 1 is immediately stunning.
    this.update(1, 1);
  }

  static surf(t, s, roll, bend, out) {
    const mv = Math.max(roll, 1e-3);
    const rho = TUBE / mv;
    const phi = s / rho;
    const y = rho * Math.sin(phi);
    const radial = rho * (Math.cos(phi) - 1) + TUBE;
    const mu = Math.max(bend, 1e-3);
    const rhoU = RING / mu;
    const th = t / rhoU;
    out[0] = (rhoU + radial) * Math.sin(th);
    out[1] = y;
    out[2] = (rhoU + radial) * Math.cos(th) - rhoU + RING * bend;
  }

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
      const tl = Math.hypot(tx, ty, tz) || 1;
      const nx = ty * sz - tz * sy, ny = tz * sx - tx * sz, nz = tx * sy - ty * sx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      PS[i * 4] = p[0]; PS[i * 4 + 1] = p[1]; PS[i * 4 + 2] = p[2]; PS[i * 4 + 3] = tl / e;
      T[i * 3] = tx / tl; T[i * 3 + 1] = ty / tl; T[i * 3 + 2] = tz / tl;
      N[i * 3] = nx / nl; N[i * 3 + 1] = ny / nl; N[i * 3 + 2] = nz / nl;
    }
    this.aPS.needsUpdate = this.aT.needsUpdate = this.aN.needsUpdate = true;
  }

  // Fast analytical ray pick in local torus space: returns the tapped pitch class
  // (0..11) or null if the tap missed the torus.
  pickPitchClass(localRay) {
    const PS = this.aPS.array;
    const N = this.aN.array;
    const hitRadiusSq = (this.size * 1.45) ** 2;
    const pt = new THREE.Vector3();
    const norm = new THREE.Vector3();
    const closest = new THREE.Vector3();

    let bestDist = Infinity;
    let bestPc = null;

    for (let i = 0; i < this.count; i++) {
      pt.set(PS[i * 4], PS[i * 4 + 1], PS[i * 4 + 2]);
      norm.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
      // Only consider front-facing tiles toward camera ray.
      if (norm.dot(localRay.direction) > 0.15) continue;
      localRay.closestPointToPoint(pt, closest);
      const dSq = closest.distanceToSquared(pt);
      if (dSq > hitRadiusSq) continue;
      const along = closest.distanceTo(localRay.origin);
      if (along < bestDist) {
        bestDist = along;
        bestPc = this.pcs[i];
      }
    }
    return bestPc;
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
uniform float uOpen, uReveal, uSize, uTime, uWave, uWavePhase, uDim;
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
vec3 P0 = aPS.xyz;
float stretch = aPS.w;
vec3 Nn = aN;
vec3 Tt = aT;
vec3 Bb = cross(Nn, Tt);
int pc = int(aPc + 0.5);
float rv = smoothstep(aDelay * 0.45, aDelay * 0.45 + 0.35, uReveal);
mat3 flip = rotAxis(vec3(1.0, 0.0, 0.0), (1.0 - rv) * 1.5708);
mat3 twist = rotAxis(vec3(0.0, 0.0, 1.0), uOpen * (aDelay - 0.5) * 1.4);
mat3 local = twist * flip;
mat3 frame = mat3(Tt, Bb, Nn);
vec3 objectNormal = frame * (local * normal);
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif`)
      .replace('#include <begin_vertex>', /* glsl */`
float sz = uSize * min(1.0, stretch) * (0.35 + 0.65 * rv);
float lift = uPop[pc] + uOpen * (0.32 + 0.45 * aDelay) + (1.0 - rv) * 0.4;
vec3 transformed = P0 + Nn * lift + frame * (local * (position * vec3(sz, sz, sz)));
float d = abs(mod(aCell.x / ${RING.toFixed(4)} - uWavePhase + 3.14159, 6.28318) - 3.14159);
float wave = uWave * 1.6 * exp(-d * d * 10.0);
vGlow = uColors[pc] * (uGlow[pc] + wave) * uDim;
vFace = smoothstep(0.74, 0.96, normal.z);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGlow;
varying float vFace;
uniform float uDim;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// Refined Royal Velvet: deep plum-amethyst enamel framed by warm champagne-gold bevels.
vec3 baseCol = mix(vec3(0.92, 0.72, 0.36), vec3(0.18, 0.08, 0.31), vFace);
diffuseColor.rgb = baseCol * (0.45 + 0.55 * uDim);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += vGlow * (0.32 + 0.68 * vFace);`);
  }
}
