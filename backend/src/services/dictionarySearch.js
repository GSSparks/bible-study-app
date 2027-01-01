import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { swordService } from './swordService.js';
import { DATA_DIR, isBuiltinModuleCode } from './builtinLexiconService.js';
import { listMdModules, mdDirName, isMdModuleCode, MD_MODULES_PATH } from './mdModuleService.js';
import { Worker } from 'node:worker_threads';
import { fold, latin, pageSize, strongKey } from './dictionaryIndex.js';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/indexDictionary.js', import.meta.url));
const home = config.swordModulesPath;
// Outside the publicly served .sword directory, inside the existing persistent mount.
const cache = path.join(home, '.dictionary-index');
const ready = new Map();
const prefixes = new Map();
let revision = 0;
let running = false;

async function source(code) {
  let dir, prefix = '', conf = '';
  if (isBuiltinModuleCode(code)) dir = path.join(DATA_DIR, code.slice(8));
  else if (isMdModuleCode(code)) dir = path.join(MD_MODULES_PATH, mdDirName(code));
  else {
    const root = path.join(home, process.platform === 'win32' ? 'sword' : '.sword');
    const mods = path.join(root, 'mods.d');
    const name = (await readdir(mods)).find(f => f.toLowerCase() === code.toLowerCase() + '.conf');
    if (name) conf = await readFile(path.join(mods, name), 'utf8');
    const data = conf.match(/^DataPath\s*=\s*(.+)$/im)?.[1]?.trim();
    const location = path.resolve(root, data || 'modules/lexdict');
    if (!location.startsWith(root + path.sep)) throw new Error('Invalid dictionary path');
    dir = (await stat(location).catch(() => null))?.isDirectory() ? location : path.dirname(location);
    if (/^Feature\s*=\s*GreekDef\s*$/im.test(conf)) prefix = 'G';
    if (/^Feature\s*=\s*HebrewDef\s*$/im.test(conf)) prefix = 'H';
  }
  const hash = createHash('sha256').update(JSON.stringify([3, code, conf]));
  for (const name of (await readdir(dir)).sort()) {
    const info = await stat(path.join(dir, name));
    hash.update(JSON.stringify([name, info.size, info.mtimeMs]));
  }
  return { file: path.join(cache, hash.digest('hex') + '.sqlite'), prefix };
}

async function reconcile(version) {
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const codes = [...swordService.listInstalledModules('DICT'), ...await listMdModules('DICT')].map(m => m.name);
  for (const dir of await readdir(DATA_DIR).catch(() => [])) {
    try {
      const meta = JSON.parse(await readFile(path.join(DATA_DIR, dir, 'module.json'), 'utf8'));
      if (meta.type === 'DICT') codes.push('builtin:' + dir);
    } catch { /* not a lexicon */ }
  }
  const old = new Set(await readdir(cache));
  const queue = [];
  for (const code of codes) {
    if (version !== revision) return;
    try {
      const { file, prefix } = await source(code);
      if (version !== revision) return;
      prefixes.set(code, prefix);
      if (old.delete(path.basename(file))) ready.set(code, file);
      else queue.push({ code, file, prefix });
    } catch { console.warn('Dictionary source unavailable for indexing'); }
  }
  for (const name of old) {
    if (/^[a-f0-9]{64}\.sqlite(?:\.tmp)?$/.test(name)) await unlink(path.join(cache, name));
  }
  for (const { code, file, prefix } of queue) {
    if (version !== revision) return;
    try {
      await run(process.execPath, ['--max-old-space-size=256', script, code, file + '.tmp', home, prefix],
        { timeout: 900000, windowsHide: true });
      if (version !== revision) return;
      await rename(file + '.tmp', file);
      if (version !== revision) return;
      ready.set(code, file);
      if (!worker) void queryIndex(file, '', 0);
    } catch {
      console.warn('Dictionary indexing failed. Key browsing remains available.');
    }
  }
}

// Coalesce concurrent installation notifications and discard superseded builds.
export async function refreshDictionaries() {
  revision++;
  ready.clear();
  prefixes.clear();
  if (running) return;
  running = true;
  let version;
  do {
    version = revision;
    try { await reconcile(version); }
    catch { console.warn('Dictionary index unavailable. Using key browsing.'); }
  } while (revision !== version);
  running = false;
  if (ready.size && !worker) void queryIndex(ready.values().next().value, '', 0);
}

// SQLite is synchronous. Serialize searches off the reader's event loop.
let worker;
const pending = new Map();
let sequence = 0;
function queryIndex(file, q, offset) {
  if (!worker) {
    // The parent can be running with stdin-only flags such as --input-type.
    worker = new Worker(new URL('../scripts/queryDictionary.js', import.meta.url), { execArgv: [] });
    worker.on('message', ({ id, result }) => {
      pending.get(id)?.(result);
      pending.delete(id);
      if (!pending.size) worker.unref();
    });
    worker.on('error', () => console.warn('Dictionary search worker failed'));
    worker.on('exit', () => {
      worker = null;
      for (const resolve of pending.values()) resolve(null);
      pending.clear();
    });
  }
  return new Promise(resolve => {
    const id = ++sequence;
    pending.set(id, resolve);
    worker.ref();
    worker.postMessage({ file, q, offset, id });
  });
}

export function dictionaryStrongKey(code, key) {
  return strongKey(key, prefixes.get(code));
}

export async function searchDictionary(code, q, offset, loadKeys) {
  const file = ready.get(code);
  if (file) {
    if (pending.size >= 32) throw Object.assign(new Error('Search busy'), { status: 503 });
    const result = await queryIndex(file, q, offset);
    if (result?.rows && ready.get(code) === file) {
      const { rows, numbered } = result;
      return { numbered, results: rows.slice(0, pageSize), more: rows.length > pageSize };
    }
    if (result?.rebuild && ready.get(code) === file) {
      ready.delete(code);
      await unlink(file).catch(() => {});
      void refreshDictionaries();
    }
  }
  const query = fold(q);
  const identify = key => dictionaryStrongKey(code, key);
  const keys = await loadKeys();
  const numbered = Boolean(prefixes.get(code)) || keys.some(identify);
  const exact = numbered && /^[gh]?\d+$/.test(query);
  const targets = [strongKey(q, 'G'), strongKey(q, 'H')].filter(Boolean);
  const matches = keys.filter(key => exact
    ? targets.includes(identify(key)) || fold(key) === query
    : !query || fold(key).includes(query) || latin(key).includes(query));
  const rank = key => fold(key) === query ? 0 : 1;
  const collator = new Intl.Collator('en', { numeric: true });
  matches.sort((a, b) => (query && rank(a) - rank(b)) || collator.compare(a, b));
  const results = matches.slice(offset, offset + pageSize).map(key => ({ key, strong: identify(key) }));
  return { numbered, results, more: matches.length > offset + pageSize, keysOnly: true, indexing: running };
}
