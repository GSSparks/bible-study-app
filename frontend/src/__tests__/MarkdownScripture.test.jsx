import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import RichContent from '../components/RichContent.jsx';
import PassageNotesList from '../components/PassageNotesList.jsx';
import NotePanel from '../components/NotePanel.jsx';
import NotesView from '../components/NotesView.jsx';

const REFERENCES = [
  ['Rom 5:8', 'Rom 5:8'],
  ['John 3:16-18', 'John 3:16-18'],
  ['John 3:17-4:3', 'John 3:17-4:3'],
  ['Jn 3:17-4:3', 'John 3:17-4:3'],
  ['Romans 7:25-8:4', 'Rom 7:25-8:4'],
  ['1 Cor 12:31-13:3', '1Cor 12:31-13:3'],
  ['Psalm 119:100-105', 'Ps 119:100-105'],
  ['John 3:17–4:3', 'John 3:17-4:3'],
];

describe('Markdown Scripture notes', () => {
  it.each(REFERENCES)('renders [[%s]] as one interactive citation', (label, reference) => {
    const navigate = vi.fn();
    render(<RichContent onVerseClick={navigate}>{`**Read** [[${label}]].`}</RichContent>);
    fireEvent.click(screen.getByRole('link', { name: label }));
    expect(navigate).toHaveBeenCalledWith(reference);
    expect(screen.getByText('Read').tagName).toBe('STRONG');
  });

  it('matches an untagged cross-chapter citation without linking malformed ranges or their prefixes', () => {
    const { container } = render(<RichContent onVerseClick={vi.fn()}>
      {'Read John 3:17-4:3 and Rom 5:8: both are valid. Ignore John 4:3-3:17, John 3:999-4:3, John 3:17-4:999, John 3:17-4:, John 3:17-, John 3:17--4:3, and [[John 3:17-4::3]].'}
    </RichContent>);
    expect([...container.querySelectorAll('.verse-ref')].map((span) => span.textContent)).toEqual(['John 3:17-4:3', 'Rom 5:8']);
    expect(container).toHaveTextContent('[[John 3:17-4::3]]');
  });

  it('previews Scripture tags in Quick Note and saves the original Markdown', async () => {
    const body = '**Read** [[John 3:17–4:3]].';
    const create = vi.spyOn(api, 'createNote').mockResolvedValue({ id: 'saved' });
    try {
      const { container } = render(<NotePanel open isLoggedIn />);
      fireEvent.change(screen.getByRole('textbox', { name: 'Quick Note Markdown' }), { target: { value: body } });
      fireEvent.click(screen.getByRole('button', { name: /Preview code/ }));
      expect(container.querySelector('.wmde-markdown .verse-ref')).toHaveTextContent('John 3:17–4:3');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText(/Saved!/);
      expect(create).toHaveBeenCalledWith({ title: null, body });
    } finally {
      create.mockRestore();
    }
  });

  it.each(['click', 'keyDown'])('opens a complete passage preview via %s and passes the full range to Cell', async (event) => {
    const verses = Array.from({ length: 23 }, (_, index) => ({ content: `Fixture verse ${index + 1}.` }));
    const getPassage = vi.spyOn(api, 'getPassage').mockResolvedValue({ verses });
    const listNotes = vi.spyOn(api, 'listNotes').mockResolvedValue([
      { id: 'saved', title: 'Saved Quick Note', body: 'Read [[Rom 5:8]] and [[Jn 3:17–4:3]].' },
    ]);
    const openInCell = vi.fn();
    try {
      render(<NotesView bibleModule="KJV" isLoggedIn onOpenInCell={openInCell} onOpenInBible={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Saved Quick Note' }));
      fireEvent[event](screen.getByRole('link', { name: 'Jn 3:17–4:3' }), { key: 'Enter' });
      expect(await screen.findByText('23 verses')).toBeVisible();
      expect(screen.getByText(/Fixture verse 1\..*Fixture verse 23\./)).toBeVisible();
      expect(getPassage).toHaveBeenCalledWith('KJV', 'John 3:17-4:3');
      fireEvent.click(screen.getByRole('button', { name: /Open in Cell/ }));
      expect(openInCell).toHaveBeenCalledWith('John 3:17-4:3');
    } finally {
      getPassage.mockRestore();
      listNotes.mockRestore();
    }
  });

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
