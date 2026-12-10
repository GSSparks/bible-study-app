import NodeSwordInterface from 'node-sword-interface';
import AdmZip from 'adm-zip';
import path from 'node:path';
import fs from 'node:fs';
import { config } from '../config.js';
import { createSwordCatalog, recoverSwordCatalog } from './swordCatalog.js';
import { toOsis, splitOsisSequence, isRange, findReferencesInText } from './referenceParser.js';

// Standard 66-book Protestant canon, OSIS short codes + King James
// versification chapter counts. This is stable canonical data (not
// something that varies by SWORD build the way markup rendering did
// elsewhere in this file) — but a handful of modules use different
// versification and could have a different chapter count for some
// book. That's handled defensively rather than assumed away: each
// chapter fetch below is wrapped in try/catch and simply skipped on
// failure, so a module missing a book (NT-only modules) or using a
// slightly different chapter count degrades gracefully instead of
// throwing.
const BIBLE_BOOKS = [
  ['Gen', 50], ['Exod', 40], ['Lev', 27], ['Num', 36], ['Deut', 34],
  ['Josh', 24], ['Judg', 21], ['Ruth', 4], ['1Sam', 31], ['2Sam', 24],
  ['1Kgs', 22], ['2Kgs', 25], ['1Chr', 29], ['2Chr', 36], ['Ezra', 10],
  ['Neh', 13], ['Esth', 10], ['Job', 42], ['Ps', 150], ['Prov', 31],
  ['Eccl', 12], ['Song', 8], ['Isa', 66], ['Jer', 52], ['Lam', 5],
  ['Ezek', 48], ['Dan', 12], ['Hos', 14], ['Joel', 3], ['Amos', 9],
  ['Obad', 1], ['Jonah', 4], ['Mic', 7], ['Nah', 3], ['Hab', 3],
  ['Zeph', 3], ['Hag', 2], ['Zech', 14], ['Mal', 4],
  ['Matt', 28], ['Mark', 16], ['Luke', 24], ['John', 21], ['Acts', 28],
  ['Rom', 16], ['1Cor', 16], ['2Cor', 13], ['Gal', 6], ['Eph', 6],
  ['Phil', 4], ['Col', 4], ['1Thess', 5], ['2Thess', 3], ['1Tim', 6],
  ['2Tim', 4], ['Titus', 3], ['Phlm', 1], ['Heb', 13], ['Jas', 5],
  ['1Pet', 5], ['2Pet', 3], ['1John', 5], ['2John', 1], ['3John', 1],
  ['Jude', 1], ['Rev', 22],
];

export class SwordService {
  constructor(createCatalog = createSwordCatalog) {
    recoverSwordCatalog(config.swordModulesPath);
    this.sword = this._openSword();
    this._nativeOperations = new Set();
    this.refreshCatalog = createCatalog(config.swordModulesPath, async (replace) => {
      // Downloads run in another process. Swap the catalog and reopen the
      // binding only once async native searches and module operations finish.
      while (this._nativeOperations.size) {
        await Promise.allSettled(this._nativeOperations);
      }
      replace(() => { this.sword = this._openSword(); });
    });
    // moduleCode -> { strongsIndex: Map(strongsKey -> occurrences),
    // verses: [{book, chapter, verse, text, strongsSequence}] }, built
    // lazily on first word/phrase-study request for that module (see
    // buildModuleIndex) and kept for the life of the process. Originally
    // just a Strong's-key index; extended to also carry the flat verse
    // list (plain text + an ordered per-word Strong's-key sequence) so
    // phrase studies can reuse the exact same one-time full-Bible scan
    // rather than duplicating it.
    this._moduleIndexCache = new Map();
    // moduleCode -> in-flight build Promise, so two concurrent word/
    // phrase-study requests for the same not-yet-indexed module share
    // one scan instead of each starting their own full pass.
    this._moduleIndexBuilding = new Map();
    // Serializes all SWORD search calls — node-sword-interface throws if
    // getModuleSearchResults() is called concurrently.
    this._searchLock = Promise.resolve();
  }

  _openSword() {
    const sword = new NodeSwordInterface(config.swordModulesPath);
    try {
      sword.enableMarkup();
    } catch (err) {
      console.warn('enableMarkup() failed — Strong\'s word-click will not work:', err.message);
    }
    return sword;
  }

  async _ensureRepoConfig() {
    if (!this.sword.repositoryConfigExisting()) await this.refreshCatalog();
  }

  async _runNativeOperation(operation) {
    const pending = operation();
    this._nativeOperations.add(pending);
    try {
      return await pending;
    } finally {
      this._nativeOperations.delete(pending);
    }
  }

  async listRepositories() {
    await this._ensureRepoConfig();
    return this.sword.getRepoNames();
  }

  async listAvailableModules(repoName, moduleType = 'BIBLE') {
    await this._ensureRepoConfig();
    // 'BOOK' is our internal label; SWORD / node-sword-interface uses 'GENBOOK'
    // for the "General Books" category (RawGenBook driver).
    const swordType = moduleType === 'BOOK' ? 'GENBOOK' : moduleType;
    const modules = await this.sword.getAllRepoModules(repoName, swordType);
    // getAllRepoModules ignores the GENBOOK type filter (same behaviour as
    // getAllLocalModules) — apply the same category-field filter used in
    // _detectBookModules so only actual General Books are returned.
    if (moduleType === 'BOOK') {
      return modules.filter((m) => m.type === 'Generic Books');
    }
    return modules;
  }

  listInstalledModules(moduleType = 'BIBLE') {
    if (moduleType === 'BOOK') return this._detectBookModules();
    return this.sword.getAllLocalModules(moduleType);
  }

  // 'BOOK'/'GENBOOK' are not recognised filter strings — getAllLocalModules
  // returns all modules for either. We filter by the module object's `type`
  // field (SWORD category string "Generic Books"), with a conf-file fallback
  // for library versions that don't expose the field.
  _detectBookModules() {
    let all = [];
    try {
      all = this.sword.getAllLocalModules('BOOK') || [];
    } catch { return []; }

    // Primary: filter by SWORD category field on the module object.
    if (all.some((m) => m.type !== undefined)) {
      return all.filter((m) => m.type === 'Generic Books');
    }

    // Fallback: read ModDrv from the module's .conf file.
    const modsDir = path.join(config.swordModulesPath, '.sword', 'mods.d');
    return all.filter((m) => {
      try {
        const confPath = path.join(modsDir, `${m.name.toLowerCase()}.conf`);
        const conf = fs.readFileSync(confPath, 'utf8');
        return /^ModDrv\s*=\s*RawGenBook\b/im.test(conf);
      } catch { return false; }
    });
  }

  listDevotionalModules() {
    // SWORD classifies daily devotionals inconsistently across installs
    // (COMMENTARY or DICT depending on the module driver). Description
    // text is the only reliable signal — devotional modules invariably
    // include "daily", "morning", or "evening" in their description.
    const DAILY_RE = /\b(daily|morning|evening|devotion|devotional)\b/i;
    const seen = new Set();
    const results = [];
    for (const type of ['COMMENTARY', 'DICT', 'BOOK']) {
      try {
        const mods = this.sword.getAllLocalModules(type);
        if (!Array.isArray(mods)) continue;
        for (const m of mods) {
          if (seen.has(m.name)) continue;
          seen.add(m.name);
          if (DAILY_RE.test(m.description || '') || DAILY_RE.test(m.name || '')) {
            results.push(m);
          }
        }
      } catch {}
    }
    return results;
  }

  getDevotionalEntry(moduleCode, date = new Date()) {
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];
    const month = MONTHS[date.getMonth()];
    const fullMonth = FULL_MONTHS[date.getMonth()];
    const day = date.getDate();
    const monthNum = String(date.getMonth() + 1).padStart(2, '0');
    const dayPad = String(day).padStart(2, '0');

    // Approach 1: DICT-keyed module — scan keys list for today's date.
    // isDictModule tracks whether getDictModuleKeys succeeded so we don't
    // mistakenly fall through to getChapterText for a DICT module where
    // that call would return wrong content (e.g. the last/default entry).
    let isDictModule = false;
    try {
      const allKeys = this.sword.getDictModuleKeys(moduleCode);
      if (Array.isArray(allKeys)) {
        isDictModule = true;
        if (allKeys.length > 0) {
          console.log(`[devotional] ${moduleCode}: ${allKeys.length} keys, samples:`, allKeys.slice(0, 6));

          // Key format varies across modules; try several patterns in order.
          // "10.05" / "10/05" — numeric MM.DD (e.g. SME)
          // "Oct 5 am" / "October 5" / "Oct 05" — named month
          // "5 Oct am" — day-first
          // "Oct.5" / "Oct-5" — separator variants
          // "Oct 5th am" — ordinal suffix
          const patterns = [
            new RegExp(`^0?${date.getMonth() + 1}[.\\-/]${dayPad}$`),
            new RegExp(`^(${month}|${fullMonth})\\s+0?${day}\\b`, 'i'),
            new RegExp(`^0?${day}\\s+(${month}|${fullMonth})\\b`, 'i'),
            new RegExp(`^(${month}|${fullMonth})[.\\-/]0?${day}\\b`, 'i'),
            new RegExp(`^(${month}|${fullMonth})\\s+0?${day}(?:st|nd|rd|th)?\\b`, 'i'),
          ];

          let todayKeys = [];
          for (const pat of patterns) {
            todayKeys = allKeys.filter((k) => pat.test(k.trim()));
            if (todayKeys.length > 0) break;
          }

          console.log(`[devotional] Keys matched for ${fullMonth} ${day}:`, todayKeys);

          if (todayKeys.length > 0) {
            todayKeys.sort((a, b) => {
              const al = a.toLowerCase();
              const bl = b.toLowerCase();
              const aIsMorn = al.includes('am') || al.includes('morning');
              const bIsEve = bl.includes('pm') || bl.includes('evening');
              if (aIsMorn && bIsEve) return -1;
              if ((al.includes('pm') || al.includes('evening')) && (bl.includes('am') || bl.includes('morning'))) return 1;
              return a.localeCompare(b);
            });

            const entries = [];
            for (const key of todayKeys) {
              try {
                const raw = this.sword.getRawModuleEntry(moduleCode, key);
                if (!raw?.trim()) continue;

                // Some modules (e.g. SME with MM.DD keys) store both morning
                // and evening readings in a single entry separated by an inline
                // "Evening, Month Day" header. Detect that and split.
                const eveningRe = new RegExp(`Evening,?\\s+${fullMonth}\\s+${day}\\b`, 'i');
                const eveningIdx = raw.search(eveningRe);

                if (eveningIdx > 0) {
                  const morningHeaderRe = new RegExp(`Morning,?\\s+${fullMonth}\\s+${day}[^\\S\\r\\n]*`, 'i');
                  const morningRaw = raw.slice(0, eveningIdx).replace(morningHeaderRe, '').trim();
                  const eveningRaw = raw.slice(eveningIdx).replace(eveningRe, '').trim();
                  for (const halfRaw of [morningRaw, eveningRaw]) {
                    if (!halfRaw) continue;
                    const { content, titles } = this.processDevotionalContent(halfRaw);
                    const text = this.stripHtml(content);
                    if (text) entries.push({ content, titles, text });
                  }
                } else {
                  const { content, titles } = this.processDevotionalContent(raw);
                  const text = this.stripHtml(content);
                  if (text) entries.push({ content, titles, text });
                }
              } catch {}
            }
            if (entries.length > 0) return entries;
          }
        }
      }
    } catch {}

    // Approach 2: Commentary-keyed module — only tried when the module is
    // NOT a DICT module. Calling getChapterText on a DICT module can return
    // arbitrary content (it treats the month name as a Bible book abbreviation
    // and returns whatever that maps to, which is usually wrong).
    if (!isDictModule) {
      for (const bookName of [month, fullMonth]) {
        try {
          const verses = this.sword.getChapterText(moduleCode, bookName, day);
          if (Array.isArray(verses) && verses.length > 0) {
            return verses.map((v) => {
              const { content, titles } = this.processVerseContent(v.content);
              return { content, titles, text: this.stripHtml(content) };
            });
          }
        } catch {}
      }
    }

    return [];
  }

  async installModule(repoName, moduleCode, onProgress) {
    await this._ensureRepoConfig();
    return this._runNativeOperation(() => this.sword.installModule(repoName, moduleCode, (progress) => {
      if (onProgress) onProgress(progress);
    }));
  }

  async removeModule(moduleCode) {
    return this._runNativeOperation(() => this.sword.uninstallModule(moduleCode));
  }

  installModuleFromZip(buffer) {
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries();

    const looksLikeModule = entries.some((e) => /^(mods\.d|modules)\//i.test(e.entryName));
    if (!looksLikeModule) {
      const err = new Error("This doesn't look like a SWORD module package (expected mods.d/ and modules/ folders in the zip).");
      err.status = 400;
      throw err;
    }

    // node-sword-interface passes swordModulesPath as the SWORD "home" dir;
    // the SWORD library appends .sword/ internally, so modules actually live
    // at {swordModulesPath}/.sword/mods.d/ and .../modules/.
    const destDir = path.join(config.swordModulesPath, '.sword');
    const resolvedDest = path.resolve(destDir);
    for (const entry of entries) {
      const resolvedPath = path.resolve(destDir, entry.entryName);
      if (resolvedPath !== resolvedDest && !resolvedPath.startsWith(resolvedDest + path.sep)) {
        const err = new Error(`Refusing to extract an entry outside the modules directory: ${entry.entryName}`);
        err.status = 400;
        throw err;
      }
    }

    fs.mkdirSync(destDir, { recursive: true });
    zip.extractAllTo(destDir, true);
  }

  _parseOsisPoint(point) {
    const parts = point.split('.');
    const verse = Number(parts.pop());
    const chapter = Number(parts.pop());
    const book = parts.join('.');
    return { book, chapter, verse };
  }

  getPassage(moduleCode, humanReference) {
    const osis = toOsis(humanReference);
    if (!osis) {
      const err = new Error(`Could not parse "${humanReference}" as a Bible reference`);
      err.status = 400;
      throw err;
    }

    const items = splitOsisSequence(osis);
    const verses = [];
    const chapterCache = new Map();
    const getChapter = (book, chapter) => {
      const key = `${book}.${chapter}`;
      if (!chapterCache.has(key)) {
        chapterCache.set(key, this.sword.getChapterText(moduleCode, book, chapter));
      }
      return chapterCache.get(key);
    };

    for (const item of items) {
      if (isRange(item)) {
        const [startStr, endStr] = item.split('-');
        const start = this._parseOsisPoint(startStr);
        const end = this._parseOsisPoint(endStr);

        if (start.book !== end.book) {
          const refs = this.sword.getReferencesFromReferenceRange(item);
          verses.push(...this.sword.getVersesFromReferences(moduleCode, refs));
          continue;
        }

        for (let c = start.chapter; c <= end.chapter; c++) {
          const chapterVerses = getChapter(start.book, c);
          const lower = c === start.chapter ? start.verse : 1;
          const upper = c === end.chapter ? end.verse : Infinity;
          verses.push(...chapterVerses.filter((v) => Number(v.verseNr) >= lower && Number(v.verseNr) <= upper).map((v) => ({ ...v, _book: start.book })));
        }
      } else {
        const p = this._parseOsisPoint(item);
        const chapterVerses = getChapter(p.book, p.chapter);
        const match = chapterVerses.find((v) => Number(v.verseNr) === p.verse);
        if (match) verses.push({ ...match, _book: p.book });
      }
    }

    return verses.map((v) => {
      const { _book, ...rest } = v;
      const { content, titles } = this.processVerseContent(rest.content, _book ?? null);
      return { ...rest, content, titles };
    });
  }

  processVerseContent(html, currentBookOsis = null) {
    if (!html) return { content: '', titles: [] };
    const flattened = this.flattenBlockTags(html);
    const withoutMilestones = this.stripMilestones(flattened);
    const { titles, html: withoutTitles } = this.extractTitles(withoutMilestones);
    const crossRefsCollapsed = this.normalizeCrossReferenceNotes(withoutTitles);
    const footnotesCollapsed = this.normalizeFootnoteMarkup(crossRefsCollapsed);
    const dictLinked = this.linkStrongsCrossReferences(footnotesCollapsed);
    const strongsNormalized = this.normalizeStrongsMarkup(dictLinked);
    const abbrevExpanded = this.expandScriprefAbbreviations(strongsNormalized);
    const withNamedRefs = this.wrapVerseReferences(abbrevExpanded, currentBookOsis);
    const content = currentBookOsis ? this.linkBareScripRefs(withNamedRefs, currentBookOsis) : withNamedRefs;
    return { content, titles };
  }

  // Processes raw ThML devotional entries — preserves paragraph structure and
  // converts <hi type="bold/italic"> to semantic HTML instead of flattening.
  processDevotionalContent(html) {
    if (!html) return { content: '', titles: [] };

    // Extract raw <title>...</title> tags into the titles array.
    const titles = [];
    let processed = html.replace(/<title>([\s\S]*?)<\/title>/gi, (_, inner) => {
      const text = this.stripHtml(inner).trim();
      if (text) titles.push(text);
      return '';
    });

    // Convert ThML <hi> tags to semantic HTML (non-greedy, handles each type).
    processed = processed.replace(/<hi\s+type="bold"\s*>([\s\S]*?)<\/hi>/gi, '<strong>$1</strong>');
    processed = processed.replace(/<hi\s+type="italic"\s*>([\s\S]*?)<\/hi>/gi, '<em>$1</em>');
    processed = processed.replace(/<hi\s+type="sup(?:er)?"\s*>([\s\S]*?)<\/hi>/gi, '<sup>$1</sup>');
    processed = processed.replace(/<hi\s+type="sub"\s*>([\s\S]*?)<\/hi>/gi, '<sub>$1</sub>');
    processed = processed.replace(/<hi[^>]*>([\s\S]*?)<\/hi>/gi, '<span>$1</span>');

    // Flatten <div> to <p> but keep <p> as block-level (do not inline them).
    processed = processed.replace(/<div(\s|>)/gi, '<p$1').replace(/<\/div>/gi, '</p>');

    // Normalize cross-refs and footnotes, and make Bible references clickable.
    processed = this.normalizeCrossReferenceNotes(processed);
    processed = this.normalizeFootnoteMarkup(processed);
    processed = this.wrapVerseReferences(processed);

    return { content: processed, titles };
  }

  linkStrongsCrossReferences(html) {
    return html.replace(/\bsee\s+(HEBREW|GREEK)\s+for\s+0*(\d+)/gi, (match, lang, num) => {
      const key = `${lang.toUpperCase() === 'HEBREW' ? 'H' : 'G'}${num}`;
      return `<span class="dict-xref" data-strong-key="${key}">${match}</span>`;
    });
  }

  stripMilestones(html) {
    return html
      .replace(/<(?:chapter|verse)\b[^>]*\/>/gi, '')
      .replace(/<span\b[^>]*\bclass="[^"]*\bsword-x-milestone\b[^"]*"[^>]*><\/span>/gi, '');
  }

  replaceBalancedSpans(html, classToken, replacer) {
    const openTagRe = new RegExp(`<span\\b([^>]*\\bclass="[^"]*\\b${classToken}\\b[^"]*"[^>]*)>`, 'gi');
    const spans = [];
    let match;
    while ((match = openTagRe.exec(html))) {
      const contentStart = match.index + match[0].length;
      const tagRe = /<span\b[^>]*>|<\/span>/gi;
      tagRe.lastIndex = contentStart;
      let depth = 1;
      let tagMatch;
      let contentEnd = -1;
      let matchEnd = -1;
      while ((tagMatch = tagRe.exec(html))) {
        if (tagMatch[0].toLowerCase() === '</span>') {
          depth--;
          if (depth === 0) {
            contentEnd = tagMatch.index;
            matchEnd = tagMatch.index + tagMatch[0].length;
            break;
          }
        } else {
          depth++;
        }
      }
      if (contentEnd === -1) continue;
      spans.push({ start: match.index, end: matchEnd, attrs: match[1], inner: html.slice(contentStart, contentEnd) });
      openTagRe.lastIndex = matchEnd;
    }

    if (spans.length === 0) return html;
    let out = '';
    let cursor = 0;
    for (const s of spans) {
      out += html.slice(cursor, s.start);
      const replacement = replacer(s.attrs, s.inner);
      out += replacement === null ? html.slice(s.start, s.end) : replacement;
      cursor = s.end;
    }
    out += html.slice(cursor);
    return out;
  }

  extractTitles(html) {
    const titles = [];
    const cleaned = this.replaceBalancedSpans(html, 'sword-section-title', (attrs, inner) => {
      const text = this.stripHtml(inner).trim();
      if (text) titles.push(text);
      return '';
    });
    return { titles, html: cleaned };
  }

  normalizeStrongsMarkup(html) {
    return html.replace(/<w\b([^>]*)>([\s\S]*?)<\/w>/gi, (match, attrs, inner) => {
      const classMatch = attrs.match(/\bclass="([^"]*)"/i);
      const lemmaMatch = attrs.match(/\blemma="([^"]*)"/i);
      const savlmMatch = attrs.match(/\bsavlm="([^"]*)"/i);
      const source = [classMatch?.[1], lemmaMatch?.[1], savlmMatch?.[1]].filter(Boolean).join(' ');
      const strongMatches = [...source.matchAll(/(?:strong:)?\b([GH]\d{1,5})\b/gi)].map((m) => m[1]);
      if (strongMatches.length === 0) return match;
      const unique = [...new Set(strongMatches)];
      const morphMatch = attrs.match(/\bmorph="([^"]*)"/i);
      const morphAttr = morphMatch ? ` data-morph="${morphMatch[1].replace(/"/g, '&quot;')}"` : '';
      return `<span class="strongs" data-strong="${unique.join(',')}"${morphAttr}>${inner}</span>`;
    });
  }

  flattenBlockTags(html) {
    return html
      .replace(/<div(\s|>)/gi, '<span$1')
      .replace(/<\/div>/gi, '</span>')
      .replace(/<p(\s|>)/gi, '<span$1')
      .replace(/<\/p>/gi, '</span>');
  }

  normalizeCrossReferenceNotes(html) {
    return this.replaceBalancedSpans(html, 'sword-note', (attrs, inner) => {
      if (!/\btype="crossReference"/i.test(attrs)) return null;
      const refs = [...inner.matchAll(/\bosisRef="([^"]*)"/gi)].map((m) => m[1]);
      if (refs.length === 0) return null;
      const unique = [...new Set(refs)];
      const nMatch = attrs.match(/\bn="([A-Za-z0-9]+)"/);
      const idMatch = attrs.match(/\bosisID="[^"]*\.([A-Za-z])"/);
      const label = (nMatch?.[1] || idMatch?.[1] || '†').toLowerCase();
      return `<sup class="xref-marker" data-refs="${unique.join(',')}">${label}</sup>`;
    });
  }

  normalizeFootnoteMarkup(html) {
    return this.replaceBalancedSpans(html, 'sword-note', (attrs, inner) => {
      if (/\btype="crossReference"/i.test(attrs)) return null;
      const text = this.stripHtml(inner).trim();
      if (!text) return null;
      const nMatch = attrs.match(/\bn="([A-Za-z0-9]+)"/);
      const label = nMatch?.[1] || '*';
      const escaped = text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<sup class="footnote-marker" data-note="${escaped}">${label}</sup>`;
    });
  }

  wrapVerseReferences(html, currentBookOsis = null) {
    if (!html) return html;

    // Strip HTML tags before passing to the BCV parser. Tag text (e.g. "span"
    // inside </span>) can break the parser's book-context propagation, causing
    // bare refs like "3:22" that follow "Prov. 1:9" in separate spans to go
    // unresolved. Build a position map so clean-text offsets map back to the
    // original HTML offsets for accurate span insertion.
    const posMap = []; // posMap[cleanIndex] = htmlIndex
    let cleanText = '';
    let i = 0;
    while (i < html.length) {
      if (html[i] === '<') {
        const tagEnd = html.indexOf('>', i);
        i = tagEnd === -1 ? html.length : tagEnd + 1;
      } else {
        posMap.push(i);
        cleanText += html[i];
        i++;
      }
    }

    const rawMatches = findReferencesInText(cleanText, currentBookOsis);
    if (rawMatches.length === 0) return html;

    // Map clean-text positions back to HTML positions, dropping any match
    // whose endpoints fall outside the map (shouldn't happen) or that
    // overlaps a previously accepted match.
    const matches = [];
    let prevHtmlEnd = 0;
    for (const m of rawMatches) {
      if (m.start >= posMap.length || m.end - 1 >= posMap.length) continue;
      const htmlStart = posMap[m.start];
      const htmlEnd = posMap[m.end - 1] + 1;
      if (htmlStart < prevHtmlEnd) continue;
      matches.push({ osis: m.osis, start: htmlStart, end: htmlEnd });
      prevHtmlEnd = htmlEnd;
    }

    if (matches.length === 0) return html;
    let out = '';
    let cursor = 0;
    for (const m of matches) {
      out += html.slice(cursor, m.start);
      out += `<span class="verse-ref" data-ref="${m.osis}">${html.slice(m.start, m.end)}</span>`;
      cursor = m.end;
    }
    out += html.slice(cursor);
    return out;
  }

  // Expands TSK-style book abbreviations that bcv_parser doesn't recognise,
  // applied only within sword-scripref spans to avoid false positives in prose.
  // Must run before wrapVerseReferences so the parser can resolve the refs.
  expandScriprefAbbreviations(html) {
    // Abbreviations followed by a space + digit (chapter number) are safe to
    // expand without risk of matching unrelated words in prose.
    const ABBREVS = [
      [/\bDe\b(?=\s+\d)/g, 'Deut'],  // Deuteronomy (TSK / KJV-era)
      [/\bLe\b(?=\s+\d)/g, 'Lev'],   // Leviticus
      [/\bCa\b(?=\s+\d)/g, 'Song'],  // Canticles (Song of Solomon)
      [/\bEs\b(?=\s+\d)/g, 'Esth'],  // Esther
    ];
    return this.replaceBalancedSpans(html, 'sword-scripref', (attrs, inner) => {
      let result = inner;
      for (const [re, replacement] of ABBREVS) {
        result = result.replace(re, replacement);
      }
      return result === inner ? null : `<span${attrs}>${result}</span>`;
    });
  }

  // Wraps bare chapter:verse refs (e.g. "13:45; 17:17,18") inside sword-scripref
  // spans that wrapVerseReferences couldn't resolve because bcv_parser has no
  // book context for them. Only operates within sword-scripref spans, only on
  // text nodes (skips text already inside nested verse-ref spans), and only when
  // currentBookOsis is known.
  linkBareScripRefs(html, currentBookOsis) {
    if (!currentBookOsis) return html;
    return this.replaceBalancedSpans(html, 'sword-scripref', (attrs, inner) => {
      // Collect character ranges that are NOT inside any nested HTML element.
      const freeRanges = [];
      const tagRe = /<\/?[^>]*>/g;
      let depth = 0;
      let textStart = 0;
      let m;
      while ((m = tagRe.exec(inner))) {
        const tag = m[0];
        const isSelfClose = tag.endsWith('/>');
        const isClose = !isSelfClose && tag.startsWith('</');
        if (!isClose && !isSelfClose) {
          if (depth === 0 && m.index > textStart) freeRanges.push([textStart, m.index]);
          depth++;
        } else if (isClose) {
          depth = Math.max(0, depth - 1);
          if (depth === 0) textStart = m.index + tag.length;
        }
      }
      if (depth === 0 && textStart < inner.length) freeRanges.push([textStart, inner.length]);

      // Match bare chapter:verse refs (e.g. "13:45", "17:17,18", "22:19-20")
      // within those free text ranges only.
      const bareRefRe = /(\d+):(\d+(?:[,-]\d+)*)/g;
      const replacements = [];
      for (const [rangeStart, rangeEnd] of freeRanges) {
        const segment = inner.slice(rangeStart, rangeEnd);
        bareRefRe.lastIndex = 0;
        let rm;
        while ((rm = bareRefRe.exec(segment))) {
          const chapter = parseInt(rm[1], 10);
          const firstVerse = parseInt(rm[2].split(/[,-]/)[0], 10);
          replacements.push({
            start: rangeStart + rm.index,
            end: rangeStart + rm.index + rm[0].length,
            osis: `${currentBookOsis}.${chapter}.${firstVerse}`,
            text: rm[0],
          });
        }
      }

      if (replacements.length === 0) return null;
      let out = '';
      let cursor = 0;
      for (const r of replacements) {
        out += inner.slice(cursor, r.start);
        out += `<span class="verse-ref" data-ref="${r.osis}">${r.text}</span>`;
        cursor = r.end;
      }
      out += inner.slice(cursor);
      return `<span${attrs}>${out}</span>`;
    });
  }

  stripHtml(html) {
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  versesToText(verses) {
    return verses.map((v) => `${v.verseNr} ${this.stripHtml(v.content)}`).join(' ');
  }

  /** Search results come back as raw VerseObjects — same shape as
   *  getChapterText — with `.content` carrying unprocessed SWORD markup,
   *  never run through processVerseContent/stripHtml the way every other
   *  content path in this app is. Confirmed as a real bug from a
   *  screenshot: search result snippets were showing literal `<div
   *  class="sword-markup sword-note"...>` tags as visible text instead
   *  of the actual verse content. A search snippet doesn't need
   *  clickable Strong's/cross-ref markup the way a reading pane does —
   *  it's a short preview, not something meant for deep interaction —
   *  so stripHtml (plain text) rather than the full processVerseContent
   *  pipeline is the right level of processing here. */
  async search(moduleCode, term, { searchType = 'multiWord', searchScope = 'BIBLE', limit = 500 } = {}) {
    let releaseLock;
    const nextLock = new Promise((r) => { releaseLock = r; });
    const currentLock = this._searchLock;
    this._searchLock = nextLock;
    await currentLock;
    try {
      const results = await this._runNativeOperation(
        () => this.sword.getModuleSearchResults(moduleCode, term, () => {}, searchType, searchScope),
      );
      const total = results.length;
      const slice = limit > 0 ? results.slice(0, limit) : results;
      return {
        total,
        capped: total > slice.length,
        verses: slice.map((r) => {
          const { content } = this.processVerseContent(r.content);
          return { ...r, content };
        }),
      };
    } finally {
      releaseLock();
    }
  }

  getStrongsEntry(strongsKey) {
    return this.sword.getStrongsEntry(strongsKey);
  }

  isGenBookModule(moduleCode) {
    try {
      return this.sword.getLocalModule(moduleCode)?.type === 'Generic Books';
    } catch {
      return false;
    }
  }

  getDictionaryKeys(moduleCode) {
    return this.sword.getDictModuleKeys(moduleCode);
  }

  getBookKeys(moduleCode) {
    try {
      const files = this._openGenBookFiles(moduleCode);
      if (!files) return [];
      const { readNode } = files;
      const keys = [];
      const visited = new Set();
      const traverse = (idxOffset, parentPath) => {
        if (idxOffset < 0 || visited.has(idxOffset)) return;
        visited.add(idxOffset);
        const node = readNode(idxOffset);
        if (!node) return;
        const fullPath = parentPath ? (node.name ? `${parentPath}/${node.name}` : parentPath) : node.name;
        if (node.name) keys.push(fullPath);
        if (node.firstChild !== -1) traverse(node.firstChild, fullPath || parentPath);
        if (node.next !== -1) traverse(node.next, parentPath);
      };
      traverse(0, '');
      return keys;
    } catch (e) {
      console.error('[getBookKeys] error:', e.message);
      return [];
    }
  }

  // Read every section of a RawGenBook module in DFS order, concatenated as HTML.
  //
  // SWORD RawGenBook on-disk format (TreeKeyIdx + .bdt):
  //   .idx  — array of 4-byte SW_u32 entries; entry N (at idx byte 4N) = byte
  //           offset into .dat for that node.  Root is always at idx offset 0.
  //   .dat  — variable-length node records:
  //             parent    INT32LE  (idx byte offset of parent, -1 = root)
  //             next      INT32LE  (idx byte offset of next sibling, -1 = none)
  //             firstChild INT32LE (idx byte offset of first child, -1 = none)
  //             name      null-terminated string
  //             dsize     SW_u16   (size of userData, always 8 for content nodes)
  //             userData  dsize bytes — for RawGenBook: (SW_u32 bdtOffset, SW_u32 bdtSize)
  //   .bdt  — raw content file; bdtOffset/bdtSize from userData index into this.
  getFullBookContent(moduleCode) {
    const files = this._openGenBookFiles(moduleCode);
    if (!files) return '';
    const { readNode, bdt } = files;
    if (!bdt) return '';

    const sections = [];
    const visited = new Set();
    const collect = (idxOffset, depth, parentPath) => {
      if (idxOffset < 0 || visited.has(idxOffset)) return;
      visited.add(idxOffset);
      const node = readNode(idxOffset);
      if (!node) return;
      const fullPath = parentPath
        ? (node.name ? `${parentPath}/${node.name}` : parentPath)
        : node.name;
      if (node.bdtOffset >= 0 && node.bdtSize > 0 && node.bdtOffset + node.bdtSize <= bdt.length) {
        const raw = bdt.slice(node.bdtOffset, node.bdtOffset + node.bdtSize).toString('utf8');
        if (raw.trim()) sections.push({ name: node.name, depth, content: raw });
      }
      if (node.firstChild !== -1) collect(node.firstChild, depth + 1, fullPath);
      if (node.next !== -1) collect(node.next, depth, parentPath);
    };
    collect(0, 0, '');

    // Format a tree node name for display: underscores → spaces, ALL_CAPS → Title Case.
    const fmtName = (n) => {
      const s = n.replace(/_/g, ' ').trim();
      return /^[A-Z0-9\s]+$/.test(s) && /[A-Z]{2}/.test(s)
        ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
        : s;
    };

    // If the section's own HTML already opens with a heading element, don't
    // inject a duplicate — the existing heading will anchor the TOC entry.
    const STARTS_HEADING = /^\s*<h[1-3][\s>]/i;

    const html = sections.map(({ name, depth, content }) => {
      const processed = this.processDictEntryContent(content);
      if (!name || STARTS_HEADING.test(processed)) return processed;
      const tag = depth <= 1 ? 'h2' : 'h3';
      return `<${tag} class="book-section-heading">${fmtName(name)}</${tag}>${processed}`;
    }).join('\n');

    // Use DataPath from conf as the preferred image base; fall back to the
    // resolved module directory if the conf file isn't found (covers cases
    // where getModuleDataPath returns null for GenBook modules).
    const swordBase = path.join(config.swordModulesPath, '.sword');
    const fallbackDataPath = path.relative(swordBase, files.dir).replace(/\\/g, '/').replace(/\/?$/, '/');
    return this.rewriteImageSrcs(html, moduleCode, fallbackDataPath);
  }

  // Opens the three RawGenBook files (.idx, .dat, .bdt) for a module and
  // returns a readNode() function plus the .bdt buffer.
  // mod.location from NSWI may be a directory or a file prefix; if absent,
  // falls back to DataPath from the .conf file.
  _openGenBookFiles(moduleCode) {
    const mod = this.sword.getLocalModule(moduleCode);
    let rawLocation = mod?.location;
    if (!rawLocation) {
      const dp = this.getModuleDataPath(moduleCode);
      if (dp) rawLocation = path.join(config.swordModulesPath, '.sword', dp.replace(/\/?$/, ''));
    }
    if (!rawLocation) return null;

    // Resolve to (directory, optional filename prefix).
    let dir, prefix;
    try {
      if (fs.statSync(rawLocation).isDirectory()) {
        dir = rawLocation; prefix = null;
      } else {
        dir = path.dirname(rawLocation); prefix = path.basename(rawLocation);
      }
    } catch {
      dir = path.dirname(rawLocation); prefix = path.basename(rawLocation);
    }

    let allFiles;
    try { allFiles = fs.readdirSync(dir); } catch { return null; }
    const cands = prefix
      ? allFiles.filter((f) => f.toLowerCase().startsWith(prefix.toLowerCase()))
      : allFiles;

    const find = (ext) => cands.find((f) => f.toLowerCase().endsWith(ext));
    const idxFile = find('.idx');
    const datFile = find('.dat');
    const bdtFile = find('.bdt');
    if (!idxFile || !datFile) return null;

    let idx, dat, bdt = null;
    try { idx = fs.readFileSync(path.join(dir, idxFile)); } catch { return null; }
    try { dat = fs.readFileSync(path.join(dir, datFile)); } catch { return null; }
    if (bdtFile) try { bdt = fs.readFileSync(path.join(dir, bdtFile)); } catch {}

    // Read the node whose position in the tree is identified by its idx offset.
    // idx offset N (a byte offset into .idx) → read 4 bytes → dat byte offset
    // → read node record from .dat.
    const readNode = (idxOffset) => {
      if (idxOffset < 0 || idxOffset + 4 > idx.length) return null;
      const datOffset = idx.readUInt32LE(idxOffset);
      if (datOffset + 12 > dat.length) return null;
      const parent = dat.readInt32LE(datOffset);
      const next = dat.readInt32LE(datOffset + 4);
      const firstChild = dat.readInt32LE(datOffset + 8);
      let nameEnd = datOffset + 12;
      while (nameEnd < dat.length && dat[nameEnd] !== 0) nameEnd++;
      const name = dat.slice(datOffset + 12, nameEnd).toString('utf8');
      const dsizePos = nameEnd + 1;
      if (dsizePos + 2 > dat.length) return null;
      const dsize = dat.readUInt16LE(dsizePos);
      // RawGenBook userData = (SW_u32 bdtOffset, SW_u32 bdtSize) when dsize >= 8
      let bdtOffset = -1, bdtSize = 0;
      if (dsize >= 8 && dsizePos + 2 + 8 <= dat.length) {
        bdtOffset = dat.readUInt32LE(dsizePos + 2);
        bdtSize = dat.readUInt32LE(dsizePos + 6);
      }
      return { parent, next, firstChild, name, bdtOffset, bdtSize };
    };

    return { readNode, bdt, dir };
  }

  // mod.location from NSWI may be a directory OR a file prefix
  // (e.g. ".../DarkNight/DarkNight" without extension). Detect which
  // and return { dir, prefix } so callers can readdirSync(dir) and
  // filter by prefix when set.
  _resolveModuleDir(location) {
    try {
      const stat = fs.statSync(location);
      if (stat.isDirectory()) return { dir: location, prefix: null };
    } catch {} // not a directory — fall through
    return { dir: path.dirname(location), prefix: path.basename(location) };
  }

  getBookEntry(moduleCode, key) {
    const raw = this.sword.getRawModuleEntry(moduleCode, key);
    if (!raw) {
      const err = new Error(`No entry found for "${key}" in ${moduleCode}`);
      err.status = 404;
      throw err;
    }
    const withLinks = this.processDictHyperlinks(raw);
    const processed = this.processDictEntryContent(withLinks);
    return this.rewriteImageSrcs(processed, moduleCode);
  }

  stripRedundantWritingTransliteration(html) {
    return html.replace(/<orth\b[^>]*\btype="writing"[^>]*>[\s\S]*?<\/orth>/gi, '');
  }

  // Like processVerseContent but preserves block structure (keeps <p>/<div> as
  // block-level elements rather than flattening them to <span>) — the right
  // processing path for dictionary entries, which use <div> and <p> for sections.
  processDictEntryContent(html) {
    if (!html) return '';
    // Convert ThML <hi> elements to semantic HTML first (Vine's, Easton's use these)
    let processed = html
      .replace(/<hi\s+type="bold"\s*>([\s\S]*?)<\/hi>/gi, '<strong>$1</strong>')
      .replace(/<hi\s+type="italic"\s*>([\s\S]*?)<\/hi>/gi, '<em>$1</em>')
      .replace(/<hi\s+type="sup(?:er)?"\s*>([\s\S]*?)<\/hi>/gi, '<sup>$1</sup>')
      .replace(/<hi[^>]*>([\s\S]*?)<\/hi>/gi, '<span>$1</span>');
    // ThML <title> elements are section headings — convert to <h3>.
    processed = processed.replace(/<title([^>]*)>([\s\S]*?)<\/title>/gi, (_, _attrs, inner) => {
      const text = this.stripHtml(inner).trim();
      return text ? `<h3>${text}</h3>` : '';
    });
    // sword-section-title spans — preserve as <h3> rather than stripping.
    processed = this.replaceBalancedSpans(processed, 'sword-section-title', (_attrs, inner) => {
      const text = this.stripHtml(inner).trim();
      return text ? `<h3>${text}</h3>` : '';
    });
    // Convert <div> to <p> — keeps block layout without inline flattening.
    processed = processed
      .replace(/<div(\s|>)/gi, '<p$1')
      .replace(/<\/div>/gi, '</p>');
    processed = this.stripMilestones(processed);
    processed = this.normalizeCrossReferenceNotes(processed);
    processed = this.normalizeFootnoteMarkup(processed);
    processed = this.linkStrongsCrossReferences(processed);
    processed = this.normalizeStrongsMarkup(processed);
    processed = this.wrapVerseReferences(processed);
    return processed;
  }

  getRawEntry(moduleCode, key) {
    const raw = this.sword.getRawModuleEntry(moduleCode, key);
    if (!raw) {
      const err = new Error(`No entry found for "${key}" in ${moduleCode}`);
      err.status = 404;
      throw err;
    }
    const withLinksConverted = this.processDictHyperlinks(raw);
    const processed = this.processDictEntryContent(this.stripRedundantWritingTransliteration(withLinksConverted));
    return this.rewriteImageSrcs(processed, moduleCode);
  }

  // Read DataPath from the module's .conf file (e.g. "modules/dicts/rawld4/maps/").
  getModuleDataPath(moduleCode) {
    const modsDir = path.join(config.swordModulesPath, '.sword', 'mods.d');
    try {
      const files = fs.readdirSync(modsDir);
      const match = files.find((f) => f.toLowerCase() === `${moduleCode.toLowerCase()}.conf`);
      if (!match) return null;
      const conf = fs.readFileSync(path.join(modsDir, match), 'utf8');
      const m = conf.match(/^DataPath\s*=\s*(.+)$/im);
      if (!m) return null;
      // Strip leading ./ or .\ and ensure a trailing slash
      return m[1].trim().replace(/^\.[\\/]/, '').replace(/\/?$/, '/');
    } catch {
      return null;
    }
  }

  // Rewrite relative <img> src attributes so the browser can load them via
  // /api/sword-data (which is express.static on the .sword directory).
  // Handles double-quoted, single-quoted, and unquoted src values.
  // SWORD modules are inconsistent: some store images under the module's own
  // data directory (DataPath), others store them at the .sword/ root in a
  // folder named after the module. We probe both on disk and pick whichever
  // actually has the file.
  rewriteImageSrcs(html, moduleCode, fallbackDataPath = null) {
    const dataPath = this.getModuleDataPath(moduleCode) ?? fallbackDataPath;
    if (!dataPath) return html;
    const swordBase = path.resolve(path.join(config.swordModulesPath, '.sword'));
    const parentDataPath = path.dirname(dataPath.replace(/\/$/, '')) + '/';

    return html.replace(/<img\b[^>]*?>/gi, (imgTag) => {
      const m = imgTag.match(/\bsrc\s*=\s*(?:"([^"]*?)"|'([^']*?)'|([^\s"'>][^\s>]*))/i);
      if (!m) return imgTag;
      const src = m[1] ?? m[2] ?? m[3] ?? '';
      if (!src || /^https?:|^data:|^\/\//.test(src)) return imgTag;
      if (src.startsWith('/api/sword-data/')) return imgTag;

      // Strip a leading '/' so path.resolve treats it as relative to the
      // candidate base rather than as an absolute filesystem path.
      const relativeSrc = src.startsWith('/') ? src.slice(1) : src;

      const tryBases = [
        path.join(swordBase, dataPath),
        path.join(swordBase, parentDataPath),
        swordBase,
      ];

      for (const base of tryBases) {
        const abs = path.resolve(base, relativeSrc);
        if (!abs.startsWith(swordBase + path.sep) && abs !== swordBase) continue;
        if (fs.existsSync(abs)) {
          const rel = path.relative(swordBase, abs).replace(/\\/g, '/');
          return imgTag.replace(m[0], `src="/api/sword-data/${rel}"`);
        }
      }

      // File not found on disk — emit the most likely URL anyway.
      const abs = path.resolve(path.join(swordBase, dataPath), relativeSrc);
      const rel = path.relative(swordBase, abs).replace(/\\/g, '/');
      return imgTag.replace(m[0], `src="/api/sword-data/${rel}"`);
    });
  }

  /** Converts raw <a> hyperlinks from SWORD dict modules (Vine's, etc.)
   *  into data-attribute spans the frontend already knows how to handle,
   *  so they never escape to the browser's URL handler.
   *
   *  Patterns handled:
   *    strongs:G3306  / strong:H123  → <span class="strongs" data-strong="…">
   *    Vine: REMAIN   / Vines:REMAIN → <span class="dict-entry-ref" data-key="…">
   *    sword://…      / http://…     → strip the link, keep inner text
   *    anything else                 → strip the link, keep inner text
   */
  processDictHyperlinks(html) {
    return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (match, attrs, inner) => {
      const hrefMatch = attrs.match(/\bhref="([^"]*)"/i);
      if (!hrefMatch) return inner;
      const href = hrefMatch[1];

      // Strong's number: strongs:G3306 or strong:H123
      const strongsMatch = href.match(/^(?:strongs?|lemma):([GH]\d{1,5})$/i);
      if (strongsMatch) {
        return `<span class="strongs" data-strong="${strongsMatch[1]}">${inner}</span>`;
      }

      // Raw Strong's key as href: G3306 or H123
      if (/^[GH]\d{1,5}$/i.test(href.trim())) {
        return `<span class="strongs" data-strong="${href.trim().toUpperCase()}">${inner}</span>`;
      }

      // Vine's / dict cross-reference: "Vine: REMAIN", "Vines:REMAIN"
      const dictMatch = href.match(/^Vines?:\s*(.+)$/i);
      if (dictMatch) {
        const entryKey = dictMatch[1].trim().replace(/"/g, '&quot;');
        return `<span class="dict-entry-ref" data-key="${entryKey}">${inner}</span>`;
      }

      // SWORD protocol URIs: sword://StrongsRealGreek/03306
      //                       sword://Vines/CONTINUE
      // Format is always sword://MODULE_ID/KEY (two segments).
      const swordMatch = href.match(/^sword:\/\/([^/]+)\/(.+)$/i);
      if (swordMatch) {
        const [, moduleId, key] = swordMatch;
        // Greek Strong's (StrongsRealGreek, StrongsGreek, etc.)
        if (/strongs.*greek/i.test(moduleId)) {
          const num = key.replace(/^0+/, '') || '0'; // strip leading zeros
          return `<span class="strongs" data-strong="G${num}">${inner}</span>`;
        }
        // Hebrew Strong's
        if (/strongs.*hebrew/i.test(moduleId)) {
          const num = key.replace(/^0+/, '') || '0';
          return `<span class="strongs" data-strong="H${num}">${inner}</span>`;
        }
        // Key already has G/H prefix (some modules)
        if (/^[GH]\d+$/i.test(key.trim())) {
          return `<span class="strongs" data-strong="${key.trim().toUpperCase()}">${inner}</span>`;
        }
        // Any other dict module (Vines, etc.) → cross-ref entry in current module
        const entryKey = decodeURIComponent(key).replace(/"/g, '&quot;');
        return `<span class="dict-entry-ref" data-key="${entryKey}">${inner}</span>`;
      }

      // Anything else (http://, anchors, etc.) — strip link, keep text
      return inner;
    });
  }

  extractStrongsKeysFrom(html) {
    const keys = new Set();
    for (const m of html.matchAll(/data-strong="([^"]*)"/g)) {
      for (const k of m[1].split(',')) {
        if (k.trim()) keys.add(k.trim());
      }
    }
    return [...keys];
  }

  /** Like extractStrongsKeysFrom, but preserves reading order and
   *  per-word grouping instead of collapsing to a unique set — returns
   *  one entry per Strong's-tagged word, each entry listing that word's
   *  key(s) (a single word can map to more than one Strong's number).
   *  This is what makes phrase search by original-language word
   *  sequence possible: matching a *consecutive* run of positions,
   *  which requires knowing the order words actually appear in, not
   *  just which keys occur somewhere in the verse. */
  extractStrongsSequenceFrom(html) {
    const sequence = [];
    for (const m of html.matchAll(/data-strong="([^"]*)"/g)) {
      const keys = m[1].split(',').map((k) => k.trim()).filter(Boolean);
      if (keys.length > 0) sequence.push(keys);
    }
    return sequence;
  }

  /**
   * Builds (and caches) a full-Bible index for one module — a Strong's-
   * key occurrence index (word studies) plus a flat verse list with
   * plain text and an ordered Strong's-key sequence per verse (phrase
   * studies), from the same single scan. Originally just built the
   * Strong's index (see the word-study feature); extended rather than
   * duplicated when phrase search needed the same full-Bible pass, so
   * there's one expensive scan serving both features instead of two.
   *
   * Deliberately built on getChapterText + extraction (already proven
   * correct elsewhere in this file) rather than SWORD's own search
   * engine — no confirmed documentation that node-sword-interface's
   * search supports Strong's-number-aware or exact-phrase queries, and
   * getting that wrong silently felt like a worse failure mode than a
   * slower but verified approach.
   *
   * Runs synchronously per chapter and a full Bible is ~1,189 chapters,
   * so without yielding this would block the Node event loop for
   * however long the scan takes. Yielding every 20 chapters keeps the
   * server responsive during the (one-time, per-module) build.
   */
  async buildModuleIndex(moduleCode) {
    if (this._moduleIndexCache.has(moduleCode)) return this._moduleIndexCache.get(moduleCode);
    if (this._moduleIndexBuilding.has(moduleCode)) return this._moduleIndexBuilding.get(moduleCode);

    const buildPromise = (async () => {
      const strongsIndex = new Map();
      const verses = [];
      let chaptersProcessed = 0;

      for (const [book, chapterCount] of BIBLE_BOOKS) {
        for (let chapter = 1; chapter <= chapterCount; chapter++) {
          let rawVerses;
          try {
            rawVerses = this.sword.getChapterText(moduleCode, book, chapter);
          } catch {
            continue; // book/chapter not present in this module's versification — skip
          }

          for (const v of rawVerses) {
            const { content } = this.processVerseContent(v.content);
            const plainText = this.stripHtml(content);
            const verseNr = Number(v.verseNr);
            const strongsSequence = this.extractStrongsSequenceFrom(content);
            verses.push({ book, chapter, verse: verseNr, text: plainText, strongsSequence });

            const keys = this.extractStrongsKeysFrom(content);
            for (const key of keys) {
              if (!strongsIndex.has(key)) strongsIndex.set(key, []);
              strongsIndex.get(key).push({ book, chapter, verse: verseNr, text: plainText });
            }
          }

          chaptersProcessed++;
          if (chaptersProcessed % 20 === 0) {
            await new Promise((resolve) => setImmediate(resolve));
          }
        }
      }

      const result = { strongsIndex, verses };
      this._moduleIndexCache.set(moduleCode, result);
      this._moduleIndexBuilding.delete(moduleCode);
      return result;
    })();

    this._moduleIndexBuilding.set(moduleCode, buildPromise);
    return buildPromise;
  }

  /** Every occurrence of a Strong's key across the whole Bible in one
   *  module — the data behind cross-Bible word studies. First call for
   *  a given module is slow (a real full-Bible scan); every call after
   *  that, for any key in that same module, is an instant Map lookup. */
  async getStrongsOccurrences(moduleCode, strongsKey) {
    const { strongsIndex } = await this.buildModuleIndex(moduleCode);
    return strongsIndex.get(strongsKey) || [];
  }

  /** Every verse containing the exact phrase (case-insensitive plain-
   *  text substring match) — data behind phrase studies by literal
   *  wording. A real, narrower capability than word studies: this only
   *  catches this exact translation's wording, not a different English
   *  rendering of the same underlying phrase (that's what
   *  findStrongsSequenceOccurrences below is for). */
  async findPhraseOccurrences(moduleCode, phrase) {
    const { verses } = await this.buildModuleIndex(moduleCode);
    const needle = phrase.trim().toLowerCase();
    if (!needle) return [];
    return verses
      .filter((v) => v.text.toLowerCase().includes(needle))
      .map((v) => ({ book: v.book, chapter: v.chapter, verse: v.verse, text: v.text }));
  }

  /** Does `verseSequence` (a verse's ordered list of per-word Strong's-
   *  key arrays) contain `querySequence` (an ordered list of single
   *  keys, one per selected word) as a consecutive run, allowing a
   *  match at any position and matching a query position against ANY
   *  of a word's keys (a word can map to more than one Strong's
   *  number)? Verified against 9 cases including word order, multi-key
   *  words, and repeated phrases within one verse. */
  _sequenceContains(verseSequence, querySequence) {
    const qLen = querySequence.length;
    if (qLen === 0 || verseSequence.length < qLen) return false;
    for (let i = 0; i <= verseSequence.length - qLen; i++) {
      let matchesHere = true;
      for (let j = 0; j < qLen; j++) {
        if (!verseSequence[i + j].includes(querySequence[j])) {
          matchesHere = false;
          break;
        }
      }
      if (matchesHere) return true;
    }
    return false;
  }

  /** Every verse containing the same sequence of underlying Strong's-
   *  tagged words, regardless of how this translation renders them in
   *  English — data behind phrase studies by original-language words.
   *  Catches "kingdom of heaven" and "kingdom of the heavens" alike, as
   *  long as both are built from the same tagged words in the same
   *  order; still specific to this module's own tagging, not a
   *  cross-translation or grammatical-form-aware match. */
  async findStrongsSequenceOccurrences(moduleCode, querySequence) {
    if (!Array.isArray(querySequence) || querySequence.length === 0) return [];
    const { verses } = await this.buildModuleIndex(moduleCode);
    return verses
      .filter((v) => this._sequenceContains(v.strongsSequence, querySequence))
      .map((v) => ({ book: v.book, chapter: v.chapter, verse: v.verse, text: v.text }));
  }
}

export const swordService = new SwordService();
