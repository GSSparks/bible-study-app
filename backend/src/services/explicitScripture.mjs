const RANGE_SEPARATOR = /[-–—]/;
const REPEATED_SEPARATOR = /:\s*:|[-–—]\s*[-–—]/;
const SINGLE_CHAPTER_MESSAGES = new Set(['start_chapter_1', 'start_chapter_not_exist_in_single_chapter_book']);

// The parser also handles prose searches, so it can recover a valid fragment
// from an invalid range or clamp its end. A note citation must be exact.
export function parseExplicitScripture(parser, reference) {
  const input = reference.trim();
  if (input.length > 500 || !/\d/.test(input) || REPEATED_SEPARATOR.test(input)) return null;

  const groups = parser.parse(input).parsed_entities();
  const citations = groups.flatMap((group) => group.entities);
  if (citations.length !== 1) return null;

  const [citation] = citations;
  if (citation.indices[0] !== 0 || citation.indices[1] !== input.length) return null;
  if (!citation.osis || citation.osis.includes(',')) return null;
  if (RANGE_SEPARATOR.test(input) && citation.type !== 'range') return null;
  if (citation.entities.some(({ valid }) =>
    !valid.valid || Object.keys(valid.messages).some((message) => !SINGLE_CHAPTER_MESSAGES.has(message)))) return null;

  return citation.osis;
}
