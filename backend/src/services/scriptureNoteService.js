import { prisma } from '../db/prisma.js';
import { toOsis, splitOsisSequence, osisVerseOrder } from './referenceParser.js';

export async function findScriptureNotes(userId, reference, includeBody = false) {
  const passage = toOsis(reference);
  if (!passage || passage.includes(',')) return includeBody ? [] : {};
  const [start, end = start] = passage.split('-');
  if (includeBody ? start !== end : start.split('.').slice(0, 2).join('.') !== end.split('.').slice(0, 2).join('.')) {
    return includeBody ? [] : {};
  }
  const first = osisVerseOrder(start);
  const last = osisVerseOrder(end);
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
    const verses = new Set();
    for (const item of splitOsisSequence(osis)) {
      const [from, to = from] = item.split('-');
      const lower = Math.max(first, osisVerseOrder(from));
      const upper = Math.min(last, osisVerseOrder(to));
      if (includeBody && lower <= upper) {
        matches.push(note);
        break;
      }
      if (!includeBody) {
        for (let verse = lower; verse <= upper; verse += 1) {
          verses.add(verse % 1000);
        }
      }
    }
    for (const verse of verses) counts[verse] = (counts[verse] ?? 0) + 1;
  }
  return includeBody ? matches : counts;
}
