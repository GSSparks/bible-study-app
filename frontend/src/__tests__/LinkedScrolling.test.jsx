import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import PersonalCommentaryPane from '../components/PersonalCommentaryPane.jsx';
import WorkspaceLayout from '../components/WorkspaceLayout.jsx';

vi.mock('../components/ReaderPane.jsx', () => ({
  default: ({ reference, onScrollNavigate }) => reference && (
    <button onClick={() => onScrollNavigate('John 1:' + (Number(reference.split(':')[1]) + 1))}>{reference}</button>
  ),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('preserves a personal commentary draft and its original reference across scrolling and refresh', async () => {
  vi.spyOn(api, 'listAllCommentaryEntries').mockResolvedValue([]);
  vi.spyOn(api, 'getCommentaryEntry').mockResolvedValue(null);
  vi.spyOn(api, 'getCommentaryMatches').mockResolvedValue([]);
  const save = vi.spyOn(api, 'saveCommentaryNote').mockResolvedValue({});
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) });
  const pane = ref => <PersonalCommentaryPane reference={ref} isLoggedIn />;
  const { rerender } = render(pane('John 11:33'));
  fireEvent.click(await screen.findByTitle('Write'));
  const editor = screen.getByPlaceholderText('Write your commentary… Markdown supported.');
  fireEvent.change(editor, { target: { value: 'Draft body' } });
  rerender(pane(null));
  rerender(pane('John 12:1'));
  await act(() => api.createNote({ body: 'Another note' }));
  expect(screen.getByDisplayValue('Draft body')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ reference: 'John 11:33', bodyMd: 'Draft body' }));
  expect(screen.getByText('John 12:1')).toBeVisible();
});

it('keeps focus current while deferring linked reads until the final scroll reference', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(api, 'getMapsForReference').mockResolvedValue([]);
  const notes = vi.spyOn(api, 'getScriptureNotes').mockResolvedValue([]);
  const commentary = vi.spyOn(api, 'getCommentary').mockResolvedValue({ verses: [] });
  const columns = ['bible', 'commentary', 'notes'].map(type => ({
    id: type, flex: 1, rows: [{
      id: type, type, flex: 1, activeTabId: type,
      tabs: type === 'notes' ? [] : [{ id: type, module: 'TEST', title: type, parallels: [] }],
    }],
  }));
  function Workspace() {
    const [focusedReference, setReference] = useState('John 1:1');
    return <WorkspaceLayout columns={columns} setBibleTabReference={vi.fn()}
      shared={{ focusedReference, syncFocusedReference: setReference, auth: { user: { id: 'reader' } } }} />;
  }
  render(<Workspace />);
  await act(async () => {});
  for (let n = 1; n <= 20; n++) {
    fireEvent.click(screen.getByRole('button', { name: 'John 1:' + n }));
    await act(async () => vi.advanceTimersByTimeAsync(50));
  }
  expect(screen.getByRole('button', { name: 'John 1:21' })).toBeVisible();
  expect(notes).toHaveBeenCalledTimes(1);
  expect(commentary).toHaveBeenCalledTimes(1);
  expect(notes.mock.calls[0][1].signal.aborted).toBe(true);
  expect(commentary.mock.calls[0][2].aborted).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(notes.mock.calls.map(([ref]) => ref)).toEqual(['John 1:1', 'John 1:21']);
  expect(commentary.mock.calls.map(([, ref]) => ref)).toEqual(['John 1:1', 'John 1:21']);
});
