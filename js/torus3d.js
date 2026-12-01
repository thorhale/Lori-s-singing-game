// The Note Torus & Mirror Star 3D stage (Three.js r170, vendored).
//
// Upgrades over v1:
//   - Instant-formed torus on frame 1 (never starts blank or half-unrolled)
//   - Desktop-aware asymmetric camera framing (right jewel on desktop welcome,
//     left stage on desktop Mirror Star; clean mobile vertical staging)
//   - Recessed ambient dimming on menu/play screens so sheet music & menus stay crisp
//   - Real pointer raycasting on BOTH the Torus (tap any tile to play its Tonnetz pitch!)
//     and the Mirror Star (tap any note to hear it & shimmer its mirror twin!)
//   - Clean enable/disable toggle for battery-conscious or zero-distraction sessions.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MirrorStar } from './star3d.js';
import { TorusTiles, RING as R, TUBE } from './torusTiles.js';

export const PC_LABELS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

const FIFTHS_ORDER = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
const WHEEL = [
  '#f0c674', '#efa564', '#ee8574', '#e8789e', '#d18be8', '#a892f2',
  '#80aef8', '#62c4ee', '#52d6d3', '#5ad8a0', '#96d47d', '#d8d26e',
];
export const PC_COLORS = new Array(12);
FIFTHS_ORDER.forEach((pc, i) => { PC_COLORS[pc] = WHEEL[i]; });

const REDUCED_MOTION = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const BG_COLOR = 0x0c0716;

// Base camera poses per view (adapted dynamically for wide desktop vs portrait mobile).
const VIEWS = {
  hero:       { pos: [0, 7.6, 11.4], look: [0, -0.1, 0],  fov: 38, spin: 0.11, dim: 1.0 },
  menu:       { pos: [0, 10.5, 11.8], look: [0, 0.8, 0],  fov: 40, spin: 0.04, dim: 0.36 },
  play:       { pos: [0, 7.4, 10.8], look: [0, 0.5, 0],   fov: 42, spin: 0.045, dim: 0.44 },
  studio:     { pos: [0, 6.4, 9.6],  look: [0, 0.2, 0],   fov: 42, spin: 0.06, dim: 0.36 },
  inside:     { pos: null,           look: null,          fov: 74, spin: 0.0,  dim: 1.0 },
  starmenu:   { pos: [0, 0, 9.8],    look: [0, 0, 0],     fov: 42, spin: 0.02, star: 1, starScale: 0.45, starY: 2.45, starX: 0, dim: 0.0 },
  star:       { pos: [0, 0, 9.8],    look: [0, 0, 0],     fov: 42, spin: 0.02, star: 1, starScale: 0.41, starY: 2.55, starX: 0, dim: 0.0 },
  starfinale: { pos: [0, 0, 9.4],    look: [0, 0, 0],     fov: 44, spin: 0.02, star: 1, starScale: 0.86, starY: 0,    starX: 0, dim: 0.0 },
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
    renderer.setClearColor(BG_COLOR, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(BG_COLOR, 0.042);

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);

    this.scene.add(new THREE.AmbientLight(0xfff1dc, 0.72));
    const key = new THREE.DirectionalLight(0xffe5b8, 1.38);
    key.position.set(3.5, 8.5, 5.5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xa474f5, 0.95);
    rim.position.set(-6, -3, -4);
    this.scene.add(rim);

    this.lamp = new THREE.PointLight(0xffe0a8, 0, 6, 1.4);
    this.scene.add(this.lamp);

    this.torus = new THREE.Group();
    this.scene.add(this.torus);
    this._buildCells();
    this._buildDust();

    const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 4;
    this.star = new MirrorStar(maxAniso);
    this.scene.add(this.star.group);
    this.starMix = 0;

    this.glow = new Float32Array(12);
    this.flashes = new Float32Array(12);
    this.pop = new Float32Array(12);
    this.level = 0;
    this.levelTarget = 0;
    this.hold = 0;
    this.holdTarget = 0;
    this.burst = 0;
    this.tilt = 0;
    this.dragVel = 0;
    this.dim = 1;
    this.sung = null;
    this.target = null;
    this.scaleSet = null;
    this.enabled = true;
    this.raycaster = new THREE.Raycaster();

    this.view = 'hero';
    this.camPos = new THREE.Vector3(...VIEWS.hero.pos);
    this.camLook = new THREE.Vector3(...VIEWS.hero.look);
    this.camera.position.copy(this.camPos);
    this.insideAngle = 0;
    this.spin = VIEWS.hero.spin;

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.36, 0.35, 0.76);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this._resize = this._resize.bind(this);
    window.addEventListener('resize', this._resize);
    this._resize();

    // Snap initial camera cleanly to first-frame desktop/mobile pose.
    const initPose = this._poseFor(this.view);
    this.camPos.set(...initPose.pos);
    this.camLook.set(...initPose.look);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.clock = new THREE.Clock();
    this._loop = this._loop.bind(this);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.enabled) {
        this.clock.getDelta();
        this._kick();
      }
    });
    this._kick();
  }

  _buildCells() {
    this.tiles = new TorusTiles(PC_COLORS);
    this.torus.add(this.tiles.mesh);
    this.uniforms = this.tiles.uniforms;

    const core = new THREE.Mesh(
      new THREE.TorusGeometry(R, TUBE * 0.93, 40, 112),
      new THREE.MeshStandardMaterial({
        color: 0x0b0614, roughness: 0.92, metalness: 0.08, side: THREE.DoubleSide, transparent: true,
      }),
    );
    core.rotation.x = Math.PI / 2;
    this.core = core;
    this.torus.add(core);
  }

  _buildDust() {
    const N = 320;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 4.5 + Math.random() * 14;
      const a = Math.random() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 12;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xe8c47f, size: 0.036, transparent: true, opacity: 0.18,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.scene.add(this.dust);
  }

  // Adapts camera & star framing cleanly for wide desktop vs portrait mobile.
  _poseFor(viewName) {
    const base = VIEWS[viewName] ?? VIEWS.menu;
    const wide = this.isDesktop;

    if (viewName === 'hero' && wide) {
      // Shift look left so torus floats gracefully in the right half of the desktop split hero!
      return { ...base, pos: [-1.4, 6.2, 10.2], look: [-2.05, 0.0, 0], fov: 38 };
    }
    if (viewName === 'starmenu' && wide) {
      return { ...base, pos: [0, 0, 9.4], starScale: 0.64, starX: -2.25, starY: 0.08 };
    }
    if (viewName === 'star' && wide) {
      return { ...base, pos: [0, 0, 9.4], starScale: 0.64, starX: -2.35, starY: 0.05 };
    }
    if ((viewName === 'play' || viewName === 'studio') && wide) {
      return { ...base, pos: [0, 8.2, 12.2], look: [0, 0.4, 0], fov: 40 };
    }
    return base;
  }

  // ------------------------------------------------------------- public API

  setEnabled(on) {
    this.enabled = !!on;
    const forceStar = !!VIEWS[this.view]?.star;
    this.canvas.style.opacity = (this.enabled || forceStar) ? '' : '0';
    if (this.enabled || forceStar) {
      this.clock.getDelta();
      this._kick();
    }
  }

  setView(name) {
    if (!VIEWS[name] || name === this.view) return;
    this.view = name;
    const forceStar = !!VIEWS[name]?.star;
    this.canvas.style.opacity = (this.enabled || forceStar) ? '' : '0';
    this._kick();
  }

  setSung(midiFloat) {
    if (midiFloat == null || !Number.isFinite(midiFloat)) {
      this.sung = null;
      this.levelTarget = 0;
      return;
    }
    this.sungMidi = midiFloat;
    const nearest = Math.round(midiFloat);
    const pc = ((nearest % 12) + 12) % 12;
    const closeness = 1 - Math.min(1, Math.abs(midiFloat - nearest) * 2);
    this.sung = { pc, closeness };
  }

  setTarget(pc) { this.target = pc == null ? null : ((pc % 12) + 12) % 12; }

  setScale(pcs) { this.scaleSet = pcs ? new Set(pcs.map((p) => ((p % 12) + 12) % 12)) : null; }

  flash(pc) {
    this.flashes[((pc % 12) + 12) % 12] = 1;
    this.burst = 0.85;
  }

  setLevel(rms) { this.levelTarget = Math.min(1, (rms || 0) * 8); }

  setHold(p) { this.holdTarget = Math.max(0, Math.min(1, p || 0)); }

  dragSpin(dx) { this.dragVel += dx * 0.0035; this._kick(); }

  celebrate() {
    this.uniforms.uWave.value = 1;
    this.waveSpeed = 2.6;
  }

  // Unified pointer tap raycaster:
  //   - In Mirror Star views -> picks exact labeled cell & shimmers its mirror twin
  //   - In Torus views -> picks exact Tonnetz tile pitch class!
  pickAtClientXY(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);

    if (VIEWS[this.view]?.star) {
      this.star.group.updateMatrixWorld(true);
      const hit = this.star.pickCell(this.raycaster.ray);
      return hit ? { kind: 'star', ...hit } : null;
    }

    if (this.torus.visible) {
      this.torus.updateMatrixWorld(true);
      const inv = this.torus.matrixWorld.clone().invert();
      const localRay = this.raycaster.ray.clone().applyMatrix4(inv);
      const pc = this.tiles.pickPitchClass(localRay);
      if (pc != null) return { kind: 'torus', pc };
    }
    return null;
  }

  // ------------------------------------------------------------- internals

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.isDesktop = w >= 880 && w / Math.max(1, h) > 1.1;
    const dpr = this.lowPower ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(Math.max(64, w / 2), Math.max(64, h / 2));
    this.camera.aspect = w / Math.max(1, h);
    this.portraitBoost = w < h ? Math.min(1.42, (h / w) * 0.74) : 1;
    this.camera.updateProjectionMatrix();
  }

  _kick() {
    if (!this._running) {
      this._running = true;
      requestAnimationFrame(this._loop);
    }
  }

  _loop() {
    const forceStar = !!VIEWS[this.view]?.star;
    if (document.hidden || (!this.enabled && !forceStar)) {
      this._running = false;
      return;
    }

    const dt = Math.min(0.05, this.clock.getDelta());
    const t = (this.time = (this.time ?? 0) + dt);
    const ease = (k) => 1 - Math.exp(-k * dt);

    const view = this._poseFor(this.view);
    const U_ = this.uniforms;

    // Gentle idle circle-of-fifths shimmer on the welcome hero.
    let demo = -1, demoAmt = 0;
    if (this.view === 'hero' && !this.sung) {
      const step = t / 1.8;
      demo = FIFTHS_ORDER[Math.floor(step) % 12];
      demoAmt = Math.sin(Math.PI * (step % 1)) ** 2;
    }

    this.level += (this.levelTarget - this.level) * ease(6);
    this.hold += (this.holdTarget - this.hold) * ease(5);
    this.burst *= Math.exp(-2.4 * dt);
    this.dim += ((view.dim ?? 0.6) - this.dim) * ease(3);
    U_.uDim.value = this.dim;

    for (let pc = 0; pc < 12; pc++) {
      let g = 0, p = 0;
      if (pc === demo) { g = 0.08 + 0.65 * demoAmt; p = 0.1 * demoAmt; }
      if (this.scaleSet?.has(pc)) { g = Math.max(g, 0.36); p = Math.max(p, 0.04); }
      if (this.target === pc) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
        g = Math.max(g, 0.35 + 0.3 * pulse);
        p = Math.max(p, 0.04 + 0.05 * pulse);
      }
      if (this.sung?.pc === pc) {
        const c = this.sung.closeness;
        const onTarget = this.target === pc;
        g = Math.max(g, (onTarget ? 1.15 : 0.78) * (0.45 + 0.55 * c));
        p = Math.max(p, (0.1 + 0.22 * c) * (0.6 + 0.55 * this.level));
      }
      g += this.flashes[pc] * 1.7;
      p += this.flashes[pc] * 0.48;
      this.flashes[pc] *= Math.exp(-2.5 * dt);
      this.glow[pc] += (g - this.glow[pc]) * ease(9);
      this.pop[pc] += (p - this.pop[pc]) * ease(this.flashes[pc] > 0.05 ? 14 : 7);
      U_.uGlow.value[pc] = this.glow[pc];
      U_.uPop.value[pc] = this.pop[pc];
    }

    U_.uOpen.value = Math.max(this.hold * 0.58, this.burst * 0.75);

    // Celebration wave
    const w = U_.uWave;
    if (w.value > 0.001) {
      U_.uWavePhase.value += dt * (this.waveSpeed ?? 2.6);
      w.value *= Math.exp(-0.45 * dt);
    } else {
      w.value = 0;
    }

    // Spin & vocal tilt
    const spinRate = (REDUCED_MOTION ? view.spin * 0.25 : view.spin)
      + this.level * 0.5 + this.burst * 1.0;
    this.spin += (spinRate - this.spin) * ease(2);
    this.dragVel *= Math.exp(-1.7 * dt);
    this.torus.rotation.y += (this.spin + this.dragVel) * dt;

    const tiltGoal = this.view === 'inside' || !this.sung ? 0
      : Math.max(-0.32, Math.min(0.32, ((this.sungMidi ?? 62) - 62) / 24 * 0.45));
    this.tilt += (tiltGoal - this.tilt) * ease(2.5);
    this.torus.rotation.x = this.tilt;
    this.torus.scale.setScalar(
      (1 + (REDUCED_MOTION ? 0 : 0.012 * Math.sin(t * 0.9)) + this.level * 0.04)
      * (1 - 0.35 * this.starMix),
    );
    U_.uTime.value = t;
    this.dust.rotation.y -= dt * 0.01;

    let pos, look;
    if (this.view === 'inside') {
      this.insideAngle += dt * (REDUCED_MOTION ? 0.03 : 0.16);
      const a = this.insideAngle - this.torus.rotation.y;
      pos = new THREE.Vector3(Math.cos(a) * R, 0.06, Math.sin(a) * R);
      const ahead = a + 0.6;
      look = new THREE.Vector3(Math.cos(ahead) * R, 0.0, Math.sin(ahead) * R);
    } else {
      pos = new THREE.Vector3(...view.pos);
      look = new THREE.Vector3(...view.look);
      if (!REDUCED_MOTION && !view.star) pos.x += Math.sin(t * 0.21) * 0.2;
    }

    const k = ease(this.view === 'inside' ? 1.5 : 3.2);
    this.camPos.lerp(pos, k);
    this.camLook.lerp(look, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    const fov = view.fov * (this.view === 'inside' || view.star ? (this.isDesktop ? 1 : this.portraitBoost * 0.92) : this.portraitBoost);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * ease(3.5);
      this.camera.updateProjectionMatrix();
    }

    const inside = this.view === 'inside';
    this.scene.fog.density = inside ? 0.09 : 0.042;
    this.core.visible = !(inside && this.camPos.distanceTo(pos) < 2.5);
    this.lamp.position.copy(this.camPos);
    this.lamp.intensity += ((inside ? 2.2 : 0) - this.lamp.intensity) * ease(2);

    this._updateStar(dt, t, view, ease);

    if (this.lowPower) this.renderer.render(this.scene, this.camera);
    else this.composer.render(dt);

    this._watchFrameRate();
    requestAnimationFrame(this._loop);
  }

  _updateStar(dt, t, view, ease) {
    const goal = view.star ?? 0;
    this.starMix += (goal - this.starMix) * ease(goal ? 5.0 : 8.0);
    if (!goal && this.starMix < 0.02) this.starMix = 0;
    const m = this.starMix;
    const fade = Math.max(0, 1 - m * 2.2);
    this.torus.visible = fade > 0.01 && this.enabled;
    this.tiles.material.opacity = fade;
    this.core.material.opacity = fade;

    const g = this.star.group;
    this._starScale = view.starScale ?? this._starScale ?? 0.72;
    this._starX = view.starX ?? this._starX ?? 0;
    this._starY = view.starY ?? this._starY ?? 0;

    const sc = this._starScale * (0.72 + 0.28 * m);
    g.scale.setScalar(g.scale.x + (sc - g.scale.x) * ease(4));
    g.position.x += (this._starX - g.position.x) * ease(4);
    g.position.y += (this._starY - g.position.y) * ease(4);
    if (!REDUCED_MOTION) {
      g.rotation.x = Math.sin(t * 0.28) * 0.07;
      g.rotation.y = Math.sin(t * 0.21) * 0.1;
    }
    this.star.update(dt, t, this.sung, m);
  }

  _watchFrameRate() {
    if (this.lowPower || this.fpsDone) return;
    const now = performance.now();
    this.fpsT0 ??= now + 800;
    if (now < this.fpsT0) return;
    this.fpsFrames = (this.fpsFrames ?? 0) + 1;
    if (now - this.fpsT0 < 2200) return;
    this.fpsDone = true;
    if ((this.fpsFrames * 1000) / (now - this.fpsT0) < 35) {
      this.lowPower = true;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.scene.environment = null;
      this.tiles.material.metalness = 0.45;
      this.tiles.material.roughness = 0.45;
    }
  }
}
