# frontend/src/hooks/useScriptureNotes.js

## Purpose

Custom hook that keeps per-verse note indicator counts in sync for a list of visible verses. Used by `ReaderPane` and `CommentaryPane` to show a brass dot on verses that have at least one note. Automatically re-fetches whenever a note is created, updated, or deleted anywhere in the app — without prop drilling or manual cache invalidation.

## Signature

```js
useScriptureNotes(verses, isLoggedIn)
// → { countNotes, noteVersion }
```

| Param | Type | Description |
|---|---|---|
| `verses` | array | The loaded verse objects (each has `bibleBookShortTitle`, `chapter`, `verseNr`) |
| `isLoggedIn` | bool | When false, skips all fetches and always returns `countNotes() === 0` |

**Returns:**

| Key | Type | Description |
|---|---|---|
| `countNotes(verse)` | func | Returns the integer note count for the given verse object; `0` if not logged in or no data |
| `noteVersion` | number | Current note version integer (snapshot from `getNoteVersion()`); exposed so callers can pass it to `VerseNotesPopup` as a re-fetch trigger |

## Key Logic

- **Chapter deduplication**: derives the set of unique chapter strings (`"<book> <chapter>"`) from the `verses` array using `useMemo`. Joined as a `|`-delimited string to serve as the `useEffect` dependency — avoids re-fetching on unrelated re-renders.
- **Parallel fetch**: calls `api.getScriptureNotes(chapter)` for every visible chapter simultaneously via `Promise.allSettled`. Failed chapters fall back to the previous cached value rather than clearing all indicators.
- **Auto-refresh**: subscribes to the module-level note-change event bus via `useSyncExternalStore(subscribeToNoteChanges, getNoteVersion)`. Every note write in `client.js` increments `noteVersion`, which appears in `useEffect`'s dependency array and triggers a re-fetch of all visible chapters.
- **Stale-read guard**: an `active` flag prevents state updates after the effect is cleaned up (navigation to a different passage while a fetch is in flight).

## Dependencies

- `api.getScriptureNotes`, `subscribeToNoteChanges`, `getNoteVersion` from `../api/client.js`

## Notes

- The hook only fetches chapter-level count maps (`{ [verseNr]: count }`), not full note bodies. Full bodies are fetched lazily by `VerseNotesPopup` on click.
- When `isLoggedIn` is false or `visibleChapters` is empty, `noteIndicators` is immediately reset to `{}` and no fetch is issued.
