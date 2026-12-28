import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { readChapter } from '../utils/readChapter.js';

afterEach(() => vi.restoreAllMocks());

it('requests one numbered-book chapter and keeps the original verses in response order', async () => {
  const { signal } = new AbortController();
  const first = Object.freeze({
    bibleBookShortTitle: '1John', chapter: '02', verseNr: 5, absoluteVerseNr: 42,
    content: '<p><span class="red">Example</span></p>', titles: ['Heading'],
    strongs: ['G1'], footnotes: ['Note'], crossReferences: ['Gen 1:1'], mapping: '2:4-5',
  });
  const second = { bibleBookShortTitle: '1John', chapter: 2, verseNr: 3 };
  const getPassage = vi.spyOn(api, 'getPassage').mockResolvedValue({ verses: [
    { bibleBookShortTitle: '1John', chapter: 1 },
    first,
    { bibleBookShortTitle: '1john', chapter: 2 },
    { bibleBookShortTitle: 'John', chapter: 2 },
    second,
    { bibleBookShortTitle: '1John', chapter: '3' },
  ] });

  const verses = await readChapter('TEST', '1John', 2, signal);
  expect(getPassage).toHaveBeenCalledTimes(1);
  expect(getPassage).toHaveBeenCalledWith('TEST', '1John 2', signal);
  expect(verses).toHaveLength(2);
  expect(verses[0]).toBe(first);
  expect(verses[1]).toBe(second);
});

it('excludes the next book after a single-chapter book', async () => {
  const jude = { bibleBookShortTitle: 'Jude', chapter: 1 };
  vi.spyOn(api, 'getPassage').mockResolvedValue({ verses: [jude, { bibleBookShortTitle: 'Rev', chapter: 1 }] });
  await expect(readChapter('TEST', 'Jude', 1)).resolves.toEqual([jude]);
});

it.each([{}, { verses: [] }, { verses: [{ bibleBookShortTitle: 'Rev', chapter: 1 }] }])(
  'rejects when no requested verses remain (%#)', async result => {
    vi.spyOn(api, 'getPassage').mockResolvedValue(result);
    await expect(readChapter('TEST', 'Jude', 1)).rejects.toThrow('Chapter unavailable');
  },
);

it('propagates the original API error with its status', async () => {
  const error = Object.assign(new Error('Forbidden'), { status: 403 });
  vi.spyOn(api, 'getPassage').mockRejectedValue(error);
  await expect(readChapter('TEST', 'Luke', 24)).rejects.toBe(error);
});

it('forwards cancellation and propagates the transport abort', async () => {
  const controller = new AbortController();
  vi.spyOn(api, 'getPassage').mockImplementation((module, ref, signal) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  const pending = readChapter('TEST', 'Luke', 24, controller.signal);
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
});
