import { dictionaryStrongKey, searchDictionary } from '../services/dictionarySearch.js';
import { describe, pageSize, strongKey } from '../services/dictionaryIndex.js';
import { isModuleAvailable } from '../services/moduleVisibilityService.js';
import { Router } from 'express';
import { swordService } from '../services/swordService.js';
import { isPersonalModuleCode, listPersonalKeys, searchPersonalEntries, getPersonalEntryByKey } from '../services/personalModuleService.js';
import { isMdModuleCode, mdDirName, getMdDictionaryKeys, getMdDictionaryEntry, getMdBookChapters, getMdModuleType } from '../services/mdModuleService.js';
import { isBuiltinModuleCode, getBuiltinDictionaryEntry, listBuiltinDictionaryKeys } from '../services/builtinLexiconService.js';

export const dictionaryRouter = Router();

dictionaryRouter.param('module', async (req, res, next, code) => {
  try {
    if (isMdModuleCode(code) && /^(?:\.{1,2})$|[\\/]/.test(mdDirName(code))) {
      return res.status(400).json({ error: 'Invalid dictionary module.' });
    }
    if (isPersonalModuleCode(code)) {
      res.set('Cache-Control', 'private, no-store');
      if (!req.user) return res.status(401).json({ error: 'Login required to access a personal module.' });
    } else if (req.user?.role !== 'admin' && !await isModuleAvailable(code)) {
      return res.status(404).json({ error: 'Dictionary unavailable.' });
    }
    next();
  } catch (err) { next(err); }
});

async function keysFor(code, user) {
  if (isMdModuleCode(code)) {
    const dir = mdDirName(code);
    return await getMdModuleType(dir) === 'BOOK' ? getMdBookChapters(dir) : getMdDictionaryKeys(dir);
  }
  if (isPersonalModuleCode(code)) return listPersonalKeys(code, user.id);
  if (isBuiltinModuleCode(code)) return listBuiltinDictionaryKeys(code);
  return swordService.isGenBookModule(code) ? swordService.getBookKeys(code) : swordService.getDictionaryKeys(code);
}

dictionaryRouter.get('/:module/keys', async (req, res, next) => {
  try { res.json(await keysFor(req.params.module, req.user)); }
  catch (err) { next(err); }
});

dictionaryRouter.get('/:module/search', async (req, res, next) => {
  try {
    const code = req.params.module;
    const { q = '' } = req.query;
    const offset = Number(req.query.offset || 0);
    if (typeof q !== 'string' || q.length > 120 || !Number.isSafeInteger(offset) || offset < 0) {
      return res.status(400).json({ error: 'Invalid dictionary query.' });
    }
    if (isPersonalModuleCode(code)) {
      const rows = await searchPersonalEntries(code, req.user.id, strongKey(q) || q, offset, pageSize + 1);
      const results = rows.slice(0, pageSize).map(({ key, title, body }) => {
        const { preview } = describe({ key, raw: body });
        return { key, strong: strongKey(key), title: title.slice(0, 160), preview };
      });
      return res.json({ results, more: rows.length > pageSize });
    }
    res.json(await searchDictionary(code, q, offset, () => keysFor(code, req.user)));
  } catch (err) { next(err); }
});

// GET /api/dictionary/:module/entry?key=...
dictionaryRouter.get('/:module/entry', async (req, res, next) => {
  try {
    const { key } = req.query;
    if (typeof key !== 'string' || !key) return res.status(400).json({ error: 'key query param is required' });
    if (isMdModuleCode(req.params.module)) {
      const html = await getMdDictionaryEntry(mdDirName(req.params.module), key);
      if (!html) {
        const err = new Error(`No entry found for "${key}"`);
        err.status = 404;
        throw err;
      }
      return res.json({ key, html });
    }
    if (isPersonalModuleCode(req.params.module)) {
      const entry = await getPersonalEntryByKey(req.params.module, key, req.user.id);
      if (!entry) {
        const err = new Error(`No entry found for "${key}"`);
        err.status = 404;
        throw err;
      }
      return res.json({ key, html: entry.body });
    }
    if (isBuiltinModuleCode(req.params.module)) {
      const html = getBuiltinDictionaryEntry(req.params.module, key);
      if (!html) {
        const err = new Error(`No entry found for "${key}"`);
        err.status = 404;
        throw err;
      }
      return res.json({ key, html });
    }
    const html = swordService.getRawEntry(req.params.module, key);
    res.json({ key, html, strong: dictionaryStrongKey(req.params.module, key) || undefined });
  } catch (err) {
    next(err);
  }
});