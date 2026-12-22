// Cache-busting for GitHub Pages (which tells browsers to reuse files for 10 minutes).
// Writes a version hash of all game code + data into index.html's import map, so every
// module is fetched as `src/x.js?v=<hash>`: a reloaded page never mixes new and old files.
//   node tools/stamp.mjs          update index.html
//   node tools/stamp.mjs --check  exit 1 if index.html is out of date
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const files = walk(join(ROOT, 'src')).filter((f) => f.endsWith('.js')).sort();
const hash = createHash('sha256');
for (const f of [...files, join(ROOT, 'layout/town.json')]) hash.update(relative(ROOT, f)).update(readFileSync(f));
const v = hash.digest('hex').slice(0, 10);

const THREE_V = '0.187.0';
const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_V}`;
// (The minified files, less than half the download. They import the full-size core and tsl files
// by name, so those names are pointed at the minified ones as well.)
const imports = {
  three: `${CDN}/build/three.module.min.js`,
  'three/webgpu': `${CDN}/build/three.webgpu.min.js`,
  'three/tsl': `${CDN}/build/three.tsl.min.js`,
  [`${CDN}/build/three.core.js`]: `${CDN}/build/three.core.min.js`,
  [`${CDN}/build/three.tsl.js`]: `${CDN}/build/three.tsl.min.js`,
  'three/addons/': `${CDN}/examples/jsm/`,
};
for (const f of files) { const rel = './' + relative(ROOT, f); imports[rel] = `${rel}?v=${v}`; }
const map = `<script type="importmap">\n${JSON.stringify({ imports }, null, 2)}\n</script>`;

// Everything the game will import, asked for at once. (Otherwise the browser finds out about each file
// only when it has read the one that imports it: a round trip to the server for every level of that.)
const seen = new Set(), addons = new Set();
const visit = (f) => {
  if (seen.has(f)) return;
  seen.add(f);
  for (const [, spec] of readFileSync(f, 'utf8').matchAll(/(?:from |import\(|import )'([^']+)'/g)) {
    if (spec.startsWith('three/addons/')) addons.add(imports['three/addons/'] + spec.slice('three/addons/'.length));
    else if (spec.startsWith('.') && !spec.endsWith('/post.js')) visit(join(dirname(f), spec));   // (post.js: only without WebGPU)
  }
};
visit(join(ROOT, 'src/main.js'));
const build = ['module', 'webgpu', 'tsl', 'core'].map((n) => `${CDN}/build/three.${n}.min.js`);
const preload = `<!-- preload -->\n${[...build, ...addons, ...[...seen].map((f) => `./${relative(ROOT, f)}?v=${v}`)].map((u) => `<link rel="modulepreload" href="${u}">`).join('\n')}\n<link rel="preload" as="fetch" crossorigin href="layout/town.json?v=${v}">\n<!-- /preload -->`;

const htmlPath = join(ROOT, 'index.html');
const html = readFileSync(htmlPath, 'utf8');
const next = html
  .replace(/<script type="importmap">[\s\S]*?<\/script>/, map)
  .replace(/<!-- preload -->[\s\S]*?<!-- \/preload -->/, preload)
  .replace(/<script type="module" src="[^"]*"><\/script>/, `<script type="module" src="./src/main.js?v=${v}"></script>`);
// The studio pages import the same modules, so they get the same map.
const pages = ['studio.html', 'materials.html', 'rig.html'].map((f) => join(ROOT, f)).map((f) => [f, readFileSync(f, 'utf8')]);
const pageNext = pages.map(([f, h]) => [f, h, h.replace(/<script type="importmap">[\s\S]*?<\/script>/, map)]);
if (process.argv.includes('--check')) {
  if (next !== html || pageNext.some(([, h, n]) => h !== n)) { console.error(`pages are not stamped for the current code (v=${v}). Run: node tools/stamp.mjs`); process.exit(1); }
  console.log(`stamp OK (v=${v})`);
} else {
  for (const [f, , n] of pageNext) writeFileSync(f, n);
  writeFileSync(htmlPath, next);
  console.log(`stamped v=${v} for ${files.length} modules`);
}
