# Lori’s Singing Game 🎶

A sight-singing conservatory in your browser and on Android: see a note or musical phrase on an engraved staff, sing it, and watch your voice align in real time on both the staff and a continuous pitch contour ribbon.

## Highlights (v2.0)

- **Studio-Grade Vocal Pitch Engine (`js/pitch.js`)** — FFT-accelerated exact YIN pitch detection (4096-sample window, bandpass mic conditioning, adaptive ambient noise floor) immune to vocal harmonic octave jumps, with vibrato-aware pitch centering so trained and beginner voices alike lock cleanly.
- **Live Ghost Note on the Staff + Continuous Pitch Ribbon (`js/staff.js`, `js/scalestaff.js`, `js/pitchribbon.js`)** — Watch a real-time ghost pitch marker glide directly up and down the engraved musical staff alongside a HiDPI scrolling pitch contour showing slides, vibrato, exact sung note/cents readout, and live mic input level. Challenge mode hides all visual guides for pure sing-by-ear training.
- **Sample-Accurate Audio & Tonic Drone (`js/instruments.js`)** — Salamander Grand Piano samples (plus warm E-piano and soft flute) routed through subtle procedural concert-hall reverb and a soft dynamics limiter, with instant playback cancellation, harmonic in-key reward chimes, and a toggleable warm tonic drone.
- **Key-Aware 6-Level Sight-Singing Curriculum (`js/game.js`)** — Automatically chooses the best vocal key for your range:
  1. *First Steps* — True 5-note `do–re–mi–fa–sol` major pentachord
  2. *Full Octave* — Complete major scale with authentic key signatures
  3. *Triads & Skips* — Chord tones and melodic skips
  4. *Sharps & Flats* — Both rising sharps and falling flats
  5. *Interval Ear* — Named musical intervals (`Major 3rd`, `Perfect 5th`, etc.)
  6. *Sight-Singing Melodies* — Full musical phrases on a scrolling multi-note staff
- **Free Sing & Guided Vocal Warm-Up Studio (`js/keyboard.js`, `js/theory.js`)** — Live pitch mirror with auto-clef staff, tonic drone selector, 2-octave tappable Salamander piano keyboard, and 4 guided voice-teacher warm-ups that step smoothly up by half-steps.
- **Scales & Modes (`js/theory.js`)** — 14 essential scales and church modes across all 12 keys with smart enharmonic root selection and authentic ascending/descending Melodic Minor.
- **Elevated 3D Note Torus & Interactive Mirror Star (`js/torus3d.js`, `js/star3d.js`, `js/mirror.js`)** — Instant-ready hexagonal Tonnetz torus (drag to spin, tap any tile to play its exact pitch class) and a crisp, HiDPI interactive Mirror Star around D (tap any cell to hear it and shimmer its mirror twin across D; light all 7 lines to unlock the **AUM finale**).
- **Progress Insights & Practice Streaks (`js/progress.js`)** — Daily practice streaks, note-by-note cents accuracy breakdown (tap any note pill to replay it), strongest & focus notes, and session history.
- **Installable & Offline** — PWA + Capacitor Android `.apk` with clean `SKIP_WAITING` update handshake; zero-bundler ES modules with vendored Three.js r170 and local piano samples.

## Playing It

**Website:** <https://thorhale.github.io/Lori-s-singing-game/>

**Android app (.apk) — always the newest version:**
<https://thorhale.github.io/Lori-s-singing-game/lori-singing-game.apk>
(also on the [Android app release](https://github.com/thorhale/Lori-s-singing-game/releases/tag/android)).

### Installing on a Phone

- **Android app:** open the `.apk` link above on the phone, tap the download, and allow installing from your browser if asked. Later versions install directly over it while keeping your saved progress.
- **Android (Chrome PWA):** open the website → ⋮ → *Install app*.
- **iPhone (Safari):** open the website → Share → *Add to Home Screen*.

## Development & Testing

```bash
# Run unit, DSP (FFT-YIN), music theory, symmetry & analytics tests
npm test

# Build deployable site into www/ (stamps version + precache manifest + verifies imports)
npm run build

# Serve locally
python3 -m http.server 8000 --directory www
```

### Test Mode URL Flags

- `?test=1` replaces the microphone with a controllable test synthesizer (supporting vibrato and harmonics) and exposes `window.__test`.
- `?range=55-74` pre-seeds the stored vocal range (MIDI numbers).

### Keyboard Shortcuts (Desktop)

- `Space` — Replay reference note
- `H` — Hear home chord / scale
- `D` — Toggle tonic drone
- `S` — Skip note
- `Esc` — Close modal or navigate back

## Credits

- Piano samples: [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander/) by Alexander Holm, CC-BY.
- Clef glyphs: public-domain SVGs from Wikimedia Commons.
- Mirror Star concept: Áureo Puerta Carreño, *The Secret Pattern of Music* (thesecretpatternofmusic.com).
- 3D rendering: [Three.js](https://threejs.org) r170 (MIT), vendored.
- Typography: Cormorant Garamond & Plus Jakarta Sans (Google Fonts, OFL).
