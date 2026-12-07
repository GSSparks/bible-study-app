import { prisma } from '../db/prisma.js';
import { toOsis, splitOsisSequence, osisVerseOrder } from './referenceParser.js';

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
    where: { userId, reference: { not: null } },
    orderBy: { updatedAt: 'desc' },
    select: includeBody
      ? { id: true, reference: true, title: true, body: true, quote: true, tags: true }
      : { reference: true },
  });

  const matches = [];
  const counts = {};
  for (const note of notes) {
    if (/^(book|book-highlight|pdf-highlight):/i.test(note.reference)) continue;
    const osis = toOsis(note.reference);
    if (!osis) continue;
    const noteBounds = splitOsisSequence(osis).map(toBounds);
    if (includeBody) {
      if (noteBounds.some(([from, to]) => queryBounds.some(([start, end]) => from <= end && start <= to))) {
        matches.push(note);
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
