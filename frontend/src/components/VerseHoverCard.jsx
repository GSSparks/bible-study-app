import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client.js';
import { versePreviewText } from '../utils/versePreviewText.mjs';
import { scriptureReaderReference } from '../utils/scriptureReference.js';

export default function VerseHoverCard({ refStr, label = refStr, rect, bibleModule, onNavigate, onClose, onMouseEnter, onMouseLeave }) {
  const [verses, setVerses] = useState(null);

  useEffect(() => {
    let current = true;
    setVerses(null);
    api.getPassage(bibleModule, refStr)
      .then((res) => { if (current) setVerses(res.verses || []); })
      .catch(() => { if (current) setVerses([]); });
    return () => { current = false; };
  }, [refStr, bibleModule]);

  const spaceBelow = window.innerHeight - rect.bottom;
  const above = spaceBelow < 180;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - 296));

  const style = {
    position: 'fixed',
    left,
    zIndex: 9999,
    maxWidth: 'calc(100vw - 16px)',
    ...(onClose
      ? { top: Math.max(8, Math.min(rect.bottom + 8, window.innerHeight * 0.42)) }
      : above
      ? { top: Math.max(8, rect.top - 8), transform: 'translateY(-100%)' }
      : { top: rect.bottom + 8 }),
  };

  return createPortal(
    <div
      className="w-72 rounded-lg border border-rule bg-panel p-3 shadow-2xl"
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <p className="font-mono text-xs text-brass">{label}</p>
        {onClose && <button type="button" onClick={onClose} aria-label="Close Scripture preview" className="text-xs text-muted">✕</button>}
      </div>
      {verses === null ? (
        <p className="text-xs text-muted">Loading…</p>
      ) : verses.length === 0 ? (
        <p className="text-xs text-muted">Verse not found.</p>
      ) : (
        <>
          <p className="max-h-[32vh] overflow-y-auto break-words text-sm leading-relaxed text-parchment/90">
            {(onClose ? verses : verses.slice(0, 2)).map((v) => versePreviewText(v.content)).join(' ')}
            {!onClose && verses.length > 2 && <span className="text-muted"> …</span>}
          </p>
          {verses.length > 2 && (
            <p className="mt-1 text-xs text-muted">{verses.length} verses</p>
          )}
        </>
      )}
      {onNavigate && (
        <div className="mt-2.5 border-t border-rule/50 pt-2">
          <button
            onClick={() => onNavigate(scriptureReaderReference(refStr))}
            className="text-xs text-muted hover:text-brass"
          >
            Open in Cell →
          </button>
        </div>
      )}
    </div>,
    document.body
  );
}
