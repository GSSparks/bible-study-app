import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import ReaderPane from '../components/ReaderPane.jsx';

const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

afterEach(() => {
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
  else delete HTMLElement.prototype.scrollIntoView;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['shared line', 'slightly offset shared line', 'separate lines'])('tracks touch scroll on %s', async (layout) => {
  const separateLines = layout === 'separate lines';
  vi.useFakeTimers();
  let frameDelay = 16;
  vi.stubGlobal('requestAnimationFrame', (callback) => setTimeout(callback, frameDelay));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  let intersect;
  const sentinels = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { intersect = callback; }
    observe(element) { sentinels.push(element); }
    disconnect() {}
  });
  const scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
  const verses = (chapter, texts) => texts.map((content, index) => ({
    bibleBookShortTitle: 'Luke', chapter, verseNr: index + 1, absoluteVerseNr: chapter * 100 + index, content,
  }));
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => ({
    verses: ref === 'Luke 23'
      ? verses(23, ['First long verse', 'Short verse', 'Third long verse'])
      : ref === 'Luke 24' ? verses(24, ['Next chapter verse']) : [],
  }));
  vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  const emit = vi.fn();

  function Reader() {
    const [reference, setReference] = useState('Luke 23:1');
    function scrollTo(ref) {
      emit(ref);
      setReference(ref);
    }
    return <>
      <output aria-label="Active Scripture">{reference}</output>
      <button onClick={() => setReference('Luke 23:2')}>Go to verse two</button>
      <ReaderPane module="ESV" reference={reference} focusMode onScrollNavigate={scrollTo} />
    </>;
  }

  const { container: wrapper } = render(<Reader />);
  await act(async () => {});
  await act(async () => intersect([{ target: sentinels.at(-1), isIntersecting: true }]));
  const verse = (chapter, number) => wrapper.querySelector(`[data-versekey="Luke-${chapter}-${number}"]`);
  const scroller = verse(23, 1).closest('.overflow-y-auto');
  Object.defineProperty(scroller, 'clientHeight', { value: 200 });
  const starts = separateLines ? [100, 170, 194, 266] : [100, layout === 'shared line' ? 100 : 102, 124, 220];
  [verse(23, 1), verse(23, 2), verse(23, 3), verse(24, 1)].forEach((element, index) => {
    if (separateLines) element.style.display = 'block';
    const firstLine = () => ({ top: starts[index] - scroller.scrollTop, height: 24 });
    vi.spyOn(element, 'getClientRects').mockImplementation(() => index === 1 ? [firstLine()] : [firstLine(), { top: firstLine().top + 24, height: 24 }]);
    vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => ({
      ...firstLine(), height: index === 1 ? 24 : 72,
    }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(700));

  async function scrollTo(position, time = 16) {
    scroller.scrollTop = position;
    fireEvent.scroll(scroller);
    await act(async () => vi.advanceTimersByTimeAsync(time));
  }

  function expectFocus(chapter, number) {
    expect(screen.getByLabelText('Active Scripture')).toHaveTextContent(`Luke ${chapter}:${number}`);
    expect(verse(chapter, number)).toHaveClass('bg-brass/10');
    expect(wrapper.querySelectorAll('[data-versekey].bg-brass\\/10')).toHaveLength(1);
  }

  fireEvent.touchStart(scroller);
  await scrollTo(separateLines ? 105 : 44);
  expectFocus(23, 2);
  await scrollTo(starts[2] - 70);
  expectFocus(23, 3);
  fireEvent.touchEnd(scroller);
  await scrollTo(starts[3] - 70, 120);
  expectFocus(24, 1);
  await scrollTo(starts[2] - 69);
  expectFocus(23, 3);
  await scrollTo(separateLines ? 105 : 44);
  expectFocus(23, 2);
  await scrollTo(34, 120);
  expectFocus(23, 1);

  // Scroll settling can update focus even before a delayed animation frame.
  frameDelay = 150;
  // A fast scroll can jump directly to the destination.
  emit.mockClear();
  await scrollTo(starts[3] - 70, 120);
  expect(emit.mock.calls).toEqual([['Luke 24:1']]);
  fireEvent.click(screen.getByText('Go to verse two'));
  expectFocus(23, 2);
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(scroller.scrollTop).toBe(starts[1] - 70 + 1);
});

it('restores indicators and opens the correct notes after a chapter leaves the window', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    return this.dataset.slot ? { top: -100, bottom: -10, height: 90 } : new DOMRect();
  });
  const counts = { 'Luke 24': { 1: 1, 2: 1, 3: 1, 53: 1 }, 'John 1': { 1: 1 } };
  const notes = vi.spyOn(api, 'getScriptureNotes').mockImplementation(async (ref, options) =>
    options?.details ? [{ id: ref, body: 'Fixture ' + ref }] : counts[ref] || {});
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    const [bibleBookShortTitle, chapter] = ref.split(' ');
    return { verses: Object.keys(counts[ref] || { 1: 0 }).map(verseNr => ({
      bibleBookShortTitle, chapter, verseNr, content: ref + ':' + verseNr,
    })) };
  });
  const pane = reference => <ReaderPane module="NASB1995" reference={reference} focusMode isLoggedIn />;
  const { container, rerender } = render(pane('Luke 24:1'));
  await act(async () => {});
  expect(notes).toHaveBeenCalledTimes(5);
  for (const ref of ['John 1:1', 'John 2:1', 'John 3:1', 'John 2:1', 'John 1:1', 'Luke 24:1']) {
    rerender(pane(ref));
    await act(async () => {});
    if (ref === 'John 3:1') expect(container.querySelector('[data-versekey="Luke-24-1"]')).toBeNull();
  }
  for (const [chapter, verses] of Object.entries(counts)) {
    for (const n of Object.keys(verses)) {
      const key = chapter.replace(' ', '-') + '-' + n;
      const verse = container.querySelector('[data-versekey="' + key + '"]');
      fireEvent.click(verse.querySelector('[aria-label="View 1 note"]'));
      expect(await screen.findByRole('dialog', { name: 'Notes on ' + chapter + ':' + n })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    }
  }
});

it('discards delayed chapters after changing translation and navigating elsewhere', async () => {
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  let finish;
  vi.spyOn(api, 'getPassage').mockImplementation(async (module, ref) => {
    if (module === 'NASB1995' && ref === 'Luke 23') await new Promise(resolve => { finish = resolve; });
    const [bibleBookShortTitle, chapter] = ref.split(' ');
    return { verses: [{ bibleBookShortTitle, chapter, verseNr: 1, content: module + ref }] };
  });
  const pane = (module, reference) => <ReaderPane module={module} reference={reference} focusMode />;
  const { rerender } = render(pane('NASB1995', 'Luke 24:1'));
  await screen.findByText('NASB1995John 1');
  rerender(pane('ESV2011', 'Luke 24:1'));
  await screen.findByText('ESV2011Luke 23');
  rerender(pane('ESV2011', 'Gen 1:1'));
  await screen.findByText('ESV2011Gen 2');
  await act(async () => finish());
  expect(screen.queryByText(/Luke/)).toBeNull();
});

function mockChapters(beforeLoad, verseNumbers = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    await beforeLoad(ref);
    const [bibleBookShortTitle, chapter] = ref.split(' ');
    return { verses: [{ bibleBookShortTitle, chapter, verseNr: verseNumbers[ref] || 1, content: ref }] };
  });
}

it.each([
  ['Luke 21', 1, 'Luke 20', 800, 'settle'],
  ['Luke 21', 1, 'Luke 20', 800, 'next swipe'],
  ['Luke 21', 1, 'Luke 20', 800, 'ignored write'],
  ['Luke 7', 12, 'Luke 6', 3500, 'repeated rollback'],
  ['Luke 1', 80, 'Mark 16', 1627, 'rollback'],
  ['Mark 16', 20, 'Mark 15', 2683, 'rollback'],
  ['Mark 2', 28, 'Matt 28', 768, 'moving rollback'],
  ['Mark 1', 27, 'Matt 27', 2421, 'late rollback'],
  ['Matt 27', 1, 'Matt 26', 2789, 'held touch'],
  ['Matt 26', 1, 'Matt 25', 1691, 'held touch'],
])('keeps %s:%i stable when %s adds %i pixels during %s', async (chapter, number, previous, height, scenario) => {
  let release;
  mockChapters(ref => ref === previous ? new Promise(resolve => { release = resolve; }) : null,
    { [chapter]: number });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const navigate = vi.fn();
  const { container } = render(<ReaderPane module="NASB1995" reference={chapter + ':' + number}
    focusMode onScrollNavigate={navigate} />);
  await act(async () => {});
  const root = container.firstElementChild;
  const top = root.firstElementChild;
  const verse = root.querySelector(`[data-versekey="${chapter.replace(' ', '-')}-${number}"]`);
  const neighbor = () => root.querySelector(`[data-versekey="${previous.replace(' ', '-')}-1"]`);
  const space = () => parseFloat(top.style.height) + (parseFloat(top.style.marginTop) || 0);
  const start = space() + 200;
  let y = start;
  let writes = 0;
  Object.defineProperties(root, {
    scrollHeight: { get: () => space() + (neighbor() ? height : 0) + 3000 },
    scrollTop: {
      get: () => y,
      set(value) {
        writes++;
        if (scenario === 'ignored write') return;
        const old = y;
        y = value;
        if (!scenario.includes('rollback') || writes > (scenario === 'repeated rollback' ? 3 : 1)) return;
        setTimeout(() => {
          y = old - (scenario === 'moving rollback' ? 12 : 0);
          fireEvent.scroll(root);
        }, scenario === 'late rollback' ? 95 : 16);
      },
    },
  });
  const origin = () => space() + 350 - y;
  verse.getBoundingClientRect = () => ({ height: 24, top: origin() + (neighbor() ? height : 0) });
  verse.getClientRects = () => [verse.getBoundingClientRect()];
  fireEvent.touchStart(root);
  if (scenario === 'settle') fireEvent.touchEnd(root);
  await act(async () => release());
  neighbor().getClientRects = () => [{ height: 24, top: origin() }];
  expect(verse.getBoundingClientRect().top).toBe(150);
  if (scenario !== 'held touch') {
    if (scenario !== 'settle') fireEvent.touchEnd(root);
    if (scenario === 'next swipe') fireEvent.touchStart(root);
    y -= 12;
    fireEvent.scroll(root);
    await act(async () => vi.advanceTimersByTimeAsync(1100));
    expect(verse.getBoundingClientRect().top).toBe(162);
    expect(navigate).not.toHaveBeenCalled();
  }
  // The preceding chapter must be reachable immediately, even with the
  // finger still down. Model native scrolling clamped at zero.
  y = Math.max(0, start - height);
  fireEvent.scroll(root);
  await act(async () => vi.advanceTimersByTimeAsync(32));
  expect(neighbor().getClientRects()[0].top).toBe(150);
  expect(navigate).toHaveBeenCalledWith(previous + ':1');
  expect(writes).toBe(0);
});

it('recovers at the bottom of John 1 after prefetch retries expire without an online event', async () => {
  let attempts = 0;
  mockChapters(ref => {
    if (ref === 'John 2' && ++attempts <= 3) throw Error('temporary failure');
  });
  const { container } = render(<ReaderPane module="NASB1995" reference="John 1:1" focusMode onScrollNavigate={vi.fn()} />);
  await act(async () => {});
  const root = container.firstElementChild;
  Object.defineProperties(root, { clientHeight: { value: 500 }, scrollHeight: { value: 2000 } });
  await act(async () => vi.advanceTimersByTimeAsync(10000));
  expect(attempts).toBe(3);
  expect(screen.getByRole('status')).toHaveTextContent('Retry John 2');
  expect(root.querySelector('[data-versekey="John-2-1"]')).toBeNull();
  root.scrollTop = 1499.75;
  fireEvent.scroll(root);
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(attempts).toBe(4);
  expect(screen.queryByRole('status')).toBeNull();
  expect(root.querySelector('[data-versekey="John-2-1"]')).toBeInTheDocument();
});

it('retains visible, selected and focused heading segments until release', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => ({
    verses: [1, 2].map(verseNr => ({
      bibleBookShortTitle: 'Ps', chapter: Number(ref.split(' ')[1]), verseNr, absoluteVerseNr: verseNr,
      titles: verseNr === 2 ? ['Heading'] : [], content: ref + ':' + verseNr,
    })),
  }));
  const pane = chapter => <ReaderPane module="BSB" reference={'Ps ' + chapter + ':1'} focusMode />;
  const { container, rerender } = render(pane(100));
  await act(async () => {});
  const root = container.firstElementChild;
  Object.defineProperty(root, 'clientHeight', { value: 500 });
  const [first, last] = root.querySelectorAll('[data-slot="Ps|98"]');
  const above = () => ({ top: -100, bottom: -10, height: 90 });
  first.getBoundingClientRect = above;
  last.getBoundingClientRect = () => ({ top: -10, bottom: 10, height: 20 });
  rerender(pane(101));
  await act(async () => {});
  expect(root.querySelector('[data-slot="Ps|103"]')).toBeInTheDocument();
  expect(last).toBeInTheDocument();
  const selection = window.getSelection();
  selection.selectAllChildren(first.querySelector('[data-scripture-text]'));
  last.getBoundingClientRect = above;
  fireEvent(document, new Event('visibilitychange'));
  expect(first).toBeInTheDocument();
  expect(selection.toString()).toBe('Ps 98:1');
  last.tabIndex = 0;
  last.focus();
  selection.removeAllRanges();
  fireEvent(document, new Event('visibilitychange'));
  expect(last).toBeInTheDocument();
  act(() => last.blur());
  expect(first).not.toBeInTheDocument();
  expect(last).not.toBeInTheDocument();
});

it('absorbs delayed note wrapping without undoing a concurrent swipe', async () => {
  let resize, release;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) { this.callback = callback; }
    observe(el) { if (el.dataset.readingLayout) resize = this.callback; }
    disconnect() {}
  });
  vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => ({
    verses: [1, 2].map(verseNr => ({
      bibleBookShortTitle: 'Luke', chapter: Number(ref.split(' ')[1]), verseNr, content: ref + ':' + verseNr,
    })),
  }));
  vi.spyOn(api, 'getScriptureNotes').mockImplementation(async ref =>
    ref === 'Luke 12' ? new Promise(resolve => { release = resolve; }) : {});
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const { container } = render(<ReaderPane module="BSB" reference="Luke 12:2" focusMode isLoggedIn />);
  await act(async () => {});
  const root = container.firstElementChild;
  const top = root.firstElementChild;
  const body = root.querySelector('[data-reading-layout]');
  Object.defineProperty(body, 'clientWidth', { value: 600 });
  const verse = body.querySelector('[data-versekey="Luke-12-2"]');
  const initialMargin = parseFloat(top.style.marginTop);
  const initialScroll = root.scrollTop;
  verse.getBoundingClientRect = () => {
    const delta = parseFloat(top.style.marginTop) - initialMargin - (root.scrollTop - initialScroll);
    const y = 175 + delta + (body.querySelector('button') ? 52 : 0);
    return { top: y, bottom: y + 24 };
  };
  act(() => resize());
  root.scrollTop += 12;
  await act(async () => release({ 1: 1 }));
  act(() => resize());
  expect(verse.getBoundingClientRect().top).toBe(163);
  expect(root.scrollTop).toBe(initialScroll + 12);
});

it('starts upward lookahead while the same long verse is still active', async () => {
  mockChapters(() => null);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const navigate = vi.fn();
  const { container } = render(<ReaderPane module="BSB" reference="Mark 14:1" focusMode onScrollNavigate={navigate} />);
  await act(async () => {});
  const root = container.firstElementChild;
  const verse = root.querySelector('[data-versekey="Mark-14-1"]');
  verse.getClientRects = () => [{ top: 50, height: 400 }];
  const requests = () => api.getPassage.mock.calls.map(([, ref]) => ref);
  expect(requests()).toHaveLength(5);
  fireEvent.touchStart(root);
  root.scrollTop -= 12;
  fireEvent.scroll(root);
  await act(async () => vi.advanceTimersByTimeAsync(32));
  expect(navigate).not.toHaveBeenCalled();
  expect(requests()).toContain('Mark 11');
  expect(requests()).not.toContain('Mark 17');
});

it('keeps explicit alignment and leading space when clearing old chapters resets the scrollport', async () => {
  let release;
  mockChapters(ref => ref === 'Luke 18' ? new Promise(resolve => { release = resolve; }) : null,
    { 'Luke 18': 43 });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const navigate = vi.fn();
  const pane = ref => <ReaderPane module="BSB" reference={ref} focusMode onScrollNavigate={navigate} />;
  const { container, rerender } = render(pane('Mark 14:1'));
  await act(async () => {});
  const root = container.firstElementChild;
  const space = () => parseFloat(root.firstElementChild.style.marginTop);
  expect(space()).toBeGreaterThan(0);

  rerender(pane('Luke 18:43'));
  root.scrollTop = 0;
  fireEvent.scroll(root);
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(root.querySelector('[data-versekey]')).toBeNull();
  await act(async () => release());
  expect(space()).toBeGreaterThan(0);
  expect(root.querySelector('[data-versekey="Luke-18-43"]')).toHaveClass('bg-brass/10');
  expect(navigate).not.toHaveBeenCalled();
});

it.each([
  ['Luke 14:1', 'Luke 13'],
  ['Luke 21:38', 'Luke 22'],
])('explains repeated failures at %s and retries without moving the reader', async (reference, missing) => {
  let attempts = 0;
  mockChapters(ref => {
    if (ref === missing && ++attempts <= 3) throw Object.assign(Error('Unavailable'), { status: 503 });
  }, { 'Luke 21': 38 });
  const { container } = render(<ReaderPane module="BSB" reference={reference} focusMode onScrollNavigate={vi.fn()} />);
  await act(async () => {});
  const root = container.firstElementChild;
  const current = root.querySelector('[data-versekey="' + reference.replace(/[ :]/g, '-') + '"]');
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByRole('status')).toHaveTextContent('HTTP 503');
  fireEvent.click(screen.getByRole('button', { name: 'Retry ' + missing }));
  await act(async () => {});
  expect(attempts).toBe(4);
  expect(current).toBeInTheDocument();
  expect(screen.getByText(missing)).toBeInTheDocument();
  expect(screen.queryByRole('status')).toBeNull();
});

it('reports a timed-out Luke 22 request during automatic recovery', async () => {
  let attempts = 0;
  mockChapters(ref => ref === 'Luke 22' && ++attempts === 1 ? new Promise(() => {}) : null,
    { 'Luke 21': 38 });
  render(<ReaderPane module="BSB" reference="Luke 21:38" focusMode />);
  await act(async () => {});
  await act(async () => vi.advanceTimersByTimeAsync(2600));
  expect(screen.getByRole('status')).toHaveTextContent('Request timed out. Retrying Luke 22');
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('Luke 22')).toBeInTheDocument();
});
