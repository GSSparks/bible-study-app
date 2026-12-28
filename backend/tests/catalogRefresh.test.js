import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { CATALOG_INTERVAL_MS, CATALOG_RETRY_MS, scheduleCatalogRefresh } from '../src/services/catalogRefresh.js';
import { createESwordCatalog } from '../src/services/eswordLibraryService.js';
import { createSwordCatalog, recoverSwordCatalog, refreshRepositorySources } from '../src/services/swordCatalog.js';
import { SwordService } from '../src/services/swordService.js';

const swordDir = process.platform === 'win32' ? 'sword' : '.sword';
const catalogPath = (home) => path.join(home, swordDir, 'InstallMgr');
const statePath = (home) => path.join(catalogPath(home), '.scriptkata-refresh.json');
const baseTime = new Date('2026-12-01T12:00:00Z').getTime();

vi.mock('node-sword-interface', () => ({
  default: class {
    constructor(home) {
      this.home = home;
      this.refreshLocalModules();
    }
    refreshLocalModules() {
      const { home } = this;
      this.repoNames = [];
      this.modules = {};
      const directory = path.join(home, process.platform === 'win32' ? 'sword' : '.sword', 'InstallMgr');
      const configFile = path.join(directory, 'InstallMgr.conf');
      if (!existsSync(configFile)) return;
      for (const match of readFileSync(configFile, 'utf8').matchAll(/^HTTPSSource=(.+?)\|.*\|([^|\r\n]+)$/gm)) {
        const [, name, id] = match;
        const modsDir = path.join(directory, id, 'mods.d');
        this.repoNames.push(name);
        this.modules[name] = existsSync(modsDir) ? readdirSync(modsDir).map((file) => ({
          name: readFileSync(path.join(modsDir, file), 'utf8'),
        })) : [];
      }
    }
    enableMarkup() {}
    repositoryConfigExisting() { return this.repoNames.length > 0; }
    getRepoNames() { return this.repoNames; }
    getAllRepoModules(name) { return this.modules[name]; }
    getAllLocalModules() { return [{ name: 'InstalledKJV' }]; }
    installModule() { throw new Error('Catalog refresh must not install modules'); }
    uninstallModule() { throw new Error('Catalog refresh must not uninstall modules'); }
  },
}));

let home;
let originalHome;

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(baseTime);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  home = await mkdtemp(path.join(tmpdir(), 'scriptkata-catalog-test-'));
  originalHome = config.swordModulesPath;
  config.swordModulesPath = home;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  config.swordModulesPath = originalHome;
  await rm(home, { recursive: true, force: true });
});

async function writeSwordCatalog(home, repos) {
  const directory = catalogPath(home);
  await mkdir(directory, { recursive: true });
  const config = ['[Sources]'];
  for (const [name, id, moduleName] of repos) {
    const modsDir = path.join(directory, id, 'mods.d');
    await rm(modsDir, { recursive: true, force: true });
    await mkdir(modsDir, { recursive: true });
    if (moduleName) await writeFile(path.join(modsDir, 'module.conf'), moduleName);
    config.push(`HTTPSSource=${name}|example.invalid|/repo|||${id}`);
  }
  await writeFile(path.join(directory, 'InstallMgr.conf'), config.join('\n'));
}

function swordServiceWithDownload(download) {
  return new SwordService((directory, publish) => createSwordCatalog(directory, publish, download));
}

describe('SWORD catalog refresh', () => {
  it('shares initial retrieval with repository requests and preserves its daily schedule across restarts', async () => {
    const download = vi.fn(async (work) => {
      await writeSwordCatalog(work, [
        ['CrossWire', 'crosswire', 'Starter'],
        ['Other repository', 'other', 'OtherBible'],
      ]);
      return {
        repositories: ['CrossWire', 'Other repository'],
        masterRefreshed: true,
        results: [['CrossWire', true], ['Other repository', true]],
      };
    });
    const sword = swordServiceWithDownload(download);
    const [next, repos, modules] = await Promise.all([
      sword.refreshCatalog(), sword.listRepositories(), sword.listAvailableModules('Other repository'),
    ]);
    expect(download).toHaveBeenCalledTimes(1);
    expect(next).toBe(baseTime + CATALOG_INTERVAL_MS);
    expect(repos).toEqual(['CrossWire', 'Other repository']);
    expect(modules).toEqual([{ name: 'OtherBible' }]);

    const restarted = swordServiceWithDownload(download);
    Date.now.mockReturnValue(next - 1);
    expect(await restarted.refreshCatalog()).toBe(next);
    expect(download).toHaveBeenCalledTimes(1);
    Date.now.mockReturnValue(next);
    expect(await restarted.refreshCatalog()).toBe(next + CATALOG_INTERVAL_MS);
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('serves old listings during refresh, publishes new modules, and preserves stale catalogs and installed files', async () => {
    await writeSwordCatalog(home, [
      ['CrossWire', 'crosswire', 'OldBible'],
      ['Other', 'old-id', 'KeepBible'],
    ]);
    const installed = path.join(home, swordDir, 'mods.d', 'kjv.conf');
    await mkdir(path.dirname(installed), { recursive: true });
    await writeFile(installed, 'installed data');
    await writeFile(statePath(home), JSON.stringify({
      nextRefreshAt: baseTime - 1,
      lastSuccessfulRefresh: { CrossWire: baseTime - CATALOG_INTERVAL_MS, Other: 42 },
    }));
    let release;
    const delayed = new Promise((resolve) => { release = resolve; });
    const download = vi.fn(async (work) => {
      await delayed;
      await writeSwordCatalog(work, [
        ['CrossWire', 'crosswire', 'NewBible'],
        ['Other', 'changed-id', null],
        ['New repository', 'new-repo', 'DiscoveredBible'],
      ]);
      return {
        repositories: ['CrossWire', 'Other', 'New repository'],
        masterRefreshed: true,
        results: [['CrossWire', true], ['Other', false], ['New repository', true]],
      };
    });
    const sword = swordServiceWithDownload(download);
    const binding = sword.sword;
    const refreshing = sword.refreshCatalog();
    expect(sword.refreshCatalog()).toBe(refreshing);
    expect(await sword.listAvailableModules('CrossWire')).toEqual([{ name: 'OldBible' }]);
    expect(sword.listInstalledModules()).toEqual([{ name: 'InstalledKJV' }]);
    release();
    expect(await refreshing).toBe(baseTime + CATALOG_RETRY_MS);
    expect(sword.sword).toBe(binding);
    expect(await sword.listAvailableModules('CrossWire')).toEqual([{ name: 'NewBible' }]);
    expect(await sword.listAvailableModules('Other')).toEqual([{ name: 'KeepBible' }]);
    expect(await sword.listAvailableModules('New repository')).toEqual([{ name: 'DiscoveredBible' }]);
    expect(await readFile(installed, 'utf8')).toBe('installed data');

    const state = JSON.parse(await readFile(statePath(home), 'utf8'));
    expect(state.lastSuccessfulRefresh).toEqual({ CrossWire: baseTime, Other: 42, 'New repository': baseTime });
    expect(state.pendingSources).toEqual(['Other']);
    expect(state.nextFullRefreshAt).toBe(baseTime + CATALOG_INTERVAL_MS);
  });

  it('waits for an active search before reloading the same binding in place', async () => {
    let publish;
    const service = new SwordService((_, commit) => { publish = commit; });
    const binding = service.sword;
    const reload = vi.spyOn(binding, 'refreshLocalModules');
    let finish;
    binding.getModuleSearchResults = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const search = service.search('InstalledKJV', 'faith');
    await vi.waitFor(() => expect(binding.getModuleSearchResults).toHaveBeenCalledOnce());
    const replace = vi.fn(apply => apply());
    const pending = publish(replace);
    expect(replace).not.toHaveBeenCalled();
    finish([]);
    await Promise.all([search, pending]);
    expect(reload).toHaveBeenCalledOnce();
    expect(service.sword).toBe(binding);
    expect(service.listInstalledModules()).toEqual([{ name: 'InstalledKJV' }]);
  });

  it('keeps the last usable index after a complete outage and persists the retry delay', async () => {
    await writeSwordCatalog(home, [['Other', 'other', 'KeepBible']]);
    const download = vi.fn().mockRejectedValue(new Error('Timed out'));
    const sword = swordServiceWithDownload(download);
    const next = await sword.refreshCatalog();
    expect(next).toBe(baseTime + CATALOG_RETRY_MS);
    expect(await sword.listAvailableModules('Other')).toEqual([{ name: 'KeepBible' }]);
    expect(await swordServiceWithDownload(download).refreshCatalog()).toBe(next);
    expect(download).toHaveBeenCalledOnce();
    const state = JSON.parse(await readFile(statePath(home), 'utf8'));
    expect(state.lastSuccessfulRefresh).toBeUndefined();
  });

  it('recovers the previous index if the backend stopped during the swap', async () => {
    await writeSwordCatalog(home, [['Other', 'other', 'KeepBible']]);
    const directory = catalogPath(home);
    await rename(directory, directory + '.scriptkata-previous');
    recoverSwordCatalog(home);
    expect(existsSync(path.join(directory, 'InstallMgr.conf'))).toBe(true);
  });

  it('uses configured sources when the master is unavailable and isolates individual failures', async () => {
    const native = {
      getRepoNames: () => ['CrossWire', 'Other', 'Third'],
      updateRepositoryConfig: vi.fn().mockResolvedValue({ result: false }),
      updateSingleRepositoryConfig: vi.fn()
        .mockRejectedValueOnce(new Error('Unavailable'))
        .mockResolvedValueOnce(true),
    };
    const result = await refreshRepositorySources(native, {
      lastSuccessfulRefresh: { CrossWire: baseTime - 1000 },
    });
    expect(native.updateRepositoryConfig).toHaveBeenCalledOnce();
    expect(native.updateSingleRepositoryConfig.mock.calls).toEqual([['Other'], ['Third']]);
    expect(result.results).toEqual([['Other', false], ['Third', true]]);
  });

  it('retries only failed sources before the next full refresh', async () => {
    const native = {
      repositoryConfigExisting: () => true,
      getRepoNames: () => ['CrossWire', 'Other'],
      updateRepositoryConfig: vi.fn(),
      updateSingleRepositoryConfig: vi.fn().mockResolvedValue(true),
    };
    const result = await refreshRepositorySources(native, {
      pendingSources: ['Other'],
      nextFullRefreshAt: baseTime + CATALOG_INTERVAL_MS - CATALOG_RETRY_MS,
    });
    expect(native.updateRepositoryConfig).not.toHaveBeenCalled();
    expect(native.updateSingleRepositoryConfig.mock.calls).toEqual([['Other']]);
    expect(result.results).toEqual([['Other', true]]);
  });
});

describe('e-Sword catalog refresh', () => {
  const pageHtml = (name) => `<a class="dlm-download-link" href="/download/${name}">${name}.bblx</a>`;
  const firstPage = '/alphalist/a-esword-modules-authors/';

  it('displays newly published modules after a partial refresh and retries only the failed page', async () => {
    const file = path.join(home, 'esword.json');
    const request = vi.fn(async (url) => ({
      ok: true,
      text: async () => pageHtml(new URL(url).pathname === firstPage ? 'Keep' : 'Old'),
    }));
    vi.stubGlobal('fetch', request);
    const esword = createESwordCatalog(file);
    const work = esword.refreshCatalog();
    expect(esword.refreshCatalog()).toBe(work);
    const [next, entries] = await Promise.all([work, esword.fetchCatalog()]);
    expect(next).toBe(baseTime + CATALOG_INTERVAL_MS);
    expect(entries.map((entry) => entry.filename)).toEqual(['Keep.bblx', 'Old.bblx']);
    const urls = request.mock.calls.map(([url]) => url);
    expect(new Set(urls).size).toBeGreaterThan(1);
    expect(new Set(urls).size).toBe(urls.length);

    const restarted = createESwordCatalog(file);
    request.mockClear();
    expect(await restarted.refreshCatalog()).toBe(next);
    expect(await restarted.fetchCatalog()).toEqual(entries);
    expect(request).not.toHaveBeenCalled();

    Date.now.mockReturnValue(next);
    request.mockImplementation(async (url) => new URL(url).pathname === firstPage
      ? { ok: false, status: 503 }
      : { ok: true, text: async () => pageHtml('New') });
    const retry = await restarted.refreshCatalog();
    expect(retry).toBe(next + CATALOG_RETRY_MS);
    expect(request).toHaveBeenCalledTimes(urls.length);
    expect((await restarted.fetchCatalog()).map((entry) => entry.filename)).toEqual(['Keep.bblx', 'New.bblx']);
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.pages[urls[0]].lastSuccessfulRefresh).toBe(baseTime);
    expect(saved.pages[urls[1]].lastSuccessfulRefresh).toBe(next);

    Date.now.mockReturnValue(retry);
    request.mockClear();
    request.mockResolvedValue({ ok: true, text: async () => pageHtml('Recovered') });
    await createESwordCatalog(file).refreshCatalog();
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(urls[0], expect.any(Object));
    expect((await createESwordCatalog(file).fetchCatalog()).map((entry) => entry.filename))
      .toEqual(['Recovered.bblx', 'New.bblx']);
  });
});

it('starts background checks on startup and runs again at the due time without a request', async () => {
  Date.now.mockRestore();
  vi.useFakeTimers();
  vi.setSystemTime(baseTime);
  const refresh = vi.fn(async () => Date.now() + CATALOG_INTERVAL_MS);
  const stop = scheduleCatalogRefresh('test', refresh);
  try {
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CATALOG_INTERVAL_MS - 1);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});
