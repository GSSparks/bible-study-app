import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { api } from '../api/client.js';
import SettingsView from '../components/SettingsView.jsx';

vi.mock('../api/client.js', () => ({
  api: {
    listInstalledModules: vi.fn().mockResolvedValue([]),
    updateMyProfile: vi.fn().mockResolvedValue({}),
  },
}));

const account = { username: 'reader', aiEnabled: true, aiOptOut: false };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('loads the saved bio, displays the 1,000-character limit, and saves or clears the bio', async () => {
  const user = userEvent.setup();
  let saved = { ...account, bio: 'Existing bio' };
  api.updateMyProfile.mockImplementation(async (change) => {
    saved = { ...saved, ...change };
  });
  const onUserUpdate = vi.fn().mockResolvedValue();
  const view = render(<SettingsView user={saved} onUserUpdate={onUserUpdate} />);
  const bio = screen.getByRole('textbox', { name: 'Bio' });
  const description = 'Describe your background, beliefs, Bible study interests, and preferences. When AI features are enabled, this information is used to personalize AI responses.';
  expect(bio).toHaveValue('Existing bio');
  expect(bio).toHaveAttribute('maxlength', '1000');
  expect(screen.getByText('12 / 1000')).toBeInTheDocument();
  expect(bio).toHaveAccessibleDescription(expect.stringContaining(description));

  await user.clear(bio);
  await user.click(bio);
  await user.paste('a'.repeat(1001));
  expect(bio.value).toHaveLength(1000);
  expect(screen.getByText('1000 / 1000')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByRole('button', { name: 'Saved' })).toBeInTheDocument();
  expect(api.updateMyProfile).toHaveBeenLastCalledWith({ displayName: null, bio: 'a'.repeat(1000) });

  view.unmount();
  render(<SettingsView user={saved} onUserUpdate={onUserUpdate} />);
  const reloadedBio = await screen.findByRole('textbox', { name: 'Bio' });
  expect(reloadedBio.value).toHaveLength(1000);
  await user.clear(reloadedBio);
  await user.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByRole('button', { name: 'Saved' })).toBeInTheDocument();
  expect(api.updateMyProfile).toHaveBeenLastCalledWith({ displayName: null, bio: null });
});

it('preserves opt-out and re-enable controls while displaying the current AI status', async () => {
  const user = userEvent.setup();
  const onUserUpdate = vi.fn().mockResolvedValue();
  const view = render(<SettingsView user={account} onUserUpdate={onUserUpdate} />);
  expect(screen.getByText('Enabled')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Opt out' }));
  expect(screen.getByText('Disabled')).toBeInTheDocument();
  expect(api.updateMyProfile).toHaveBeenLastCalledWith({ aiOptOut: true });
  await user.click(await screen.findByRole('button', { name: 'Re-enable' }));
  expect(await screen.findByText('Enabled')).toBeInTheDocument();
  expect(api.updateMyProfile).toHaveBeenLastCalledWith({ aiOptOut: false });
  await waitFor(() => expect(onUserUpdate).toHaveBeenCalledTimes(2));

  view.rerender(<SettingsView user={{ ...account, aiEnabled: false }} onUserUpdate={onUserUpdate} />);
  expect(screen.getByText('Disabled')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Re-enable' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Opt out' })).not.toBeInTheDocument();
});

it('autosaves the reading layout and restores the last saved choice if a request fails', async () => {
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

  render(<AccountSettings />);
  const layout = screen.getByLabelText('Bible reading layout');
  const size = screen.getByLabelText('Reading text size');
  fireEvent.change(size, { target: { value: '135' } });
  expect(layout).toHaveValue('paragraph');
  expect(screen.queryByRole('button', { name: /save bible reading layout/i })).toBeNull();

  fireEvent.change(layout, { target: { value: 'verse-by-verse' } });
  expect(saveLayout).toHaveBeenNthCalledWith(1, 'verse-by-verse');
  expect(layout).toBeDisabled();
  await waitFor(() => expect(layout).toBeEnabled());
  expect(layout).toHaveValue('verse-by-verse');

  fireEvent.change(layout, { target: { value: 'paragraph' } });
  expect(size).toHaveValue('135');
  expect(saveLayout).toHaveBeenNthCalledWith(2, 'paragraph');
  expect(await screen.findByRole('alert')).toHaveTextContent('Layout could not be saved.');
  expect(layout).toBeEnabled();
  expect(layout).toHaveValue('verse-by-verse');
});

it('saves Scripture spacing independently and recovers after a failed change', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('Spacing could not be saved.'));
  render(<SettingsView user={{ id: 'reader', username: 'reader' }} onSaveReadingLineSpacing={save} />);
  const spacing = screen.getByLabelText('Reading line spacing');
  expect(spacing).toHaveValue('normal');
  expect([...spacing.options].map(option => option.value)).toEqual(['compact', 'normal', 'relaxed', 'spacious']);
  fireEvent.change(spacing, { target: { value: 'compact' } });
  expect(save).toHaveBeenCalledWith('compact');
  expect(await screen.findByRole('alert')).toHaveTextContent('Spacing could not be saved.');
  expect(spacing).toHaveValue('normal');
  expect(screen.getByLabelText('Reading text size')).toHaveValue('100');
});

it('defaults to local reading and opts into sync independently', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const settings = enabled => <SettingsView user={{ id: 'reader', username: 'reader', syncReadingPosition: enabled }} onSaveReadingSync={save} />;
  const { rerender } = render(settings(false));
  const control = screen.getByLabelText('Reading Position');
  expect(control).toHaveValue('local');
  fireEvent.change(control, { target: { value: 'sync' } });
  expect(save).toHaveBeenCalledWith(true);
  rerender(settings(true));
  expect(await screen.findByText('Resume where you last stopped reading on any device.')).toBeVisible();
  expect(control).toHaveValue('sync');
});
