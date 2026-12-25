import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import ReaderPane from '../components/ReaderPane.jsx';
import { BibleReadingLayoutContext } from '../contexts/BibleReadingLayoutContext.js';

afterEach(() => vi.restoreAllMocks());

function passages(contents) {
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  const verses = contents.map((content, i) => Object.freeze({
    bibleBookShortTitle: 'Luke', chapter: 17, verseNr: 35 + i, absoluteVerseNr: 100 + i,
    content, mapping: '17:' + (35 + i), titles: i === 1 ? ['Heading'] : [],
  }));
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    const chapter = Number(ref.split(' ')[1]);
    return { verses: chapter === 17 ? verses : [{ bibleBookShortTitle: 'Luke', chapter, verseNr: 1, content: 'Other' }] };
  });
  return verses;
}

it.each(['paragraph', 'verse-by-verse'])('keeps verse keys, headings and footnotes around a gap in %s', async layout => {
  const source = passages(['Before<sup data-note="a">1</sup>', '  ', 'After', '<sup data-note="b">2</sup>']);
  const { container } = render(<BibleReadingLayoutContext.Provider value={layout}>
    <ReaderPane module="ESV2011" reference="Luke 17" />
  </BibleReadingLayoutContext.Provider>);
  await screen.findByText('After');
  expect(screen.getByText('Heading')).toBeVisible();
  expect([...container.querySelectorAll('[data-versekey]')].map(el => el.dataset.versekey))
    .toEqual(['Luke-17-35', 'Luke-17-37', 'Luke-17-38']);
  expect(container.querySelector('[data-versekey="Luke-17-35"] [data-note="a"]')).toHaveTextContent('1');
  expect(container.querySelector('[data-note="b"]')).toHaveTextContent('2');
  expect(source[1]).toMatchObject({ verseNr: 36, mapping: '17:36', content: '  ' });
});

it.each([['After', 37], ['', 35]])('aligns a direct empty reference to readable text (%s) without redirecting', async (last, nearby) => {
  passages(['Before', '', last]);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const navigate = vi.fn();
  const pane = verse => <ReaderPane module="ESV2011" reference={'Luke 17:' + verse} focusMode
    interlinearMode onScrollNavigate={navigate} />;
  const { container, rerender } = render(pane(36));
  await act(async () => {});
  expect(screen.getByRole('status')).toHaveTextContent('No text for Luke 17:36 in ESV2011. Showing Luke 17:' + nearby);
  expect(container.querySelector('[data-versekey="Luke-17-36"]')).toBeNull();
  expect(container.querySelector('[data-versekey="Luke-17-' + nearby + '"]')).toHaveClass('bg-brass/10');
  expect(navigate).not.toHaveBeenCalled();
  rerender(pane(35));
  expect(screen.queryByRole('status')).toBeNull();
});

it('does not admit a whole blank chapter as a scrollable slot', async () => {
  passages(['', ' ', null]);
  const { container } = render(<ReaderPane module="ESV2011" reference="Luke 17:36" focusMode />);
  expect(await screen.findByText('Chapter unavailable')).toBeVisible();
  expect(container.querySelector('[data-versekey]')).toBeNull();
});

it('does not resolve a new translation against the old translation’s gap', async () => {
  passages(['Before', '', 'After']);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const pane = (module, verse) => <ReaderPane module={module} reference={'Luke 17:' + verse} focusMode />;
  const { container, rerender } = render(pane('ESV2011', 35));
  await act(async () => {});
  passages(['Before', 'Present', 'After']);
  rerender(pane('NASB1995', 36));
  await act(async () => {});
  expect(screen.queryByRole('status')).toBeNull();
  expect(container.querySelector('[data-versekey="Luke-17-36"]')).toHaveClass('bg-brass/10');
  expect(parseFloat(container.firstElementChild.firstElementChild.style.marginTop)).toBeGreaterThan(0);
});

it('keeps verse 36 selectable in a module that supplies it', async () => {
  passages(['Before', 'Present', 'After']);
  const { container } = render(<ReaderPane module="NASB1995" reference="Luke 17" />);
  await screen.findByText('Present');
  expect(container.querySelector('[data-versekey="Luke-17-36"]')).toHaveTextContent('Present');
});
