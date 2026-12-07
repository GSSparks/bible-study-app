# frontend/src/components/VerseNotesPopup.jsx

## Purpose

A portal dialog that shows all notes overlapping a specific verse reference. Rendered via `createPortal` so it escapes `overflow-hidden` ancestors. Triggered from `CommentaryPane` and `ReaderPane` when the user clicks a verse note indicator dot. Replaces the old single-note `VerseCommentaryEditor` trigger for the read path.

## Props

| Prop | Type | Description |
|---|---|---|
| `reference` | string | Verse reference to display notes for (e.g. `John 3:16`) |
| `x` | number | Horizontal position hint (client X from the trigger click) |
| `y` | number | Vertical position hint; capped at 35% of viewport height |
| `noteVersion` | number | From `getNoteVersion()` — when this changes the popup re-fetches |
| `onClose` | func | Called on backdrop click or Escape key |
| `onEditCommentary` | func | Called by the "Open personal commentary editor" footer button |

## State / Key Logic

- Fetches `api.getScriptureNotes(reference, { details: true })` on mount and whenever `reference` or `noteVersion` changes. The `details: true` flag returns full note objects (id, reference, title, body, quote, tags) rather than a count map.
- Positions itself to stay within the viewport: left is clamped between 8 px and `innerWidth - width - 8`; top is clamped between 8 px and 35% of viewport height.
- Width is `min(480, innerWidth - 16)`.
- A transparent full-screen backdrop `div` sits at `z-[50]` and closes the popup on click; the dialog panel sits at `z-[51]`.
- Escape key on the panel triggers `onClose`.
- The Close button receives `autoFocus` so keyboard users can dismiss immediately.
- Note bodies are rendered via `ReactMarkdown` with `remarkGfm` for table/list support.

## Dependencies

- `react-dom/createPortal` — renders into `document.body`
- `ReactMarkdown` + `remark-gfm`
- `api.getScriptureNotes`

## Notes

- Shows a loading state while fetching and an error state on failure.
- Empty results (`notes.length === 0`) render "No notes on this verse." rather than hiding silently.
- The footer "Open personal commentary editor" button delegates to `onEditCommentary`; in both `CommentaryPane` and `ReaderPane` this opens `VerseCommentaryEditor` for the same reference.
