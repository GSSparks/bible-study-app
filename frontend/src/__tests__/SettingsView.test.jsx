import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
