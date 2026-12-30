import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DictionaryPane from '../components/DictionaryPane.jsx';
import { api } from '../api/client.js';

vi.mock('../api/client.js', () => ({
  api: { searchDictionary: vi.fn(), getDictionaryEntry: vi.fn(), getLinkedPassage: vi.fn(), listBookmarks: vi.fn() },
}));

const result = { key: '00026', strong: 'G26', lemma: 'ἀγάπη', transliteration: 'agapē', preview: 'Love' };
beforeEach(() => {
  vi.resetAllMocks();
  api.searchDictionary.mockResolvedValue({ results: [result] });
  api.getDictionaryEntry.mockImplementation(async (code, key) => ({ html: '<p>Opened ' + key + '</p>' }));
});

it('uses the original key, remembers a number across modules and handles missing entries', async () => {
  const comparison = { current: null };
  const pane = module => <DictionaryPane module={module} comparison={comparison} />;
  const view = render(pane('one'));
  const input = screen.getByRole('combobox');
  fireEvent.focus(input);
  expect(await screen.findByRole('option')).toHaveTextContent('ἀγάπη');
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Opened 00026');
  api.searchDictionary.mockResolvedValue({ results: [{ key: 'G26', strong: 'G26' }] });
  view.rerender(pane('two'));
  await screen.findByText('Opened G26');
  api.searchDictionary.mockResolvedValue({ results: [] });
  view.rerender(pane('three'));
  await screen.findByText('No entry for G26 in this dictionary.');
  expect(api.getDictionaryEntry).not.toHaveBeenCalledWith('three', expect.anything());
});

it('discards delayed responses, supports arrows, Escape and touch clicks', async () => {
  let resolve;
  api.searchDictionary.mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockResolvedValue({ results: [result, { key: 'Second' }] });
  render(<DictionaryPane module="one" />);
  const input = screen.getByRole('combobox');
  fireEvent.focus(input);
  await waitFor(() => expect(resolve).toBeDefined());
  fireEvent.change(input, { target: { value: 'lov' } });
  await screen.findByText('Love');
  await act(async () => resolve({ results: [{ key: 'Stale' }] }));
  expect(screen.queryByText('Stale')).toBeNull();
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Opened Second');
  fireEvent.focus(input);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.focus(input);
  fireEvent.click(await screen.findByText('Love'));
  await screen.findByText('Opened 00026');
});

it('opens bookmarks and follows dictionary and verse links through sanitized content', async () => {
  api.listBookmarks.mockResolvedValue([{ id: 'a', reference: 'Saved' }]);
  api.getDictionaryEntry.mockResolvedValueOnce({
    html: '<script>bad()</script><span onclick="bad()" class="verse-ref" data-ref="John.1.1">Verse</span><span class="dict-entry-ref" data-key="Next">Link</span>',
  });
  const onVerseRefClick = vi.fn();
  render(<DictionaryPane isLoggedIn module="one" onVerseRefClick={onVerseRefClick} />);
  fireEvent.focus(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByText('Saved'));
  const verse = await screen.findByText('Verse');
  expect(verse).not.toHaveAttribute('onclick');
  fireEvent.click(verse);
  expect(onVerseRefClick).toHaveBeenCalledWith('John.1.1', expect.anything());
  fireEvent.click(screen.getByText('Link'));
  await screen.findByText('Opened Next');
});

it('keeps linked dictionaries in reference mode', async () => {
  api.getLinkedPassage.mockResolvedValue({ verses: [{ chapter: 1, verseNr: 1, content: 'Linked entry' }] });
  render(<DictionaryPane module="linked" focusedReference="John.1.1" />);
  await screen.findByText('Linked entry');
  expect(api.searchDictionary).not.toHaveBeenCalled();
});

it('preserves a newer query when drawer navigation arrives late and skips hidden layouts', async () => {
  const view = render(<DictionaryPane module="one" />);
  const input = screen.getByRole('combobox');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: 'love' } });
  const request = { strong: 'G26' };
  view.rerender(<DictionaryPane module="one" initialKey={request} />);
  await screen.findByText('Opened 00026');
  expect(input).toHaveValue('love');
  expect(await screen.findByText('Love')).toBeVisible();
  api.searchDictionary.mockClear();
  view.rerender(<DictionaryPane module="one" initialKey={{ strong: 'G907' }} active={false} />);
  expect(api.searchDictionary).not.toHaveBeenCalled();
});
