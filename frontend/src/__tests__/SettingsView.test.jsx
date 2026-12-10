import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import SettingsView from '../components/SettingsView.jsx';

it('autosaves the reading layout and restores the last saved choice if a request fails', async () => {
  const listModules = vi.spyOn(api, 'listInstalledModules').mockResolvedValue([]);
  const saveLayout = vi.fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('Layout could not be saved.'));

  function AccountSettings() {
    const [layout, setLayout] = useState('paragraph');
    return (
      <SettingsView
        user={{ id: 'reader', username: 'reader', bibleReadingLayout: layout }}
        onSaveBibleReadingLayout={async next => {
          await saveLayout(next);
          setLayout(next);
        }}
      />
    );
  }

  try {
    render(<AccountSettings />);
    const layout = screen.getByLabelText('Bible reading layout');
    expect(layout).toHaveValue('paragraph');
    expect(screen.queryByRole('button', { name: /save bible reading layout/i })).toBeNull();

    fireEvent.change(layout, { target: { value: 'verse-by-verse' } });
    expect(saveLayout).toHaveBeenNthCalledWith(1, 'verse-by-verse');
    expect(layout).toBeDisabled();
    await waitFor(() => expect(layout).toBeEnabled());
    expect(layout).toHaveValue('verse-by-verse');

    fireEvent.change(layout, { target: { value: 'paragraph' } });
    expect(saveLayout).toHaveBeenNthCalledWith(2, 'paragraph');
    expect(await screen.findByRole('alert')).toHaveTextContent('Layout could not be saved.');
    expect(layout).toBeEnabled();
    expect(layout).toHaveValue('verse-by-verse');
  } finally {
    listModules.mockRestore();
  }
});
