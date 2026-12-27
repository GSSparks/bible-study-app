import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, getNoteVersion, subscribeToNoteChanges } from '../api/client.js';

export default function useScriptureNotes(verses, isLoggedIn) {
  const [noteIndicators, setNoteIndicators] = useState({});
  const noteVersion = useSyncExternalStore(subscribeToNoteChanges, getNoteVersion);
  const visibleChapters = useMemo(() => [...new Set(
    verses.map((verse) => `${verse.bibleBookShortTitle} ${verse.chapter}`)
  )].join('|'), [verses]);

  const requests = useRef(new Map());
  useEffect(() => {
    const current = requests.current;
    return () => {
      for (const controller of current.values()) controller.abort();
      current.clear();
    };
  }, [isLoggedIn, noteVersion]);

  useEffect(() => {
    const chapters = isLoggedIn && visibleChapters ? visibleChapters.split('|') : [];
    const current = requests.current;
    for (const [key, controller] of current) {
      if (chapters.includes(key)) continue;
      controller.abort();
      current.delete(key);
    }
    setNoteIndicators(previous => Object.fromEntries([...current.keys()].map(key => [key, previous[key]])));
    for (const chapter of chapters) {
      if (current.has(chapter)) continue;
      const controller = new AbortController();
      current.set(chapter, controller);
      const { signal } = controller;
      api.getScriptureNotes(chapter, { signal }).then(counts => {
        if (!signal.aborted) setNoteIndicators(previous => ({ ...previous, [chapter]: counts }));
      }).catch(() => { if (!signal.aborted) current.delete(chapter); });
    }
  }, [isLoggedIn, visibleChapters, noteVersion]);

  const countNotes = (verse) => isLoggedIn
    ? noteIndicators[`${verse.bibleBookShortTitle} ${verse.chapter}`]?.[verse.verseNr] ?? 0
    : 0;
  return { countNotes, noteVersion };
}
