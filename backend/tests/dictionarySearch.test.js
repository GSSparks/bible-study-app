import { mkdtemp, mkdir, writeFile, rm, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildIndex, searchIndex, describe as parseEntry } from '../src/services/dictionaryIndex.js';
import { bootstrapTestAdmin, createAuthAgent, createTestUser, getApp, loginAs } from './helpers.js';

let dir;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'dict-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

it('indexes natural numbers, TEI, Hebrew, Latin aliases, headings and full text', async () => {
  const file = path.join(dir, 'index');
  await buildIndex(file, [
    { key: '00026', raw: '<orth>ἀγάπη</orth><orth type="writing">ignore</orth><orth type="trans">agapē</orth><pron>skip</pron><def>from 2; love &amp; care</def>' },
    { key: '00002', raw: 'G26 ' + 'test '.repeat(60) + 'love midnight' },
    { key: 'H430', raw: " 430  'elohiym  phonetic\n\nplural of 3; divinity" },
    { key: 'H1', lemma: 'אָב', transliteration: 'ab', raw: 'parent' },
    { key: 'Abraham', raw: '<b>Abraham</b> Father of many' },
    { key: 'G907', title: 'DIP · BAPTIZE', raw: 'immersing' },
  ], 'G');
  const find = q => searchIndex(file, q, 0);
  for (const q of ['G26', 'g0026', '26', 'αγαπη', 'ἀγάπη', 'agapē', 'agape', 'love']) {
    expect(find(q)[0]).toMatchObject({ key: '00026', lemma: 'ἀγάπη', preview: 'love & care' });
  }
  expect(find('G26')).toHaveLength(1);
  expect(find('H26')).toHaveLength(0);
  expect(find('אב')[0].key).toBe('H1');
  expect(find('elohim')[0]).toMatchObject({ strong: 'H430', preview: 'divinity' });
  expect(find('abra')[0].preview).toBe('Father of many');
  expect(find('baptize')[0].key).toBe('G907');
  expect(find('midn')[0].key).toBe('00002');
  expect(find('').filter(r => r.strong.startsWith('G')).map(r => r.strong)).toEqual(['G2', 'G26', 'G907']);
  expect(find('%" OR 1=1 --')).toEqual([]);
});

it('falls back to safe text for incomplete, unsupported and empty entries', () => {
  expect(parseEntry({ key: 'A', raw: null }).preview).toBe('');
  expect(parseEntry({ key: 'B', raw: '<script>bad()</script><unknown>Meaning</unknown>' }).preview).toBe('Meaning');
  expect(parseEntry({ key: 'C', raw: '<orth>broken' }).preview).toBe('broken');
});

it('builds, reuses, invalidates and removes only disposable Markdown indexes', async () => {
  vi.resetModules();
  vi.stubEnv('SWORD_MODULES_PATH', dir);
  vi.stubEnv('MD_MODULES_PATH', dir);
  vi.doMock('../src/services/builtinLexiconService.js', () => ({ DATA_DIR: dir, isBuiltinModuleCode: () => false }));
  try {
    const { refreshDictionaries, searchDictionary } = await import('../src/services/dictionarySearch.js');
    const folder = path.join(dir, 'fixture');
    const cache = path.join(dir, '.dictionary-index');
    await mkdir(folder);
    await writeFile(path.join(folder, 'module.json'), '{"type":"DICT"}');
    const input = path.join(folder, 'word.md');
    await writeFile(input, '## Sample\nfirst meaning');
    await refreshDictionaries();
    const [file] = await readdir(cache);
    const mtime = async () => (await stat(path.join(cache, file))).mtimeMs;
    const before = await mtime();
    await refreshDictionaries();
    expect(await mtime()).toBe(before);
    const find = q => searchDictionary('md:fixture', q, 0, () => []);
    expect((await find('first')).results[0].key).toBe('Sample');
    await writeFile(path.join(cache, file), 'damaged index');
    expect((await find('first')).keysOnly).toBe(true);
    await vi.waitFor(async () => expect((await find('first')).results[0]?.key).toBe('Sample'), { timeout: 5000 });
    await writeFile(input, '## Sample\nchanged definition');
    await refreshDictionaries();
    expect((await find('first')).results).toEqual([]);
    expect((await find('changed')).results).toHaveLength(1);
    await rm(folder, { recursive: true });
    await refreshDictionaries();
    expect(await readdir(cache)).toEqual([]);
  } finally {
    vi.doUnmock('../src/services/builtinLexiconService.js');
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('enforces personal ownership and hidden module restrictions for search', async () => {
  const app = await getApp();
  const admin = createAuthAgent(app);
  const owner = await bootstrapTestAdmin(admin);
  const other = createAuthAgent(app);
  const { savePersonalEntry } = await import('../src/services/personalModuleService.js');
  const { setModuleAvailability } = await import('../src/services/moduleVisibilityService.js');
  const { moduleCode } = await savePersonalEntry({ userId: owner.id, type: 'DICT', key: 'G26', title: 'Sample', body: 'Private meaning' });
  const url = '/api/dictionary/' + moduleCode + '/search?q=meaning';
  await other.get(url).expect(401);
  await createTestUser(admin, { username: 'reader' });
  await loginAs(other, 'reader', 'userpass123');
  await other.get(url).expect(404);
  expect((await admin.get(url).expect(200)).body.results[0].preview).toBe('Private meaning');
  await setModuleAvailability('Hidden', false);
  await other.get('/api/dictionary/Hidden/search').expect(404);
});
