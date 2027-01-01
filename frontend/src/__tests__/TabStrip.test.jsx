import { fireEvent, render, screen } from '@testing-library/react';
import TabStrip from '../components/TabStrip.jsx';
import { api } from '../api/client.js';

vi.mock('../api/client.js', () => ({ api: { listInstalledModules: vi.fn() } }));

const tabs = [
  ["Strong's Greek Bible Dictionary", "Strong's Greek"],
  ["Strong's Hebrew Bible Dictionary", "Strong's Hebrew"],
  ["Thayer's Greek-English Lexicon", "Thayer's Greek-English"],
  ["Vine's Expository Dictionary of New Testament Words", "Vine's Expository"],
  ['Davis’s Illustrated Geography Dictionary', 'Davis’s Illustrated Geography'],
  ['Dictionary of Ancient Mediterranean Languages', 'Dictionary of Ancient Mediterranean Languages'],
].map(([title, label], id) => ({ title, label, id }));

it('keeps dictionary subjects and original titles when selecting and swapping tabs', async () => {
  const select = vi.fn();
  const swap = vi.fn();
  api.listInstalledModules.mockResolvedValue([{ name: 'Greek', description: tabs[0].title }]);
  render(<TabStrip kind="dictionary" tabs={tabs} activeTabId={0} onSetActiveTab={select} onSwapTabModule={swap} />);
  for (const { title, label } of tabs) {
    const button = screen.getByTitle(title);
    expect(button.textContent).toBe(label);
    expect(button).toHaveClass('max-w-[180px]', 'truncate');
  }
  fireEvent.click(screen.getByText("Strong's Hebrew"));
  expect(select).toHaveBeenCalledWith(1);
  fireEvent.click(screen.getAllByTitle("Change this tab's version")[1]);
  const option = await screen.findByText(tabs[0].title);
  expect(option).not.toHaveClass('truncate');
  fireEvent.click(option);
  expect(swap).toHaveBeenCalledWith(1, 'Greek', tabs[0].title, undefined);
});

it.each(['bible', 'commentary'])('keeps the existing %s label and width', kind => {
  render(<TabStrip kind={kind} tabs={[tabs[0]]} activeTabId={0} />);
  const button = screen.getByTitle(tabs[0].title);
  expect(button.textContent).toBe('Strong');
  expect(button).not.toHaveClass('max-w-[180px]');
});
