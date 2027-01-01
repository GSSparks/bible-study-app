import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CellView from '../components/CellView.jsx';
import { api } from '../api/client.js';

const reader = vi.hoisted(() => vi.fn());
vi.mock('../components/ReaderPane.jsx', () => ({
  default: props => {
    if (props.reference) reader(props);
    return null;
  },
}));
vi.mock('../components/VerseDrawer.jsx', () => ({ default: () => null }));
vi.mock('../components/CellNotePane.jsx', () => ({
  default: ({ visible, onNavigate }) => visible && <button onClick={() => onNavigate('Ps 119:105')}>Open note passage</button>,
}));
vi.mock('../components/CommentaryPane.jsx', () => ({ default: () => null }));
vi.mock('../components/ModulePicker.jsx', () => ({
  default: ({ title, onSelect }) => <button title={title} onClick={() => onSelect(title.startsWith('Show') ? 'NASB1995' : 'KJV', 'Test')} />,
}));

const key = 'workspace-layout-v2:user:a';
const stored = () => JSON.parse(localStorage.getItem(key));
const current = () => reader.mock.calls.at(-1)?.[0];
const view = (id = 'a', props) => <CellView auth={{ user: id && { id } }} {...props} />;
const hide = () => fireEvent(window, new Event('pagehide'));
const scroll = ref => act(() => current().onScrollNavigate(ref));
const jump = ref => act(() => current().onNavigate(ref));
async function open(element = view()) {
  reader.mockClear();
  // Flush the module lookup and keyboard effect before sending reader input.
  let result;
  await act(async () => {
    result = render(element);
  });
  expect(reader).toHaveBeenCalled();
  return result;
}

beforeEach(() => {
  localStorage.clear();
  reader.mockClear();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(api, 'listInstalledModules').mockResolvedValue([{ name: 'NASB1995' }, { name: 'KJV' }]);
  vi.spyOn(api, 'getMapsForReference').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['Luke 24:15', 'Gen 1:1', 'Rev 22:21', 'Ps 119:176'])('restores %s on the first render without history replay', async ref => {
  const page = await open();
  jump(ref);
  hide();
  expect(stored().history.entries).toEqual(['John 3:16', ref]);
  page.unmount();
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  await open();
  expect(reader.mock.calls[0][0]).toMatchObject({ module: 'NASB1995', reference: ref });
  hide();
  expect(writes).not.toHaveBeenCalled();
});

it('coalesces scroll focus, flushes across books and ignores hidden panes and background keys', async () => {
  const page = await open();
  const writes = vi.spyOn(Storage.prototype, 'setItem');
  for (const ref of ['Luke 23:1', 'Luke 24:53', 'John 1:1']) scroll(ref);
  expect(writes).not.toHaveBeenCalled();
  await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
  expect(stored().focus).toBe('John 1:1');
  scroll('Rom 8:28');
  page.rerender(view('a', { visible: false }));
  expect(current().onScrollNavigate).toBeNull();
  fireEvent.keyDown(document, { key: 'ArrowRight' });
  hide();
  expect(stored().history.entries).toEqual(['John 3:16']);
  page.unmount();
  await open();
  expect(current().reference).toBe('Rom 8:28');
  fireEvent.keyDown(document, { key: 'ArrowRight' });
  await waitFor(() => expect(current().reference).toBe('Rom 9:1'));
});

it('waits for identity, ignores unowned reading data and isolates logout, guest and two accounts', async () => {
  localStorage.setItem('cell-reference', 'Acts 1:1');
  localStorage.setItem('cell-nav-history', JSON.stringify({ entries: ['Acts 1:1'], index: 0 }));
  localStorage.setItem('workspace-layout-v1', JSON.stringify([{ flex: 1, rows: [
    { type: 'bible', flex: 1, tabs: [{ module: 'KJV', reference: 'Acts 1:1' }] },
  ] }]));
  const page = render(view('a', { auth: { loading: true } }));
  expect(api.listInstalledModules).not.toHaveBeenCalled();
  for (const [id, ref, next] of [
    [null, 'John 3:16', 'Matt 5:6'], ['a', 'John 3:16', 'Luke 24:15'],
    [null, 'Matt 5:6'], ['b', 'John 3:16', 'Rom 8:28'], ['a', 'Luke 24:15'], ['b', 'Rom 8:28'],
  ]) {
    reader.mockClear();
    page.rerender(view(id));
    await waitFor(() => expect(current()?.reference).toBe(ref));
    if (next) jump(next);
  }
});

it.each([['link', 'KJV'], ['reading plan', null]])('honors a pending %s before loading saved tabs', async (_, module) => {
  const page = await open();
  jump('Luke 24:15');
  page.unmount();
  const pendingBibleOpen = { reference: 'Rom 8:28', module, nonce: 1 };
  const next = await open(view('a', { pendingBibleOpen }));
  expect(reader.mock.calls[0][0].reference).toBe('Rom 8:28');
  expect(current().module).toBe(module || 'NASB1995');
  next.unmount();
  await open();
  expect(current().reference).toBe('Rom 8:28');
  const row = stored().columns[0].rows[0];
  expect(row.activeTabIndex).toBe(1);
  expect(row.tabs.map(t => t.reference)).toEqual(['Luke 24:15', 'Rom 8:28']);
});

it('restores independent tabs and parallel modules, falling back if a module was removed', async () => {
  const page = await open();
  jump('Luke 24:15');
  fireEvent.click(screen.getAllByTitle('Open a new tab at a different position').at(-1));
  scroll('Rom 8:28');
  fireEvent.click(screen.getAllByTitle('Show a parallel translation alongside this one').at(-1));
  page.unmount();
  const next = await open();
  expect(reader.mock.calls.slice(-2).map(([r]) => [r.module, r.reference])).toEqual([
    ['KJV', 'Rom 8:28'], ['NASB1995', 'Rom 8:28'],
  ]);
  fireEvent.click(screen.getAllByTitle('NASB1995').at(-1));
  expect(current().reference).toBe('Luke 24:15');
  next.unmount();
  api.listInstalledModules.mockResolvedValue([{ name: 'KJV' }]);
  await open();
  expect(current()).toMatchObject({ module: 'KJV', reference: 'Luke 24:15' });
});

it.each(['{', JSON.stringify({ focus: 'Bad 5', columns: [{ rows: [
  { type: 'bible', tabs: [{ module: 'KJV', title: 'KJV', reference: 'Luke 25:0' }] },
] }] })])('rejects malformed data %s', async raw => {
  localStorage.setItem(key, raw);
  await open();
  expect(current().reference).toBe('John 3:16');
});

it('keeps reading when storage is denied or full', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  await open();
  jump('Luke 24:15');
  hide();
  expect(current().reference).toBe('Luke 24:15');
});

it('ignores previews and saves deliberate navigation from Notes', async () => {
  const page = await open();
  jump('Luke 24:15');
  act(() => current().onVerseRefClick('John 1:1'));
  hide();
  expect(stored().focus).toBe('Luke 24:15');
  fireEvent.click(screen.getAllByTitle('Notes')[0]);
  fireEvent.click(screen.getByText('Open note passage'));
  page.unmount();
  await open();
  expect(current().reference).toBe('Ps 119:105');
});

it('flushes a pending position on visibility loss without adding scroll history', async () => {
  await open();
  scroll('Luke 24:53');
  scroll('John 1:1');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(stored().focus).toBe('John 1:1');
  expect(stored().history.entries).toEqual(['John 3:16']);
});

it('resumes only the primary active Bible tab, leaving local history and other panes intact', async () => {
  const makeTab = (module, reference) => ({ module, title: module, reference, parallels: [] });
  const row = tabs => ({ type: 'bible', tabs, activeTabIndex: tabs.length - 1, flex: 1 });
  const history = { entries: ['Luke 24:15'], index: 0 };
  localStorage.setItem(key, JSON.stringify({ history, columns: [
    { flex: 2, rows: [row([makeTab('NASB1995', 'Gen 1:1'), makeTab('KJV', 'Luke 24:15')])] },
    { flex: 1, rows: [row([makeTab('NASB1995', 'Ps 119:105')])] },
  ] }));
  const user = { id: 'a', syncReadingPosition: true, readingRevision: 5, readingReference: 'John 1:1' };
  const save = vi.spyOn(api, 'saveReadingPosition').mockResolvedValue({ readingRevision: 6 });
  await open(<CellView auth={{ user }} />);
  const [first, other] = reader.mock.calls.slice(-2).map(([props]) => props);
  expect(first).toMatchObject({ reference: 'John 1:1', module: 'KJV' });
  expect(first.readingSync.current).toBeTruthy();
  expect(other).toMatchObject({ reference: 'Ps 119:105', readingSync: null });
  act(() => other.onNavigate('Rom 8:28'));
  hide();
  expect(save).not.toHaveBeenCalled();
  expect(stored().columns[0].rows[0].tabs.map(t => t.reference)).toEqual(['Gen 1:1', 'John 1:1']);
  expect(stored().history.entries).toEqual([...history.entries, 'Rom 8:28']);
});

it('gives a pending plan passage priority over the account resume verse', async () => {
  const user = { id: 'a', syncReadingPosition: true, readingRevision: 5, readingReference: 'John 1:1' };
  const save = vi.spyOn(api, 'saveReadingPosition').mockResolvedValue({ readingRevision: 6 });
  await open(<CellView auth={{ user }} pendingBibleOpen={{ reference: 'Rom 8:28', nonce: 1 }} />);
  expect(current().reference).toBe('Rom 8:28');
  hide();
  expect(save).toHaveBeenCalledWith('a', 'Rom 8:28', 5);
});

it('keeps unsent local progress when a cold profile has no newer revision', async () => {
  const user = { id: 'a', syncReadingPosition: true, readingRevision: 5, readingReference: 'John 1:1' };
  const page = await open(<CellView auth={{ user }} />);
  scroll('John 1:12');
  hide();
  page.unmount();
  const again = await open(<CellView auth={{ user }} />);
  expect(current().reference).toBe('John 1:12');
  again.unmount();
  await open(<CellView auth={{ user: { ...user, readingRevision: 6, readingReference: 'Rom 8:28' } }} />);
  expect(current().reference).toBe('Rom 8:28');
});
