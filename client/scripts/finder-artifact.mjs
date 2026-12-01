// Builds the standalone Line Finder for publishing as a claude.ai artifact.
//
//   node scripts/finder-artifact.mjs        (npm run finder:artifact)
//
// 1. Downloads the small card art of every card in the deck files (once; kept in .finder-art/,
//    which git ignores) because an artifact page can't load images from other sites.
// 2. Builds vite.artifact.config.ts into dist-artifact/ and renames its page to index.html.
// 3. Writes .finder-art/publish.json: the [{ as, path }] list of every file to publish.

import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const client = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const filesDir = join(client, 'src/finder/deck/files');
const artDir = join(client, '.finder-art/public/cards');
const outDir = join(client, 'dist-artifact');

// Every passcode named in a deck file, its card facts, or the shared staples and hand traps.
const passcodes = new Set();
const walk = (v) => {
  if (Array.isArray(v)) return v.forEach(walk);
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if ((k === 'passcodes' || k === 'passcode') && x != null) [x].flat().forEach((p) => Number.isInteger(p) && passcodes.add(p));
      else walk(x);
    }
  }
};
for (const f of readdirSync(filesDir)) if (f.endsWith('.json')) walk(JSON.parse(readFileSync(join(filesDir, f), 'utf8')));

mkdirSync(artDir, { recursive: true });
const missing = [...passcodes].filter((p) => !existsSync(join(artDir, `${p}.jpg`)));
const failed = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// YGOPRODeck asks for no more than 20 requests a second: 4 at a time with a pause stays well under.
for (let i = 0; i < missing.length; i += 4) {
  await Promise.all(missing.slice(i, i + 4).map(async (p) => {
    try {
      const res = await fetch(`https://images.ygoprodeck.com/images/cards_small/${p}.jpg`);
      if (!res.ok) throw new Error(String(res.status));
      writeFileSync(join(artDir, `${p}.jpg`), Buffer.from(await res.arrayBuffer()));
    } catch (e) { failed.push(`${p} (${e.message})`); }
  }));
  await sleep(300);
}
console.log(`card art: ${passcodes.size} cards, ${missing.length - failed.length} downloaded, ${failed.length} missing`);
if (failed.length) console.log(`  no art (shown as a name instead): ${failed.join(', ')}`);

execSync('npx vite build --config vite.artifact.config.ts', { cwd: client, stdio: 'inherit' });
renameSync(join(outDir, 'finder-artifact.html'), join(outDir, 'index.html'));

const list = [];
const collect = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) collect(p);
    else list.push({ as: relative(outDir, p).split('\\').join('/'), path: p });
  }
};
collect(outDir);
const bytes = list.reduce((s, f) => s + statSync(f.path).size, 0);
writeFileSync(join(client, '.finder-art/publish.json'), JSON.stringify(list, null, 1));
console.log(`dist-artifact: ${list.length} files, ${(bytes / 1048576).toFixed(1)} MiB; list in .finder-art/publish.json`);
