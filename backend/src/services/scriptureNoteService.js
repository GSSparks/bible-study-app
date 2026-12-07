import { prisma } from '../db/prisma.js';
import { toOsis, splitOsisSequence, osisVerseOrder } from './referenceParser.js';
import { getMarkdownScripture } from './markdownScripture.js';

function toBounds(item) {
  const [start, end = start] = item.split('-');
  return [osisVerseOrder(start), osisVerseOrder(end)];
}

export async function findScriptureNotes(userId, reference, includeBody = false) {
  const passage = toOsis(reference);
  if (!passage) return includeBody ? [] : {};
  const queryBounds = splitOsisSequence(passage).map(toBounds);
  const [[first, last]] = queryBounds;
  if (!includeBody && (queryBounds.length !== 1 || Math.floor(first / 1000) !== Math.floor(last / 1000))) return {};
  // TODO: add a DB index on (userId, reference) once note counts grow large.
  const notes = await prisma.note.findMany({
    where: { userId, OR: [{ reference: { not: null } }, { body: { contains: '[[' } }] },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    select: includeBody
      ? { id: true, reference: true, title: true, body: true, quote: true, tags: true }
      : { reference: true, body: true },
  });

  const matches = [];
  const counts = {};
  for (const note of notes) {
    const { references, invalid } = getMarkdownScripture(note.body);
    if (note.reference && !/^(book|book-highlight|pdf-highlight):/i.test(note.reference)) {
      const osis = toOsis(note.reference);
      if (osis) for (const item of splitOsisSequence(osis)) references.set(item, note.reference);
    }
    const noteBounds = [...references.keys()].map(toBounds);
    if (includeBody) {
      if (noteBounds.some(([from, to]) => queryBounds.some(([start, end]) => from <= end && start <= to))) {
        matches.push({
          ...note,
          scriptureAssociations: [...new Set(references.values())],
          invalidScriptureTags: invalid,
        });
      }
      continue;
    }
    const verses = new Set();
    for (const [from, to] of noteBounds) {
      for (let verse = Math.max(first, from); verse <= Math.min(last, to); verse += 1) {
        verses.add(verse % 1000);
      }
    }
    for (const verse of verses) counts[verse] = (counts[verse] ?? 0) + 1;
  }
  return includeBody ? matches : counts;
}
