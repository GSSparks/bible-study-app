import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import MDEditor from '@uiw/react-md-editor';
import { scriptureEditorPreview } from '../utils/rehypeVerseRefs.js';
import { ChevronDown, Plus, Save, Trash2, Download } from 'lucide-react';
import PassageNotesList from './PassageNotesList.jsx';
import { api, subscribeToNoteChanges, getNoteVersion } from '../api/client.js';
import '@uiw/react-md-editor/markdown-editor.css';
import '@uiw/react-markdown-preview/markdown.css';

const DEBOUNCE_MS = 2000;

export default function CellNotePane({ visible = true, isLoggedIn = false, focusedReference = null, bibleModule, onNavigate }) {
  const version = useSyncExternalStore(subscribeToNoteChanges, getNoteVersion);
  const [generalNotes, setGeneralNotes] = useState([]);
  const [loading, setLoading] = useState(false);

  const [mode, setMode] = useState('passage'); // 'notes' | 'passage'
  const [selectedId, setSelectedId] = useState(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const [selectorOpen, setSelectorOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selectorRef = useRef(null);

  const selectedIdRef = useRef(null);
  const titleRef = useRef('');
  const bodyRef = useRef('');
  const dirtyRef = useRef(false);
  const debounceTimer = useRef(null);

  // ── Data loading ───────────────────────────────────────────────────────────

  useEffect(() => {
    if (!visible || mode !== 'notes' || !isLoggedIn) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    api.listNotes({ freestanding: true, signal }).then(all => {
      if (signal.aborted) return;
      setGeneralNotes(
        all
          .filter((n) => !n.reference && !(n.tags || []).includes('personal-commentary') && !n.fromAssistant)
          .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      );
    }).catch(e => { if (!signal.aborted) setError(e.message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [isLoggedIn, visible, mode, version]);

  // ── Note selection helpers ─────────────────────────────────────────────────

  function applyNote(note) {
    setSelectedId(note.id);
    selectedIdRef.current = note.id;
    setTitle(note.title || '');
    setBody(note.body || '');
    titleRef.current = note.title || '';
    bodyRef.current = note.body || '';
    setDirty(false);
    dirtyRef.current = false;
  }

  function clearNote() {
    setSelectedId(null);
    selectedIdRef.current = null;
    setTitle('');
    setBody('');
    titleRef.current = '';
    bodyRef.current = '';
    setDirty(false);
    dirtyRef.current = false;
  }

  function flushIfDirty() {
    if (dirtyRef.current && selectedIdRef.current) {
      clearTimeout(debounceTimer.current);
      api.updateNote(selectedIdRef.current, { title: titleRef.current || null, body: bodyRef.current }).catch(() => {});
      dirtyRef.current = false;
    }
  }

  function selectNote(id) {
    if (id === selectedId) return;
    flushIfDirty();
    const note = generalNotes.find((n) => n.id === id);
    if (note) applyNote(note);
  }

  // ── Mode switching ─────────────────────────────────────────────────────────

  // ── Unmount flush ──────────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      clearTimeout(debounceTimer.current);
      if (dirtyRef.current && selectedIdRef.current) {
        api.updateNote(selectedIdRef.current, { title: titleRef.current || null, body: bodyRef.current }).catch(() => {});
      }
    };
  }, []);

  // ── Click-outside to close selector ───────────────────────────────────────

  useEffect(() => {
    if (!selectorOpen) return;
    function handleClick(e) {
      if (selectorRef.current && !selectorRef.current.contains(e.target)) {
        setSelectorOpen(false);
        setSearch('');
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [selectorOpen]);

  // ── Save logic ─────────────────────────────────────────────────────────────

  const doSave = useCallback(async (noteId, saveTitle, saveBody) => {
    if (!noteId || saveBody === undefined) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateNote(noteId, { title: saveTitle || null, body: saveBody });
      dirtyRef.current = false;
      setDirty(false);
      setGeneralNotes((prev) => prev.some((n) => n.id === noteId) ? prev.map((n) => n.id === noteId ? { ...n, ...updated } : n) : prev);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }, []);

  const scheduleSave = useCallback((noteId, newTitle, newBody) => {
    if (!noteId) return;
    dirtyRef.current = true;
    setDirty(true);
    clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => doSave(noteId, newTitle, newBody), DEBOUNCE_MS);
  }, [doSave]);

  function handleTitleChange(e) {
    const v = e.target.value;
    setTitle(v);
    titleRef.current = v;
    if (selectedId) scheduleSave(selectedId, v, body);
  }

  function handleBodyChange(v) {
    const val = v || '';
    setBody(val);
    bodyRef.current = val;
    if (selectedId) scheduleSave(selectedId, title, val);
  }

  async function handleManualSave() {
    if (!selectedId) return;
    clearTimeout(debounceTimer.current);
    await doSave(selectedId, title, body);
  }

  // ── Create / Delete ────────────────────────────────────────────────────────

  async function createNote() {
    if (!isLoggedIn) return;
    try {
      const created = await api.createNote({ title: null, body: ' ' });
      setGeneralNotes((prev) => [created, ...prev]);
      applyNote(created);
      setSelectorOpen(false);
    } catch (e) {
      setError(e.message);
    }
  }

  async function deleteNote(id) {
    if (id === selectedId) clearNote();
    setGeneralNotes((prev) => prev.filter((n) => n.id !== id));
    try {
      await api.deleteNote(id);
    } catch (e) {
      setError(e.message);
    }
  }

  async function handleExport() {
    if (!selectedId) return;
    const filename = `${(title || 'untitled').replace(/[^a-z0-9\-_ ]/gi, '').trim() || 'note'}.md`;
    const blob = new Blob([body], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── Filtered list for selector ─────────────────────────────────────────────

  const filteredNotes = useMemo(() => {
    const q = search.toLowerCase();
    if (!q) return generalNotes;
    return generalNotes.filter((n) => {
      const ref = (n.reference || '').toLowerCase();
      const t = (n.title || '').toLowerCase();
      const b = (n.body || '').toLowerCase();
      return ref.includes(q) || t.includes(q) || b.includes(q);
    });
  }, [generalNotes, search]);

  const selectedNote = generalNotes.find((n) => n.id === selectedId);
  const selectorLabel = selectedNote ? selectedNote.title || 'Untitled' : 'Select note…';

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-full flex-col overflow-hidden">

      {/* Top bar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-rule bg-ink px-3 py-2">

        {/* Mode toggle */}
        <div className="flex shrink-0 overflow-hidden rounded border border-rule text-xs">
          <button
            onClick={() => setMode('notes')}
            className={`px-2.5 py-1 transition-colors ${mode === 'notes' ? 'bg-brass/20 text-brass' : 'text-muted hover:text-parchment'}`}
          >
            Notes
          </button>
          <button
            onClick={() => setMode('passage')}
            className={`border-l border-rule px-2.5 py-1 transition-colors ${mode === 'passage' ? 'bg-brass/20 text-brass' : 'text-muted hover:text-parchment'}`}
          >
            Passage
          </button>
        </div>

        {mode === 'notes' && <>
        {/* Searchable note selector */}
        <div className="relative min-w-0 flex-1" ref={selectorRef}>
          <button
            onClick={() => { setSelectorOpen((o) => !o); setSearch(''); }}
            className="flex w-full items-center gap-1 text-left"
          >
            <span className="min-w-0 flex-1 truncate text-sm text-parchment/80 hover:text-parchment">
              {selectorLabel}
            </span>
            <ChevronDown size={12} className="shrink-0 text-muted" />
          </button>

          {selectorOpen && (
            <div className="absolute left-0 top-full z-50 mt-1 w-72 overflow-hidden rounded border border-rule bg-ink shadow-xl">
              <div className="border-b border-rule/40 px-3 py-2">
                <input
                  autoFocus
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search…"
                  className="w-full bg-transparent text-xs text-parchment placeholder:text-muted focus:outline-none"
                />
              </div>
              <div className="max-h-64 overflow-y-auto">
                {loading && <p className="px-3 py-3 text-xs text-muted">Loading…</p>}
                {!loading && filteredNotes.length === 0 && (
                  <p className="px-3 py-3 text-xs text-muted">No notes found.</p>
                )}
                {filteredNotes.map((n) => (
                  <div
                    key={n.id}
                    className={`group flex cursor-pointer items-center gap-2 border-b border-rule/20 px-3 py-2 transition-colors ${
                      selectedId === n.id ? 'bg-verdigris/15' : 'hover:bg-panel'
                    }`}
                    onClick={() => { selectNote(n.id); setSelectorOpen(false); setSearch(''); }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-xs font-medium ${selectedId === n.id ? 'text-brass' : 'text-parchment/90'}`}>
                        {n.title || 'Untitled'}
                      </p>
                      <p className="truncate text-micro text-muted">{n.body?.slice(0, 60) || 'Empty'}</p>
                    </div>
                    <button
                      onClick={(e) => { e.stopPropagation(); deleteNote(n.id); }}
                      className="shrink-0 rounded p-0.5 text-muted opacity-0 transition-opacity hover:text-red-400 group-hover:opacity-100"
                      title="Delete"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <button
          onClick={handleExport}
          disabled={!selectedId || !body}
          title="Export as .md"
          className="flex h-7 w-7 items-center justify-center rounded text-muted hover:text-brass disabled:opacity-40"
        >
          <Download size={14} />
        </button>
        <button
          onClick={handleManualSave}
          disabled={!selectedId || !dirty || saving}
          title="Save now"
          className={`flex h-7 items-center gap-1 rounded px-2 text-xs transition-colors ${
            saving ? 'text-brass' : dirty ? 'text-brass hover:bg-verdigris/20' : 'text-muted/40'
          }`}
        >
          <Save size={13} className={saving ? 'animate-pulse' : ''} />
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button
          onClick={createNote}
          title="New note"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:text-brass"
        >
          <Plus size={14} />
        </button>
        </>}
      </div>

      <div className={mode === 'passage' ? 'min-h-0 flex-1' : 'hidden'}>
        <PassageNotesList reference={focusedReference} isLoggedIn={isLoggedIn}
          bibleModule={bibleModule} onNavigate={onNavigate} />
      </div>

      {/* Title row for selected note */}
      {mode === 'notes' && selectedId && (
        <div className="shrink-0 border-b border-rule bg-ink px-3 py-1.5">
          <input
            value={title}
            onChange={handleTitleChange}
            placeholder="Untitled note…"
            className="w-full bg-transparent text-sm font-medium text-parchment placeholder:text-muted focus:outline-none"
          />
        </div>
      )}

      {/* Body */}
      <div className={mode === 'notes' ? 'relative min-h-0 flex-1 overflow-hidden bg-page text-pageText' : 'hidden'}>
        <div className="h-full min-h-0" data-color-mode="light">
          {error && <p className="absolute left-4 top-2 z-10 text-sm text-red-600">{error}</p>}

          {!selectedId && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-pageMuted">
              <p className="text-sm">No note selected.</p>
              <button
                onClick={createNote}
                className="rounded border border-rule bg-ink px-3 py-1.5 text-xs text-parchment hover:bg-panel"
              >
                Create a note
              </button>
            </div>
          )}

          {selectedId && (
            <MDEditor value={body} onChange={handleBodyChange} height="100%" preview="edit" previewOptions={scriptureEditorPreview} />
          )}
        </div>
      </div>
    </div>
  );
}
