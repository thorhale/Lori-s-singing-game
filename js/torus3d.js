// The Note Torus: a 3D background that listens along with you.
//
// The surface is a hexagonal "Tonnetz" lattice wrapped onto a torus. Walking
// around the ring is a step of a perfect fifth (+7 semitones); walking across
// the tube is a step of a major third (+4), and the other hex diagonal is a
// minor third (−3). That lattice really does close up into a donut, which is
// why the picture works: every pitch class appears many times, and lighting
// one pitch class lights a whole pattern across the surface.
//
// Public API (all safe to call at any time):
//   const t = NoteTorus.create(canvas)   // null if WebGL is unavailable
//   t.setView('hero' | 'menu' | 'play' | 'inside' | 'starmenu' | 'star' | 'starfinale')
//   t.star                               // the Mirror Star (see star3d.js)
//   t.setSung(midiFloat | null)          // live voice
//   t.setTarget(pitchClass | null)       // the note to sing
//   t.setScale(pitchClasses[] | null)    // softly lit set (scales & modes)
//   t.celebrate()                        // a bright wave around the ring
//   t.flash(pitchClass)                  // a burst on one note (a hit)

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { MirrorStar } from './star3d.js';

const R = 2.45;        // ring radius (center of the tube)
const TUBE = 1.22;     // tube radius
const U = 48;          // cells around the ring (multiple of 12: fifths close)
const V = 24;          // cells around the tube (V/2 ≡ 0 mod 12: thirds close)

export const PC_LABELS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

// One hue per pitch class, laid out around the circle of fifths so musically
// close notes get neighbouring colours (C gold → G amber → D coral → …).
const FIFTHS_ORDER = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
const WHEEL = [
  '#f2c46d', '#f0a35e', '#ee8270', '#e8779c', '#cf8ae6', '#a690f2',
  '#7fa8f4', '#62c2ee', '#4fd2cf', '#5ed49d', '#93d27a', '#d3cf6a',
];
export const PC_COLORS = new Array(12);
FIFTHS_ORDER.forEach((pc, i) => { PC_COLORS[pc] = WHEEL[i]; });

const BRONZE_HEX = '#75674d';

// Mix two hex colours in sRGB (perceptual) space, not linear space, so a small
// amount of note colour reads as a small tint.
function mixSrgb(a, b, t) {
  const ca = new THREE.Color(a).getRGB({}, THREE.SRGBColorSpace);
  const cb = new THREE.Color(b).getRGB({}, THREE.SRGBColorSpace);
  return new THREE.Color().setRGB(
    ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t,
    THREE.SRGBColorSpace);
}
const REDUCED_MOTION = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Camera poses per view: where the camera sits and what it looks at.
const VIEWS = {
  hero:   { pos: [0, 7.4, 9.2],  look: [0, -0.6, 0],  fov: 40, spin: 0.10 },
  menu:   { pos: [0, 9.5, 10.5], look: [0, 1.6, 0],   fov: 40, spin: 0.05 },
  play:   { pos: [0, 4.3, 5.6],  look: [0, 1.25, 0],  fov: 50, spin: 0.035 },
  inside: { pos: null,           look: null,          fov: 74, spin: 0.0 },
  // Mirror Star views: the torus folds away and the star takes the stage.
  // `starY` lifts the star (practice screen keeps it above the staff panel).
  starmenu: { pos: [0, 0, 10.5], look: [0, 0, 0], fov: 44, spin: 0.02, star: 1, starScale: 0.56, starY: 3.3 },
  starfinale: { pos: [0, 0, 10.5], look: [0, 0, 0], fov: 44, spin: 0.02, star: 1, starScale: 1, starY: 0 },
  star:     { pos: [0, 0, 10.5], look: [0, 0, 0], fov: 44, spin: 0.02, star: 1, starScale: 0.6, starY: 2.15 },
};

function hexTileTexture(label) {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const hex = (r) => {
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k * Math.PI) / 3;
      const x = S / 2 + r * Math.cos(a), y = S / 2 + r * Math.sin(a);
      k ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.closePath();
  };
  // Face: a dark seam, a lit bevel, a flat top, then the note name.
  hex(S * 0.5);
  g.fillStyle = '#4a4438';
  g.fill();
  const bevel = g.createLinearGradient(0, 0, 0, S);
  bevel.addColorStop(0, '#fffaf0');
  bevel.addColorStop(1, '#8d8574');
  hex(S * 0.46);
  g.fillStyle = bevel;
  g.fill();
  const face = g.createLinearGradient(0, S * 0.15, 0, S * 0.85);
  face.addColorStop(0, '#e9e3d6');
  face.addColorStop(1, '#c9c1b0');
  hex(S * 0.4);
  g.fillStyle = face;
  g.fill();
  g.fillStyle = 'rgba(40, 33, 22, 0.78)';
  g.font = `700 ${label.length > 1 ? 34 : 42}px "Cinzel", Georgia, serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, S / 2, S / 2 + 3);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Point on the torus surface plus its local frame, for ring angle u and tube
// angle v (both radians).
function torusFrame(u, v) {
  const cu = Math.cos(u), su = Math.sin(u), cv = Math.cos(v), sv = Math.sin(v);
  const pos = new THREE.Vector3((R + TUBE * cv) * cu, TUBE * sv, (R + TUBE * cv) * su);
  const normal = new THREE.Vector3(cv * cu, sv, cv * su);
  const tangentU = new THREE.Vector3(-su, 0, cu);
  return { pos, normal, tangentU };
}

export class NoteTorus {
  static create(canvas) {
    try {
      return new NoteTorus(canvas);
    } catch (e) {
      console.warn('Note torus disabled:', e);
      return null;
    }
  }

  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    if (!renderer.getContext()) throw new Error('no WebGL');
    renderer.setClearColor(0x0f0e0c, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0f0e0c, 0.045);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 100);

    this.scene.add(new THREE.AmbientLight(0xfff1dc, 0.4));
    const key = new THREE.DirectionalLight(0xffe2b0, 1.35);
    key.position.set(3, 8, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x7fa8f4, 0.7);
    rim.position.set(-6, -3, -4);
    this.scene.add(rim);
    // Travels with the camera; only switched on inside the tube.
    this.lamp = new THREE.PointLight(0xffe0a8, 0, 6, 1.4);
    this.scene.add(this.lamp);

    this.torus = new THREE.Group();
    this.scene.add(this.torus);

    // Shared uniforms drive the idle shimmer and the celebration wave.
    this.uniforms = {
      uTime: { value: 0 },
      uWave: { value: 0 },        // 0..1 strength of the celebration wave
      uWavePhase: { value: 0 },   // ring angle of the wave front
    };

    this._buildCells();
    this._buildDust();

    this.star = new MirrorStar();
    this.scene.add(this.star.group);
    this.starMix = 0; // 0 = torus on stage, 1 = star on stage

    // Per-pitch-class glow, eased toward a target each frame.
    this.glow = new Float32Array(12);
    this.glowTarget = new Float32Array(12);
    this.flashes = new Float32Array(12);
    this.sung = null;       // { pc, closeness }
    this.target = null;
    this.scaleSet = null;

    this.view = 'hero';
    this.camPos = new THREE.Vector3(...VIEWS.hero.pos);
    this.camLook = new THREE.Vector3(...VIEWS.hero.look);
    this.camera.position.copy(this.camPos);
    this.insideAngle = 0;
    this.spin = 0;

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.85, 0.55, 0.62);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this._resize = this._resize.bind(this);
    window.addEventListener('resize', this._resize);
    this._resize();

    this.clock = new THREE.Clock();
    this._loop = this._loop.bind(this);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { this.clock.getDelta(); this._kick(); }
    });
    this._kick();
  }

  _buildCells() {
    const geo = new THREE.CircleGeometry(0.5, 6);
    geo.rotateZ(Math.PI / 6); // pointy-top hexagon, matching the texture
    const perPc = Array.from({ length: 12 }, () => []);

    for (let v = 0; v < V; v++) {
      for (let u = 0; u < U; u++) {
        // Offset rows make a hex lattice; axial q turns it into Tonnetz steps.
        const q = u - Math.floor(v / 2);
        const pc = (((7 * q + 4 * v) % 12) + 12) % 12;
        const uAng = ((u + (v % 2) * 0.5) / U) * Math.PI * 2;
        const vAng = (v / V) * Math.PI * 2;
        perPc[pc].push([uAng, vAng]);
      }
    }

    this.materials = [];
    const m4 = new THREE.Matrix4();
    const basis = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    const rowH = (2 * Math.PI * TUBE) / V;

    perPc.forEach((cells, pc) => {
      const color = new THREE.Color(PC_COLORS[pc]);
      const mat = new THREE.MeshStandardMaterial({
        map: hexTileTexture(PC_LABELS[pc]),
        color: mixSrgb(BRONZE_HEX, PC_COLORS[pc], 0.06),
        emissive: color,
        emissiveIntensity: 0.04,
        roughness: 0.55,
        metalness: 0.4,
        side: THREE.DoubleSide,
        transparent: true,
        alphaTest: 0.02,
      });
      mat.userData.base = 0.04;
      this._patchMaterial(mat);
      this.materials.push(mat);

      const mesh = new THREE.InstancedMesh(geo, mat, cells.length);
      const angles = new Float32Array(cells.length * 2);
      cells.forEach(([uAng, vAng], i) => {
        const { pos, normal, tangentU } = torusFrame(uAng, vAng);
        const tangentV = new THREE.Vector3().crossVectors(normal, tangentU).normalize();
        const ringW = (2 * Math.PI * (R + TUBE * Math.cos(vAng))) / U;
        basis.makeBasis(tangentU, tangentV, normal);
        scale.set(ringW * 1.06, rowH * 1.24, 1);
        m4.copy(basis).scale(scale).setPosition(pos.addScaledVector(normal, 0.004));
        mesh.setMatrixAt(i, m4);
        angles[i * 2] = uAng;
        angles[i * 2 + 1] = vAng;
      });
      mesh.geometry = geo.clone();
      mesh.geometry.setAttribute('aAngles', new THREE.InstancedBufferAttribute(angles, 2));
      mesh.instanceMatrix.needsUpdate = true;
      this.torus.add(mesh);
    });

    // A faint dark core so gaps between cells read as depth, not holes.
    const core = new THREE.Mesh(
      new THREE.TorusGeometry(R, TUBE * 0.965, 48, 128),
      new THREE.MeshStandardMaterial({
        color: 0x14120e, roughness: 0.9, metalness: 0.1, side: THREE.DoubleSide, transparent: true,
      }),
    );
    core.rotation.x = Math.PI / 2;
    this.core = core;
    this.torus.add(core);
  }

  // Adds the shimmer + wave terms to the standard material's emissive light.
  _patchMaterial(mat) {
    const u = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aAngles;\nvarying vec2 vAngles;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAngles = aAngles;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uWave; uniform float uWavePhase;
varying vec2 vAngles;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float sheen = 0.5 + 0.5 * sin(vAngles.x * 3.0 - uTime * 0.6 + vAngles.y);
totalEmissiveRadiance *= 0.75 + 0.5 * sheen;
float d = abs(mod(vAngles.x - uWavePhase + 3.14159, 6.28318) - 3.14159);
totalEmissiveRadiance += emissive * uWave * 3.2 * exp(-d * d * 14.0);`);
    };
  }

  _buildDust() {
    const N = 420;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 4 + Math.random() * 14;
      const a = Math.random() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 12;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xe8c47f, size: 0.045, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.scene.add(this.dust);
  }

  // ------------------------------------------------------------- public API

  setView(name) {
    if (!VIEWS[name] || name === this.view) return;
    this.view = name;
    this._kick();
  }

  setSung(midiFloat) {
    if (midiFloat == null || !isFinite(midiFloat)) { this.sung = null; return; }
    const nearest = Math.round(midiFloat);
    const pc = ((nearest % 12) + 12) % 12;
    const closeness = 1 - Math.min(1, Math.abs(midiFloat - nearest) * 2); // 1 = dead on
    this.sung = { pc, closeness };
  }

  setTarget(pc) { this.target = pc == null ? null : ((pc % 12) + 12) % 12; }

  setScale(pcs) { this.scaleSet = pcs ? new Set(pcs.map((p) => ((p % 12) + 12) % 12)) : null; }

  flash(pc) { this.flashes[((pc % 12) + 12) % 12] = 1; }

  celebrate() {
    this.uniforms.uWave.value = 1;
    this.waveSpeed = 2.6;
  }

  // ------------------------------------------------------------- internals

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = this.lowPower ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;
    // Portrait phones: widen the field of view so the whole ring still fits.
    this.portraitBoost = w < h ? Math.min(1.45, (h / w) * 0.78) : 1;
    this.camera.updateProjectionMatrix();
  }

  _kick() {
    if (!this._running) {
      this._running = true;
      requestAnimationFrame(this._loop);
    }
  }

  _loop() {
    if (document.hidden) { this._running = false; return; }
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = (this.uniforms.uTime.value += dt);
    const ease = (k) => 1 - Math.exp(-k * dt);

    // On the title screen, with nobody singing, the torus "plays itself":
    // it walks the circle of fifths, lighting one note's pattern at a time.
    let demo = -1, demoAmt = 0;
    if (this.view === 'hero' && !this.sung) {
      const step = t / 1.6;
      demo = FIFTHS_ORDER[Math.floor(step) % 12];
      demoAmt = Math.sin(Math.PI * (step % 1)) ** 2;
    }

    // --- glow targets per pitch class
    for (let pc = 0; pc < 12; pc++) {
      let g = this.materials[pc].userData.base;
      if (pc === demo) g = 0.15 + 1.1 * demoAmt;
      if (this.scaleSet?.has(pc)) g = 0.42;
      if (this.target === pc) g = Math.max(g, 0.55 + 0.35 * Math.sin(t * 3.2));
      if (this.sung?.pc === pc) {
        const onTarget = this.target === pc;
        g = Math.max(g, (onTarget ? 1.6 : 1.05) * (0.45 + 0.55 * this.sung.closeness));
      }
      g += this.flashes[pc] * 3.2;
      this.flashes[pc] *= Math.exp(-2.4 * dt);
      this.glowTarget[pc] = g;
      this.glow[pc] += (g - this.glow[pc]) * ease(9);
      this.materials[pc].emissiveIntensity = this.glow[pc];
    }

    // --- celebration wave travels once around and fades
    const w = this.uniforms.uWave;
    if (w.value > 0.001) {
      this.uniforms.uWavePhase.value += dt * (this.waveSpeed ?? 2.6);
      w.value *= Math.exp(-0.45 * dt);
    } else {
      w.value = 0;
    }

    // --- spin and camera
    const view = VIEWS[this.view];
    const spinRate = REDUCED_MOTION ? view.spin * 0.25 : view.spin;
    this.spin += (spinRate - this.spin) * ease(2);
    this.torus.rotation.y += this.spin * dt;
    this.dust.rotation.y -= dt * 0.012;

    let pos, look;
    if (this.view === 'inside') {
      // Glide along the centre line of the tube, looking ahead.
      this.insideAngle += dt * (REDUCED_MOTION ? 0.03 : 0.16);
      const a = this.insideAngle - this.torus.rotation.y;
      pos = new THREE.Vector3(Math.cos(a) * R, 0.06, Math.sin(a) * R);
      const ahead = a + 0.6;
      look = new THREE.Vector3(Math.cos(ahead) * R, 0.0, Math.sin(ahead) * R);
    } else {
      pos = new THREE.Vector3(...view.pos);
      look = new THREE.Vector3(...view.look);
      // A gentle breathing drift keeps the scene alive.
      if (!REDUCED_MOTION) pos.x += Math.sin(t * 0.21) * 0.25;
    }
    const k = ease(this.view === 'inside' ? 1.4 : 2.2);
    this.camPos.lerp(pos, k);
    this.camLook.lerp(look, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    const fov = view.fov * (this.view === 'inside' ? 1 : this.portraitBoost);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * ease(3);
      this.camera.updateProjectionMatrix();
    }
    const inside = this.view === 'inside';
    this.scene.fog.density = inside ? 0.09 : 0.045;
    // The dark core would hide the cells from inside the tube.
    this.core.visible = !(inside && this.camPos.distanceTo(pos) < 2.5);
    this.lamp.position.copy(this.camPos);
    this.lamp.intensity += ((inside ? 2.2 : 0) - this.lamp.intensity) * ease(2);

    this._updateStar(dt, t, view, ease);

    if (this.lowPower) this.renderer.render(this.scene, this.camera);
    else this.composer.render(dt);
    this._watchFrameRate();
    requestAnimationFrame(this._loop);
  }

  // Cross-fades torus ↔ star: the torus shrinks and fades as if its two
  // poles were opening out, and the star grows into its place.
  _updateStar(dt, t, view, ease) {
    const goal = view.star ?? 0;
    this.starMix += (goal - this.starMix) * ease(goal ? 2.4 : 1.8);
    const m = this.starMix;
    this.torus.visible = m < 0.985;
    this.torus.scale.setScalar(1 - 0.45 * m);
    for (const mat of this.materials) mat.opacity = 1 - m;
    this.core.material.opacity = 1 - m;

    const g = this.star.group;
    // Off-stage views keep the star's last size/place while it fades.
    this._starScale = view.starScale ?? this._starScale ?? 1;
    this._starY = view.starY ?? this._starY ?? 0;
    const sc = this._starScale * (0.55 + 0.45 * m);
    g.scale.setScalar(g.scale.x + (sc - g.scale.x) * ease(3));
    g.position.y += (this._starY - g.position.y) * ease(3);
    if (!REDUCED_MOTION) {
      g.rotation.x = Math.sin(t * 0.31) * 0.12;
      g.rotation.y = Math.sin(t * 0.23) * 0.16;
    }
    this.star.update(dt, t, this.sung, m);
  }

  // Older phones: if the first couple of seconds run slowly, drop the bloom
  // pass and render at 1x pixel density. The pitch detector shares the main
  // thread, so a smooth game matters more than the glow.
  _watchFrameRate() {
    if (this.lowPower || this.fpsDone) return;
    const now = performance.now();
    this.fpsT0 ??= now + 800; // skip start-up hitches
    if (now < this.fpsT0) return;
    this.fpsFrames = (this.fpsFrames ?? 0) + 1;
    if (now - this.fpsT0 < 2200) return;
    this.fpsDone = true;
    if ((this.fpsFrames * 1000) / (now - this.fpsT0) < 35) {
      this.lowPower = true;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  }
}
