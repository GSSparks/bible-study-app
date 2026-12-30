import { useEffect, useId, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { Bookmark, ChevronDown, List, X } from 'lucide-react';
import { api } from '../api/client.js';
import SelectableNoteRegion from './SelectableNoteRegion.jsx';
import { injectTocLinks } from '../utils/dictHtml.js';
import FootnotePopup from './FootnotePopup.jsx';

function sanitize(html) {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true }, FORBID_TAGS: ['style'], FORBID_ATTR: ['style'],
  });
}

function extractStrongsData(target) {
  let el = target;
  for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
    if (el.dataset?.strong) return { key: el.dataset.strong, morph: el.dataset.morph || null, word: el.textContent?.trim() || null };
    if (el.classList?.contains('strongs')) {
      const text = el.textContent.trim();
      if (/^[GH]\d{1,5}$/.test(text)) return { key: text, morph: null, word: null };
    }
  }
  return null;
}

export default function DictionaryPane({ module, active = true, comparison, focusedReference, onVerseRefClick, onStrongsClick, onOpenInDictionary, initialKey, initialFilter, refreshNonce, isLoggedIn = false }) {
  const [mode, setMode] = useState('probing');
  const [refVerses, setRefVerses] = useState([]);
  const [page, setPage] = useState({ results: [] });
  const [offset, setOffset] = useState(0);
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const lastRequest = useRef(null);
  const [missing, setMissing] = useState('');
  const [searchError, setSearchError] = useState(false);
  const [filter, setFilter] = useState('');
  const [selection, setSelection] = useState(null);
  const selectedKey = selection?.module === module ? selection.key : null;
  const setSelectedKey = key => setSelection(key ? { module, key } : null);
  const resolving = useRef(null);
  const [entryHtml, setEntryHtml] = useState('');
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [loadingEntry, setLoadingEntry] = useState(false);
  const [error, setError] = useState(null);
  const [footnotePopup, setFootnotePopup] = useState(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const [bookmarks, setBookmarks] = useState([]);
  const [toc, setToc] = useState([]);
  const [tocOpen, setTocOpen] = useState(false);
  const filterInputRef = useRef(null);
  const contentRef = useRef(null);

  const bookmarkedSet = useMemo(() => new Set(bookmarks.map((b) => b.reference)), [bookmarks]);

  useEffect(() => {
    setBookmarks([]);
    if (!isLoggedIn || !module) return;
    let live = true;
    api.listBookmarks({ module }).then(rows => { if (live) setBookmarks(rows); }).catch(() => {});
    return () => { live = false; };
  }, [module, refreshNonce, isLoggedIn]);

  async function toggleBookmark() {
    if (!selectedKey) return;
    if (bookmarkedSet.has(selectedKey)) {
      const bm = bookmarks.find((b) => b.reference === selectedKey);
      if (!bm) return;
      setBookmarks((prev) => prev.filter((b) => b.id !== bm.id));
      api.deleteBookmark(bm.id).catch(() => {
        setBookmarks((prev) => [...prev, bm]);
      });
    } else {
      const optimistic = { id: `__opt_${Date.now()}`, reference: selectedKey, module };
      setBookmarks((prev) => [optimistic, ...prev]);
      api.createBookmark({ module, reference: selectedKey }).then((created) => {
        setBookmarks((prev) => prev.map((b) => (b.id === optimistic.id ? created : b)));
      }).catch(() => {
        setBookmarks((prev) => prev.filter((b) => b.id !== optimistic.id));
      });
    }
  }

  useEffect(() => {
    if (!module) return;
    const controller = new AbortController();
    setError(null);
    setMode('probing');

    if (!focusedReference || module.startsWith('builtin:')) {
      setMode('keys');
      return;
    }
    api
      .getLinkedPassage(module, focusedReference, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.verses?.length > 0) {
          setRefVerses(res.verses);
          setMode('reference');
        } else {
          setMode('keys');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMode('keys');
      });
    return () => controller.abort();
  }, [module, focusedReference, refreshNonce]);

  useEffect(() => {
    setMissing('');
    closePicker();
    setLoadingEntry(false);
    setSelectedKey(null);
    setEntryHtml('');
    setError(null);
    setToc([]);
    setTocOpen(false);
  }, [module]);

  useEffect(() => {
    if (mode !== 'keys' || !module || !active || !showDropdown) return;
    const controller = new AbortController();
    let timer;
    setLoadingKeys(true);
    setSearchError(false);
    setCursor(0);
    document.getElementById(listId)?.parentElement?.scrollTo?.(0, 0);
    setPage({ results: [] });
    async function search() {
      try {
        const data = await api.searchDictionary(module, filter.trim(), offset, controller.signal);
        if (controller.signal.aborted) return;
        setPage(data);
        if (data.indexing) timer = setTimeout(search, 2000);
      } catch {
        if (!controller.signal.aborted) setSearchError(true);
      } finally {
        if (!controller.signal.aborted) setLoadingKeys(false);
      }
    }
    timer = setTimeout(search, filter ? 180 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [mode, module, active, showDropdown, filter, offset, refreshNonce]);

  // Each row owns its comparison. Only the newly activated tab resolves it.
  useEffect(() => {
    if (!active || !module || initialFilter) return;
    const request = initialKey && initialKey !== lastRequest.current ? initialKey : null;
    const strong = request?.strong?.replace(/^([GH])0+(?=\d)/i, '$1').toUpperCase() || comparison?.current;
    if (typeof request === 'string') { pickKey(request); return; }
    if (!strong) return;
    const controller = new AbortController();
    resolving.current = controller;
    api.searchDictionary(module, strong, 0, controller.signal).then(({ results, numbered }) => {
      if (controller.signal.aborted) return;
      lastRequest.current = initialKey;
      if (!request && numbered === false) return;
      if (request && comparison) comparison.current = strong;
      const match = results.find(item => item.strong === strong);
      // A drawer lookup can arrive after the user has started another search.
      // Update the entry behind the picker without dismissing their new query.
      if (match) {
        setMissing('');
        setSelectedKey(match.key);
      } else {
        setMissing(strong);
        setSelectedKey(null);
        setLoadingEntry(false);
      }
    }).catch(() => { if (!controller.signal.aborted) setError('Unable to look up ' + strong); });
    return () => controller.abort();
  }, [module, active, initialKey, initialFilter]);

  useEffect(() => {
    if (initialFilter) {
      setMode('keys');
      setSelectedKey(null);
      setOffset(0);
      setFilter(initialFilter);
      setShowDropdown(true);
    }
  }, [initialFilter]);

  useEffect(() => {
    if (!active || !selectedKey || mode !== 'keys') return;
    let cancelled = false;
    setLoadingEntry(true);
    setError(null);
    setEntryHtml('');
    setToc([]);
    setTocOpen(false);
    api
      .getDictionaryEntry(module, selectedKey)
      .then((res) => {
        if (cancelled) return;
        if (res.strong && comparison && !comparison.current) comparison.current = res.strong;
        const { html, toc: newToc } = injectTocLinks(sanitize(res.html));
        setEntryHtml(html);
        setToc(newToc);
      })
      .catch(async () => {
        if (cancelled) return;
        // Resolve abbreviated cross-references using ranked keys.
        // Handles cases like selectedKey="MEASURE" when the entry is
        // "MEASURE (NOUN AND VERB)" or "MEASURE, NOUN".
        const q = selectedKey.toLowerCase();
        const page = await api.searchDictionary(module, q, 0).catch(() => null);
        if (cancelled) return;
        const match = page?.results.map(item => item.key).find((k) => {
          const kl = k.toLowerCase();
          return kl === q || kl.startsWith(q + ' ') || kl.startsWith(q + ',') || kl.startsWith(q + '(');
        });
        if (match && match !== selectedKey) {
          cancelled = true; // keep loadingEntry=true; re-run with resolved key takes over
          setSelectedKey(match);
          return;
        }
        setError(`No entry found for "${selectedKey}"`);
      })
      .finally(() => { if (!cancelled) setLoadingEntry(false); });
    return () => { cancelled = true; };
  }, [module, selectedKey, mode, active]);

  function closePicker() {
    setShowDropdown(false);
    setOffset(0);
    setFilter('');
  }

  function pickKey(key, strong) {
    resolving.current?.abort();
    lastRequest.current = initialKey;
    if (comparison) comparison.current = strong || (/^[GH]\d+$/i.test(key) ? key.toUpperCase() : null);
    setMissing('');
    setSelectedKey(key);
    closePicker();
  }

  const choices = [
    ...(!filter.trim() && !offset ? bookmarks.map(b => ({ key: b.reference, bookmark: true })) : []),
    ...page.results,
  ];

  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { closePicker(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    if (!showDropdown) { setShowDropdown(true); return; }
    const item = choices[cursor];
    if (event.key === 'Enter') {
      if (item) pickKey(item.key, item.strong);
      return;
    }
    const next = Math.max(0, Math.min(choices.length - 1, cursor + (event.key === 'ArrowDown' ? 1 : -1)));
    setCursor(next);
    document.getElementById(listId + next)?.scrollIntoView?.({ block: 'nearest' });
  }

  function jumpToSection(id) {
    if (!contentRef.current) return;
    const target = contentRef.current.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTocOpen(false);
    }
  }

  function handleContentClick(e) {
    // Prevent any <a> from escaping to the browser's URL handler
    const linkEl = e.target.closest('a[href]');
    if (linkEl) {
      e.preventDefault();
      const href = linkEl.getAttribute('href') || '';
      if (href.startsWith('#')) {
        const targetId = href.slice(1);
        const target = contentRef.current?.querySelector(`#${CSS.escape(targetId)}`);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      // Strong's via href
      const strongsM = href.match(/^(?:strongs?|lemma):([GH]\d{1,5})$/i)
        || (!href.includes(':') && !href.includes('/') && href.match(/^([GH]\d{1,5})$/i));
      if (strongsM) {
        onStrongsClick?.(strongsM[1].toUpperCase(), e, null, linkEl.textContent.trim(), module);
        return;
      }
      // Vine's / dict cross-ref via href
      const dictM = href.match(/^Vines?:\s*(.+)$/i);
      if (dictM) { setMode('keys'); pickKey(dictM[1].trim()); return; }
      // Anything else with a legible href that looks like a dict key
      if (href && !href.startsWith('http') && !href.startsWith('sword://')) {
        setMode('keys'); pickKey(href.trim()); return;
      }
      return;
    }

    const dictXrefEl = e.target.closest('.dict-xref');
    if (dictXrefEl) {
      onOpenInDictionary?.(dictXrefEl.dataset.strongKey);
      return;
    }

    // Dict entry cross-reference span (produced by backend processDictHyperlinks)
    const entryRefEl = e.target.closest('.dict-entry-ref');
    if (entryRefEl) {
      const key = entryRefEl.dataset.key;
      if (key) { setMode('keys'); pickKey(key); }
      return;
    }

    const footnoteEl = e.target.closest('.footnote-marker');
    if (footnoteEl) {
      setFootnotePopup({ text: footnoteEl.dataset.note, x: e.clientX, y: e.clientY });
      return;
    }
    const xrefEl = e.target.closest('.xref-marker');
    if (xrefEl) {
      onVerseRefClick?.(xrefEl.dataset.refs, e);
      return;
    }
    const verseRefEl = e.target.closest('.verse-ref');
    if (verseRefEl) {
      onVerseRefClick?.(verseRefEl.dataset.ref, e);
      return;
    }
    if (!onStrongsClick) return;
    const result = extractStrongsData(e.target);
    if (result) onStrongsClick(result.key, e, result.morph, result.word, module);
  }

  if (mode === 'probing') {
    return <div className="flex h-full items-center justify-center bg-page text-pageMuted">Loading…</div>;
  }

  if (mode === 'reference') {
    return (
      <div className="h-full overflow-y-auto bg-page px-6 py-6 text-pageText">
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        <SelectableNoteRegion
          module={module}
          className="markdown-body markdown-body-page max-w-2xl font-display text-base leading-relaxed text-pageText"
          onClick={handleContentClick}
        >
          {refVerses.map((v) => (
            <div key={`${v.chapter}-${v.verseNr}`} className="mb-2">
              <sup className="mr-1 text-xs text-pageAccent">{v.verseNr}</sup>
              <div className="inline" dangerouslySetInnerHTML={{ __html: sanitize(v.content) }} />
            </div>
          ))}
        </SelectableNoteRegion>

        {footnotePopup && (
          <FootnotePopup
            text={footnotePopup.text}
            x={footnotePopup.x}
            y={footnotePopup.y}
            onClose={() => setFootnotePopup(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Compact entry picker header */}
      <div className="relative shrink-0 border-b border-rule bg-ink px-3 py-2">
        <div
          className="relative z-20 flex min-h-11 cursor-text items-center gap-2 rounded border border-rule bg-panel px-3 py-1.5"
          onClick={() => { setShowDropdown(true); filterInputRef.current?.focus(); }}
        >
          <input
            role="combobox"
            aria-label="Search dictionary"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listId : undefined}
            aria-activedescendant={showDropdown && choices[cursor] ? listId + cursor : undefined}
            onKeyDown={navigate}
            maxLength={120}
            name="entry-search"
            ref={filterInputRef}
            value={filter}
            onChange={(e) => { setOffset(0); setFilter(e.target.value); setShowDropdown(true); }}
            onFocus={() => { resolving.current?.abort(); setShowDropdown(true); }}
            placeholder="Search words, definitions or Strong’s numbers…"
            className="min-w-0 flex-1 text-ellipsis bg-transparent text-base lg:text-sm text-parchment placeholder:text-muted focus:outline-none"
          />
          {selectedKey && !showDropdown && (
            <span className="max-w-[35%] truncate text-xs text-muted">{selectedKey}</span>
          )}
          <ChevronDown size={14} className={`shrink-0 text-muted transition-transform ${showDropdown ? 'rotate-180' : ''}`} />
        </div>

        {showDropdown && (
          <>
            <div className="fixed inset-0 z-10" onClick={closePicker} />
            <div className="absolute left-3 right-3 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded border border-rule bg-ink shadow-lg">
              {page.keysOnly && <p className="px-3 py-1 text-xs text-muted">{page.indexing ? 'Indexing definitions…' : 'Key search only'}</p>}
              <div id={listId} role="listbox" aria-label="Dictionary entries">
                {choices.map(({ key, strong, title, lemma, transliteration, preview, bookmark }, i) => (
                  <button
                    key={i} id={listId + i} role="option" aria-selected={i === cursor}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => pickKey(key, strong)}
                    className={`block min-h-11 w-full px-3 py-1.5 text-left text-sm hover:bg-panel ${i === cursor ? 'bg-verdigris/20 text-brass' : 'text-parchment'}`}
                  >
                    <span className="block truncate">
                      {bookmark && <Bookmark size={12} className="mr-1 inline fill-brass text-brass" />}
                      <bdi>{strong || key}</bdi>
                      {strong && strong !== key && <span className="ml-1 text-xs text-muted">{key}</span>}
                      {lemma && <bdi className="ml-2 font-display text-base">{lemma}</bdi>}
                      {transliteration && <span> ({transliteration})</span>}
                      {title && <bdi className="ml-2">{title}</bdi>}
                    </span>
                    {preview && <span dir="auto" className="block truncate font-display text-sm text-parchment/80">{preview}</span>}
                  </button>
                ))}
              </div>
              {loadingKeys && <p className="px-3 py-2 text-xs text-muted">Searching…</p>}
              {!loadingKeys && !choices.length && (
                <p role="status" className="px-3 py-2 text-sm text-muted">{searchError ? 'Unable to search this dictionary.' : 'No matching entries in this dictionary.'}</p>
              )}
              <div className="flex justify-between text-sm text-brass">
                {offset > 0 && <button className="min-h-11 px-3" onClick={() => setOffset(Math.max(0, offset - 40))}>Previous</button>}
                {page.more && <button className="ml-auto min-h-11 px-3" onClick={() => setOffset(offset + page.results.length)}>Next</button>}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Entry content — relative flex wrapper for TOC sidebar */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden bg-page text-pageText">

        {/* Desktop: sliding TOC panel */}
        {toc.length > 0 && (
          <div
            className={[
              'hidden lg:flex lg:shrink-0 overflow-hidden bg-page transition-[width] duration-300 ease-in-out',
              tocOpen ? 'w-52 border-r border-pageBorder' : 'w-0',
            ].join(' ')}
          >
            <div className="w-52 shrink-0 overflow-y-auto px-3 py-4">
              <p className="mb-2 font-sans text-nano uppercase tracking-widest text-pageMuted">Contents</p>
              <nav className="space-y-0.5">
                {toc.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => jumpToSection(item.id)}
                    className={`block w-full text-left text-xs leading-snug transition-colors hover:text-pageAccent ${
                      item.major
                        ? 'py-1 font-sans font-semibold text-pageText/80'
                        : 'py-0.5 pl-3 text-pageMuted'
                    }`}
                  >
                    {item.text}
                  </button>
                ))}
              </nav>
            </div>
          </div>
        )}

        {/* Desktop: static toggle tab — flex sibling, never animates position */}
        {toc.length > 0 && (
          <button
            onClick={() => setTocOpen((o) => !o)}
            title={tocOpen ? 'Close contents' : 'Open contents'}
            className="mt-16 hidden h-8 w-5 shrink-0 items-center justify-center self-start rounded-r border border-l-0 border-pageBorder bg-page text-pageMuted shadow-sm hover:text-pageAccent lg:flex"
          >
            <List size={11} />
          </button>
        )}

        {/* Mobile: TOC drops from top with close button in header */}
        {toc.length > 0 && (
          <div
            className={[
              'absolute left-0 right-0 top-0 z-20 overflow-hidden border-b border-pageBorder bg-page transition-[max-height] duration-300 ease-in-out lg:hidden',
              tocOpen ? 'max-h-64' : 'max-h-0',
            ].join(' ')}
          >
            <div className="px-3 py-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="font-sans text-nano uppercase tracking-widest text-pageMuted">Contents</p>
                <button onClick={() => setTocOpen(false)} className="rounded p-0.5 text-pageMuted hover:text-pageAccent">
                  <X size={11} />
                </button>
              </div>
              <nav className="max-h-48 space-y-0.5 overflow-y-auto">
                {toc.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => jumpToSection(item.id)}
                    className={`block w-full text-left text-xs leading-snug transition-colors hover:text-pageAccent ${
                      item.major
                        ? 'py-1 font-sans font-semibold text-pageText/80'
                        : 'py-0.5 pl-3 text-pageMuted'
                    }`}
                  >
                    {item.text}
                  </button>
                ))}
              </nav>
            </div>
          </div>
        )}

        {/* Mobile: open button — only shown when TOC is closed */}
        {toc.length > 0 && !tocOpen && (
          <button
            onClick={() => setTocOpen(true)}
            title="Open contents"
            className="absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded border border-pageBorder bg-page text-pageMuted shadow-sm hover:text-pageAccent lg:hidden"
          >
            <List size={11} />
          </button>
        )}

        {/* Scrollable entry */}
        <div ref={contentRef} className="min-w-0 flex-1 overflow-y-auto px-6 py-6">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {missing && <p className="text-pageMuted">No entry for {missing} in this dictionary.</p>}
          {!selectedKey && !missing && <p className="text-pageMuted">Search or browse entries above.</p>}
          {loadingEntry && <p className="text-pageMuted">Loading…</p>}
          {selectedKey && !loadingEntry && (
            <SelectableNoteRegion
              module={module}
              className="markdown-body markdown-body-page max-w-2xl font-display text-base leading-relaxed text-pageText"
              onClick={handleContentClick}
            >
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-sans text-xs uppercase tracking-wide text-verdigris">{selectedKey}</h2>
                {isLoggedIn && (
                  <button
                    onClick={toggleBookmark}
                    className="ml-2 shrink-0 rounded p-0.5"
                    title={bookmarkedSet.has(selectedKey) ? 'Remove bookmark' : 'Bookmark this entry'}
                  >
                    <Bookmark
                      size={14}
                      strokeWidth={2}
                      className={bookmarkedSet.has(selectedKey) ? 'fill-brass text-brass' : 'text-muted hover:text-brass'}
                    />
                  </button>
                )}
              </div>
              <div dangerouslySetInnerHTML={{ __html: entryHtml }} />
            </SelectableNoteRegion>
          )}
        </div>
      </div>

      {footnotePopup && (
        <FootnotePopup
          text={footnotePopup.text}
          x={footnotePopup.x}
          y={footnotePopup.y}
          onClose={() => setFootnotePopup(null)}
        />
      )}
    </div>
  );
}