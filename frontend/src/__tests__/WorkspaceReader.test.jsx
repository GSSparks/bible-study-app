import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import WorkspaceLayout from '../components/WorkspaceLayout.jsx';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads linked notes and commentary only when visible and follows the latest verse', async () => {
  let resize;
  const media = {
    matches: false, addEventListener: (_, fn) => { resize = fn; }, removeEventListener() {},
  };
  vi.stubGlobal('matchMedia', () => media);
  vi.spyOn(api, 'listNotes').mockResolvedValue([]);
  vi.spyOn(api, 'listInstalledModules').mockResolvedValue([{ name: 'TSK' }]);
  vi.spyOn(api, 'listCodexEntries').mockResolvedValue([]);
  vi.spyOn(api, 'getMapsForReference').mockResolvedValue([]);
  vi.spyOn(api, 'listHighlights').mockResolvedValue([]);
  const notes = vi.spyOn(api, 'getScriptureNotes').mockImplementation(async (_, options) => options?.details ? [] : {});
  const passage = vi.spyOn(api, 'getCommentary').mockResolvedValue({ verses: [] });
  vi.spyOn(api, 'getPassage').mockImplementation(async (module, ref) => ({
    verses: module === 'BSB' ? [{ bibleBookShortTitle: 'Luke', chapter: ref.split(' ')[1], verseNr: 1, content: ref }] : [],
  }));
  const columns = ['bible', 'commentary', 'notes', 'crossrefs'].map((type, i) => ({
    id: 'col' + i, flex: 1, rows: [{
      id: type, type, flex: 1, activeTabId: type,
      tabs: type === 'notes' ? [] : [{ id: type, module: i ? 'TEST' : 'BSB', title: type, parallels: [] }],
    }],
  }));
  const workspace = focusedReference => <WorkspaceLayout columns={columns}
    shared={{ focusedReference, defaultBibleModule: 'BSB', auth: { user: { id: 'test' } } }} />;
  const { rerender } = render(workspace('Luke 19:1'));
  await act(async () => {});
  const linked = () => [
    ...passage.mock.calls.filter(([module]) => module !== 'BSB').map(([, ref]) => ref),
    ...notes.mock.calls.filter(([, opts]) => opts?.details).map(([ref]) => ref),
  ];
  for (const verse of [2, 3, 4]) {
    rerender(workspace('Luke 19:' + verse));
    await act(async () => {});
  }
  expect(notes).toHaveBeenCalledWith('Luke 19', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(linked()).toEqual([]);
  fireEvent.click(screen.getByTitle('Commentary'));
  await act(async () => {});
  expect(linked()).toEqual(['Luke 19:4']);
  fireEvent.click(screen.getByTitle('Notes'));
  await act(async () => {});
  expect(linked()).toEqual(['Luke 19:4', 'Luke 19:4']);
  fireEvent.click(screen.getByTitle('Cross-refs'));
  await act(async () => {});
  expect(passage).toHaveBeenCalledWith('TSK', 'Luke 19:4', expect.any(AbortSignal));
  media.matches = true;
  act(() => resize());
  rerender(workspace('Luke 19:5'));
  await act(async () => {});
  expect(linked().filter(ref => ref === 'Luke 19:5')).toHaveLength(3);
});
