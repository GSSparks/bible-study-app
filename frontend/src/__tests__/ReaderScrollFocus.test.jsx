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
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
});
