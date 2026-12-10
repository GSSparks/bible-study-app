import { useRef, useState } from 'react';
import MDEditor from '@uiw/react-md-editor';
import '@uiw/react-markdown-preview/markdown.css';
import { rehypeVerseRefs } from '../utils/rehypeVerseRefs.js';
import VerseHoverCard from './VerseHoverCard.jsx';

export default function RichContent({ children, className = '', colorMode = 'dark', onVerseClick, onNavigate, bibleModule, tagsOnly = false }) {
  const [hovered, setHovered] = useState(null);
  const closeTimer = useRef(null);

  if (!children?.trim()) return null;

  function scheduleClose() {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setHovered((current) => current?.pinned ? current : null), 150);
  }

  function cancelClose() {
    clearTimeout(closeTimer.current);
  }

  function handleClick(e) {
    const span = e.target.closest('.verse-ref');
    if (!span) return;
    if (bibleModule && span.hasAttribute('data-cross-chapter')) {
      cancelClose();
      openPreview(span, true);
    } else {
      onVerseClick?.(span.dataset.ref);
    }
  }

  function openPreview(span, pinned = false) {
    setHovered({ ref: span.dataset.ref, label: span.textContent, rect: span.getBoundingClientRect(), pinned });
  }

  function handleMouseOver(e) {
    if (hovered?.pinned) return;
    const span = e.target.closest('.verse-ref');
    if (span) {
      cancelClose();
      const ref = span.dataset.ref;
      if (hovered?.ref !== ref) {
        openPreview(span);
      }
    } else if (hovered) {
      scheduleClose();
    }
  }

  const wantRefs = Boolean(onVerseClick || bibleModule);

  return (
    <>
      <div
        data-color-mode={colorMode}
        className={className}
        onClick={wantRefs ? handleClick : undefined}
        onKeyDown={wantRefs ? (event) => {
          if (event.key === 'Enter' && event.target.matches('.verse-ref')) handleClick(event);
        } : undefined}
        onMouseOver={bibleModule ? handleMouseOver : undefined}
        onMouseLeave={bibleModule ? scheduleClose : undefined}
      >
        <MDEditor.Markdown
          source={children}
          rehypePlugins={[[rehypeVerseRefs, { tagsOnly: tagsOnly || !wantRefs, interactive: wantRefs }]]}
          components={{
            a: ({ href, children: linkChildren, ...props }) => {
              const isExternal = /^https?:\/\//.test(href || '');
              return (
                <a href={href} {...props} {...(isExternal ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                  {linkChildren}
                </a>
              );
            },
          }}
        />
      </div>
      {hovered && bibleModule && (
        <VerseHoverCard
          refStr={hovered.ref}
          label={hovered.label}
          rect={hovered.rect}
          bibleModule={bibleModule}
          onNavigate={(onNavigate ?? onVerseClick) && ((reference) => {
            setHovered(null);
            (onNavigate ?? onVerseClick)(reference);
          })}
          onClose={hovered.pinned ? () => setHovered(null) : undefined}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        />
      )}
    </>
  );
}
