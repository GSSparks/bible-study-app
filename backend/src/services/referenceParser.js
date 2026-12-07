import pkg from 'bible-passage-reference-parser/cjs/en_bcv_parser.js';

const { bcv_parser } = pkg;

// A fresh parser per call would re-pay setup cost; a shared instance is fine
// since .parse() doesn't hold state between calls.
const bcv = new bcv_parser();

// Force every reference to verse-level precision, even bare books/chapters
// ("John 3" -> "John.3.1-John.3.36", "Jude" -> "Jude.1.1-Jude.1.25"). This
// means downstream code never has to special-case "is this a whole chapter"
// vs "is this a single verse" — everything is either a single "Book.C.V"
// point or a "Book.C.V-Book.C.V" range, which is what
// getReferencesFromReferenceRange / getVersesFromReferences expect anyway.
bcv.set_options({
  osis_compaction_strategy: 'bcv',
  book_alone_strategy: 'full', // bare book name ("Psalms") -> the whole book
});

const bookOrder = bcv.translation_info().order;

export function osisVerseOrder(point) {
  const [book, chapter, verse] = point.split('.');
  return bookOrder[book] * 1_000_000 + Number(chapter) * 1000 + Number(verse);
}

/**
 * Converts a human-typed reference into a verse-precise OSIS string.
 * Supports single verses, ranges, whole chapters, whole books, and
 * comma-separated sequences ("John 3:16, Romans 8:28-30").
 * Returns null if the input isn't recognized as a reference at all.
 */
export function toOsis(humanReference) {
  const osis = bcv.parse(humanReference).osis();
  return osis || null;
}

export function parseExplicitScripture(reference) {
  const input = reference.trim();
  if (input.length > 500 || !/\d/.test(input)) return null;
  const matches = bcv.parse(input).osis_and_indices();
  if (matches.length !== 1 || matches[0].indices[0] !== 0 ||
      matches[0].indices[1] !== input.length) return null;
  const osis = matches[0].osis;
  if (!osis || osis.includes(',')) return null;
  const end = input.match(/[-–—]\s*((?:[1-3]\s*)?[\p{L}. ]+\s+)?(\d+)(?::(\d+))?$/u);
  if (end) {
    const [, chapter, verse] = osis.split('-').at(-1).split('.');
    if (end[3] ? Number(chapter) !== Number(end[2]) || Number(verse) !== Number(end[3])
      : Number(input.slice(0, end.index).includes(':') && !end[1] ? verse : chapter) !== Number(end[2])) return null;
  }
  return osis;
}

/**
 * Splits a (possibly comma-separated) OSIS string into its component
 * items, e.g. "John.3.16-John.3.18,Rom.8.28" -> ["John.3.16-John.3.18", "Rom.8.28"].
 */
export function splitOsisSequence(osis) {
  return osis.split(',');
}

/** True if a single OSIS item is a range ("Book.C.V-Book.C.V") rather than a single point. */
export function isRange(osisItem) {
  return osisItem.includes('-');
}

/** Lightweight check used by the search UI to offer a "go to passage" jump. */
export function parseReferenceInfo(humanInput) {
  const osis = toOsis(humanInput);
  return { valid: Boolean(osis), osis };
}

// A second parser instance, configured differently from the one above:
// this one is for *finding* references embedded in running prose (e.g.
// commentary text), where we don't want a bare mention of "the Gospel of
// John" to be treated as a jumpable reference — only actual chapter:verse
// citations should get wrapped as clickable links.
const detectionBcv = new bcv_parser();
detectionBcv.set_options({
  osis_compaction_strategy: 'bcv',
  book_alone_strategy: 'ignore',
});

/**
 * Finds Bible references embedded in a longer piece of text (e.g. "cf.
 * John 3:16 and Romans 8:28-30") and returns each one's OSIS key plus
 * its exact character offsets in the original string, so a caller can
 * wrap just those substrings without disturbing anything else —
 * including any HTML markup already in the string, as long as the
 * reference text itself isn't split across a tag boundary.
 */
export function findReferencesInText(text, currentBookOsis = null) {
  // Prepend the current book name so the parser's book-propagation logic resolves
  // bare chapter:verse refs (e.g. TSK's "13:45; 17:17,18") against that book.
  const prefix = currentBookOsis ? `${currentBookOsis} ` : '';
  const offset = prefix.length;
  const parsed = detectionBcv.parse(prefix + text).parsed_entities();
  const matches = [];
  for (const group of parsed) {
    for (const entity of group.entities || []) {
      if (entity.osis && entity.indices) {
        const start = entity.indices[0] - offset;
        const end = entity.indices[1] - offset;
        if (start >= 0) {
          matches.push({ osis: entity.osis, start, end });
        }
      }
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}
