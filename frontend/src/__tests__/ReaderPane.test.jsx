import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import ReaderPane from '../components/ReaderPane.jsx';

describe('Scripture note indicators', () => {
  it('updates two translations without reloading the passage and opens all verse notes', async () => {
    const verses = [16, 17].map((verseNr) => ({
      bibleBookShortTitle: 'John', chapter: 3, verseNr, content: 'Verse text',
    }));
    const notes = [
      { id: 'first', reference: 'John 3:16', title: null, body: 'Quick note body' },
      { id: 'second', reference: 'John 3:16', title: 'Passage note', body: 'Passage note body' },
    ];
    let counts = {};
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      let body = [];
      if (url.startsWith('/api/bible/')) body = { verses };
      if (url.startsWith('/api/notes/scripture?')) {
        const reference = new URL(url, 'http://localhost').searchParams.get('reference');
        body = reference.includes(':') ? notes : counts;
      }
      return { ok: true, status: 200, json: async () => body };
    });

    try {
      render(<>
        <ReaderPane module="KJV" reference="John 3" isLoggedIn />
        <ReaderPane module="BSB" reference="John 3" isLoggedIn interlinearMode />
      </>);
      await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/notes/scripture?'))).toHaveLength(2));
      expect(screen.queryByRole('button', { name: /view .*note/ })).toBeNull();

      counts = { 16: 2 };
      await act(() => api.createNote({ reference: 'John 3:16', body: 'Quick note body' }));
      const markers = await screen.findAllByRole('button', { name: 'View 2 notes' });
      expect(markers).toHaveLength(2);
      fireEvent.click(markers[0]);
      expect(await screen.findByText('Quick note body')).toBeVisible();
      expect(screen.getByText('Passage note body')).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Passage note' })).toBeVisible();
      expect(screen.queryByRole('heading', { name: /untitled/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      counts = { 17: 1 };
      await act(() => api.updateNote('first', { reference: 'John 3:17' }));
      expect(await screen.findAllByRole('button', { name: 'View 1 note' })).toHaveLength(2);
      expect(screen.queryByRole('button', { name: 'View 2 notes' })).toBeNull();

      counts = {};
      await act(() => api.deleteNote('first'));
      await waitFor(() => expect(screen.queryByRole('button', { name: /view .*note/ })).toBeNull());
      expect(fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/bible/'))).toHaveLength(2);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
