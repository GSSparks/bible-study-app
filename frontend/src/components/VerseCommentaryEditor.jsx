import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import RichContent from './RichContent.jsx';
import { api } from '../api/client.js';

export default function VerseCommentaryEditor({ reference, x, y, onClose, onSaved, initialQuote, bibleModule, onNavigate }) {
  const [tab, setTab] = useState('write');
  const [title, setTitle] = useState(`Note on ${reference}`);
  const [body, setBody] = useState('');
  const [entryId, setEntryId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [matches, setMatches] = useState([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    setMatches([]);
    setEntryId(null);
    setTitle(`Note on ${reference}`);
    setBody('');
    setTab('write');
    Promise.all([api.getCommentaryMatches(reference, signal, true), api.getCommentaryEntry(reference, signal, true)])
      .then(([rows, entry]) => {
        if (signal.aborted) return;
        setMatches(rows);
        if (entry) {
          setEntryId(entry.id);
          setTitle(entry.title || `Note on ${reference}`);
          setBody(entry.bodyMd || '');
        } else if (initialQuote) {
          setBody(`> "${initialQuote}"\n\n`);
        }
        if (rows.length && !initialQuote) setTab('read');
      })
      .catch(e => {
        if (!signal.aborted) { setLoadFailed(true); setError(e.message || 'Unable to load notes'); }
      })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reference, initialQuote]);

  async function save() {
    if (loading || loadFailed || saving || tab === 'read' || !body.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveCommentaryNote({ reference, title: title.trim() || `Note on ${reference}`, bodyMd: body });
      onSaved?.();
      onClose();
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  function handleKeyDown(e) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      save();
    }
  }

  const style = {
    left: Math.max(8, Math.min(x, window.innerWidth - 520)),
    top: Math.max(8, Math.min(y, window.innerHeight - 420)),
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div
        className="fixed z-40 flex w-[500px] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] flex-col overflow-hidden rounded-lg border border-rule bg-panel shadow-2xl"
        style={style}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center gap-2 border-b border-rule px-3 py-2">
          <span className="font-mono text-xs text-verdigris">{reference}</span>
          <span className="text-xs text-muted">→ My Studies</span>
          <button
            onClick={onClose}
            className="ml-auto rounded px-1 py-0.5 text-xs text-muted hover:text-parchment"
          >
            ✕
          </button>
        </div>

        {/* Title */}
        {tab !== 'read' && <div className="shrink-0 border-b border-rule px-3 py-1.5">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full bg-transparent text-sm font-medium text-parchment placeholder:text-muted focus:outline-none"
            placeholder="Title…"
          />
        </div>}

        {/* Tab bar */}
        <div className="flex shrink-0 border-b border-rule">
          {(matches.length ? ['read', 'write', 'preview'] : ['write', 'preview']).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 text-xs capitalize ${
                tab === t
                  ? 'border-b-2 border-brass text-parchment'
                  : 'text-muted hover:text-parchment'
              }`}
            >
              {t === 'read' ? 'Notes' : t === 'write' && matches.length ? (entryId ? 'Edit verse note' : 'New verse note') : t}
            </button>
          ))}
          <span className="ml-auto px-3 py-1.5 text-micro text-muted/50">Markdown</span>
        </div>

        {/* Editor / Preview */}
        <div className="h-64 min-h-0 overflow-y-auto">
          {loading ? (
            <p className="px-3 py-3 text-xs text-muted">Loading…</p>
          ) : loadFailed ? (
            <p className="px-3 py-3 text-xs text-red-400">Unable to load notes. Close and try again.</p>
          ) : tab === 'read' ? (
            <div className="space-y-3 px-3 py-3 text-sm text-parchment">
              {matches.map(note => (
                <div key={note.id} className="border-b border-rule pb-3 last:border-b-0">
                  <p className="font-medium text-parchment">{note.title || note.reference}</p>
                  <p className="mb-1 font-mono text-xs text-verdigris">{note.reference}</p>
                  <RichContent tagsOnly bibleModule={bibleModule} onVerseClick={onNavigate} className="text-parchment">{note.body}</RichContent>
                </div>
              ))}
            </div>
          ) : tab === 'write' ? (
            <textarea
              autoFocus
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Write your commentary… Markdown supported.&#10;&#10;Cmd/Ctrl+Enter to save."
              className="h-full w-full resize-none bg-transparent px-3 py-2 font-mono text-sm leading-relaxed text-parchment placeholder:text-muted/50 focus:outline-none"
            />
          ) : (
            <div className="markdown-body markdown-body-page h-full overflow-y-auto px-3 py-2 text-sm text-pageText">
              {body.trim() ? (
                <RichContent bibleModule={bibleModule} onVerseClick={onNavigate}>{body}</RichContent>
              ) : (
                <p className="italic text-muted/60">Nothing to preview yet.</p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center border-t border-rule px-3 py-2">
          {error ? (
            <p className="text-xs text-red-400">{error}</p>
          ) : (
            <p className="text-micro text-muted/60">Appears in Commentary → My Studies</p>
          )}
          <div className="ml-auto flex gap-2">
            <button onClick={onClose} className="text-xs text-muted hover:text-parchment">
              {tab === 'read' ? 'Close' : 'cancel'}
            </button>
            {tab !== 'read' && <button
              onClick={save}
              disabled={loading || loadFailed || saving || !body.trim()}
              className="rounded bg-brass/90 px-3 py-1 text-xs font-medium text-ink hover:bg-brass disabled:opacity-50"
            >
              {saving ? 'saving…' : entryId ? 'update' : 'save'}
            </button>}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
