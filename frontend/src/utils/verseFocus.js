// Give verses that start on the same line distinct points within that line.
// Scroll position still selects a single verse, even after a large jump.
export function verseAtFocusLine(elements, focusLine) {
  let focused;
  let line = [];

  function applyLine(end) {
    const start = line[0].top;
    const step = (end - start) / line.length;
    for (const [index, { key }] of line.entries()) {
      if (start + step * index > focusLine) break;
      focused = key;
    }
  }

  for (const element of elements) {
    // An inline verse can wrap around several lines. Its first fragment
    // locates the start even when its bounding rectangle spans the paragraph.
    const rect = element.getClientRects()[0];
    if (!rect) continue;
    const top = rect.top;
    focused ??= element.dataset.versekey;
    if (!line.length || line[0].parent !== element.parentElement ||
        Math.abs(top - line[0].top) >= line[0].height / 2) {
      if (line.length) applyLine(Math.min(top, line[0].top + line[0].height));
      if (top > focusLine) return focused;
      line = [];
    }
    line.push({ key: element.dataset.versekey, top, height: rect.height, parent: element.parentElement });
  }

  if (line.length) applyLine(line[0].top + line[0].height);
  return focused;
}
