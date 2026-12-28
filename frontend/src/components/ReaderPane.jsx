import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { api } from '../api/client.js';
import { BibleReadingLayoutContext, ReadingLineSpacingContext } from '../contexts/BibleReadingLayoutContext.js';
import useScriptureNotes from '../hooks/useScriptureNotes.js';
import { getAdjacentChapter, BIBLE_BOOKS } from '../utils/bibleBooks.js';
import { parseVerseTokens, collectStrongsKeys } from '../utils/parseInterlinear.js';
import { verseFocusIndex, verseFocusPoints } from '../utils/verseFocus.js';
import { hasVerseContent } from '../utils/readChapter.js';
import { createChapterWindow } from '../utils/chapterWindow.js';
import { annotateCodexRefs } from '../utils/codexAnnotate.js';
import { resolveScriptureSelection, verseKeyToRef } from '../utils/scriptureSelection.js';
import VerseCommentaryEditor from './VerseCommentaryEditor.jsx';
import VerseNotesPopup from './VerseNotesPopup.jsx';
import ShareFindingModal from './ShareFindingModal.jsx';
import ScriptureSelectionToolbar from './ScriptureSelectionToolbar.jsx';

const BOOK_BY_OSIS = Object.fromEntries(BIBLE_BOOKS.map((b) => [b.osis, b]));

// Shared across all ReaderPane instances — fetched once, then reused.
let _codexEntriesCache = null;
let _codexEntriesFetching = false;
const _codexEntriesListeners = [];

// ─── constants ────────────────────────────────────────────────────────────────

const HIGHLIGHT_COLORS = [
  { id: 'yellow', label: 'Yellow' },
  { id: 'blue',   label: 'Blue'   },
  { id: 'green',  label: 'Green'  },
  { id: 'pink',   label: 'Pink'   },
  { id: 'purple', label: 'Purple' },
];

// Tailwind classes — full strings so JIT picks them up
const HIGHLIGHT_BG = {
  yellow: 'bg-amber-300/30',
  blue:   'bg-sky-300/30',
  green:  'bg-emerald-300/25',
  pink:   'bg-rose-300/25',
  purple: 'bg-violet-300/25',
};

const HIGHLIGHT_SWATCH = {
  yellow: 'bg-amber-400',
  blue:   'bg-sky-400',
  green:  'bg-emerald-400',
  pink:   'bg-rose-400',
  purple: 'bg-violet-400',
};



// ─── pure helpers ─────────────────────────────────────────────────────────────

const keyOfVerse = v => `${v.bibleBookShortTitle}-${v.chapter}-${v.verseNr}`;

function groupVerses(verses) {
  const segments = [];
  let prev = null;
  for (const v of verses) {
    const sameChapter =
      prev &&
      prev.bibleBookShortTitle === v.bibleBookShortTitle &&
      prev.chapter === v.chapter;
    const sameBook = prev && prev.bibleBookShortTitle === v.bibleBookShortTitle;
    const contiguous =
      sameChapter && Number(v.absoluteVerseNr) === Number(prev.absoluteVerseNr) + 1;
    const hasTitles = v.titles && v.titles.length > 0;
    if (!contiguous || hasTitles) {
      segments.push({
        key: keyOfVerse(v),
        showHeader: !sameChapter,
        showBookTitle: !sameBook && Number(v.chapter) === 1,
        bookOsis: v.bibleBookShortTitle,
        chapter: Number(v.chapter),
        sectionTitles: hasTitles ? v.titles : [],
        verses: [],
      });
    }
    // Count placeholders for continuity and keep their headings, but never
    // give an empty row a selectable verse label or scroll focus point.
    if (hasVerseContent(v)) segments[segments.length - 1].verses.push(v);
    prev = v;
  }
  return segments.filter(seg => seg.showHeader || seg.sectionTitles.length || seg.verses.length);
}

function parseRefToChapter(ref) {
  if (!ref) return null;
  const m = ref.trim().match(/^(\S+)\s+(\d+)/);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const book = BIBLE_BOOKS.find(b => b.name.toLowerCase() === name || b.osis.toLowerCase() === name);
  return { book: book?.osis ?? m[1], chapter: parseInt(m[2], 10) };
}

// Strip HTML tags to get plain readable text from SWORD verse content.
function stripHtml(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el.textContent || '';
}

// Walk up to 4 ancestors looking for a Strong's key in the SWORD markup.
function extractStrongsData(target) {
  let el = target;
  for (let d = 0; el && d < 4; d++, el = el.parentElement) {
    if (el.dataset?.strong)
      return { key: el.dataset.strong, morph: el.dataset.morph || null, word: el.textContent?.trim() || null };
    const href = el.getAttribute?.('href') || '';
    if (href.startsWith('strong:'))
      return { key: href.slice(7), morph: null, word: el.textContent?.trim() || null };
    const titleMatch = (el.getAttribute?.('title') || '').match(/\b([GH]\d{1,5})\b/);
    if (titleMatch)
      return { key: titleMatch[1], morph: null, word: el.textContent?.trim() || null };
    if (el.classList?.contains('strongs')) {
      const t = el.textContent.trim();
      if (/^[GH]\d{1,5}$/.test(t)) return { key: t, morph: null, word: null };
    }
    const ownText = el.textContent?.trim();
    if (ownText && /^[GH]\d{1,5}$/.test(ownText))
      return { key: ownText, morph: null, word: null };
  }
  return null;
}

// ─── component ────────────────────────────────────────────────────────────────

const VerseText = memo(function VerseText({ content, entries }) {
  return <span data-scripture-text dangerouslySetInnerHTML={{ __html: annotateCodexRefs(content, entries) }} />;
});

export default function ReaderPane({
  module,
  reference,
  focusMode = false,
  noScroll = false,
  onNavigate,
  onScrollNavigate,
  readingSync,
  onStrongsClick,
  onVerseRefClick,
  refreshNonce,
  isLoggedIn,
  showMarginalia = false,
  onOpenInTab: _ooit, onAnnotate: _oa,
  onAskAboutPassage, onPhraseStudy, onStudyInCodex,
  onPersonalCommentarySaved,
  interlinearMode: interlinearModeProp,
  onInterlinearToggle,
  onSearchTopical,
  secondary = false,
}) {
  const readingLayout = useContext(BibleReadingLayoutContext);
  const spacing = useContext(ReadingLineSpacingContext);
  const verseByVerse = readingLayout === 'verse-by-verse';
  const [records, setRecords] = useState([]);
  const verses = useMemo(() => records.filter(hasVerseContent), [records]);
  const [omission, setOmission] = useState(null);
  const [blockedEdges, setBlockedEdges] = useState({});
  const [limitSide, setLimitSide] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [focusedVerseKey, setFocusedVerseKey] = useState(null);
  const [highlightMap, setHighlightMap] = useState({}); // verseKey → { id, color }
  const [updatingHighlights, setUpdatingHighlights] = useState(false);
  const highlightRequest = useRef(false);
  const highlightModule = useRef(module);
  const [verseNotes, setVerseNotes] = useState(null);
  const { countNotes, noteVersion } = useScriptureNotes(verses, isLoggedIn);
  const [contextMenu, setContextMenu] = useState(null);   // { verseKey, verseRef, x, y }
  const [noteEditor, setNoteEditor] = useState(null);     // { verseRef, x, y }
  const [shareFinding, setShareFinding] = useState(null);   // { verseRef, verseText, x, y }
  const [phraseSelection, setPhraseSelection] = useState(null);
  const selectionContentRef = useRef(null);
  const selectionPointer = useRef(null);
  const [codexStudyType, setCodexStudyType] = useState('english'); // 'english' | 'original'
  const [interlinearInternal, setInterlinearInternal] = useState(false);
  const [strongsCache, setStrongsCache] = useState(new Map()); // strongsKey → transcription string
  const [codexEntries, setCodexEntries] = useState(_codexEntriesCache ?? []);
  const interlinearMode = interlinearModeProp !== undefined ? interlinearModeProp : interlinearInternal;

  // ── continuous-reading refs ──────────────────────────────────────────────
  const chapters = useRef(null);
  const geometry = useRef(null);
  const touchScrolling = useRef(false);
  // A fixed origin leaves room for earlier chapters without moving the
  // scrollport. Only rendered chapters participate in layout.
  const leadingSpace = useRef(0);
  const [scrollRoot, setScrollRoot] = useState(null);
  const scrollContainerRef = useRef(null);     // this component's root div
  const actualScrollRef    = useRef(null);     // resolved scroll ancestor (differs when noScroll=true)
  const checkReflowRef = useRef(null);
  const reflowScrollTop = useRef(null);
  const topSentinelRef     = useRef(null);
  const bottomSentinelRef  = useRef(null);
  const verseRefs          = useRef(new Map()); // verseKey → span DOM element
  const fetchedKeys        = useRef(new Set()); // keys already fetched or in-flight
  const prependScrollAnchor = useRef(null);    // { key, savedContentTop } — compensate scroll after prepend/trim
  const lastEmittedKey      = useRef(null);     // dedup: verseKey last emitted by scroll tracker
  const scrollEmission = useRef(null);
  const pendingSync = useRef(null);
  const pendingScroll = useRef(null);

  useLayoutEffect(() => {
    highlightModule.current = module;
  }, [module]);

  // ── highlight loader ─────────────────────────────────────────────────────

  const loadHighlights = useCallback(async (book, chapter, mod, slot) => {
    try {
      const highlights = await api.listHighlights({ prefix: `${book} ${chapter}:` });
      if (highlightModule.current !== mod || (slot && !chapters.current?.contains(slot))) return;
      setHighlightMap((prev) => {
        const next = { ...prev };
        // Clear stale entries for this chapter
        for (const k of Object.keys(next)) {
          if (k.startsWith(`${book}-${chapter}-`)) delete next[k];
        }
        for (const hl of highlights) {
          if (hl.module !== mod) continue;
          const m = hl.reference.match(/^(\S+)\s+(\d+):(\d+)$/);
          if (m) next[`${m[1]}-${m[2]}-${m[3]}`] = { id: hl.id, color: hl.color };
        }
        return next;
      });
    } catch {
      // Not logged in or network error — silently ignore
    }
  }, []);

  function renderNoteIndicator(verse, verseKey) {
    const count = countNotes(verse);
    if (!count) return null;
    const label = `View ${count} ${count === 1 ? 'note' : 'notes'}`;
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={(event) => {
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          setVerseNotes({ reference: verseKeyToRef(verseKey), x: rect.left, y: rect.bottom });
        }}
        className="inline-flex h-5 w-5 items-center justify-center align-middle hover:text-amber-500"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
      </button>
    );
  }

  function renderVerseLabel(verse, verseKey, numberClassName) {
    const number = <sup data-verse-number="true" className={numberClassName}>{verse.verseNr}</sup>;
    const indicator = renderNoteIndicator(verse, verseKey);
    if (!verseByVerse) return <>{number}{indicator}</>;

    return (
      <span className="bible-verse-gutter">
        <span className="bible-verse-note-slot">{indicator}</span>
        {number}
      </span>
    );
  }

  // ── chapter loader ───────────────────────────────────────────────────────

  const commitChapter = useCallback((slots, added, removed, leadingChanged) => {
    setLoading(false);
    setError(null);
    if (leadingChanged && !prependScrollAnchor.current) {
      const container = actualScrollRef.current;
      const retained = slots.find(slot => slot !== added);
      const first = retained?.verses.find(hasVerseContent);
      const fallback = first && keyOfVerse(first);
      const el = verseRefs.current.get(lastEmittedKey.current) || verseRefs.current.get(fallback);
      if (container && el) {
        prependScrollAnchor.current = {
          key: el.dataset.versekey,
          savedContentTop: el.getBoundingClientRect().top + container.scrollTop - container.getBoundingClientRect().top,
        };
      }
    }

    setRecords(slots.flatMap(slot => slot.verses));
    if (removed.length) {
      setHighlightMap(prev => {
        const next = { ...prev };
        for (const k of Object.keys(next)) {
          if (removed.some(slot => k.startsWith(`${slot.book}-${slot.chapter}-`))) delete next[k];
        }
        return next;
      });
    }
    if (added && isLoggedIn) loadHighlights(added.book, added.chapter, module, added);
  }, [loadHighlights, module, isLoggedIn]);

  function atEdge(side) {
    const root = actualScrollRef.current;
    if (!root?.clientHeight) return false;
    return side < 0
      ? root.scrollTop <= leadingSpace.current + 1
      : root.scrollHeight - root.clientHeight - root.scrollTop <= 1;
  }

  function canDrop(slot, side) {
    const container = actualScrollRef.current;
    if (!container?.clientHeight) return false;
    // A heading can split a chapter into several consecutive segments.
    const parts = selectionContentRef.current?.querySelectorAll(`[data-slot="${slot.key}"]`);
    if (!parts?.length) return false;
    const selection = window.getSelection();
    for (const part of parts) {
      if (part.contains(document.activeElement)) return false;
      if (selection && !selection.isCollapsed && selection.containsNode(part, true)) return false;
    }
    const rect = parts[side < 0 ? 0 : parts.length - 1].getBoundingClientRect();
    if (!rect.height) return false;
    const top = container.getBoundingClientRect().top;
    return side < 0 ? rect.top >= top + container.clientHeight : rect.bottom <= top;
  }

  // ── Codex entries — shared fetch, one request across all instances ─────
  useEffect(() => {
    if (_codexEntriesCache) return;
    if (_codexEntriesFetching) {
      _codexEntriesListeners.push(setCodexEntries);
      return () => {
        const i = _codexEntriesListeners.indexOf(setCodexEntries);
        if (i !== -1) _codexEntriesListeners.splice(i, 1);
      };
    }
    _codexEntriesFetching = true;
    api.listCodexEntries()
      .then((entries) => {
        _codexEntriesCache = entries;
        setCodexEntries(entries);
        _codexEntriesListeners.forEach((fn) => fn(entries));
        _codexEntriesListeners.length = 0;
      })
      .catch(() => { _codexEntriesFetching = false; });
  }, []);

  useLayoutEffect(() => () => {
    chapters.current?.dispose();
    chapters.current = null;
    pendingScroll.current = null;
  }, [focusMode, module, refreshNonce, commitChapter]);

  useLayoutEffect(() => {
    pendingSync.current = null;
    setOmission(null);
    if (!module || !reference) return;
    let cancelled = false;

    if (focusMode) {
      const parsed = parseRefToChapter(reference);
      if (!parsed) return;
      const key = `${parsed.book}|${parsed.chapter}`;
      const emitted = scrollEmission.current === reference;
      scrollEmission.current = null;
      if (!chapters.current?.focus(key)) {
        chapters.current?.dispose();
        prependScrollAnchor.current = null;
        leadingSpace.current = 0;
        if (topSentinelRef.current) topSentinelRef.current.style.marginTop = '';
        lastEmittedKey.current = null;
        setRecords([]);
        setHighlightMap({});
        setError(null);
        setLoading(true);
        setLimitSide(0);
        setBlockedEdges({});
        chapters.current = createChapterWindow(module, parsed, {
          commit: commitChapter, canDrop, atEdge, fail: setError, onLimit: setLimitSide,
          onBlocked(side, status) {
            setBlockedEdges(prev => side ? { ...prev, [side]: status } : {});
          },
        });
        chapters.current.fill();
      } else if (emitted) return;

      const verse = parseInt(reference.split(':')[1], 10);
      const target = `${parsed.book}-${parsed.chapter}-${verse || 1}`;
      pendingScroll.current = { target, explicit: Boolean(verse) };
      setFocusedVerseKey(verse ? target : null);
      return;
    }

    // Non-focusMode: single chapter
    setLoading(true);
    setError(null);
    setRecords([]);
    setHighlightMap({});
    api.getPassage(module, reference)
      .then((res) => {
        if (cancelled) return;
        setRecords(res.verses || []);
        const parsed = parseRefToChapter(reference);
        if (parsed) {
          loadHighlights(parsed.book, parsed.chapter, module);
        }
      })
      .catch((e)  => { if (!cancelled) setError(e.message); })
      .finally(()  => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [module, reference, focusMode, refreshNonce, commitChapter, loadHighlights]);

  // ── scroll to pending verse ──────────────────────────────────────────────

  const alignPendingVerse = useCallback(() => {
    const root = actualScrollRef.current;
    if (!pendingScroll.current || !root?.clientHeight || !chapters.current?.ready) return;
    const { target, explicit } = pendingScroll.current;
    const el = verseRefs.current.get(target);
    if (!el) return;
    pendingScroll.current = null;
    // Establish the origin only during explicit navigation. Reserve CSS
    // pixels, not offscreen verse nodes. Appends can grow the native end.
    if (!leadingSpace.current) {
      // About 3,300px per chapter across the full canon, with a fallback
      // for unusually large type or interlinear layouts.
      leadingSpace.current = 4_000_000;
      topSentinelRef.current.style.marginTop = `${leadingSpace.current}px`;
      geometry.current = null;
    }
    lastEmittedKey.current = explicit ? target : null;
    root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientHeight * 0.35 + 1;
    reflowScrollTop.current = root.scrollTop;
  }, []);

  useLayoutEffect(() => {
    if (!focusMode || !pendingScroll.current || !chapters.current?.ready) return;
    const { target, explicit } = pendingScroll.current;
    // Wait for this chapter, then handle both empty and absent verse records.
    if (!verseRefs.current.has(target)) {
      const [book, chapter, verse] = target.split('-');
      const same = verses.filter(v => v.bibleBookShortTitle === book && Number(v.chapter) === Number(chapter));
      const neighbor = same.find(v => parseInt(v.verseNr, 10) >= Number(verse)) ?? same.at(-1);
      if (neighbor) {
        const nearby = keyOfVerse(neighbor);
        pendingScroll.current = { target: nearby, explicit };
        if (explicit) {
          if (parseInt(neighbor.verseNr, 10) !== Number(verse)) setOmission({ target, nearby });
          setFocusedVerseKey(nearby);
        }
      }
    }
    alignPendingVerse();
  }, [focusMode, records, verses, reference, alignPendingVerse]);

  // Switching between shared and parallel panes changes the overflow ancestor.
  useLayoutEffect(() => {
    if (!focusMode) return;
    let root = scrollContainerRef.current;
    while (noScroll && root.parentElement && !['auto', 'scroll'].includes(getComputedStyle(root).overflowY)) {
      root = root.parentElement;
    }
    actualScrollRef.current = root;
    if (root !== scrollRoot) {
      if (scrollRoot && lastEmittedKey.current && !pendingScroll.current) {
        pendingScroll.current = { target: lastEmittedKey.current, explicit: true };
      }
      setScrollRoot(root);
    }
  });

  useLayoutEffect(() => {
    if (!focusMode || !scrollRoot) return;
    const top = topSentinelRef.current;
    const bottom = bottomSentinelRef.current;
    const previous = scrollRoot.style.overflowAnchor;
    scrollRoot.style.overflowAnchor = 'none';
    // Give even temporary edges enough travel to pass the normal focus line.
    function resize() {
      geometry.current = null;
      // Four very short chapters must still be able to clear the longer side of the viewport.
      scrollContainerRef.current.style.setProperty('--chapter-min-height', `${scrollRoot.clientHeight * 0.17}px`);
      top.style.height = `${scrollRoot.clientHeight * 0.35}px`;
      bottom.style.height = `${scrollRoot.clientHeight * 0.65}px`;
      alignPendingVerse();
      chapters.current?.fill();
    }
    resize();
    const size = new ResizeObserver(resize);
    size.observe(scrollRoot);
    const resume = () => chapters.current?.fill();
    document.addEventListener('visibilitychange', resume);
    scrollRoot.addEventListener('focusout', resume);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) chapters.current?.fill();
    }, { root: scrollRoot, rootMargin: '600px 0px' });
    observer?.observe(top);
    observer?.observe(bottom);
    return () => {
      scrollRoot.style.overflowAnchor = previous;
      document.removeEventListener('visibilitychange', resume);
      scrollRoot.removeEventListener('focusout', resume);
      size.disconnect();
      observer?.disconnect();
    };
  }, [focusMode, scrollRoot, alignPendingVerse]);

  useEffect(() => {
    if (focusMode && verses.length) chapters.current?.fill();
  }, [focusMode, verses]);

  // ── scroll tracker ───────────────────────────────────────────────────────

  const scrollNavigateRef = useRef(null);
  useLayoutEffect(() => {
    // A mounted workspace passes null when hidden. Finish the visible
    // gesture through its previous callback, then ignore background motion.
    if (onScrollNavigate === null && pendingSync.current) {
      scrollNavigateRef.current?.(pendingSync.current);
      pendingSync.current = null;
    }
    scrollNavigateRef.current = onScrollNavigate === undefined ? onNavigate : onScrollNavigate;
  }, [onScrollNavigate, onNavigate]);

  useLayoutEffect(() => {
    const container = actualScrollRef.current;
    if (!focusMode || !container) return;
    let raf = null;
    let endTimer = null;
    let wheelScrollTop = null;
    let lastTop = container.scrollTop;

    // Only an input gesture can arm a remote save. Reflow and chapter
    // insertions can also emit native scroll events.
    let intentional = false;
    function startReading(event) {
      if (event.type === 'keydown' && !['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(event.key)) return;
      if (event.type === 'pointerdown' && event.target !== container) return;
      intentional = true;
      readingSync.current?.interrupt();
      clearTimeout(endTimer);
      endTimer = setTimeout(settle, 150);
    }

    function syncVerse(ref) {
      if (intentional) readingSync?.current?.record(ref);
      scrollEmission.current = ref;
      scrollNavigateRef.current?.(ref);
    }

    function focusVerse(verseKey) {
      const emit = scrollNavigateRef.current;
      if (!emit || !verseKey || verseKey === lastEmittedKey.current) return;
      lastEmittedKey.current = verseKey;
      const [book, chapter] = verseKey.split('-');
      chapters.current?.focus(`${book}|${chapter}`);
      if (!secondary) {
        const ref = verseKeyToRef(verseKey);
        // Highlight and prefetch immediately. Avoid making both workspace
        // layouts and all linked resources follow every frame of a fling.
        if (noScroll && touchScrolling.current) pendingSync.current = ref;
        else syncVerse(ref);
      }
      setFocusedVerseKey(verseKey);
    }

    function focusLine() {
      return container.scrollTop + container.clientHeight * 0.35;
    }

    function focusPoints() {
      if (!geometry.current) {
        const offset = container.scrollTop - container.getBoundingClientRect().top;
        const points = verseFocusPoints(scrollContainerRef.current.querySelectorAll('[data-versekey]'));
        for (const point of points) point.top += offset;
        if (points.length) geometry.current = points;
        return points;
      }
      return geometry.current;
    }


    function evaluate() {
      // Clearing the old window can fire a native scroll to zero before the
      // new chapter arrives. Keep its pending alignment and scroll reserve.
      if (!selectionContentRef.current || !container.clientHeight) return;
      const start = leadingSpace.current;
      // Stop a fling at the rendered boundary while a request is outstanding.
      if (container.scrollTop < start && container.scrollHeight > start) {
        container.scrollTop = start;
      }
      if (container.scrollTop - start < 600 || container.scrollHeight - container.clientHeight - container.scrollTop < 600) {
        chapters.current?.fill();
      }
      if (!scrollNavigateRef.current || container.scrollTop === reflowScrollTop.current ||
          container.scrollTop === wheelScrollTop) return;
      // A long verse can span a full swipe. Start reading ahead on motion,
      // even when the focus line has not crossed another verse yet.
      const side = Math.sign(container.scrollTop - (reflowScrollTop.current ?? lastTop));
      lastTop = container.scrollTop;
      reflowScrollTop.current = null;
      wheelScrollTop = null;
      pendingScroll.current = null;
      const points = focusPoints();
      focusVerse(points[verseFocusIndex(points, focusLine())]?.key);
      if (side) chapters.current?.prefetch(side);
    }

    function onWheel(event) {
      if (!scrollNavigateRef.current || !event.cancelable || event.ctrlKey || event.metaKey || event.shiftKey) return;
      chapters.current?.retryFailed();
      const { deltaMode, deltaX, deltaY } = event;
      if (Math.abs(deltaY) <= Math.abs(deltaX)) return;

      if (readingSync) startReading(event);
      const points = focusPoints();
      const line = focusLine();
      const steppedIndex = container.scrollTop === wheelScrollTop
        ? points.findIndex(({ key }) => key === lastEmittedKey.current)
        : -1;
      const current = steppedIndex >= 0 ? steppedIndex : verseFocusIndex(points, line);
      const step = Math.sign(deltaY);
      const adjacent = points[current + step];
      if (!adjacent) return;

      // Pixel-mode wheels can jump over short verses; line/page-mode wheels
      // use browser-dependent distances. Keep a wheel step to one verse when
      // it would otherwise jump, while allowing scrolling within a long verse.
      const lineHeight = parseFloat(getComputedStyle(container).lineHeight) || 24;
      const pixels = deltaY * (deltaMode === 1 ? lineHeight : deltaMode === 2 ? container.clientHeight : 1);
      const projected = verseFocusIndex(points, line + pixels);
      if (Math.abs(projected - current) < (deltaMode === 0 ? 2 : 1)) return;

      event.preventDefault();
      pendingScroll.current = null;
      const nextAfter = points[current + step + 1];
      const inset = nextAfter ? Math.min(1, (nextAfter.top - adjacent.top) / 2) : 1;
      container.scrollTop += adjacent.top + inset - line;
      wheelScrollTop = container.scrollTop;
      lastTop = wheelScrollTop;
      reflowScrollTop.current = null;
      focusVerse(adjacent.key);
      chapters.current?.prefetch(step);
    }

    let touching = false;
    let moved = false;


    function settle() {
      if (!touching && (atEdge(-1) || atEdge(1))) {
        // A fling may reach the edge after background retries have run out.
        geometry.current = null;
        chapters.current?.retryFailed();
      }
      if (moved) evaluate();
      if (pendingSync.current) {
        syncVerse(pendingSync.current);
        pendingSync.current = null;
      }
      if (touching) return;
      intentional = false;
      if (moved) chapters.current?.fill();
      moved = false;
      touchScrolling.current = false;
    }

    function onTouchStart() {
      touching = true;
      touchScrolling.current = true;
      chapters.current?.retryFailed();
    }

    function onTouchEnd() {
      touching = false;
      clearTimeout(endTimer);
      endTimer = setTimeout(settle, 100);
    }

    function onScroll() {
      if (container.scrollTop === reflowScrollTop.current) return;
      moved = true;
      if (!raf) {
        raf = requestAnimationFrame(() => { raf = null; evaluate(); });
      }
      clearTimeout(endTimer);
      endTimer = setTimeout(settle, 100);
    }

    // Publish the last touch focus before the workspace flushes its snapshot.
    function suspend(event) {
      if (event.type === 'visibilitychange' && !document.hidden) return;
      if (!noScroll || (!pendingSync.current && !raf)) return;
      let started = false;
      try {
        flushSync(() => {
          started = true;
          if (raf) evaluate();
          if (pendingSync.current) syncVerse(pendingSync.current);
          pendingSync.current = null;
        });
      } catch (error) {
        // Keep the previous snapshot if React refused the flush. Surface reader errors.
        if (started) throw error;
      }
    }
    document.addEventListener('visibilitychange', suspend, true);
    window.addEventListener('pagehide', suspend, true);
    const inputs = readingSync ? ['touchmove', 'pointerdown', 'keydown'] : [];
    for (const type of inputs) container.addEventListener(type, startReading, { passive: true });
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });
    container.addEventListener('scroll', onScroll, { passive: true });
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      clearTimeout(endTimer);
      touchScrolling.current = false;
      document.removeEventListener('visibilitychange', suspend, true);
      window.removeEventListener('pagehide', suspend, true);
      for (const type of inputs) container.removeEventListener(type, startReading, { passive: true });
      container.removeEventListener('touchstart', onTouchStart, { passive: true });
      container.removeEventListener('touchend', onTouchEnd, { passive: true });
      container.removeEventListener('touchcancel', onTouchEnd, { passive: true });
      container.removeEventListener('scroll', onScroll, { passive: true });
      container.removeEventListener('wheel', onWheel, { passive: false });
      if (raf) cancelAnimationFrame(raf);
    };
  }, [focusMode, secondary, scrollRoot, noScroll, readingSync]);

  // ── scroll position compensation after prepend / trim ───────────────────
  // Runs synchronously after commit so the correction is invisible to the user.

  useLayoutEffect(() => {
    geometry.current = null;
    const anchor = prependScrollAnchor.current;
    if (!anchor) return;
    prependScrollAnchor.current = null;
    const container = actualScrollRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;
    const el = verseRefs.current.get(anchor.key);
    if (!el) return;
    const newContentTop = el.getBoundingClientRect().top + container.scrollTop - containerTop;
    const delta = newContentTop - anchor.savedContentTop;
    compensateHeight(container, delta);
  }, [verses]);

  function compensateHeight(container, delta) {
    if (Math.abs(delta) >= 0.5) {
      const top = topSentinelRef.current;
      // Exchange measured space for text in this commit, including during
      // momentum. The same verse stays at the same document coordinate.
      const available = leadingSpace.current - delta;
      leadingSpace.current = Math.max(0, available);
      top.style.marginTop = `${leadingSpace.current}px`;
      if (available < 0) container.scrollTop -= available;
    }
  }

  // ── interlinear: fetch Strong's transcriptions ───────────────────────────

  useEffect(() => {
    if (!interlinearMode || verses.length === 0) return;
    const keys = collectStrongsKeys(verses);
    const missing = keys.filter((k) => !fetchedKeys.current.has(k));
    if (missing.length === 0) return;
    for (const k of missing) fetchedKeys.current.add(k);
    Promise.allSettled(missing.map((k) => api.getStrongsEntry(k).then((entry) => ({ k, entry }))))
      .then((results) => {
        const updates = [];
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value.entry?.transcription) {
            updates.push([r.value.k, r.value.entry.transcription]);
          }
        }
        if (updates.length > 0) {
          setStrongsCache((prev) => {
            const next = new Map(prev);
            for (const [k, t] of updates) next.set(k, t);
            return next;
          });
        }
      });
  }, [interlinearMode, verses]);

  const hasVerses = verses.length > 0;

  useEffect(() => {
    const content = selectionContentRef.current;
    const container = actualScrollRef.current;
    if (!focusMode || !content || !container) return;

    let previous;
    let anchor;

    function checkReflow(resized = false) {
      const width = content.clientWidth;
      if (!width) return; // Keep the anchor when the workspace is hidden behind Settings.

      const layout = content.dataset.readingLayout;
      const { fontSize, lineHeight } = getComputedStyle(content);
      const reflowed = previous && (
        width !== previous.width || layout !== previous.layout || fontSize !== previous.fontSize || lineHeight !== previous.lineHeight
      );
      previous = { width, layout, fontSize, lineHeight };

      const key = lastEmittedKey.current;
      const verse = verseRefs.current.get(key);
      if (!verse || pendingScroll.current) {
        anchor = null;
        return;
      }

      const containerTop = container.getBoundingClientRect().top;
      let offset = verse.getBoundingClientRect().top - containerTop;
      if (reflowed) geometry.current = null;
      if (reflowed && anchor?.key === key && Math.abs(offset - anchor.offset) >= 1) {
        const before = container.scrollTop;
        container.scrollTop += offset - anchor.offset;
        if (container.scrollTop !== before) reflowScrollTop.current = container.scrollTop;
        offset = verse.getBoundingClientRect().top - containerTop;
      }

      // Late inline note buttons can wrap earlier lines at unchanged width.
      // Compare document positions so a simultaneous swipe is preserved.
      if (resized && !reflowed && anchor?.key === key) {
        compensateHeight(container, offset + container.scrollTop - anchor.contentTop);
        offset = verse.getBoundingClientRect().top - containerTop;
      }

      anchor = offset < container.clientHeight && verse.getBoundingClientRect().bottom > containerTop
        ? { key, offset, contentTop: offset + container.scrollTop }
        : null;
    }

    checkReflowRef.current = checkReflow;
    checkReflow();
    const observer = new ResizeObserver(() => {
      geometry.current = null;
      checkReflow(true);
      chapters.current?.fill();
    });
    observer.observe(content);
    observer.observe(container);
    const trackOffset = () => checkReflow();
    container.addEventListener('scroll', trackOffset, { passive: true });
    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', trackOffset, { passive: true });
      checkReflowRef.current = null;
      reflowScrollTop.current = null;
    };
  }, [focusMode, hasVerses, module, scrollRoot]);

  useLayoutEffect(() => {
    checkReflowRef.current?.();
  }, [readingLayout, spacing, focusedVerseKey]);

  function toggleInterlinear() {
    if (onInterlinearToggle) {
      onInterlinearToggle(!interlinearMode);
    } else {
      setInterlinearInternal((v) => !v);
    }
  }

  // ── highlight actions ────────────────────────────────────────────────────

  async function handleHighlightToggle(keys, color) {
    if (!isLoggedIn || keys.length === 0 || highlightRequest.current) return;
    const remove = color === null || keys.every((key) => highlightMap[key]?.color === color);
    highlightRequest.current = true;
    setUpdatingHighlights(true);
    try {
      const results = await Promise.allSettled(keys.map(async (key) => {
        const existing = highlightMap[key];
        if (remove) {
          if (existing) await api.deleteHighlight(existing.id);
          return [key, null];
        }
        if (existing?.color === color) return [key, existing];
        if (existing) {
          await api.updateHighlightColor(existing.id, color);
          return [key, { ...existing, color }];
        }
        const created = await api.createHighlight({ reference: verseKeyToRef(key), module, color });
        return [key, { id: created.id, color }];
      }));
      if (highlightModule.current !== module) return;
      setHighlightMap((previous) => {
        const next = { ...previous };
        for (const result of results) {
          if (result.status !== 'fulfilled') continue;
          const [key, entry] = result.value;
          if (entry) next[key] = entry;
          else delete next[key];
        }
        return next;
      });
    } finally {
      highlightRequest.current = false;
      setUpdatingHighlights(false);
    }
  }

  function renderHighlightSwatches(keys) {
    return HIGHLIGHT_COLORS.map(({ id, label }) => {
      const active = keys.every((key) => highlightMap[key]?.color === id);
      return (
        <button
          key={id}
          type="button"
          aria-label={`Highlight ${label.toLowerCase()}`}
          aria-pressed={active}
          title={active ? `Remove ${label.toLowerCase()} highlight` : label}
          disabled={updatingHighlights}
          onClick={() => handleHighlightToggle(keys, id)}
          className={`h-6 w-6 shrink-0 rounded-full border-2 transition-transform enabled:hover:scale-110 disabled:opacity-50 ${HIGHLIGHT_SWATCH[id]} ${
            active ? 'border-parchment scale-110' : 'border-transparent hover:border-parchment/50'
          }`}
        />
      );
    });
  }

  function getVerseText(verseKey) {
    const parts = verseKey.split('-');
    const book = parts.slice(0, -2).join('-');
    const chapter = parts[parts.length - 2];
    const verseNr = parts[parts.length - 1];
    const v = verses.find(
      (x) => x.bibleBookShortTitle === book && String(x.chapter) === chapter && String(x.verseNr) === verseNr
    );
    return v ? stripHtml(v.content) : '';
  }

  async function handleCopy() {
    if (!contextMenu) return;
    const { verseRef } = contextMenu;
    const text = contextMenu.selectionText ?? getVerseText(contextMenu.verseKey);
    const content = `${text}${verseRef ? `\n— ${verseRef} (${module})` : ''}`;
    setContextMenu(null);
    window.getSelection()?.removeAllRanges();
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = content;
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* nothing more we can do */ }
      document.body.removeChild(ta);
    }
  }

  function handleShare() {
    if (!contextMenu) return;
    const { verseRef, x, y } = contextMenu;
    const verseText = contextMenu.selectionText ?? getVerseText(contextMenu.verseKey);
    setShareFinding({ verseRef, verseText, x, y });
    setContextMenu(null);
    window.getSelection()?.removeAllRanges();
  }

  function handleAskAbout() {
    if (!contextMenu) return;
    onAskAboutPassage?.(module, contextMenu.verseRef);
    setContextMenu(null);
    window.getSelection()?.removeAllRanges();
  }

  function dismissSelection() {
    setPhraseSelection(null);
    window.getSelection()?.removeAllRanges();
  }

  useEffect(() => {
    let frame = 0;
    let mouseSelecting = false;

    function refreshSelection() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (mouseSelecting || contextMenu || noteEditor) return;
        chapters.current?.fill();
        setPhraseSelection(resolveScriptureSelection(selectionContentRef.current, window.getSelection()));
      });
    }

    function startSelection(event) {
      if (event.defaultPrevented || event.button !== 0 || !selectionContentRef.current?.contains(event.target)) return;
      mouseSelecting = true;
      setPhraseSelection(null);
    }

    function finishSelection() {
      if (!mouseSelecting) return;
      mouseSelecting = false;
      refreshSelection();
    }

    function dismissOutside(event) {
      if (selectionContentRef.current?.contains(event.target) ||
          event.target.closest?.('[data-scripture-selection-toolbar]')) return;
      const selection = window.getSelection();
      if (selection?.anchorNode && selectionContentRef.current?.contains(selection.anchorNode)) dismissSelection();
    }

    document.addEventListener('selectionchange', refreshSelection);
    document.addEventListener('mousedown', startSelection);
    document.addEventListener('mouseup', finishSelection);
    document.addEventListener('pointerdown', dismissOutside);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', refreshSelection);
      document.removeEventListener('mousedown', startSelection);
      document.removeEventListener('mouseup', finishSelection);
      document.removeEventListener('pointerdown', dismissOutside);
    };
  }, [contextMenu, noteEditor]);

  function handleStudyInCodex() {
    if (phraseSelection?.verseKeys.length !== 1) return;
    const selection = resolveScriptureSelection(selectionContentRef.current, window.getSelection());
    if (selection?.verseKeys.length !== 1) return;
    const { text, strongsSequence } = selection;
    const useOriginal = codexStudyType === 'original' && strongsSequence.length > 0;
    if (onStudyInCodex) onStudyInCodex(text, useOriginal ? 'original' : 'english', strongsSequence);
    else onPhraseStudy?.(text, module, useOriginal ? strongsSequence : undefined);
    dismissSelection();
  }

  function openSelectionNote() {
    const { verseRef, range } = phraseSelection;
    const rect = range.getBoundingClientRect?.();
    setNoteEditor({ verseRef, x: rect?.left ?? 0, y: rect?.bottom ?? 0 });
    dismissSelection();
  }

  // ── event handlers ───────────────────────────────────────────────────────

  function handleContextMenu(e) {
    if (e.nativeEvent.pointerType === 'touch' ||
        (!e.nativeEvent.pointerType && selectionPointer.current === 'touch')) return;
    e.preventDefault();
    setPhraseSelection(null);
    setNoteEditor(null);

    const span = e.target.closest('[data-versekey]');
    const verseKey = span?.dataset.versekey ?? null;
    const selection = resolveScriptureSelection(e.currentTarget, window.getSelection());
    if (!verseKey && !selection) return;
    setContextMenu({
      verseKey,
      verseRef: selection?.verseRef ?? verseKeyToRef(verseKey),
      selectionText: selection?.text,
      x: e.clientX,
      y: e.clientY,
    });
  }

  function handleClick(e) {
    // Verse number superscript → navigate to that verse
    const sup = e.target.closest('sup[data-verse-number]');
    if (sup) {
      const verseSpan = sup.closest('[data-versekey]');
      if (verseSpan) { onNavigate?.(verseKeyToRef(verseSpan.dataset.versekey)); return; }
    }
    const codexRef = e.target.closest('.codex-ref-marker');
    if (codexRef?.dataset.query) { onSearchTopical?.(codexRef.dataset.query); return; }
    const xref = e.target.closest('.xref-marker');
    if (xref) { onVerseRefClick?.(xref.dataset.refs, e); return; }
    const vref = e.target.closest('.verse-ref');
    if (vref) { onVerseRefClick?.(vref.dataset.ref, e); return; }
    if (onStrongsClick) {
      const s = extractStrongsData(e.target);
      if (s) onStrongsClick(s.key, e, s.morph, s.word, module);
    }
  }

  // ── derived ──────────────────────────────────────────────────────────────

  const segments = useMemo(() => groupVerses(records), [records]);
  const firstVerse = verses[0];
  const hasStrongs = verses.some((v) => v.content?.includes('data-strong='));

  function goToChapter(delta) {
    if (!firstVerse) return;
    const adj = getAdjacentChapter(firstVerse.bibleBookShortTitle, Number(firstVerse.chapter), delta);
    if (adj) onNavigate?.(`${adj.book} ${adj.chapter}`);
  }

  function edgeNotice(side) {
    if (limitSide === side) {
      return (
        <p role="status" className="text-center text-pageMuted">
          Clear any selection or move focus back to the reader to continue. You can also navigate directly by reference.
        </p>
      );
    }
    const edge = side < 0 ? firstVerse : verses.at(-1);
    if (!edge || focusedVerseKey !== `${edge.bibleBookShortTitle}-${edge.chapter}-${edge.verseNr}`) return null;
    const next = getAdjacentChapter(edge.bibleBookShortTitle, Number(edge.chapter), side);
    if (!next) return null;
    const blocked = blockedEdges[side];
    if (blocked) {
      return (
        <div role="status" className="text-pageMuted">
          {blocked.reason}.{' '}
          {blocked.canRetry ? (
            <button type="button" className="pointer-events-auto py-2 text-pageAccent underline"
              onClick={() => chapters.current?.retryFailed()}>
              Retry {next.book} {next.chapter}
            </button>
          ) : <>Retrying {next.book} {next.chapter}…</>}
        </div>
      );
    }
    return <p role="status" className="text-pageMuted">Waiting for {next.book} {next.chapter}…</p>;
  }

  // ── render ───────────────────────────────────────────────────────────────

  return (
    <div
      ref={scrollContainerRef}
      className={`${noScroll ? '' : 'h-full overflow-y-auto '}bg-page px-6 py-6 text-pageText`}
    >
      {!focusMode && (
        <header className="mb-4 flex items-baseline gap-3">
          <h1 className="font-display text-2xl text-pageText">{reference || 'Select a passage'}</h1>
          {module && <span className="font-mono text-xs uppercase tracking-wide text-pageMuted">{module}</span>}
          <div className="ml-auto flex items-center gap-2">
            {showMarginalia && (
              <button
                onClick={toggleInterlinear}
                disabled={!hasStrongs}
                title={hasStrongs ? 'Toggle interlinear mode' : 'No Strong’s data in this module'}
                className={`rounded border px-2 py-1 text-xs transition-colors ${
                  !hasStrongs
                    ? 'cursor-not-allowed border-pageBorder text-pageMuted opacity-40'
                    : interlinearMode
                    ? 'border-verdigris text-verdigris'
                    : 'border-pageBorder text-pageMuted hover:border-pageAccent hover:text-pageText'
                }`}
              >
                Interlinear
              </button>
            )}
            {firstVerse && (
              <>
                <button
                  onClick={() => goToChapter(-1)}
                  className="rounded border border-pageBorder px-2 py-1 text-xs text-pageMuted hover:border-pageAccent hover:text-pageText"
                >‹</button>
                <button
                  onClick={() => goToChapter(1)}
                  className="rounded border border-pageBorder px-2 py-1 text-xs text-pageMuted hover:border-pageAccent hover:text-pageText"
                >›</button>
              </>
            )}
          </div>
        </header>
      )}

      {focusMode && <div ref={topSentinelRef} className="pointer-events-none flex h-1 items-end">{edgeNotice(-1)}</div>}

      {omission && focusedVerseKey === omission.nearby && (
        <div role="status" className="sticky top-2 z-10 h-0 text-center text-sm">
          <span className="rounded bg-page px-2 py-1 text-pageMuted shadow">
            No text for {verseKeyToRef(omission.target)} in {module}. Showing {verseKeyToRef(omission.nearby)}.
          </span>
        </div>
      )}

      {loading && verses.length === 0 && <p className="text-pageMuted">Loading…</p>}
      {error && <p className="text-red-600">{error}</p>}

      {verses.length > 0 && (
        <div
          ref={selectionContentRef}
          data-reading-layout={readingLayout}
          data-line-spacing={spacing}
          className="font-display text-base leading-relaxed reading-text text-pageText verse-content bible-reader-text"
          onClick={handleClick}
          onPointerDown={(event) => { selectionPointer.current = event.pointerType; }}
          onContextMenu={handleContextMenu}
        >
          {segments.map((seg, segIdx) => {
            const bookInfo = BOOK_BY_OSIS[seg.bookOsis];
            return (
            <div key={seg.key} data-chapter={seg.chapter} data-slot={`${seg.bookOsis}|${seg.chapter}`}
              style={focusMode && seg.showHeader && (segments[segIdx + 1]?.showHeader ?? true)
                ? { minHeight: 'var(--chapter-min-height)' } : undefined}>
              {seg.showBookTitle && (
                <div className={['mb-2 text-center', segIdx === 0 ? 'mt-2' : 'mt-12'].join(' ')}>
                  <p className="mb-1 font-sans text-label uppercase tracking-widest text-pageMuted">
                    {bookInfo?.testament === 'NT' ? 'New Testament' : 'Old Testament'}
                  </p>
                  <h1 className="reading-text font-display text-3xl text-pageText">{bookInfo?.name ?? seg.bookOsis}</h1>
                  <div className="mx-auto mt-3 h-px w-16 bg-pageBorder" />
                </div>
              )}
              {seg.showHeader && (
                <h2 className={[
                  'mb-3 font-sans text-label uppercase tracking-widest text-pageMuted',
                  seg.showBookTitle ? 'mt-4' : segIdx === 0 ? 'mt-0' : 'mt-10 border-t border-pageBorder pt-6',
                ].join(' ')}>
                  Chapter {seg.chapter}
                </h2>
              )}
              {seg.sectionTitles.length > 0 && (
                <h3 className="mb-2 mt-1 reading-text font-display text-lg italic text-pageAccent">
                  {seg.sectionTitles.join(' — ')}
                </h3>
              )}
              {interlinearMode ? (
                <div className="flex flex-wrap items-start gap-x-2 gap-y-4">
                  {seg.verses.map((v) => {
                    const verseKey = keyOfVerse(v);
                    const isFocused = focusMode && verseKey === focusedVerseKey;
                    const hlEntry = highlightMap[verseKey];
                    const tokens = parseVerseTokens(v.content);
                    return (
                      <span
                        key={verseKey}
                        data-versekey={verseKey}
                        ref={(el) => {
                          if (el) verseRefs.current.set(verseKey, el);
                          else verseRefs.current.delete(verseKey);
                        }}
                        className={[
                          'bible-verse-row bible-verse-interlinear inline-flex flex-wrap items-start gap-x-1.5 gap-y-2',
                          hlEntry ? HIGHLIGHT_BG[hlEntry.color] : '',
                          isFocused ? 'bg-brass/10' : '',
                        ].filter(Boolean).join(' ')}
                      >
                        {renderVerseLabel(v, verseKey, 'mt-1 cursor-pointer select-none text-xs text-pageAccent hover:text-brass')}
                        <span className="bible-verse-body">
                          {tokens.map((tok, ti) =>
                            tok.type === 'text' ? (
                              <span key={ti} data-scripture-text className="reading-text font-display text-sm text-pageText">{tok.text}</span>
                            ) : (
                              <span key={ti} className="inline-flex flex-col items-center gap-0.5 text-center">
                                <span data-scripture-text data-strong={tok.strong} className="reading-text font-display text-sm leading-snug text-pageText">{tok.word}</span>
                                <button
                                  className="font-mono text-micro leading-none text-verdigris hover:text-brass"
                                  onClick={(e) => { e.stopPropagation(); onStrongsClick?.(tok.strong, e, tok.morph, tok.word, module); }}
                                >
                                  {tok.strong.split(',')[0]}
                                </button>
                                <span className="text-micro leading-none italic text-pageMuted">
                                  {strongsCache.get(tok.strong.split(',')[0]) ?? '…'}
                                </span>
                              </span>
                            )
                          )}
                        </span>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p>
                  {seg.verses.map((v) => {
                    const verseKey = keyOfVerse(v);
                    const isFocused = focusMode && verseKey === focusedVerseKey;
                    const hlEntry = highlightMap[verseKey];
                    return (
                      <span
                        key={verseKey}
                        data-versekey={verseKey}
                        ref={(el) => {
                          if (el) verseRefs.current.set(verseKey, el);
                          else verseRefs.current.delete(verseKey);
                        }}
                        className={[
                          'bible-verse-row rounded',
                          hlEntry ? HIGHLIGHT_BG[hlEntry.color] : '',
                          isFocused ? 'bg-brass/10' : '',
                        ].filter(Boolean).join(' ')}
                      >
                        {renderVerseLabel(v, verseKey, 'mr-1 cursor-pointer select-none text-xs text-pageAccent hover:text-brass')}
                        <span className="bible-verse-body">
                          <VerseText content={v.content} entries={codexEntries} />
                        </span>{' '}
                      </span>
                    );
                  })}
                </p>
              )}
            </div>
          ); })}
        </div>
      )}

      {focusMode && <div ref={bottomSentinelRef} className="pointer-events-none h-1">{edgeNotice(1)}</div>}

      {!loading && !error && verses.length === 0 && reference && (
        <p className="text-pageMuted">No text for {reference} in {module}.</p>
      )}

      {/* Right-click context menu */}
      {contextMenu && createPortal(
        <>
          <div
            className="fixed inset-0 z-[60]"
            onClick={() => { setContextMenu(null); window.getSelection()?.removeAllRanges(); }}
          />
          <div
            className="fixed z-[70] rounded-lg border border-rule bg-panel shadow-xl"
            style={{
              left: Math.min(contextMenu.x, window.innerWidth - 240),
              top: Math.min(contextMenu.y + 4, window.innerHeight - 120),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-0.5 px-2 py-1.5">
              {isLoggedIn && (
                <button
                  title="Add note"
                  onClick={() => {
                    setNoteEditor({ verseRef: contextMenu.verseRef, x: contextMenu.x, y: contextMenu.y });
                    setContextMenu(null);
                    dismissSelection();
                  }}
                  className="flex-1 rounded px-2 py-1 text-xs text-muted hover:bg-brass/10 hover:text-parchment"
                >
                  ✎
                </button>
              )}
              <button onClick={handleCopy} className="flex-1 rounded px-2 py-1 text-xs text-muted hover:bg-brass/10 hover:text-parchment">
                Copy
              </button>
              <button onClick={handleShare} className="flex-1 rounded px-2 py-1 text-xs text-muted hover:bg-brass/10 hover:text-parchment">
                Share
              </button>
              {onAskAboutPassage && (
                <button onClick={handleAskAbout} className="flex-1 rounded px-2 py-1 text-xs text-muted hover:bg-brass/10 hover:text-parchment">
                  Ask AI
                </button>
              )}
            </div>
            {/* Footer: verse ref */}
            {contextMenu.verseRef && (
              <div className="border-t border-rule px-2.5 py-1">
                <span className="font-mono text-micro text-muted">{contextMenu.verseRef}</span>
              </div>
            )}
          </div>
        </>,
        document.body
      )}

      {isLoggedIn && verseNotes && (
        <VerseNotesPopup
          bibleModule={module}
          onNavigate={onNavigate}
          key={verseNotes.reference}
          {...verseNotes}
          noteVersion={noteVersion}
          onClose={() => setVerseNotes(null)}
          onEditCommentary={() => {
            setNoteEditor({ verseRef: verseNotes.reference, x: verseNotes.x, y: verseNotes.y });
            setVerseNotes(null);
          }}
        />
      )}

      {/* Note editor */}
      {noteEditor && (() => {
        const { verseRef } = noteEditor;
        return (
          <VerseCommentaryEditor
            bibleModule={module}
            onNavigate={onNavigate}
            reference={verseRef}
            x={noteEditor.x}
            y={noteEditor.y}
            onClose={() => setNoteEditor(null)}
            onSaved={onPersonalCommentarySaved}
          />
        );
      })()}

      {phraseSelection && (
        <ScriptureSelectionToolbar
          selection={phraseSelection}
          showLanguage={phraseSelection.strongsSequence.length > 0 ||
            (phraseSelection.verseKeys.length > 1 && hasStrongs)}
          studyType={codexStudyType}
          onStudyTypeChange={setCodexStudyType}
          onStudy={handleStudyInCodex}
          highlightControls={isLoggedIn && (
            <>
              <div className="flex flex-wrap items-center gap-1">
                {renderHighlightSwatches(phraseSelection.verseKeys)}
              </div>
              {phraseSelection.verseKeys.some((key) => highlightMap[key]) && (
                <button
                  type="button"
                  disabled={updatingHighlights}
                  onClick={() => handleHighlightToggle(phraseSelection.verseKeys, null)}
                  className="rounded border border-rule px-2 py-1 text-xs text-muted enabled:hover:text-parchment disabled:opacity-50"
                >
                  Remove Highlight
                </button>
              )}
            </>
          )}
          onNote={isLoggedIn ? openSelectionNote : undefined}
          onClose={dismissSelection}
        />
      )}

      {shareFinding && (
        <ShareFindingModal
          reference={shareFinding.verseRef}
          module={module}
          verseText={shareFinding.verseText}
          x={shareFinding.x}
          y={shareFinding.y}
          onClose={() => setShareFinding(null)}
          onShared={() => setShareFinding(null)}
        />
      )}
    </div>
  );
}
