import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import ReaderPane from '../components/ReaderPane.jsx';
import { resolveScriptureSelection } from '../utils/scriptureSelection.js';

const verse = (chapter, verseNr, content) => ({ bibleBookShortTitle: 'John', chapter, verseNr, content });
const phrase = 'For God so loved the world that He gave';
const keys = ['G1063', 'G2316', 'G3779', 'G25', 'G3588', 'G2889', 'G5620', 'G846', 'G1325'];
const taggedPhrase = phrase.split(' ').map((word, index) =>
  `<span class="strongs" data-strong="${keys[index]}">${word}</span>`).join(' ');
const toolbar = () => within(screen.getByRole('group', { name: 'Scripture selection actions' }));
const verseElement = (key, root = document) => root.querySelector(`[data-versekey="John-${key}"]`);
const verseText = (key, root) => verseElement(key, root).querySelector('[data-scripture-text]');

function selectText(start, startOffset, end = start, endOffset = end.length) {
  act(() => window.getSelection().setBaseAndExtent(start, startOffset, end, endOffset));
  fireEvent(document, new Event('selectionchange'));
}

async function studyButton() {
  return screen.findByRole('button', { name: /Study in Codex/ });
}

describe('Scripture selection toolbar', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => ({
      verses: ref === 'John 4'
        ? [verse(4, 1, 'Now when the Lord knew'), verse(4, 2, 'Jesus Himself was not baptizing')]
        : ref === 'John 3'
          ? [verse(3, 16, taggedPhrase), verse(3, 17, '  The next verse'), verse(3, 36, 'He who believes has eternal life')]
          : [],
    }));
    vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
    vi.spyOn(api, 'getScriptureNotes').mockResolvedValue({});
    vi.spyOn(api, 'getCommentaryEntry').mockResolvedValue(null);
    vi.spyOn(api, 'getCommentaryMatches').mockResolvedValue([]);
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
    });
  });

  afterEach(() => {
    window.getSelection().removeAllRanges();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([1, 2, 3, 4, 5, 6, 9])('passes all %i selected words to Codex', async (wordCount) => {
    const study = vi.fn();
    render(<ReaderPane module="KJV" reference="John 3" onStudyInCodex={study} />);
    await screen.findByText('For');
    const words = verseText('3-16').querySelectorAll('[data-strong]');
    selectText(words[0].firstChild, 0, words[wordCount - 1].firstChild);
    fireEvent.click(await studyButton());
    expect(study).toHaveBeenCalledWith(phrase.split(' ').slice(0, wordCount).join(' '), 'english', keys.slice(0, wordCount));
  });

  it.each([false, true])('preserves the whole Strong’s sequence with interlinear=%s', async (interlinearMode) => {
    const study = vi.fn();
    render(<ReaderPane module="KJV" reference="John 3" onStudyInCodex={study} interlinearMode={interlinearMode} />);
    await screen.findByText('For');
    const words = verseElement('3-16').querySelectorAll('[data-strong]');
    selectText(words[0].firstChild, 0, words[keys.length - 1].firstChild);
    fireEvent.click(await screen.findByRole('button', { name: 'Original' }));
    fireEvent.click(await studyButton());
    expect(study).toHaveBeenCalledWith(phrase, 'original', keys);
  });

  it('updates Codex availability as selection boundaries move across verses', async () => {
    const study = vi.fn();
    render(<ReaderPane module="KJV" reference="John 3" onStudyInCodex={study} isLoggedIn />);
    await screen.findByText('For');
    const start = verseText('3-16').querySelector('[data-strong]').firstChild;
    const end = verseText('3-17').firstChild;
    selectText(start, 0, end, 2);
    const button = await studyButton();
    expect(button).toHaveAttribute('aria-disabled', 'false');
    selectText(end, end.length, start, 0);
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    expect(button).not.toHaveAttribute('title');
    expect(toolbar().queryByText(/require a selection within a single verse/i)).toBeNull();
    expect(toolbar().getByRole('button', { name: 'English' })).toBeDisabled();
    expect(toolbar().getByRole('button', { name: 'Original' })).toBeDisabled();
    expect(toolbar().getByRole('button', { name: 'Note' })).toBeEnabled();
    fireEvent.click(button);
    expect(study).not.toHaveBeenCalled();

    selectText(start, 0);
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'false'));
    fireEvent.click(button);
    expect(study).toHaveBeenCalledWith('For', 'english', ['G1063']);
  });

  it('ignores verse labels, footnotes, section headings and selections across cells', async () => {
    api.getPassage.mockResolvedValue({ verses: [
      { ...verse(3, 16, 'First <sup class="footnote-marker">†</sup><sup class="xref-marker">b</sup>words'), titles: ['Section heading'] },
      verse(3, 17, 'Second verse'),
    ] });
    const study = vi.fn();
    const view = render(<>
      <div data-testid="first"><ReaderPane module="KJV" reference="John 3" onStudyInCodex={study} /></div>
      <div data-testid="second"><ReaderPane module="BSB" reference="John 3" /></div>
    </>);
    await screen.findAllByText('First words');
    const first = view.getByTestId('first');
    const second = view.getByTestId('second');
    const container = first.querySelector('.verse-content');
    for (const node of container.querySelectorAll('h3, sup')) {
      selectText(node.firstChild, 0);
      expect(resolveScriptureSelection(container, window.getSelection())).toBeNull();
    }
    const firstBody = verseText('3-16', first);
    selectText(firstBody.firstChild, 0, verseText('3-17', second).firstChild);
    expect(resolveScriptureSelection(container, window.getSelection())).toBeNull();
    selectText(firstBody.firstChild, 0, firstBody.firstChild, 0);
    expect(resolveScriptureSelection(container, window.getSelection())).toBeNull();

    selectText(verseElement('3-16', first).querySelector('sup').firstChild, 0, firstBody.lastChild);
    fireEvent.click(await studyButton());
    expect(study).toHaveBeenCalledWith('First words', 'english', []);
  });

  it.each([
    ['3-16', '3-16', 'John 3:16'],
    ['3-16', '3-17', 'John 3:16-17'],
    ['3-36', '4-2', 'John 3:36-4:2'],
  ])('saves one note for %s through %s', async (first, last, reference) => {
    const notes = [];
    api.getScriptureNotes.mockImplementation(async (ref) => {
      const note = notes[0];
      if (!note) return {};
      const counts = {
        'John 3:16': { 'John 3': { 16: 1 } },
        'John 3:16-17': { 'John 3': { 16: 1, 17: 1 } },
        'John 3:36-4:2': { 'John 3': { 36: 1 }, 'John 4': { 1: 1, 2: 1 } },
      }[note.reference];
      const [chapter, verseNumber] = ref.split(':');
      return verseNumber ? (counts[chapter]?.[verseNumber] ? [note] : []) : counts[chapter] ?? {};
    });
    // Use the real client method so the shared note-change event is exercised.
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, options) => {
      if (options?.method === 'PUT') {
        const { reference: ref, title, bodyMd } = JSON.parse(options.body);
        notes.push({ id: 'saved-note', reference: ref, title, body: bodyMd });
      }
      return { ok: true, status: 200, json: async () => [] };
    });
    const readers = <>
      <div data-testid="source"><ReaderPane module="KJV" reference="John 3" focusMode isLoggedIn /></div>
      <ReaderPane module="BSB" reference="John 3" focusMode isLoggedIn secondary />
    </>;
    const view = render(readers);
    await screen.findAllByText('Jesus Himself was not baptizing');
    const root = view.getByTestId('source');
    const start = verseText(first, root).querySelector('[data-strong]')?.firstChild ?? verseText(first, root).firstChild;
    const end = verseText(last, root).querySelector('[data-strong]:last-child')?.firstChild ?? verseText(last, root).firstChild;
    selectText(start, 0, end);
    fireEvent.click(await screen.findByRole('button', { name: 'Note' }));
    const body = await screen.findByPlaceholderText(/Write your commentary/);
    fireEvent.change(body, { target: { value: '**A passage note**' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(notes).toEqual([{
      id: 'saved-note', reference, title: `Note on ${reference}`, body: '**A passage note**',
    }]));
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(1);
    const count = first === last ? 2 : reference.includes('-4:') ? 6 : 4;
    const indicators = await waitFor(() => {
      const buttons = screen.getAllByRole('button', { name: 'View 1 note' });
      expect(buttons).toHaveLength(count);
      return buttons;
    });
    for (const indicator of indicators) {
      fireEvent.click(indicator);
      expect(await screen.findByText('A passage note')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    }
    view.unmount();
    render(readers);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'View 1 note' })).toHaveLength(count));
  });

  it('applies, changes, and removes personal highlights across chapters and reloads', async () => {
    const stored = [
      { id: 'outside', reference: 'John 3:17', module: 'KJV', color: 'purple' },
      { id: 'green', reference: 'John 3:36', module: 'KJV', color: 'green' },
      { id: 'blue', reference: 'John 4:1', module: 'KJV', color: 'blue' },
      { id: 'parallel', reference: 'John 4:1', module: 'BSB', color: 'pink' },
    ];
    api.listHighlights.mockImplementation(async ({ prefix }) => stored.filter((entry) => entry.reference.startsWith(prefix)));
    vi.spyOn(api, 'createHighlight').mockImplementation(async (highlight) => {
      const entry = { ...highlight, id: 'new' };
      stored.push(entry);
      return entry;
    });
    const recolor = vi.spyOn(api, 'updateHighlightColor').mockImplementation(async (id, color) => {
      const entry = stored.find((item) => item.id === id);
      entry.color = color;
    });
    const remove = vi.spyOn(api, 'deleteHighlight').mockImplementation(async (id) => {
      stored.splice(stored.findIndex((entry) => entry.id === id), 1);
    });
    const reader = <ReaderPane module="KJV" reference="John 3" focusMode isLoggedIn />;
    const view = render(reader);
    await screen.findByText('Jesus Himself was not baptizing');
    selectText(verseText('3-36').firstChild, 3, verseText('4-2').firstChild, 5);
    await studyButton();
    expect(toolbar().getByRole('button', { name: 'Highlight green' })).toHaveAttribute('aria-pressed', 'false');
    expect(toolbar().getByRole('button', { name: 'Remove Highlight' })).toBeEnabled();
    fireEvent.click(toolbar().getByRole('button', { name: 'Highlight yellow' }));
    await waitFor(() => expect(toolbar().getByRole('button', { name: 'Highlight yellow' })).toHaveAttribute('aria-pressed', 'true'));
    expect(recolor).toHaveBeenCalledWith('green', 'yellow');
    expect(recolor).toHaveBeenCalledWith('blue', 'yellow');
    expect(api.createHighlight.mock.calls).toEqual([[{ reference: 'John 4:2', module: 'KJV', color: 'yellow' }]]);
    expect(verseElement('4-2')).toHaveClass('bg-amber-300/30');

    view.unmount();
    render(reader);
    await screen.findByText('Jesus Himself was not baptizing');
    expect(verseElement('3-36')).toHaveClass('bg-amber-300/30');
    expect(verseElement('4-1')).toHaveClass('bg-amber-300/30');
    selectText(verseText('3-36').firstChild, 0, verseText('4-2').firstChild);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Highlight' }));
    await waitFor(() => expect(toolbar().queryByRole('button', { name: 'Remove Highlight' })).toBeNull());
    expect(remove.mock.calls.flat().sort()).toEqual(['blue', 'green', 'new']);
    expect(stored.map((entry) => entry.id)).toEqual(['outside', 'parallel']);
    expect(verseElement('3-17')).toHaveClass('bg-violet-300/25');
  });

  it('keeps the actual highlight after a failed recolor and toggles it off from the toolbar', async () => {
    api.listHighlights.mockResolvedValue([{ id: 'personal', reference: 'John 3:17', module: 'KJV', color: 'green' }]);
    vi.spyOn(api, 'updateHighlightColor').mockRejectedValue(new Error('API error'));
    const remove = vi.spyOn(api, 'deleteHighlight').mockResolvedValue(null);
    render(<ReaderPane module="KJV" reference="John 3" isLoggedIn />);
    await screen.findByText('The next verse');
    selectText(verseText('3-17').firstChild, 2);
    await studyButton();
    await act(async () => fireEvent.click(toolbar().getByRole('button', { name: 'Highlight yellow' })));
    expect(verseElement('3-17')).toHaveClass('bg-emerald-300/25');
    expect(toolbar().getByRole('button', { name: 'Highlight green' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(toolbar().getByRole('button', { name: 'Highlight green' }));
    await waitFor(() => expect(verseElement('3-17')).not.toHaveClass('bg-emerald-300/25'));
    expect(remove.mock.calls).toEqual([['personal']]);
  });

  it('offers note, copy, share, and Ask AI in the right-click menu without highlighting', async () => {
    render(<ReaderPane module="KJV" reference="John 3" isLoggedIn onAskAboutPassage={vi.fn()} />);
    await screen.findByText('The next verse');
    const text = verseText('3-17');
    selectText(text.firstChild, 2);
    await studyButton();
    fireEvent.contextMenu(text);
    expect(screen.queryByRole('group', { name: 'Scripture selection actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: /highlight/i })).toBeNull();
    for (const name of ['Copy', 'Share', 'Ask AI']) {
      expect(screen.getByRole('button', { name })).toBeEnabled();
    }
    fireEvent.click(screen.getByTitle('Add note'));
    expect(await screen.findByPlaceholderText(/Write your commentary/)).toBeVisible();
  });

  it('keeps verse navigation and parallel scroll tracking available while the toolbar is open', async () => {
    const scrollNavigate = vi.fn();
    const secondaryNavigate = vi.fn();
    const navigate = vi.fn();
    const view = render(<>
      <div data-testid="primary">
        <ReaderPane module="KJV" reference="John 3" focusMode onNavigate={navigate} onScrollNavigate={scrollNavigate} />
      </div>
      <div data-testid="parallel">
        <ReaderPane module="BSB" reference="John 3" focusMode secondary onScrollNavigate={secondaryNavigate} />
      </div>
    </>);
    await screen.findAllByText('Jesus Himself was not baptizing');
    const primary = view.getByTestId('primary');
    const parallel = view.getByTestId('parallel');
    for (const pane of [primary, parallel]) {
      Object.defineProperty(pane.firstElementChild, 'clientHeight', { value: 100 });
      for (const [index, element] of [...pane.querySelectorAll('[data-versekey]')].entries()) {
        const rect = { top: index * 30, bottom: index * 30 + 20, height: 20 };
        vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
        vi.spyOn(element, 'getClientRects').mockReturnValue([rect]);
      }
    }

    const selected = verseText('3-16', primary).querySelector('[data-strong]').firstChild;
    selectText(selected, 0);
    await studyButton();
    await waitFor(() => {
      fireEvent.scroll(primary.firstElementChild);
      expect(scrollNavigate).toHaveBeenCalledWith('John 3:17');
    });
    fireEvent.scroll(parallel.firstElementChild);
    await waitFor(() => expect(verseElement('3-17', parallel)).toHaveClass('bg-brass/10'));
    expect(secondaryNavigate).not.toHaveBeenCalled();

    fireEvent.click(verseElement('3-36', primary).querySelector('[data-verse-number]'));
    expect(navigate).toHaveBeenCalledWith('John 3:36');
  });
});
