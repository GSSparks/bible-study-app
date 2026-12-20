const NON_SCRIPTURE = '.xref-marker, .footnote-marker, .codex-ref-marker, [data-verse-number], button';

export function isScriptureMarker(element) {
  return element.matches(NON_SCRIPTURE);
}

export function verseKeyToRef(key) {
  const [verse, chapter, ...book] = key.split('-').reverse();
  return `${book.reverse().join('-')} ${chapter}:${verse}`;
}

function selectionReference(keys) {
  const first = verseKeyToRef(keys[0]);
  if (keys.length === 1) return first;

  const last = verseKeyToRef(keys.at(-1));
  const endChapter = last.lastIndexOf(':');
  if (first.split(':')[0] === last.slice(0, endChapter)) {
    return `${first}-${last.slice(endChapter + 1)}`;
  }
  const endBook = last.lastIndexOf(' ');
  const end = first.slice(0, first.lastIndexOf(' ')) === last.slice(0, endBook)
    ? last.slice(endBook + 1)
    : last;
  return `${first}-${end}`;
}

export function resolveScriptureSelection(container, selection) {
  if (!container || !selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;

  const verses = new Map();
  const strongs = new Map();
  // DOM order stays canonical even when earlier chapters have been prepended.
  for (const body of container.querySelectorAll('[data-scripture-text]')) {
    if (!range.intersectsNode(body)) continue;

    const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let text = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!range.intersectsNode(node) || node.parentElement.closest(NON_SCRIPTURE)) continue;

      const start = range.startContainer === node ? range.startOffset : 0;
      const end = range.endContainer === node ? range.endOffset : node.length;
      const selectedText = node.data.slice(start, end);
      text += selectedText;
      if (selectedText.trim()) {
        const word = node.parentElement.closest('[data-strong]');
        const key = word?.dataset.strong.split(',')[0].trim();
        if (key) strongs.set(word, key);
      }
    }
    if (!text) continue;

    const key = body.closest('[data-versekey]').dataset.versekey;
    verses.set(key, (verses.get(key) ?? '') + text);
  }

  const selected = [...verses].filter(([, text]) => text.trim());
  if (selected.length === 0) return null;
  const verseKeys = selected.map(([key]) => key);
  return {
    range,
    verseKeys,
    verseRef: selectionReference(verseKeys),
    text: selected.map(([, text]) => text.trim()).join(' ').replace(/\s+/g, ' '),
    strongsSequence: [...strongs.values()],
  };
}
