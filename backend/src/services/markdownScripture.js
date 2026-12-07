import { Marked } from 'marked';
import { parseExplicitScripture, splitOsisSequence } from './referenceParser.js';

const markdown = new Marked({
  extensions: [{
    name: 'scriptureTag',
    level: 'inline',
    start: (source) => source.indexOf('[['),
    tokenizer(source) {
      const match = /^\[\[([^\[\]\r\n]*)\]\](?![\[(])/.exec(source);
      if (match) return { type: 'scriptureTag', raw: match[0], reference: match[1].trim() };
    },
  }],
});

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
