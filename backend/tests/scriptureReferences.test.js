import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { getMarkdownScripture, renderScriptureMarkdown } from '../src/services/markdownScripture.js';
import { findScriptureNotes } from '../src/services/scriptureNoteService.js';
import { swordService } from '../src/services/swordService.js';

const REFERENCES = [
  ['Rom 5:8', 'Rom.5.8'],
  ['John 3:16-18', 'John.3.16-John.3.18'],
  ['John 3:17-4:3', 'John.3.17-John.4.3'],
  ['Jn 3:17-4:3', 'John.3.17-John.4.3'],
  ['Romans 7:25-8:4', 'Rom.7.25-Rom.8.4'],
  ['1 Cor 12:31-13:3', '1Cor.12.31-1Cor.13.3'],
  ['Psalm 119:100-105', 'Ps.119.100-Ps.119.105'],
  ['John 3:17–4:3', 'John.3.17-John.4.3'],
  ['Jude 3', 'Jude.1.3'],
];

afterEach(() => vi.restoreAllMocks());

describe('Scripture notes across chapters', () => {
  it.each(REFERENCES)('associates [[%s]] with its complete canonical reference', (label, osis) => {
    const { references, invalid } = getMarkdownScripture(`[[${label}]]`);
    expect([...references]).toEqual([[osis, label]]);
    expect(invalid).toEqual([]);
  });

  it('rejects malformed, out-of-bounds and reversed ranges', () => {
    const malformed = ['John 4:3-3:17', 'John 3:999-4:3', 'John 3:17-4:99', 'John 3:17-4:', 'John 3:17-', 'John 3:17--4:3', 'John 3:17-4::3'];
    const { references, invalid } = getMarkdownScripture(malformed.map((reference) => `[[${reference}]]`).join('\n'));
    expect(references.size).toBe(0);
    expect(invalid).toEqual(malformed);
  });

  it('renders a single commentary link while preserving ordinary Markdown and literal examples', () => {
    const body = '**Read** [[Jn 3:17–4:3]] before `[[John 3:16]]` and [[John 4:3-3:17]].\n\n[See [[Rom 5:8]]](https://example.test)';
    const html = renderScriptureMarkdown(body);
    expect(html.match(/class="verse-ref"/g)).toHaveLength(1);
    expect(html).toContain('<strong>Read</strong>');
    expect(html).toContain('data-ref="John.3.17-John.4.3"');
    expect(html).toContain('>Jn 3:17–4:3</span>');
    expect(html).toContain('<code>[[John 3:16]]</code>');
    expect(html).toContain('[[John 4:3-3:17]]');
    expect(html).toContain('<a href="https://example.test">See [[Rom 5:8]]</a>');
  });

  it.each(['John 3:17–4:3', 'John 3:17-4:3'])('retrieves all 23 verses of %s once and in order', (reference) => {
    vi.spyOn(swordService.sword, 'getChapterText').mockImplementation((_module, book, chapter) => {
      const count = { 3: 36, 4: 54 }[chapter];
      return Array.from({ length: count }, (_, index) => ({ book, chapter, verseNr: index + 1, content: '' }));
    });
    const verses = swordService.getPassage('KJV', reference);
    expect(verses.map(({ book, chapter, verseNr }) => `${book}.${chapter}.${verseNr}`)).toEqual([
      ...Array.from({ length: 20 }, (_, index) => `John.3.${index + 17}`),
      'John.4.1', 'John.4.2', 'John.4.3',
    ]);
  });

  it('counts matching verses on both sides of the chapter break without duplicating a note', async () => {
    const note = { id: 'quick-note', body: '[[Jn 3:17–4:3]] [[John 4:1]]', reference: null };
    await prisma.user.create({ data: { id: 'reader', username: 'reader', passwordHash: 'test' } });
    await prisma.note.create({ data: { ...note, userId: 'reader', tags: [] } });
    expect(await findScriptureNotes('reader', 'John 3')).toEqual(
      Object.fromEntries(Array.from({ length: 20 }, (_, index) => [index + 17, 1])),
    );
    expect(await findScriptureNotes('reader', 'John 4')).toEqual({ 1: 1, 2: 1, 3: 1 });
    expect(await findScriptureNotes('reader', 'John 3:36-4:1', true)).toMatchObject([note]);
    expect(await findScriptureNotes('reader', 'John 4:4', true)).toEqual([]);
  });

  it('revalidates Markdown associations across edits and deletes, even with unchanged timestamps', async () => {
    const userId = 'owner';
    await prisma.user.createMany({ data: [userId, 'other'].map(id => ({ id, username: id, passwordHash: 'test' })) });
    const updatedAt = new Date(123456789);
    await prisma.note.createMany({ data: [
      { userId, id: 'draft', reference: 'John 3:16', body: '[[John 3:16]] [[John 3:999]]', tags: [], updatedAt },
    ] });
    expect(await findScriptureNotes(userId, 'John 3')).toEqual({ 16: 1 });
    const notes = await findScriptureNotes(userId, 'John 3:16', true);
    expect(notes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'draft', invalidScriptureTags: ['John 3:999'] }),
    ]));
    expect(await findScriptureNotes('other', 'John 3:16', true)).toEqual([]);
    await prisma.note.update({ where: { id: 'draft' }, data: { body: '[[John 3:18]]', reference: null, updatedAt } });
    expect(await findScriptureNotes(userId, 'John 3', false)).toEqual({ 18: 1 });
    await prisma.note.delete({ where: { id: 'draft' } });
    expect(await findScriptureNotes(userId, 'John 3')).toEqual({});
  });
});
