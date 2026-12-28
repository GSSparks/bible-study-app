import { useEffect, useState, useSyncExternalStore } from 'react';
import MDEditor from '@uiw/react-md-editor';
import { scriptureEditorPreview } from '../utils/rehypeVerseRefs.js';
import { api, getNoteVersion, subscribeToNoteChanges } from '../api/client.js';
import RichContent from './RichContent.jsx';

const editable = () => false;

export default function PassageNotesList({
  reference, isLoggedIn, bibleModule, onNavigate, isReadOnly = editable, renderReadOnly,
}) {
  const version = useSyncExternalStore(subscribeToNoteChanges, getNoteVersion);
  const [result, setResult] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const matches = result?.reference === reference ? result.notes : [];

  useEffect(() => {
    if (!isLoggedIn) {
      setResult(null);
      setDrafts({});
      setError(null);
      return;
    }
    if (!reference) { setResult(null); return; }
    const controller = new AbortController();
    setError(null);
    api.getScriptureNotes(reference, { details: true, signal: controller.signal }).then(
      (notes) => { if (!controller.signal.aborted) setResult({ reference, notes }); },
      (err) => { if (!controller.signal.aborted) { setResult(null); setError(err.message); } },
    );
    return () => controller.abort();
  }, [reference, isLoggedIn, version]);

  function setDraft(note, fields = note) {
    setDrafts((previous) => ({
      ...previous, [note.id]: { note, title: fields.title ?? '', body: fields.body ?? '' },
    }));
  }

  function closeDraft(id) {
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }

  async function run(action) {
    setBusy(true);
    setError(null);
    try { await action(); } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  function createNote() {
    return run(async () => {
      const note = await api.createNote({ reference, title: `Note on ${reference}`, body: ' ' });
      setDraft(note);
    });
  }

  const notes = [
    ...matches,
    ...Object.values(drafts).filter(({ note }) => !matches.some((match) => match.id === note.id)).map(({ note }) => note),
  ];

  if (!isLoggedIn) return <p className="p-4 text-sm text-pageMuted">Log in to view passage notes.</p>;

  return (
    <section aria-label="Passage notes" className="h-full overflow-y-auto bg-page text-pageText" data-color-mode="light">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-pageBorder bg-page px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{reference || 'Select a passage'}</h2>
          <p className="text-xs text-pageMuted">{matches.length} {matches.length === 1 ? 'note' : 'notes'}</p>
        </div>
        <button type="button" disabled={busy || !reference} onClick={createNote}
          className="rounded bg-ink px-3 py-1.5 text-xs text-parchment disabled:opacity-40">
          New Note
        </button>
      </header>
      {error && <p role="alert" className="px-4 py-2 text-sm text-red-700">{error}</p>}
      {!notes.length && <p className="p-4 text-sm text-pageMuted">
        {reference && result?.reference !== reference && !error ? 'Loading notes…' : 'No associated notes.'}
      </p>}
      {notes.map((note) => {
        const draft = drafts[note.id];
        const readOnly = isReadOnly(note);
        const title = note.title?.trim();
        const actionLabel = title || 'untitled note';
        return (
          <article key={note.id} className="space-y-2 border-b border-pageBorder px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                {title && <h3 className="break-words text-sm font-semibold">{title}</h3>}
                <p className="text-xs text-pageMuted">{(note.scriptureAssociations || [note.reference]).filter(Boolean).join(' · ')}</p>
              </div>
              {!draft && !readOnly && <div className="flex gap-3 text-xs text-pageAccent">
                <button type="button" onClick={() => setDraft(note)} aria-label={`Edit ${actionLabel}`}>Edit</button>
                <button type="button" disabled={busy} aria-label={`Delete ${actionLabel}`}
                  onClick={() => {
                    if (window.confirm(title ? `Delete “${title}”?` : 'Delete this note?')) run(() => api.deleteNote(note.id));
                  }}>Delete</button>
              </div>}
            </div>
            {note.quote && <blockquote className="border-l border-pageBorder pl-2 text-sm text-pageMuted">{note.quote}</blockquote>}
            {note.invalidScriptureTags?.length > 0 && <p className="text-xs text-red-700">
              Unrecognized Scripture tags · {note.invalidScriptureTags.join(', ')}
            </p>}
            {draft ? (
              <div className="space-y-2">
                {!matches.some((match) => match.id === note.id) &&
                  <p className="text-xs text-pageMuted">Editing a note outside the current results.</p>}
                <input aria-label="Note title" value={draft.title} disabled={busy}
                  className="w-full rounded border border-pageBorder bg-page px-2 py-1 text-sm"
                  onChange={(event) => setDraft(note, { ...draft, title: event.target.value })} />
                <MDEditor value={draft.body} onChange={(body) => setDraft(note, { ...draft, body: body ?? '' })}
                  textareaProps={{ 'aria-label': 'Note Markdown', disabled: busy }} preview="edit" height={150}
                  previewOptions={scriptureEditorPreview} />
                <div className="flex gap-3 text-xs text-pageAccent">
                  <button type="button" disabled={busy} onClick={() => run(async () => {
                    await api.updateNote(note.id, { title: draft.title.trim() || null, body: draft.body });
                    closeDraft(note.id);
                  })}>Save note</button>
                  <button type="button" disabled={busy} onClick={() => closeDraft(note.id)}>Cancel</button>
                  <button type="button" disabled={busy} onClick={() => {
                    const url = URL.createObjectURL(new Blob([draft.body], { type: 'text/markdown' }));
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `${draft.title.replace(/[^\w -]/g, '').trim() || 'note'}.md`;
                    link.click();
                    URL.revokeObjectURL(url);
                  }}>Export Markdown</button>
                </div>
              </div>
            ) : readOnly ? renderReadOnly?.(note) : (
              <RichContent colorMode="light" className="break-words text-sm" onVerseClick={onNavigate} bibleModule={bibleModule}>
                {note.body}
              </RichContent>
            )}
          </article>
        );
      })}
    </section>
  );
}
