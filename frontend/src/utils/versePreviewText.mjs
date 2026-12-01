// Plain-text hover previews only: remove marker elements, not scripture words.
export function versePreviewText(html) {
  const template = document.createElement('template');
  template.innerHTML = typeof html === 'string' ? html : '';
  for (const marker of template.content.querySelectorAll('.xref-marker, .footnote-marker, script, style, template')) {
    marker.remove();
  }
  return template.content.textContent.replace(/\s+/g, ' ').trim();
}
