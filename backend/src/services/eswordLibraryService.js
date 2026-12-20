import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { CATALOG_INTERVAL_MS, CATALOG_RETRY_MS, readCatalogJson, writeCatalogJson } from './catalogRefresh.js';

const BASE_URL = 'https://www.eswordlibrary.com';
const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; Scriptorium/1.0)',
  'Accept': 'text/html,application/xhtml+xml,*/*;q=0.9',
};

// All alphalist pages, extracted from the site navigation.
const ALPHALIST_PAGES = [
  '/alphalist/a-esword-modules-authors/',
  '/alphalist/am-at-esword-modules-authors/',
  '/alphalist/au-az-esword-modules-authors/',
  '/alphalist/ba-bn-esword-modules-authors/',
  '/alphalist/bo-esword-authors/',
  '/alphalist/bp-bz-esword-authors/',
  '/alphalist/c-esword-modules/',
  '/alphalist/co-cz-esword-authors/',
  '/alphalist/da-dl-esword-modules-authors/',
  '/alphalist/dm-dz-esword-modules-authors/',
  '/alphalist/ea-el-esword-modules-authors/',
  '/alphalist/em-ez-esword-modules-authors/',
  '/alphalist/fa-fl-esword-modules-authors/',
  '/alphalist/fm-fz-esword-modules-authors/',
  '/alphalist/ga-gl-esword-modules-authors/',
  '/alphalist/gm-gz-esword-modules-authors/',
  '/alphalist/ha-hl-esword-modules-authors/',
  '/alphalist/hm-hz-esword-modules-authors/',
  '/alphalist/i-esword-modules-authors/',
  '/alphalist/ja-jz-esword-modules-authors/',
  '/alphalist/ka-kz-esword-modules-authors/',
  '/alphalist/la-lz-esword-modules-authors/',
  '/alphalist/ma-ml-esword-modules-authors/',
  '/alphalist/mm-mz-esword-modules-authors/',
  '/alphalist/n-esword-modules-authors/',
  '/alphalist/numerical-title-author-esword-modules/',
  '/alphalist/oa-oz-esword-modules-authors/',
  '/alphalist/pa-pl-esword-modules-authors/',
  '/alphalist/pm-pz-esword-modules-authors/',
  '/alphalist/qr-esword-modules-authors/',
  '/alphalist/sa-sl-esword-modules-authors/',
  '/alphalist/sm-sz-esword-modules-authors/',
  '/alphalist/ta-tz-esword-modules-authors/',
  '/alphalist/uvwxyz-esword-modules-authors/',
].map((p) => BASE_URL + p);

// Only formats we can actually install.
const SUPPORTED_EXTS = new Set(['.bblx', '.bbli', '.cmtx', '.dctx', '.topx', '.zip']);

const EXT_TYPE = {
  '.bblx': 'BIBLE',
  '.bbli': 'BIBLE',
  '.cmtx': 'COMMENTARY',
  '.dctx': 'DICT',
  '.topx': 'BOOK',
};

// Infer the module type from the filename stem when the file is a .zip.
function inferZipType(filename) {
  const name = filename.replace(/\.[^.]+$/, '').toLowerCase().replace(/[-_]+/g, ' ');
  if (/\bcommentar(y|ies)\b|\bexposit(ion|ory)\b|\bhomil(y|ies)\b|\bsermons?\b|\bannotations?\b/.test(name)) {
    return 'COMMENTARY';
  }
  if (/\bdictionar(y|ies)\b|\blexicon\b|\bconcordance\b|\bencyclop|\bthesaurus\b|\bglossary\b|\bcyclopedia\b/.test(name)) {
    return 'DICT';
  }
  if (/\bversion\b|\bbible\b|\btranslation\b|\btestament\b|\bseptuagint\b|\bvulgate\b|\binterlinear\b|\bpolyglot\b|\bscriptures?\b/.test(name)) {
    return 'BIBLE';
  }
  return 'BOOK';
}

export function createESwordCatalog(cacheFile) {
  let cache;
  let inFlight;
  const load = () => cache ??= readCatalogJson(cacheFile).then((saved) => saved?.pages ?? {});

  function dueAt(page, now) {
    if (page?.retryAt > now && page.retryAt <= now + CATALOG_RETRY_MS) return page.retryAt;
    const last = page?.lastSuccessfulRefresh;
    return Number.isFinite(last) && last <= now ? last + CATALOG_INTERVAL_MS : 0;
  }

  async function refresh() {
    const state = await load();
    const now = Date.now();
    const pagesDue = ALPHALIST_PAGES.filter((url) => dueAt(state[url], now) <= now);
    if (!pagesDue.length) return Math.min(...ALPHALIST_PAGES.map((url) => dueAt(state[url], now)));

    const results = [];
    const BATCH = 6;
    for (let i = 0; i < pagesDue.length; i += BATCH) {
      const batch = pagesDue.slice(i, i + BATCH);
      results.push(...await Promise.allSettled(batch.map(fetchAlphalistPage)));
    }

    const completed = Date.now();
    const pages = { ...state };
    const failed = [];
    for (const [index, result] of results.entries()) {
      const url = pagesDue[index];
      if (result.status === 'fulfilled') {
        pages[url] = { entries: result.value, lastSuccessfulRefresh: completed };
      } else {
        pages[url] = { ...pages[url], retryAt: completed + CATALOG_RETRY_MS };
        failed.push(`${new URL(url).pathname} (${result.reason.message})`);
      }
    }
    await mkdir(path.dirname(cacheFile), { recursive: true });
    await writeCatalogJson(cacheFile, { pages });
    cache = Promise.resolve(pages);
    console.log(`[catalog] e-Sword refreshed ${pagesDue.length - failed.length} of ${pagesDue.length} due pages`);
    if (failed.length) {
      console.warn('[catalog] e-Sword pages unavailable; retrying in 6 hours:', failed.join(', '));
    }
    return Math.min(...ALPHALIST_PAGES.map((url) => dueAt(pages[url], completed)));
  }

  function refreshCatalog() {
    inFlight ??= refresh().finally(() => { inFlight = undefined; });
    return inFlight;
  }

  async function fetchCatalog() {
    let pages = await load();
    if (!Object.values(pages).some((page) => Array.isArray(page.entries))) {
      await refreshCatalog();
      pages = await load();
    }
    // The same filename can occur on multiple pages with different download URLs.
    const seen = new Set();
    return ALPHALIST_PAGES.flatMap((url) => pages[url]?.entries ?? []).filter((entry) => {
      if (seen.has(entry.filename)) return false;
      seen.add(entry.filename);
      return true;
    });
  }

  return { fetchCatalog, refreshCatalog };
}

export const { fetchCatalog, refreshCatalog } = createESwordCatalog(
  path.join(config.swordModulesPath, '.esword-library-catalog.json'),
);

async function fetchAlphalistPage(url) {
  const res = await fetch(url, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  if (!/dlm-download-link/i.test(html)) throw new Error('Unexpected alphalist page');
  return parseAlphalistPage(html);
}

function parseAlphalistPage(html) {
  const entries = [];
  // Match each dlm-download-link <a> element and its inner content up to </a>.
  // Attribute order: href before title, or title before href — handle both.
  const re = /<a\b[^>]*class="[^"]*dlm-download-link[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const tagHtml = m[0];
    const innerHtml = m[1];

    // Extract href
    const hrefMatch = tagHtml.match(/\bhref="([^"]+)"/i);
    if (!hrefMatch) continue;
    const downloadUrl = hrefMatch[1];

    // Extract filename from inner text (first whitespace-delimited token, skipping spans)
    const innerText = innerHtml.replace(/<[^>]+>/g, '').trim();
    const filename = innerText.split(/\s+/)[0] || '';
    if (!filename || !filename.includes('.')) continue;

    // Filter to installable extensions
    const extMatch = filename.match(/\.([^.]+)$/i);
    const ext = extMatch ? ('.' + extMatch[1].toLowerCase()) : '';
    if (!SUPPORTED_EXTS.has(ext)) continue;

    const title = filenameToTitle(filename);
    const type = ext === '.zip' ? inferZipType(filename) : (EXT_TYPE[ext] ?? 'BOOK');
    entries.push({ title, filename, downloadUrl, ext, type });
  }
  return entries;
}

function filenameToTitle(filename) {
  const name = filename.replace(/\.[^.]+$/, '');
  return name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

export async function downloadModuleFile(downloadUrl, onProgress) {
  let url = downloadUrl;
  if (url.startsWith('/')) url = BASE_URL + url;
  if (!url.startsWith('https://') && !url.startsWith('http://')) {
    throw Object.assign(new Error('Invalid download URL'), { status: 400 });
  }

  onProgress?.('Downloading file…');
  const res = await fetch(url, {
    headers: { ...FETCH_HEADERS, Referer: `${BASE_URL}/` },
    redirect: 'follow',
    signal: AbortSignal.timeout(300000),
  });
  if (!res.ok) {
    throw Object.assign(new Error(`Download returned ${res.status}`), { status: 502 });
  }

  const ct = res.headers.get('content-type') || '';
  if (ct.includes('text/html')) {
    throw Object.assign(
      new Error('Download URL returned an HTML page — the file may require registration or the link has expired'),
      { status: 502 },
    );
  }

  const MAX_BYTES = 300 * 1024 * 1024;
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_BYTES) {
    throw Object.assign(new Error(`File is too large to download (${Math.round(contentLength / 1024 / 1024)} MB limit is 300 MB)`), { status: 400 });
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) {
    throw Object.assign(new Error('Downloaded file exceeds 300 MB limit'), { status: 400 });
  }

  // Derive filename from Content-Disposition or final URL
  const cd = res.headers.get('content-disposition') || '';
  const fnMatch = cd.match(/filename[^;=\n]*=\s*(?:['"]([^'"]+)['"]|([^;\n]+))/i);
  let filename = (fnMatch?.[1] || fnMatch?.[2] || '').trim().replace(/['"]/g, '');
  if (!filename) {
    try {
      filename = new URL(res.url || url).pathname.split('/').pop() || '';
    } catch {
      filename = '';
    }
    if (!filename || !filename.includes('.')) filename = 'module.zip';
  }

  return { buffer, filename };
}
