// Assembles the deployable site into www/ — the single artifact that both the
// GitHub Pages deploy and the Android app (Capacitor) ship. No bundler: the app
// is plain ES modules, so "building" is copying plus two stamps:
//
//   1. sw.js gets the build version (package.json version + git SHA) as its
//      cache name, so every deploy invalidates the old offline cache by itself
//      and installed copies pick up the new version automatically.
//   2. sw.js gets the full precache list, generated from what is actually in
//      www/, so a new file can never be forgotten from the offline cache.
//
// It then verifies the result: every precached path exists, no placeholder
// survived, and every local module import resolves.
//
// Usage: node scripts/build.mjs   (or: npm run build)

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');

// What the site is made of. Everything else in the repo (android/, scripts/,
// docs) stays out of the deploy.
const INCLUDE = ['index.html', 'manifest.webmanifest', 'css', 'js', 'vendor', 'assets', 'icons'];

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const sha = (process.env.GITHUB_SHA || gitSha()).slice(0, 7);
const version = `${pkg.version}-${sha}`;

function gitSha() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(); }
  catch { return 'nogit00'; }
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const fail = (msg) => { console.error(`build: ${msg}`); process.exit(1); };

// --- copy
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const name of INCLUDE) {
  if (!existsSync(join(root, name))) fail(`missing ${name}`);
  cpSync(join(root, name), join(out, name), { recursive: true });
}

// --- stamp index.html (shown in Settings, so an update can be confirmed)
const indexPath = join(out, 'index.html');
writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replaceAll('__BUILD_VERSION__', version));

// --- stamp sw.js with the version and the generated precache list
const files = walk(out)
  .map((p) => './' + relative(out, p).split(sep).join('/'))
  .filter((p) => !p.endsWith('.DS_Store'))
  .sort();
const precache = ['./', ...files];
let sw = readFileSync(join(root, 'sw.js'), 'utf8');
if (!sw.includes("'__BUILD_VERSION__'") || !sw.includes('/*__PRECACHE__*/')) {
  fail('sw.js is missing its __BUILD_VERSION__ or /*__PRECACHE__*/ placeholder');
}
sw = sw
  .replace("'__BUILD_VERSION__'", JSON.stringify(version).replaceAll('"', "'"))
  .replace('/*__PRECACHE__*/', precache.map((p) => JSON.stringify(p)).join(',\n  '));
writeFileSync(join(out, 'sw.js'), sw);

// --- verify
for (const p of precache) {
  if (p !== './' && !existsSync(join(out, p))) fail(`precache path does not exist: ${p}`);
}
for (const p of walk(out).filter((f) => /\.(html|js)$/.test(f))) {
  if (p.endsWith(`${sep}three.module.min.js`)) continue; // vendored, minified
  const text = readFileSync(p, 'utf8');
  if (text.includes('__BUILD_VERSION__')) fail(`unstamped placeholder left in ${relative(out, p)}`);
  for (const m of text.matchAll(/(?:import|from)\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    if (!existsSync(join(dirname(p), m[1]))) fail(`${relative(out, p)} imports missing ${m[1]}`);
  }
}

console.log(`build: www/ ready — version ${version}, ${files.length} files, ${precache.length} precached`);
