import { Marked } from 'marked';
import { parseExplicitScripture, splitOsisSequence } from './referenceParser.js';

function escapeText(value) {
  return value.replace(/[&<>]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]);
}

const markdown = new Marked({
  extensions: [{
    name: 'scriptureTag',
    level: 'inline',
    start: (source) => source.indexOf('[['),
    tokenizer(source) {
      if (this.lexer.state.inLink) return;
      const match = /^\[\[([^\[\]\r\n]*)\]\](?![\[(])/.exec(source);
      if (match) return { type: 'scriptureTag', raw: match[0], reference: match[1].trim() };
    },
    renderer({ reference, raw }) {
      const osis = parseExplicitScripture(reference);
      if (!osis) return escapeText(raw);
      return `<span class="verse-ref" data-ref="${osis}" role="link" tabindex="0">${escapeText(reference)}</span>`;
    },
  }],
});

export function renderScriptureMarkdown(body) {
  return markdown.parse(body);
}

export function getMarkdownScripture(body) {
  const references = new Map();
  const invalid = new Set();
  if (body?.includes('[[')) {
    markdown.walkTokens(markdown.lexer(body), (token) => {
      if (token.type !== 'scriptureTag') return;
      const osis = parseExplicitScripture(token.reference);
      if (!osis) invalid.add(token.reference || '[[ ]]');
      else for (const item of splitOsisSequence(osis)) references.set(item, token.reference);
    });
  }
  return { references, invalid: [...invalid] };
}

export function withScriptureWarnings(note) {
  const { invalid } = getMarkdownScripture(note.body);
  return invalid.length ? { ...note, invalidScriptureTags: invalid } : note;
}
