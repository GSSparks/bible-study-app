import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import RichContent from './RichContent.jsx';
import { api } from '../api/client.js';

export default function VerseNotesPopup({ reference, x, y, noteVersion, onClose, onEditCommentary, bibleModule, onNavigate }) {
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setNotes(null);
    setError(null);
    api.getScriptureNotes(reference, { details: true, urgent: true, signal: controller.signal }).then(
      (entries) => {
        if (controller.signal.aborted) return;
        setNotes(entries);
        setError(null);
      },
      (err) => { if (!controller.signal.aborted) setError(err.message); },
    );
    return () => controller.abort();
  }, [reference, noteVersion]);

  const width = Math.min(480, window.innerWidth - 16);
  return createPortal(
    <>
      <div className="fixed inset-0 z-[50]" onClick={onClose} />
      <section
        role="dialog"
        aria-label={`Notes on ${reference}`}
        onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
        className="fixed z-[51] flex max-h-[65vh] flex-col rounded-lg border border-rule bg-panel text-parchment shadow-2xl"
        style={{
          width,
          left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
          top: Math.max(8, Math.min(y, window.innerHeight * 0.35 - 8)),
        }}
      >
        <header className="flex items-center justify-between gap-2 border-b border-rule px-3 py-2">
          <h2 className="text-sm font-medium">Notes on {reference}</h2>
          <button type="button" autoFocus onClick={onClose} className="rounded px-2 py-1 text-xs hover:bg-brass/10">Close</button>
        </header>
        <div className="overflow-y-auto p-3">
          {error && <p role="alert" className="text-sm">{error}</p>}
          {!error && !notes && <p role="status" className="text-sm">Loading notes…</p>}
          {notes?.length === 0 && <p className="text-sm">No notes on this verse.</p>}
          {notes?.map((note) => (
            <article key={note.id} className="border-b border-rule py-2 last:border-b-0">
              {note.title?.trim() && <h3 className="text-sm font-medium">{note.title}</h3>}
              <p className="text-xs text-muted">{(note.scriptureAssociations || [note.reference]).filter(Boolean).join(' · ')}</p>
              {note.quote && <blockquote className="my-1 border-l border-rule pl-2 text-sm">{note.quote}</blockquote>}
              <RichContent className="break-words text-sm" bibleModule={bibleModule} onVerseClick={onNavigate}>
                {note.body}
              </RichContent>
            </article>
          ))}
        </div>
        <button type="button" onClick={onEditCommentary} className="border-t border-rule px-3 py-2 text-left text-xs hover:bg-brass/10">
          Open personal commentary editor
        </button>
      </section>
    </>,
    document.body,
  );
}
