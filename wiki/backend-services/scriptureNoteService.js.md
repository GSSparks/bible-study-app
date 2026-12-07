# backend/src/services/scriptureNoteService.js

## Purpose

Single-purpose service for the `GET /api/notes/scripture` endpoint. Given a user ID and a Bible reference string, it determines which of the user's notes overlap the queried passage and returns either a per-verse count map (for chapter-level indicator badges) or a list of full note objects (for verse-level detail views).

## Key exports

- **`findScriptureNotes(userId, reference, includeBody = false)`** — Async function. Converts `reference` to OSIS via `toOsis`; returns `{}` / `[]` immediately if the reference is unrecognized. Fetches all of the user's reference-anchored notes from the DB (excluding `book-highlight:` and `pdf-highlight:` prefixes), then performs range-overlap filtering in memory:
  - **`includeBody = false` (default)**: Returns `{ [verseNr]: count }` for all verses in the queried chapter that have at least one overlapping note. Restricted to single-chapter queries; multi-chapter or multi-sequence inputs return `{}`.
  - **`includeBody = true`**: Returns an array of full note objects (`{ id, reference, title, body, quote, tags }`) for every note whose OSIS range overlaps any part of the query range. Supports multi-verse and cross-chapter queries.

## Dependencies

- `../db/prisma` — `prisma.note.findMany`
- `../services/referenceParser.js` — `toOsis`, `splitOsisSequence`, `osisVerseOrder`

## Notes

- Overlap test: `from <= queryEnd && queryStart <= to` (standard interval intersection).
- `osisVerseOrder` converts OSIS verse points to integers (`book * 1_000_000 + chapter * 1000 + verse`), enabling all comparisons to be purely numeric.
- The DB query fetches all reference-anchored notes for the user in a single round-trip; overlap filtering happens in memory. A `// TODO` comment marks a future DB index on `(userId, reference)` once note counts grow large enough to warrant it.
- Notes with references matching `/^(book|book-highlight|pdf-highlight):/i` are skipped before OSIS parsing; they use a different reference scheme.
