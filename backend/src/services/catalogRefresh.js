import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

export const CATALOG_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const CATALOG_RETRY_MS = 6 * 60 * 60 * 1000;

export async function readCatalogJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[catalog] Could not read cache:', file, err.message);
    return null;
  }
}

export async function writeCatalogJson(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(value));
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

// Each refresh returns its next due time, including any retry delay.
export function scheduleCatalogRefresh(label, refresh) {
  let stopped = false;
  let timer;
  async function run() {
    let next;
    try {
      next = await refresh();
    } catch (err) {
      console.warn(`[catalog] ${label} refresh failed:`, err.message);
      next = Date.now() + CATALOG_RETRY_MS;
    }
    if (!stopped) timer = setTimeout(run, Math.max(0, next - Date.now())).unref();
  }
  timer = setTimeout(run, 0).unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
