import { useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const CODEX_HELP = 'Codex word and phrase studies require a selection within a single verse.';

export default function ScriptureSelectionToolbar({
  selection, showLanguage, studyType, onStudyTypeChange, onStudy, highlightControls, onNote, onClose,
}) {
  const toolbar = useRef(null);
  const helpId = useId();
  const singleVerse = selection.verseKeys.length === 1;

  useLayoutEffect(() => {
    const element = toolbar.current;
    const viewport = window.visualViewport;
    let frame = 0;

    function position() {
      const rect = selection.range.getBoundingClientRect?.();
      const edge = 8;
      const leftEdge = (viewport?.offsetLeft ?? 0) + edge;
      const topEdge = (viewport?.offsetTop ?? 0) + edge;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const bottomEdge = topEdge + height - 2 * edge;
      element.style.maxWidth = `${width - 2 * edge}px`;
      element.style.maxHeight = `${height - 2 * edge}px`;

      if (rect && (rect.bottom < topEdge || rect.top > bottomEdge ||
          rect.right < leftEdge || rect.left > leftEdge + width - 2 * edge)) {
        element.style.visibility = 'hidden';
        return;
      }

      const { offsetWidth, offsetHeight } = element;
      const above = (rect?.top ?? 0) - offsetHeight - edge;
      const below = (rect?.bottom ?? 0) + edge;
      const top = above >= topEdge ? above : below;
      const left = Math.min(rect?.left ?? leftEdge, leftEdge + width - 2 * edge - offsetWidth);
      element.style.left = `${Math.max(leftEdge, left)}px`;
      element.style.top = `${Math.max(topEdge, Math.min(top, bottomEdge - offsetHeight))}px`;
      element.style.visibility = '';
    }

    function schedulePosition() {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        position();
      });
    }

    position();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedulePosition);
    observer?.observe(element);
    window.addEventListener('scroll', schedulePosition, true);
    window.addEventListener('resize', schedulePosition);
    viewport?.addEventListener('scroll', schedulePosition);
    viewport?.addEventListener('resize', schedulePosition);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('scroll', schedulePosition, true);
      window.removeEventListener('resize', schedulePosition);
      viewport?.removeEventListener('scroll', schedulePosition);
      viewport?.removeEventListener('resize', schedulePosition);
    };
  }, [selection]);

  return createPortal(
    <div
      ref={toolbar}
      data-scripture-selection-toolbar
      role="group"
      aria-label="Scripture selection actions"
      className="fixed z-[70] flex w-max select-none flex-wrap items-center gap-1 overflow-y-auto rounded-md border border-rule bg-panel p-1.5 shadow-2xl"
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
    >
      <span className="max-w-[200px] truncate px-1 font-mono text-micro text-muted">
        “{selection.text}”
      </span>
      {highlightControls}
      {showLanguage && (
        <div className="flex rounded border border-rule text-micro">
          {[['english', 'English'], ['original', 'Original']].map(([language, label]) => (
            <button
              key={language}
              type="button"
              disabled={!singleVerse}
              aria-pressed={singleVerse && studyType === language}
              onClick={() => onStudyTypeChange(language)}
              className={`px-2 py-0.5 disabled:opacity-50 ${
                singleVerse && studyType === language ? 'bg-brass text-ink' : 'text-muted enabled:hover:text-parchment'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onStudy}
        aria-disabled={!singleVerse}
        aria-describedby={singleVerse ? undefined : helpId}
        className={`rounded px-2 py-1 text-xs font-medium ${
          singleVerse ? 'bg-brass text-ink hover:bg-brass/90' : 'cursor-not-allowed bg-rule text-muted'
        }`}
        title={singleVerse ? 'Open this term in Codex with usage analysis across Scripture' : CODEX_HELP}
      >
        Study in Codex →
      </button>
      {onNote && (
        <button type="button" onClick={onNote} className="rounded border border-rule px-2 py-1 text-xs text-muted hover:border-verdigris hover:text-parchment">
          Note
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss selection toolbar"
        onClick={onClose}
        className="rounded px-1.5 py-1 text-xs text-muted hover:text-parchment"
      >
        ✕
      </button>
      {!singleVerse && <p id={helpId} className="basis-full px-1 text-xs text-muted">{CODEX_HELP}</p>}
    </div>,
    document.body,
  );
}
