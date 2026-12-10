import { useContext } from 'react';
import RichContent from './RichContent.jsx';
import { ScriptureNavigationContext } from './ScriptureNavigationContext.js';

export default function MarkdownContent({ children, className = '' }) {
  const navigation = useContext(ScriptureNavigationContext);
  return (
    <RichContent className={`markdown-body ${className}`.trim()} tagsOnly
      colorMode={className.includes('markdown-body-page') ? 'light' : 'dark'}
      onVerseClick={navigation?.onNavigate} onNavigate={navigation?.onOpenInCell} bibleModule={navigation?.bibleModule}>
      {children}
    </RichContent>
  );
}
