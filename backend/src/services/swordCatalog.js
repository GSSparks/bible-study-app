import { execFile } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CATALOG_INTERVAL_MS, CATALOG_RETRY_MS, readCatalogJson, writeCatalogJson } from './catalogRefresh.js';

const SWORD_DIR = process.platform === 'win32' ? 'sword' : '.sword';
const STATE_FILE = '.scriptkata-refresh.json';
const worker = fileURLToPath(new URL('../scripts/refreshSwordCatalog.js', import.meta.url));
const run = promisify(execFile);

function catalogDirectory(home) {
  return path.join(home, SWORD_DIR, 'InstallMgr');
}

export function recoverSwordCatalog(home) {
  const catalog = catalogDirectory(home);
  const backup = catalog + '.scriptkata-previous';
  if (!existsSync(catalog) && existsSync(backup)) renameSync(backup, catalog);
}

export async function refreshRepositorySources(sword, previous) {
  const now = Date.now();
  const isRetry = Array.isArray(previous?.pendingSources)
    && previous.nextFullRefreshAt > now
    && previous.nextFullRefreshAt <= now + CATALOG_INTERVAL_MS
    && sword.repositoryConfigExisting();
  const statuses = isRetry ? {} : await sword.updateRepositoryConfig();
  const repositories = sword.getRepoNames();
  const masterRefreshed = !isRetry && (statuses.result === true
    || repositories.some((name) => name !== 'result' && Object.hasOwn(statuses, name)));
  const results = [];

  if (masterRefreshed) {
    for (const name of repositories) results.push([name, statuses[name] === true]);
  } else {
    // The bulk API stops when the master list is unreachable. Try known
    // sources from the cached configuration, skipping recently updated ones.
    for (const name of repositories) {
      if (isRetry && !previous.pendingSources.includes(name)) continue;
      const last = Object.hasOwn(previous?.lastSuccessfulRefresh ?? {}, name)
        ? previous.lastSuccessfulRefresh[name]
        : undefined;
      if (!isRetry && last <= now && now - last < CATALOG_INTERVAL_MS) continue;
      try {
        results.push([name, await sword.updateSingleRepositoryConfig(name)]);
      } catch {
        results.push([name, false]);
      }
    }
  }
  return { repositories, masterRefreshed, isRetry, results };
}

async function readShadows(directory) {
  let config;
  try {
    config = await readFile(path.join(directory, 'InstallMgr.conf'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return new Map();
    throw err;
  }
  const shadows = new Map();
  let inSources = false;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) inSources = line === '[Sources]';
    if (!inSources || !/^(?:HTTPS?|S?FTP)(?:Source|PackagePreference)\s*=/.test(line)) continue;
    // InstallMgr stores each source's cached index under its UID, defaulting
    // to the host when the configuration does not supply an explicit UID.
    const [caption, host, , , , uid] = line.slice(line.indexOf('=') + 1).trim().split('|');
    const child = uid || host;
    if (!child || child === '.' || child === '..' || /[/\\:]/.test(child)) continue;
    if (!shadows.has(caption)) shadows.set(caption, []);
    shadows.get(caption).push(child);
  }
  return shadows;
}

async function restoreFailedSources(current, staged, failed) {
  if (!failed.length) return;
  const previous = await readShadows(current);
  const updated = await readShadows(staged);
  for (const name of failed) {
    const oldShadows = previous.get(name) ?? [];
    const oldShadow = oldShadows.find((id) => existsSync(path.join(current, id, 'mods.d')));
    for (const id of updated.get(name) ?? []) {
      const target = path.join(staged, id, 'mods.d');
      await rm(target, { recursive: true, force: true });
      await rm(path.join(staged, id, 'modules-conf.cache'), { force: true });
      const source = oldShadows.includes(id) && existsSync(path.join(current, id, 'mods.d')) ? id : oldShadow;
      if (source) await cp(path.join(current, source, 'mods.d'), target, { recursive: true, dereference: true });
    }
  }
}

async function copyCatalog(current, staged) {
  if (!existsSync(current)) return;
  await cp(current, staged, {
    recursive: true,
    dereference: true,
    filter(source) {
      const relative = path.relative(current, source);
      if (!relative) return true;
      const [, child] = relative.split(path.sep);
      // Copy repository configuration and module indexes only. Installs can
      // have temporary module downloads under the same InstallMgr directory.
      return !child || child === 'mods.d';
    },
  });
}

async function downloadSwordCatalog(work, report, state) {
  await run(process.execPath, [worker, work, report, state], { timeout: 240_000, windowsHide: true });
  return JSON.parse(await readFile(report, 'utf8'));
}

export function createSwordCatalog(home, publish = (replace) => replace(), download = downloadSwordCatalog) {
  const current = catalogDirectory(home);
  const stateFile = path.join(current, STATE_FILE);
  const backup = current + '.scriptkata-previous';
  let inFlight;
  let retryAt = 0;

  async function refresh() {
    const state = await readCatalogJson(stateFile);
    const now = Date.now();
    const dueAt = Math.max(state?.nextRefreshAt ?? 0, retryAt);
    if (Number.isFinite(dueAt) && dueAt > now && dueAt <= now + CATALOG_INTERVAL_MS) return dueAt;

    let work;
    try {
      work = await mkdtemp(path.join(home, '.catalog-refresh-'));
      const staged = catalogDirectory(work);
      await copyCatalog(current, staged);
      const { repositories, masterRefreshed, isRetry, results } =
        await download(work, path.join(work, 'result.json'), stateFile);
      const succeeded = results.filter(([, ok]) => ok === true).map(([name]) => name);
      const failed = results.filter(([, ok]) => ok !== true).map(([name]) => name);
      const completed = Date.now();
      const nextFullRefreshAt = masterRefreshed && repositories.length
        ? completed + CATALOG_INTERVAL_MS
        : (isRetry ? state.nextFullRefreshAt : completed + CATALOG_RETRY_MS);
      const needsRetry = failed.length > 0 || (!masterRefreshed && !isRetry);
      const nextRefreshAt = needsRetry
        ? Math.min(nextFullRefreshAt, completed + CATALOG_RETRY_MS)
        : nextFullRefreshAt;
      const lastSuccessfulRefresh = Object.fromEntries(repositories.flatMap((name) => {
        if (succeeded.includes(name)) return [[name, completed]];
        if (Object.hasOwn(state?.lastSuccessfulRefresh ?? {}, name)) {
          return [[name, state.lastSuccessfulRefresh[name]]];
        }
        return [];
      }));
      const nextState = { nextRefreshAt, nextFullRefreshAt, lastSuccessfulRefresh };
      if (failed.length && (masterRefreshed || isRetry)) nextState.pendingSources = failed;

      if (succeeded.length || (masterRefreshed && repositories.length)) {
        await restoreFailedSources(current, staged, failed);
        await writeCatalogJson(path.join(staged, STATE_FILE), nextState);
        await mkdir(path.dirname(current), { recursive: true });
        await rm(backup, { recursive: true, force: true });
        await publish((reload = () => {}) => {
          if (existsSync(current)) renameSync(current, backup);
          try {
            renameSync(staged, current);
            try {
              reload();
            } catch (err) {
              renameSync(current, staged);
              throw err;
            }
          } catch (err) {
            recoverSwordCatalog(home);
            throw err;
          }
        });
        await rm(backup, { recursive: true, force: true }).catch((err) => {
          console.warn('[catalog] Could not remove previous SWORD cache:', err.message);
        });
      } else {
        await mkdir(current, { recursive: true });
        await writeCatalogJson(stateFile, nextState);
      }
      console.log(`[catalog] SWORD refreshed ${succeeded.length} of ${repositories.length} repositories`);
      if (needsRetry) {
        console.warn('[catalog] SWORD refresh incomplete; retrying in 6 hours.', {
          masterRefreshed, failed,
        });
      }
      return nextRefreshAt;
    } catch (err) {
      retryAt = Date.now() + CATALOG_RETRY_MS;
      if (existsSync(current)) {
        await writeCatalogJson(stateFile, { ...state, nextRefreshAt: retryAt }).catch((writeError) => {
          console.warn('[catalog] Could not persist SWORD retry time:', writeError.message);
        });
      }
      console.warn('[catalog] SWORD refresh failed; retrying in 6 hours:', err.code ?? err.message);
      return retryAt;
    } finally {
      if (work) await rm(work, { recursive: true, force: true }).catch((err) => {
        console.warn('[catalog] Could not remove temporary SWORD cache:', err.message);
      });
    }
  }

  return () => {
    inFlight ??= refresh().finally(() => { inFlight = undefined; });
    return inFlight;
  };
}
