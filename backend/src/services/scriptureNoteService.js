import { prisma } from '../db/prisma.js';
import { toOsis, splitOsisSequence, osisVerseOrder } from './referenceParser.js';
import { getMarkdownScripture } from './markdownScripture.js';

function toBounds(item) {
  const [start, end = start] = item.split('-');
  return [osisVerseOrder(start), osisVerseOrder(end)];
}

// Cache associations only, never bodies, titles, quotes or complete results.
// PostgreSQL xmin changes on writes including imports that preserve updatedAt.
const parsed = new Map();

function associations(note) {
  const { references } = getMarkdownScripture(note.body);
  if (note.reference && !/^(book|book-highlight|pdf-highlight):/i.test(note.reference)) {
    const osis = toOsis(note.reference);
    if (osis) for (const item of splitOsisSequence(osis)) references.set(item, note.reference);
  }
  return { references, bounds: [...references.keys()].map(toBounds) };
}

async function noteAssociations(db, userId) {
  const rows = await db.$queryRaw`
    SELECT n.id, n.xmin::text AS revision FROM "Note" n
    WHERE n."userId" = ${userId}
    ORDER BY n."updatedAt" DESC, n.id ASC`;
  const missing = [];
  for (const row of rows) {
    const hit = parsed.get(row.id);
    if (hit?.userId === userId && hit.revision === row.revision) row.data = hit.data;
    else missing.push(row);
  }
  for (let i = 0; i < missing.length; i += 64) {
    const batch = missing.slice(i, i + 64);
    // Only bodies with possible Markdown tags need to reach the parser.
    const ids = batch.map(row => row.id);
    const notes = await db.$queryRaw`
      SELECT id, reference,
        CASE WHEN strpos(body, '[[') > 0 THEN body ELSE '' END AS body
      FROM "Note" WHERE "userId" = ${userId} AND id = ANY(${ids}::text[])
      AND (reference IS NOT NULL OR strpos(body, '[[') > 0)`;
    const byId = new Map(notes.map(note => [note.id, associations(note)]));
    for (const row of batch) {
      row.data = byId.get(row.id);
      const data = row.data;
      // Large association lists remain valid for this lookup without occupying the cache.
      if (data && (data.references.size > 64 ||
        [...data.references].reduce((n, [item, label]) => n + item.length + label.length, 0) > 2048)) continue;
      if (parsed.size >= 4096) parsed.delete(parsed.keys().next().value);
      parsed.set(row.id, { userId, revision: row.revision, data });
    }
  }

  return rows;
}

export async function findScriptureNotes(userId, reference, includeBody = false) {
  const passage = toOsis(reference);
  if (!passage) return includeBody ? [] : {};
  const queryBounds = splitOsisSequence(passage).map(toBounds);
  const [[first, last]] = queryBounds;
  if (!includeBody && (queryBounds.length !== 1 || Math.floor(first / 1000) !== Math.floor(last / 1000))) return {};

  // Keep version checks, association reads and matching detail rows on one snapshot.
  return prisma.$transaction(async db => {
    const rows = await noteAssociations(db, userId);
    const matches = [];
    const counts = {};
    for (const { id, data } of rows) {
      if (!data) continue;
      const { references, bounds: noteBounds } = data;
      if (includeBody) {
        if (noteBounds.some(([from, to]) => queryBounds.some(([start, end]) => from <= end && start <= to))) {
          matches.push({ id, scriptureAssociations: [...new Set(references.values())] });
        }
        continue;
      }
      const verses = new Set();
      for (const [from, to] of noteBounds) {
        for (let verse = Math.max(first, from); verse <= Math.min(last, to); verse += 1) verses.add(verse % 1000);
      }
      for (const verse of verses) counts[verse] = (counts[verse] ?? 0) + 1;
    }
    if (!includeBody) return counts;
    if (!matches.length) return [];
    const notes = await db.note.findMany({
      where: { userId, id: { in: matches.map(match => match.id) } },
      select: { id: true, reference: true, title: true, body: true, quote: true, tags: true },
    });
    const byId = new Map(notes.map(note => [note.id, note]));
    return matches.map(({ id, scriptureAssociations }) => {
      const note = byId.get(id);
      const invalidScriptureTags = getMarkdownScripture(note.body).invalid;
      return { ...note, scriptureAssociations, invalidScriptureTags };
    });
  }, { isolationLevel: 'RepeatableRead', timeout: 15000 });
}
