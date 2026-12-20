import { visit, SKIP } from 'unist-util-visit';
import { bcv_parser } from 'bible-passage-reference-parser/esm/bcv_parser.js';
import * as english from 'bible-passage-reference-parser/esm/lang/en.js';
import { parseExplicitScripture } from '../../../backend/src/services/explicitScripture.mjs';
import { scriptureReaderReference } from './scriptureReference.js';

const parser = new bcv_parser(english);
parser.set_options({ osis_compaction_strategy: 'bcv', book_alone_strategy: 'full' });
const SCRIPTURE_TAG = /\[\[([^\[\]\r\n]*)\]\](?![\[(])/g;

function explicitReferences(node, source) {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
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
    const osis = escapes % 2 === 0 ? parseExplicitScripture(parser, reference) : null;
    matches.push({ start: offset, end: cursor, reference, osis, tagged: true });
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

const VERSE_NUMBER = String.raw`(?:[ \t]*:[ \t]*\d+)?`;
const RANGE = String.raw`[ \t]*[-\u2013\u2014][ \t]*\d+`;
// Skip a partial match when the following punctuation still looks like a range.
const REFERENCE_END = String.raw`\b(?![ \t]*:[ \t]*[\d:]|[ \t]*[-\u2013\u2014][ \t]*[-\u2013\u2014\d:])` +
  String.raw`(?![-\u2013\u2014][ \t]*(?:$|[,.;!?\]()]))`;
const VERSE_RE = new RegExp(
  `\\b(?:${BOOKS})\\s+\\d+${VERSE_NUMBER}` +
  `(?:${RANGE}${VERSE_NUMBER}${REFERENCE_END}(?![ \\t]*:)|${REFERENCE_END})`,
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
        .map((match) => ({
          start: match.index,
          end: match.index + match[0].length,
          reference: match[0],
          osis: parseExplicitScripture(parser, match[0]),
        }));
      for (const match of [...tags, ...ordinary].filter((item) => item.osis).sort((a, b) => a.start - b.start)) {
        if (match.start > lastIndex) {
          newNodes.push({ type: 'text', value: text.slice(lastIndex, match.start) });
        }
        const [first, last = first] = match.osis.split('-');
        const crossChapter = first.slice(0, first.lastIndexOf('.')) !== last.slice(0, last.lastIndexOf('.'));
        const target = match.tagged || crossChapter ? scriptureReaderReference(match.osis) : match.reference;
        newNodes.push({
          type: 'element',
          tagName: 'span',
          properties: {
            className: ['verse-ref'],
            'data-ref': target,
            ...(crossChapter ? { 'data-cross-chapter': '' } : {}),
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

export const scriptureEditorPreview = { rehypePlugins: [[rehypeVerseRefs, { tagsOnly: true }]] };
