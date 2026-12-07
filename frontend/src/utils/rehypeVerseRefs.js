import { visit, SKIP } from 'unist-util-visit';
import { bcv_parser } from 'bible-passage-reference-parser/esm/bcv_parser.js';
import * as english from 'bible-passage-reference-parser/esm/lang/en.js';

const parser = new bcv_parser(english);
const SCRIPTURE_TAG = /\[\[([^\[\]\r\n]*)\]\](?![\[(])/g;

function validScripture(reference) {
  const parsed = reference.length <= 500 && /\d/.test(reference) ? parser.parse(reference).osis_and_indices() : [];
  if (parsed.length !== 1 || parsed[0].indices[0] !== 0 ||
      parsed[0].indices[1] !== reference.length || !parsed[0].osis || parsed[0].osis.includes(',')) return false;
  const end = reference.match(/[-–—]\s*((?:[1-3]\s*)?[\p{L}. ]+\s+)?(\d+)(?::(\d+))?$/u);
  if (!end) return true;
  const [, chapter, verse] = parsed[0].osis.split('-').at(-1).split('.');
  return end[3] ? Number(chapter) === Number(end[2]) && Number(verse) === Number(end[3])
    : Number(reference.slice(0, end.index).includes(':') && !end[1] ? verse : chapter) === Number(end[2]);
}

function explicitReferences(node, source) {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start == null || end == null) return [];
  const raw = source.slice(start, end);
  const matches = [];
  let cursor = 0;
  for (const tag of raw.matchAll(SCRIPTURE_TAG)) {
    const offset = node.value.indexOf(tag[0], cursor);
    if (offset < 0) continue;
    cursor = offset + tag[0].length;
    const escapes = raw.slice(0, tag.index).match(/\\+$/)?.[0].length ?? 0;
    const reference = tag[1].trim();
    const valid = escapes % 2 === 0 && validScripture(reference);
    matches.push({ start: offset, end: cursor, reference: valid ? reference : null });
  }
  return matches;
}

const BOOKS =
  '(?:1|2|3)\\s?(?:Samuel|Sam|Kings|Chronicles|Chr|Corinthians|Cor|Thessalonians|Thess|Timothy|Tim|Peter|Pet|John|Jn)|' +
  'Genesis|Gen|Exodus|Exod|Exo|Leviticus|Lev|Numbers|Num|Deuteronomy|Deut|Joshua|Josh|Judges|Judg|' +
  'Ruth|Ezra|Nehemiah|Neh|Esther|Est|Job|Psalms|Psalm|Psa|Ps|Proverbs|Prov|Pro|Ecclesiastes|Eccl|' +
  'Song\\s+of\\s+Solomon|Song\\s+of\\s+Songs|Song|Isaiah|Isa|Jeremiah|Jer|Lamentations|Lam|' +
  'Ezekiel|Ezek|Daniel|Dan|Hosea|Hos|Joel|Amos|Obadiah|Obad|Jonah|Micah|Mic|Nahum|Nah|' +
  'Habakkuk|Hab|Zephaniah|Zeph|Haggai|Hag|Zechariah|Zech|Malachi|Mal|' +
  'Matthew|Matt|Mat|Mt|Mark|Mk|mk|Luke|Lk|John|Jn|Acts|Romans|Rom|Galatians|Gal|' +
  'Ephesians|Eph|Philippians|Phil|Colossians|Col|Titus|Philemon|Phlm|Hebrews|Heb|' +
  'James|Jas|Jude|Revelation|Rev';

const VERSE_RE = new RegExp(
  `\\b((?:${BOOKS}))\\s+(\\d+)(?::(\\d+)(?:[\\-\\u2013](\\d+))?)?\\b`,
  'g'
);

export function rehypeVerseRefs({ tagsOnly = false, interactive = false } = {}) {
  return (tree, file) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || typeof index !== 'number') return;
      if (['a', 'code', 'pre', 'script'].includes(parent.tagName)) return;

      const text = node.value;
      const newNodes = [];
      let lastIndex = 0;

      const tags = explicitReferences(node, String(file.value ?? ''));
      const ordinary = tagsOnly ? [] : [...text.matchAll(VERSE_RE)]
        .filter((match) => !tags.some((tag) => match.index < tag.end && match.index + match[0].length > tag.start))
        .map((match) => ({ start: match.index, end: match.index + match[0].length, reference: match[0] }));
      for (const match of [...tags.filter((tag) => tag.reference), ...ordinary].sort((a, b) => a.start - b.start)) {
        if (match.start > lastIndex) {
          newNodes.push({ type: 'text', value: text.slice(lastIndex, match.start) });
        }
        newNodes.push({
          type: 'element',
          tagName: 'span',
          properties: {
            className: ['verse-ref'], 'data-ref': match.reference,
            ...(interactive ? { role: 'link', tabIndex: 0 } : {}),
          },
          children: [{ type: 'text', value: match.reference }],
        });
        lastIndex = match.end;
      }

      if (newNodes.length === 0) return;
      if (lastIndex < text.length) {
        newNodes.push({ type: 'text', value: text.slice(lastIndex) });
      }

      parent.children.splice(index, 1, ...newNodes);
      return [SKIP, index + newNodes.length];
    });
  };
}
