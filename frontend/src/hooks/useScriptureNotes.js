import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { api, getNoteVersion, subscribeToNoteChanges } from '../api/client.js';

export default function useScriptureNotes(verses, isLoggedIn) {
  const [noteIndicators, setNoteIndicators] = useState({});
  const noteVersion = useSyncExternalStore(subscribeToNoteChanges, getNoteVersion);
  const visibleChapters = useMemo(() => [...new Set(
    verses.map((verse) => `${verse.bibleBookShortTitle} ${verse.chapter}`)
  )].join('|'), [verses]);

  useEffect(() => {
    if (!isLoggedIn || !visibleChapters) {
      setNoteIndicators({});
      return;
    }
    let active = true;
    const chapters = visibleChapters.split('|');
    Promise.allSettled(chapters.map((chapter) => api.getScriptureNotes(chapter))).then((results) => {
      if (!active) return;
      setNoteIndicators((previous) => Object.fromEntries(results.map((result, index) => {
        const chapter = chapters[index];
        return [chapter, result.status === 'fulfilled' ? result.value : previous[chapter]];
      })));
    });
    return () => { active = false; };
  }, [isLoggedIn, visibleChapters, noteVersion]);

  const countNotes = (verse) => isLoggedIn
    ? noteIndicators[`${verse.bibleBookShortTitle} ${verse.chapter}`]?.[verse.verseNr] ?? 0
    : 0;
  return { countNotes, noteVersion };
}
