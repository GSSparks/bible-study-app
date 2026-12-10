// Give inline verses that start on the same line different vertical focus points.
export function verseFocusPoints(elements) {
  const points = [];
  let line = [];

  function finishLine(nextTop = Infinity) {
    const start = line[0].top;
    const step = (Math.min(nextTop, start + line[0].height) - start) / line.length;
    line.forEach(({ key }, index) => points.push({ key, top: start + step * index }));
  }

  for (const element of elements) {
    const rect = element.getClientRects()[0];
    if (!rect || !rect.height) continue;
    const { top, height } = rect;
    if (line.length && (
      line[0].parent !== element.parentElement || Math.abs(top - line[0].top) >= line[0].height / 2
    )) {
      finishLine(top);
      line = [];
    }
    line.push({ key: element.dataset.versekey, top, height, parent: element.parentElement });
  }
  if (line.length) finishLine();
  return points;
}

export function verseFocusIndex(points, focusLine) {
  const index = points.findLastIndex(({ top }) => top <= focusLine);
  return Math.max(0, index);
}
