import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client.js';
import { decodeRobinsonMorph } from '../utils/robinsonMorphology.js';

/** `module` is the Bible translation that was actually open when the
 * word was clicked — needed for "word study across the whole Bible",
 * since occurrences have to be scanned in the same translation whose
 * Strong's tagging produced this popup in the first place (a different
 * translation's tagging of the same underlying Greek/Hebrew word could,
 * in principle, differ). */
export default function StrongsPopup({
  strongsKey,
  morph,
  wordText,
  module,
  x,
  y,
  onClose,
  onNavigateKey,
  onOpenInDictionary,
  onSearchTopical,
  onWordStudy,
}) {
  const keys = strongsKey.split(',').map((k) => k.trim()).filter(Boolean);
  const morphCodes = morph ? morph.split(/\s+/).map((m) => m.replace(/^[a-z]+:/i, '')) : [];
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  // Track which builtin lexicon snippets are expanded to their full first paragraph
  const [expandedLexicons, setExpandedLexicons] = useState(new Set());

  useEffect(() => {
    setLoading(true);
    setError(null);
    setExpandedLexicons(new Set());
    Promise.all(keys.map((k) => api.getStrongsEntry(k).then((entry) => ({ key: k, entry }))))
      .then(setEntries)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strongsKey]);

  const style = {
    left: Math.min(x, window.innerWidth - 340),
    top: Math.min(y, window.innerHeight - 260),
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-20" onClick={onClose} />
      <div className="fixed z-30 w-80 max-h-[70vh] overflow-y-auto rounded-lg border border-pageBorder bg-page p-4 shadow-2xl" style={style}>
        <div className="mb-2 flex items-center justify-between">
          <span className="font-mono text-xs uppercase tracking-wide text-verdigris">{keys.join(' + ')}</span>
          <button onClick={onClose} className="text-xs text-pageMuted hover:text-pageText">
            close
          </button>
        </div>

        {onSearchTopical && wordText && (
          <button
            onClick={() => onSearchTopical(wordText)}
            className="mb-1 block text-xs text-verdigris hover:text-brass"
          >
            Search Nave's Topical Bible for "{wordText}" →
          </button>
        )}

        {loading && <p className="text-sm text-pageMuted">Loading…</p>}
        {error && <p className="text-sm text-red-400">{error}</p>}

        {entries?.map(({ key, entry }, i) => {
          const morphCode = morphCodes[i];
          const morphGloss = morphCode ? decodeRobinsonMorph(morphCode) : null;
          const lexicons = entry.builtinLexicons ?? [];

          return (
            <div key={key} className={i > 0 ? 'mt-3 border-t border-pageBorder pt-3' : ''}>
              {entries.length > 1 && <p className="mb-1 font-mono text-xs text-pageMuted">{key}</p>}
              <div className="space-y-2 text-sm">
                {morphCode && (
                  <p className="font-mono text-xs text-pageMuted">
                    {morphCode}
                    {morphGloss && <span className="ml-2 font-sans italic text-pageMuted">({morphGloss})</span>}
                  </p>
                )}
                {(entry.transcription || entry.phoneticTranscription) && (
                  <p className="reading-text font-display text-base text-pageText">
                    {entry.transcription}
                    {entry.phoneticTranscription && (
                      <span className="ml-2 text-xs text-pageMuted">{entry.phoneticTranscription}</span>
                    )}
                  </p>
                )}
                {entry.definition && <p className="text-pageText">{entry.definition}</p>}
                {entry.references?.length > 0 && (
                  <div>
                    <p className="mb-1 text-xs uppercase tracking-wide text-pageMuted">See also</p>
                    <div className="flex flex-wrap gap-1">
                      {entry.references.map((ref) => (
                        <button
                          key={ref.key}
                          onClick={() => onNavigateKey(ref.key)}
                          className="rounded border border-pageBorder px-2 py-0.5 font-mono text-xs text-pageText hover:border-brass hover:text-brass"
                        >
                          {ref.key}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {lexicons.map((lex) => {
                  const snippetKey = `${key}:${lex.moduleCode}`;
                  const expanded = expandedLexicons.has(snippetKey);
                  const preview = lex.firstParagraph.length > 180 && !expanded
                    ? lex.firstParagraph.slice(0, 180) + '…'
                    : lex.firstParagraph;
                  return (
                    <div key={lex.moduleCode} className="mt-2 border-t border-pageBorder/50 pt-2">
                      <p className="mb-1 text-micro uppercase tracking-widest text-pageMuted">{lex.name}</p>
                      {lex.lemma && (
                        <p className="reading-text font-display text-sm text-pageText">
                          {lex.lemma}
                          {lex.transliteration && <span className="ml-1.5 text-xs text-pageMuted">({lex.transliteration})</span>}
                          {lex.grammar && <span className="ml-1.5 text-xs italic text-pageMuted">{lex.grammar}</span>}
                        </p>
                      )}
                      <p className="mt-1 text-xs leading-relaxed text-pageText/80">{preview}</p>
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
                        {lex.hasMore && !expanded && (
                          <button
                            onClick={() => setExpandedLexicons((s) => new Set([...s, snippetKey]))}
                            className="text-label text-pageMuted hover:text-pageText"
                          >
                            Show more ↓
                          </button>
                        )}
                        {onOpenInDictionary && (
                          <button
                            onClick={() => onOpenInDictionary(key, lex.moduleCode)}
                            className="text-label text-verdigris hover:text-brass"
                          >
                            Full entry in {lex.name.split("'")[0].trim()} →
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
                  {onOpenInDictionary && (
                    <button
                      onClick={() => onOpenInDictionary(key)}
                      className="text-xs text-verdigris hover:text-brass"
                    >
                      Open in dictionary →
                    </button>
                  )}
                  {onWordStudy && module && (
                    <button
                      onClick={() => onWordStudy(key, module)}
                      className="text-xs text-verdigris hover:text-brass"
                      title="Find every occurrence of this word across the whole Bible and have the assistant summarize usage patterns"
                    >
                      Word study across the whole Bible →
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>,
    document.body
  );
}
