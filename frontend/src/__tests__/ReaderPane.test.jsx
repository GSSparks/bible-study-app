import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import * as ReactDOM from 'react-dom';
import { api } from '../api/client.js';
import { BibleReadingLayoutContext } from '../contexts/BibleReadingLayoutContext.js';
import ReaderPane from '../components/ReaderPane.jsx';

vi.mock('react-dom', async importOriginal => ({ ...await importOriginal() }));

describe('Scripture note indicators', () => {
  it.each(['paragraph', 'verse-by-verse'])('opens verse notes and updates two translations in %s mode without refetching', async (layout) => {
    const verses = [16, 17].map((verseNr) => ({
      bibleBookShortTitle: 'John', chapter: 3, verseNr, content: 'Verse text',
    }));
    const notes = [
      { id: 'first', reference: 'John 3:16', title: null, body: 'Quick note body' },
      { id: 'second', reference: 'John 3:16', title: 'Passage note', body: 'Passage note body' },
    ];
    let counts = {};
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      let body = [];
      if (url.startsWith('/api/bible/')) body = { verses };
      if (url.startsWith('/api/notes/scripture?')) {
        const reference = new URL(url, 'http://localhost').searchParams.get('reference');
        body = reference.includes(':') ? notes : counts;
      }
      return { ok: true, status: 200, json: async () => body };
    });

    try {
      const { container } = render(
        <BibleReadingLayoutContext.Provider value={layout}>
          <ReaderPane module="KJV" reference="John 3" isLoggedIn />
          <ReaderPane module="BSB" reference="John 3" isLoggedIn interlinearMode />
        </BibleReadingLayoutContext.Provider>,
      );
      await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/notes/scripture?'))).toHaveLength(1));
      expect(screen.queryByRole('button', { name: /view .*note/ })).toBeNull();
      const slots = [...container.querySelectorAll('.bible-verse-note-slot')];
      expect(slots).toHaveLength(layout === 'verse-by-verse' ? 4 : 0);
      slots.forEach(slot => expect(slot).toBeEmptyDOMElement());

      counts = { 16: 2 };
      await act(() => api.createNote({ reference: 'John 3:16', body: 'Quick note body' }));
      const markers = await screen.findAllByRole('button', { name: 'View 2 notes' });
      expect(markers).toHaveLength(2);
      for (const marker of markers) {
        if (layout === 'verse-by-verse') {
          const slot = marker.parentElement;
          expect(slots).toContain(slot);
          expect(slot.nextElementSibling).toHaveAttribute('data-verse-number');
          expect(slot.parentElement.nextElementSibling).toHaveClass('bible-verse-body');
        } else {
          expect(marker.previousElementSibling).toHaveAttribute('data-verse-number');
          expect(marker.nextElementSibling).toHaveClass('bible-verse-body');
        }
      }
      fireEvent.click(markers[0]);
      expect(await screen.findByText('Quick note body')).toBeVisible();
      expect(screen.getByText('Passage note body')).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Passage note' })).toBeVisible();
      expect(screen.queryByRole('heading', { name: /untitled/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      counts = { 17: 1 };
      await act(() => api.updateNote('first', { reference: 'John 3:17' }));
      expect(await screen.findAllByRole('button', { name: 'View 1 note' })).toHaveLength(2);
      expect(screen.queryByRole('button', { name: 'View 2 notes' })).toBeNull();

      counts = {};
      await act(() => api.deleteNote('first'));
      await waitFor(() => expect(screen.queryByRole('button', { name: /view .*note/ })).toBeNull());
      const remainingSlots = [...container.querySelectorAll('.bible-verse-note-slot')];
      expect(remainingSlots).toHaveLength(slots.length);
      remainingSlots.forEach((slot, index) => {
        expect(slot).toBe(slots[index]);
        expect(slot).toBeEmptyDOMElement();
      });
      expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/bible/'))).toHaveLength(2);
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe('Bible reading layout', () => {
  it('aligns a missing verse and publishes a touch fling before page suspension', async () => {
    const verses = [27, 28, 30].map(verseNr => ({
      bibleBookShortTitle: 'Rom', chapter: 8, verseNr, content: 'Verse ' + verseNr,
    }));
    vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => ({ verses: ref === 'Rom 8' ? verses : [] }));
    vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    const publish = vi.fn();
    try {
      const { container } = render(
        <div style={{ overflowY: 'auto' }}>
          <ReaderPane module="KJV" reference="Rom 8:29" focusMode noScroll onScrollNavigate={publish} />
        </div>,
      );
      await screen.findByText(/Showing Rom 8:30/);
      const port = container.firstChild;
      Object.defineProperty(port, 'clientHeight', { value: 100 });
      container.querySelectorAll('[data-versekey]').forEach((row, i) => {
        row.getClientRects = () => [{ top: i * 60 - port.scrollTop, height: 20 }];
      });
      fireEvent.touchStart(port);
      port.scrollTop = 40;
      fireEvent.scroll(port);
      // A refused flush must leave the saved verse alone and allow pagehide to retry.
      const flush = vi.spyOn(ReactDOM, 'flushSync').mockImplementationOnce(() => {
        throw new Error('flushSync was called from inside a lifecycle method');
      });
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
      expect(flush).toHaveBeenCalledOnce();
      expect(publish).not.toHaveBeenCalled();

      fireEvent(window, new Event('pagehide'));
      expect(publish).toHaveBeenCalledWith('Rom 8:28');
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it('updates open readers without fetching again or replacing verse markup', async () => {
    const verses = [
      {
        bibleBookShortTitle: 'John', chapter: 3, verseNr: '16–17', titles: ['Section heading'],
        content: '<span class="words-of-christ"><em>First verse</em></span><br><span class="indent">Poetry</span><a class="footnote-marker">a</a><a class="xref-marker">b</a>',
      },
      { bibleBookShortTitle: 'John', chapter: 3, verseNr: '18', content: 'Next verse' },
    ];
    const passage = vi.spyOn(api, 'getPassage').mockResolvedValue({ verses });
    const highlights = vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
    const codex = vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);

    const onNavigate = vi.fn();

    function readers(layout) {
      return (
        <BibleReadingLayoutContext.Provider value={layout}>
          <ReaderPane module="KJV" reference="John 3" onNavigate={onNavigate} />
          <ReaderPane module="BSB" reference="John 3" interlinearMode />
        </BibleReadingLayoutContext.Provider>
      );
    }

    try {
      const { container, rerender } = render(readers('paragraph'));
      await screen.findAllByText('Next verse');
      const bodies = [...container.querySelectorAll('.bible-reader-text')];
      const verse = bodies[0].querySelector('[data-versekey="John-3-16–17"]');
      const markup = verse.querySelector('.bible-verse-body').innerHTML;
      expect(bodies.map(el => el.dataset.readingLayout)).toEqual(['paragraph', 'paragraph']);
      expect(verse.querySelector('[data-verse-number]').textContent).toBe('16–17');
      expect(verse.querySelector('.words-of-christ em')).toHaveTextContent('First verse');
      expect(verse.querySelector('.indent')).toHaveTextContent('Poetry');
      expect(verse.querySelector('.footnote-marker')).toHaveTextContent('a');
      expect(verse.querySelector('.xref-marker')).toHaveTextContent('b');

      rerender(readers('verse-by-verse'));
      expect(bodies.map(el => el.dataset.readingLayout)).toEqual(['verse-by-verse', 'verse-by-verse']);
      expect(bodies[0].querySelector('[data-versekey="John-3-16–17"]')).toBe(verse);
      expect(verse.querySelector('.bible-verse-body').innerHTML).toBe(markup);
      expect(verse.children[0]).toHaveClass('bible-verse-gutter');
      expect(verse.children[1]).toHaveClass('bible-verse-body');
      const nextNumber = bodies[0].querySelector('[data-versekey="John-3-18"] [data-verse-number]');
      fireEvent.click(nextNumber);
      expect(onNavigate).toHaveBeenCalledWith('John 3:18');
      expect(screen.getAllByText('Section heading')).toHaveLength(2);

      rerender(readers('paragraph'));
      expect(bodies.map(el => el.dataset.readingLayout)).toEqual(['paragraph', 'paragraph']);
      expect(passage).toHaveBeenCalledTimes(2);
    } finally {
      passage.mockRestore();
      highlights.mockRestore();
      codex.mockRestore();
    }
  });

  it.each(['width', 'spacing'])('preserves the focused verse offset during %s reflow and resumes tracking on user scroll', async change => {
    const verses = [16, 17, 18].map(verseNr => ({
      bibleBookShortTitle: 'John', chapter: 3, verseNr, content: `Verse ${verseNr}`,
    }));
    const passage = vi.spyOn(api, 'getPassage').mockImplementation(async (_module, ref) => ({
      verses: ref === 'John 3' ? verses : [],
    }));
    const highlights = vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
    const codex = vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
    const onScrollNavigate = vi.fn();
    let checkSize;
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { checkSize = callback; }
      observe() {}
      disconnect() {}
    });

    try {
      const { container } = render(
        <ReaderPane module="KJV" reference="John 3" focusMode onScrollNavigate={onScrollNavigate} />,
      );
      await screen.findByText('Verse 17');
      const body = container.querySelector('.bible-reader-text');
      const scrollport = body.parentElement;
      const renderedVerses = [...body.querySelectorAll('[data-versekey]')];
      let width = 600;
      let verseHeight = 60;

      Object.defineProperty(body, 'clientWidth', { get: () => width });
      Object.defineProperty(scrollport, 'clientHeight', { value: 100 });
      renderedVerses.forEach((el, i) => {
        el.getBoundingClientRect = () => ({
          top: i * verseHeight - scrollport.scrollTop,
          bottom: (i + 1) * verseHeight - scrollport.scrollTop,
        });
      });

      renderedVerses.forEach(el => {
        el.getClientRects = () => [{ top: el.getBoundingClientRect().top, height: 24 }];
      });

      await waitFor(() => {
        scrollport.scrollTop = 20;
        fireEvent.scroll(scrollport);
        expect(onScrollNavigate).toHaveBeenCalledWith('John 3:16');
      });
      scrollport.scrollTop = 40;
      fireEvent.scroll(scrollport);
      await waitFor(() => expect(onScrollNavigate).toHaveBeenLastCalledWith('John 3:17'));
      const requests = passage.mock.calls.length;

      if (change === 'width') width = 300;
      else body.style.lineHeight = '2.1';
      verseHeight = 100;
      act(() => checkSize());
      expect(scrollport.scrollTop).toBe(80);
      fireEvent.scroll(scrollport);
      expect(renderedVerses[1]).toHaveClass('bg-brass/10');
      expect(onScrollNavigate.mock.calls.map(([ref]) => ref)).toEqual(['John 3:16', 'John 3:17']);

      scrollport.scrollTop = 170;
      fireEvent.scroll(scrollport);
      await waitFor(() => expect(onScrollNavigate).toHaveBeenLastCalledWith('John 3:17'));
      scrollport.scrollTop = 180;
      fireEvent.scroll(scrollport);
      await waitFor(() => expect(onScrollNavigate).toHaveBeenLastCalledWith('John 3:18'));
      expect(passage).toHaveBeenCalledTimes(requests);
    } finally {
      vi.unstubAllGlobals();
      passage.mockRestore();
      highlights.mockRestore();
      codex.mockRestore();
    }
  });
  it.each([
    ['paragraph', [80, 80, 104, 128], 0, 120],
    ['verse-by-verse', [80, 104, 128, 152], 1, 3],
  ])('highlights consecutive verses on coarse wheel steps in %s', async (layout, starts, deltaMode, deltaY) => {
    const verses = [1, 2, 3, 4].map(verseNr => ({
      bibleBookShortTitle: 'Luke', chapter: 23, verseNr, absoluteVerseNr: verseNr, content: `Text for verse ${verseNr}`,
    }));
    const passage = vi.spyOn(api, 'getPassage').mockImplementation(async (_module, ref) => ({
      verses: ref === 'Luke 23' ? verses : [],
    }));
    const highlights = vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
    const codex = vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
    const onScrollNavigate = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });

    try {
      const { container } = render(
        <BibleReadingLayoutContext.Provider value={layout}>
          <ReaderPane module="KJV" reference="Luke 23" focusMode onScrollNavigate={onScrollNavigate} />
        </BibleReadingLayoutContext.Provider>,
      );
      await screen.findByText('Text for verse 4');
      const body = container.querySelector('.bible-reader-text');
      const scrollport = body.parentElement;
      const rows = [...body.querySelectorAll('[data-versekey]')];
      Object.defineProperty(scrollport, 'clientHeight', { value: 100 });
      rows.forEach((row, index) => {
        row.getClientRects = () => [{ top: starts[index] - scrollport.scrollTop, height: 24 }];
      });
      scrollport.scrollTop = 45;
      fireEvent.scroll(scrollport);
      await waitFor(() => expect(rows[0]).toHaveClass('bg-brass/10'));

      const wheel = (amount) => fireEvent.wheel(scrollport, { deltaMode, deltaY: amount, cancelable: true });
      expect(wheel(deltaY)).toBe(false);
      expect(rows[1]).toHaveClass('bg-brass/10');
      fireEvent.scroll(scrollport);
      expect(wheel(deltaY)).toBe(false);
      expect(rows[2]).toHaveClass('bg-brass/10');
      expect(rows[1]).not.toHaveClass('bg-brass/10');
      expect(wheel(-deltaY)).toBe(false);
      expect(rows[1]).toHaveClass('bg-brass/10');
      expect(onScrollNavigate.mock.calls.map(([ref]) => ref))
        .toEqual(['Luke 23:1', 'Luke 23:2', 'Luke 23:3', 'Luke 23:2']);
      expect(fireEvent.wheel(scrollport, {deltaY: 120, ctrlKey: true, cancelable: true})).toBe(true);
      expect(fireEvent.wheel(scrollport, {deltaY: 1, cancelable: true})).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      passage.mockRestore();
      highlights.mockRestore();
      codex.mockRestore();
    }
  });

});
