const OSIS_RANGE = /^(\w+)\.(\d+)(?:\.(\d+))?(?:-(\w+)\.(\d+)\.(\d+))?$/;

export function scriptureReaderReference(reference) {
  const match = OSIS_RANGE.exec(reference);
  if (!match) return reference;

  const [, book, chapter, verse, endBook, endChapter, endVerse] = match;
  const start = verse ? `${book} ${chapter}:${verse}` : `${book} ${chapter}`;
  if (!endBook) return start;
  if (book !== endBook) return `${start}-${endBook} ${endChapter}:${endVerse}`;
  return chapter === endChapter ? `${start}-${endVerse}` : `${start}-${endChapter}:${endVerse}`;
}
