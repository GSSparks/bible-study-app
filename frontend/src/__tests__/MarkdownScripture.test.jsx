import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import RichContent from '../components/RichContent.jsx';
import PassageNotesList from '../components/PassageNotesList.jsx';

describe('Markdown Scripture notes', () => {
  it('renders valid tags and ordinary references while keeping escaped and code examples literal', () => {
    const navigate = vi.fn();
    render(<RichContent onVerseClick={navigate}>{'[[John 3:16-4:3]] and Rom 5:8\n\n\\[[John 3:17]] `[[John 3:18]]` [[John 3:999]]'}</RichContent>);
    fireEvent.click(screen.getByText('John 3:16-4:3', { exact: true }));
    fireEvent.click(screen.getByText('Rom 5:8', { exact: true }));
    expect(navigate.mock.calls).toEqual([['John 3:16-4:3'], ['Rom 5:8']]);
    expect(screen.getByText('[[John 3:18]]', { exact: true })).toBeVisible();
    expect(screen.getByText(/\[\[John 3:999\]\]/)).toBeVisible();
  });

  it('displays all matches, keeps an edit during a refresh, and creates separate notes', async () => {
    const notes = [
      { id: 'a', title: 'First note', body: 'First body', reference: 'John 3:16' },
      { id: 'b', title: 'Second note', body: 'Second body', reference: 'John 3:14–18' },
    ];
    let creates = 0;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      let data = [...notes];
      if (url === '/api/notes' && options.method === 'POST') {
        data = { ...JSON.parse(options.body), id: 'new-' + ++creates };
        notes.push(data);
      }
      if (url === '/api/notes/a' && options.method === 'PUT') {
        Object.assign(notes[0], JSON.parse(options.body));
        data = notes[0];
      }
      if (url === '/api/notes/b' && options.method === 'DELETE') {
        notes.splice(notes.findIndex((note) => note.id === 'b'), 1);
      }
      return { ok: true, status: 200, json: async () => data };
    });
    try {
      render(<PassageNotesList reference="John 3:16" isLoggedIn />);
      expect(await screen.findByText('First body')).toBeVisible();
      expect(screen.getByText('Second body')).toBeVisible();
      expect(screen.getByText('2 notes')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Edit First note' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Note title' }), { target: { value: 'Unsaved title' } });
      await act(() => api.createNote({ reference: 'John 3:16', body: 'From another editor' }));
      expect(await screen.findByText('From another editor')).toBeVisible();
      expect(screen.getByDisplayValue('Unsaved title')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
      expect(await screen.findByRole('heading', { name: 'Unsaved title' })).toBeVisible();
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      try {
        fireEvent.click(screen.getByRole('button', { name: 'Delete Second note' }));
        await waitFor(() => expect(screen.queryByText('Second body')).not.toBeInTheDocument());
      } finally {
        confirm.mockRestore();
      }
      fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
      await waitFor(() => expect(screen.getByText('3 notes')).toBeVisible());
      fireEvent.click(screen.getByRole('button', { name: 'New Note' }));
      await waitFor(() => expect(screen.getByText('4 notes')).toBeVisible());
      expect(creates).toBe(3);
    } finally {
      fetch.mockRestore();
    }
  });
});
