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
//   t.setLevel(rms)                      // voice loudness: spins it faster
//   t.setHold(progress 0..1)             // holding a note in tune opens it up
//   t.reveal()                           // replay the build-itself intro
//   t.dragSpin(dxPixels)                 // spin it with a finger

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MirrorStar } from './star3d.js';
import { TorusTiles, RING as R, TUBE } from './torusTiles.js';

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

const REDUCED_MOTION = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Camera poses per view: where the camera sits and what it looks at.
const VIEWS = {
  hero:   { pos: [0, 9.4, 13.2], look: [0, -0.2, 0],  fov: 40, spin: 0.10 },
  menu:   { pos: [0, 9.5, 10.5], look: [0, 1.6, 0],   fov: 40, spin: 0.05 },
  play:   { pos: [0, 4.3, 5.6],  look: [0, 1.25, 0],  fov: 50, spin: 0.035 },
  inside: { pos: null,           look: null,          fov: 74, spin: 0.0 },
  // Mirror Star views: the torus folds away and the star takes the stage.
  // `starY` lifts the star (practice screen keeps it above the staff panel).
  starmenu: { pos: [0, 0, 10.5], look: [0, 0, 0], fov: 44, spin: 0.02, star: 1, starScale: 0.56, starY: 3.3 },
  starfinale: { pos: [0, 0, 10.5], look: [0, 0, 0], fov: 44, spin: 0.02, star: 1, starScale: 1, starY: 0 },
  star:     { pos: [0, 0, 10.5], look: [0, 0, 0], fov: 44, spin: 0.02, star: 1, starScale: 0.6, starY: 2.15 },
};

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
    renderer.setClearColor(0x160a26, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x160a26, 0.045);
    // A soft studio reflection so the bronze reads as metal, not plastic.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 100);

    this.scene.add(new THREE.AmbientLight(0xfff1dc, 0.75));
    const key = new THREE.DirectionalLight(0xffe2b0, 1.35);
    key.position.set(3, 8, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xb07cff, 1.1); // violet back-light
    rim.position.set(-6, -3, -4);
    this.scene.add(rim);
    // Travels with the camera; only switched on inside the tube.
    this.lamp = new THREE.PointLight(0xffe0a8, 0, 6, 1.4);
    this.scene.add(this.lamp);

    this.torus = new THREE.Group();
    this.scene.add(this.torus);

    this._buildCells();
    this._buildDust();

    this.star = new MirrorStar();
    this.scene.add(this.star.group);
    this.starMix = 0; // 0 = torus on stage, 1 = star on stage

    // Per-pitch-class glow, eased toward a target each frame.
    this.glow = new Float32Array(12);
    this.glowTarget = new Float32Array(12);
    this.flashes = new Float32Array(12);
    this.pop = new Float32Array(12);
    this.level = 0;          // voice loudness, eased
    this.hold = 0;           // in-tune hold progress, eased
    this.burst = 0;          // opening spike after a hit
    this.tilt = 0;           // follows the sung pitch
    this.dragVel = 0;        // finger spin, with inertia
    this.morph = 0;          // 0 = flat sheet, 1 = closed torus
    this.revealT = 0;        // seconds since the reveal started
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
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.45, 0.7);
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
    this.tiles = new TorusTiles(PC_COLORS);
    this.torus.add(this.tiles.mesh);
    this.uniforms = this.tiles.uniforms;

    // A dark core so gaps between tiles read as depth, not holes. Only shown
    // once the sheet has fully closed into the torus.
    const core = new THREE.Mesh(
      new THREE.TorusGeometry(R, TUBE * 0.93, 48, 128),
      new THREE.MeshStandardMaterial({
        color: 0x0c0a07, roughness: 0.9, metalness: 0.1, side: THREE.DoubleSide, transparent: true,
      }),
    );
    core.rotation.x = Math.PI / 2;
    this.core = core;
    this.torus.add(core);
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
    if (midiFloat == null || !isFinite(midiFloat)) { this.sung = null; this.levelTarget = 0; return; }
    this.sungMidi = midiFloat;
    const nearest = Math.round(midiFloat);
    const pc = ((nearest % 12) + 12) % 12;
    const closeness = 1 - Math.min(1, Math.abs(midiFloat - nearest) * 2); // 1 = dead on
    this.sung = { pc, closeness };
  }

  setTarget(pc) { this.target = pc == null ? null : ((pc % 12) + 12) % 12; }

  setScale(pcs) { this.scaleSet = pcs ? new Set(pcs.map((p) => ((p % 12) + 12) % 12)) : null; }

  flash(pc) {
    this.flashes[((pc % 12) + 12) % 12] = 1;
    this.burst = 1; // the torus pops open for a moment, then closes
  }

  setLevel(rms) { this.levelTarget = Math.min(1, (rms || 0) * 8); }

  setHold(p) { this.holdTarget = Math.max(0, Math.min(1, p || 0)); }

  reveal() { this.revealT = 0; this.morph = 0; this.uniforms.uReveal.value = 0; }

  dragSpin(dx) { this.dragVel += dx * 0.0035; this._kick(); }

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
    const t = (this.time = (this.time ?? 0) + dt);
    const ease = (k) => 1 - Math.exp(-k * dt);

    // On the title screen, with nobody singing, the torus "plays itself":
    // it walks the circle of fifths, lighting one note's pattern at a time.
    let demo = -1, demoAmt = 0;
    if (this.view === 'hero' && !this.sung) {
      const step = t / 1.6;
      demo = FIFTHS_ORDER[Math.floor(step) % 12];
      demoAmt = Math.sin(Math.PI * (step % 1)) ** 2;
    }

    const view = VIEWS[this.view];
    const U_ = this.uniforms;

    // --- voice: loudness, held-note progress, a hit's burst
    this.level += ((this.levelTarget ?? 0) - this.level) * ease(6);
    this.hold += ((this.holdTarget ?? 0) - this.hold) * ease(5);
    this.burst *= Math.exp(-2.2 * dt);

    // --- per pitch class: glow (colour) and pop (tiles lift off the surface)
    for (let pc = 0; pc < 12; pc++) {
      let g = 0, p = 0;
      if (pc === demo) { g = 0.1 + 0.7 * demoAmt; p = 0.12 * demoAmt; }
      if (this.scaleSet?.has(pc)) { g = Math.max(g, 0.4); p = Math.max(p, 0.05); }
      if (this.target === pc) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
        g = Math.max(g, 0.35 + 0.3 * pulse);
        p = Math.max(p, 0.04 + 0.05 * pulse);
      }
      if (this.sung?.pc === pc) {
        const c = this.sung.closeness, onTarget = this.target === pc;
        g = Math.max(g, (onTarget ? 1.15 : 0.8) * (0.45 + 0.55 * c));
        p = Math.max(p, (0.12 + 0.22 * c) * (0.6 + 0.6 * this.level));
      }
      g += this.flashes[pc] * 1.8;
      p += this.flashes[pc] * 0.55;
      this.flashes[pc] *= Math.exp(-2.4 * dt);
      this.glow[pc] += (g - this.glow[pc]) * ease(9);
      this.pop[pc] += (p - this.pop[pc]) * ease(this.flashes[pc] > 0.05 ? 14 : 7);
      U_.uGlow.value[pc] = this.glow[pc];
      U_.uPop.value[pc] = this.pop[pc];
    }

    // --- opening up: holding a note in tune lifts the tiles apart, a hit
    // pops them wide for a moment and they snap back together.
    U_.uOpen.value = Math.max(this.hold * 0.7, this.burst * 0.9);

    // --- reveal: tiles flip in, the sheet rolls into a tube, the tube's ends
    // meet. Star views unroll it again (morph → 0).
    this.revealT += dt;
    U_.uReveal.value = Math.min(1, this.revealT / 1.8);
    const morphGoal = view.star ? 0 : (this.revealT > 0.9 ? 1 : 0);
    const rate = REDUCED_MOTION ? 2 : 0.42;
    this.morph += Math.sign(morphGoal - this.morph) * Math.min(Math.abs(morphGoal - this.morph), rate * dt);
    const sm = (x) => x * x * (3 - 2 * x);
    this.roll = sm(Math.min(1, this.morph / 0.55));
    this.bend = sm(Math.max(0, Math.min(1, (this.morph - 0.45) / 0.55)));
    this.tiles.update(this.roll, this.bend);
    this.core.visible = this.morph > 0.97;

    // --- celebration wave travels once around and fades
    const w = U_.uWave;
    if (w.value > 0.001) {
      U_.uWavePhase.value += dt * (this.waveSpeed ?? 2.6);
      w.value *= Math.exp(-0.45 * dt);
    } else {
      w.value = 0;
    }

    // --- spin: the view's pace, faster while unrolled/closing, faster with a
    // louder voice, plus any finger flick (which coasts to a stop).
    const unrolled = 1 - this.morph;
    const spinRate = (REDUCED_MOTION ? view.spin * 0.25 : view.spin)
      + this.level * 0.6 + this.burst * 1.2 + (view.star ? 0 : unrolled * 0.25);
    this.spin += (spinRate - this.spin) * ease(2);
    this.dragVel *= Math.exp(-1.6 * dt);
    this.torus.rotation.y += (this.spin + this.dragVel) * dt;
    // Tilt toward the sung pitch (higher voice, torus leans up); level when
    // the camera is inside the tube, since that view assumes an upright ring.
    const tiltGoal = this.view === 'inside' || !this.sung ? 0
      : Math.max(-0.35, Math.min(0.35, ((this.sungMidi ?? 62) - 62) / 24 * 0.5));
    this.tilt += (tiltGoal - this.tilt) * ease(2.5);
    this.torus.rotation.x = this.tilt;
    // Breathing: a slow swell, plus a little with the voice.
    this.torus.scale.setScalar((1 + (REDUCED_MOTION ? 0 : 0.015 * Math.sin(t * 0.9)) + this.level * 0.05)
      * (1 - 0.45 * this.starMix));
    U_.uTime.value = t;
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
    if (inside && this.camPos.distanceTo(pos) < 2.5) this.core.visible = false;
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
    this.torus.visible = m < 0.6;
    // Fade out quickly: the unrolling sheet must not linger behind the star.
    const fade = Math.max(0, 1 - m * 1.7);
    this.tiles.material.opacity = fade;
    this.core.material.opacity = fade;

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
  // pass and the reflections, and render at 1x pixel density. The pitch detector shares the main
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
      // Reflections are the costliest part of the tiles (half the frame rate
      // on a slow GPU). Without them, a less metallic bronze still reads.
      this.scene.environment = null;
      this.tiles.material.metalness = 0.45;
      this.tiles.material.roughness = 0.45;
    }
  }
}
