# Lori’s Singing Game 🎶

A sight-singing game: a note appears on the musical staff, you sing it, and the
game listens through the microphone and tells you whether to go higher or lower
until you nail it.

## Features

- **Teaches like a music teacher** — each round opens with the home chord
  (do–mi–sol–do) so the ear knows the key; note names come with do-re-mi
  syllables; singing the right note in the wrong octave gets “right note —
  an octave higher/lower”; and **Challenge** mode (Settings) hides the tuner
  so you sing by ear.
- **Real pitch detection** — autocorrelation-based detection tuned for the
  singing voice, with a live tuner meter and gentle “a little higher / lower”
  guidance.
- **Real piano reference tones** — sampled from the Salamander Grand Piano, so
  the note you hear sounds like an actual piano (with a warm e-piano and a soft
  flute as alternatives in Settings).
- **Range finder** — sing your lowest and highest comfortable notes once, and
  every exercise stays inside *your* voice.
- **Four levels** — from five stepwise notes to leaps, and finally sharps and
  flats. Earn stars, unlock the next level, and beat your best score.
- **Note names always shown** — every note is labeled while you learn the
  staff positions.
- **The Note Torus** — a live 3D backdrop (Three.js with a bloom glow). Its
  surface is a hexagonal *Tonnetz*: one step around the ring is a perfect
  fifth, one step across the tube is a major third, and that lattice really
  does close up into a donut. Sing a note and every cell of that note lights
  up; the note you're aiming for pulses, a scale's notes glow while you
  practise it, and finishing a round flies the camera inside the torus.
  Slow devices automatically drop the glow; devices without WebGL get a plain
  dark background.
- **The Mirror Star** — a six-pointed star of hexagon cells with D at its
  centre. On a piano the black keys are arranged symmetrically around D (and
  G♯/A♭), so each line on the star starts at D, climbs one side with sharps
  and falls down the mirror side with flats: chromatic, whole tones, minor
  thirds, major thirds, fifths & fourths, the tritone on the mirror axis, and
  **chord twins** — D major mirrored around D is G minor, the fold that pairs
  every major chord with a minor one.
  Both sides meet again (mostly on G♯ = A♭). Sing a line and its cells light
  up one by one; light all seven to unlock the **AUM finale**, where every line
  sounds faster and faster until they fuse into one hum on D and the star
  folds back into the torus.
- **Installable & offline** — an Android app (.apk), or install the website
  from Chrome/Safari; everything (piano samples included) is cached so it plays
  without a network, and new versions arrive automatically.
- Plain HTML, CSS and JavaScript; the only "build" is `npm run build`, which
  copies the site into `www/` and stamps the version. Three.js is vendored in
  `vendor/three/` (MIT), so it works offline too.

## Playing it

**Website:** <https://thorhale.github.io/Lori-s-singing-game/>

**Android app (.apk) — always the newest version:**
<https://thorhale.github.io/Lori-s-singing-game/lori-singing-game.apk>
(also on the [Android app release](https://github.com/thorhale/Lori-s-singing-game/releases/tag/android);
the website copy is the one to use on a phone — github.com links often open in
the GitHub app or an in-app browser and never download).

### Installing on a phone

- **Android app:** open the .apk link above on the phone, tap the download,
  and allow installing from your browser if Android asks. Later versions install
  right over it (your progress stays).
- **Android, from Chrome instead:** open the website → ⋮ → *Install app*. It
  becomes a real app in the app drawer and works offline. (The welcome screen
  also offers both.)
- **iPhone (Safari):** open the website → Share → *Add to Home Screen*.

Tips: sing “oooh” or “aaah” with a steady tone, in a quiet room, and keep the
device fairly close.

### How updates reach you (same scheme as the Psychro planner)

- Every merge to `main` runs `.github/workflows/deploy.yml`: `npm run build`
  assembles `www/`, stamps the version + commit into `sw.js` (so the offline
  cache gets a new name), generates and verifies the offline file list, and
  publishes to Pages. An installed web app downloads the new version in the
  background and shows **“A new version is ready — Reload”**.
- `.github/workflows/native.yml` wraps the same `www/` in the Capacitor
  Android project (`android/`) and publishes the .apk to the
  [Android app release](https://github.com/thorhale/Lori-s-singing-game/releases/tag/android),
  which is what the link above always points to.
- **One-time setup:** Settings → Pages → Source: **GitHub Actions** (as for
  Psychro). Until then Pages serves the repo straight from the branch, which
  still works — `sw.js` falls back to refreshing in the background.
- **Signing:** Android only installs an update over the old app when both use
  the same key. The workflow uses the `ANDROID_KEYSTORE_BASE64` secret if you
  add one (plus `ANDROID_KEYSTORE_PASSWORD`, key alias `lori`); otherwise
  GitHub generates one key and keeps it in its build cache. If that cache
  expires (about 7 days without a build), the release notes say so.

To run locally: `python3 -m http.server` in the repo folder, then open
`http://localhost:8000` (raw, unbuilt) — or `npm run build` and serve `www/`.

## Development notes

- `?test=1` replaces the microphone with a controllable oscillator and exposes
  `window.__test` hooks — handy for trying the game without singing.
- `?range=55-74` pre-seeds the stored vocal range (MIDI numbers).
- Test mode also exposes `__test.showMirror()`, `__test.startMirrorLine('fifths')`
  and `__test.playFinale()`.
- Code map: `js/torus3d.js` (3D scene, torus, bloom), `js/star3d.js` (the
  Mirror Star), `js/mirror.js` (the interval lines and their spellings),
  `js/pwa.js` (offline, update checks, install offer), `sw.js` (offline cache),
  `scripts/build.mjs` (builds `www/`), `android/` (Capacitor Android app).

## Credits

- Piano samples: [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander/)
  by Alexander Holm, CC-BY, via the Tone.js audio collection.
- Clef glyphs: public-domain SVGs from Wikimedia Commons.
- Star and mirror idea: Áureo Puerta Carreño, *The Secret Pattern of Music*
  (thesecretpatternofmusic.com).
- 3D rendering: [Three.js](https://threejs.org) r170 (MIT), vendored.
- Fonts: Cinzel, Cormorant Garamond and Inter from Google Fonts (OFL).
