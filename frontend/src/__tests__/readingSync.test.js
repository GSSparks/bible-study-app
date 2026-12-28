import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { useReadingSync } from '../hooks/useReadingSync.js';

const user = { id: 'a', syncReadingPosition: true, readingRevision: 3, readingReference: 'Luke 24:53' };
const tab = { id: 'first', module: 'KJV', reference: 'Luke 24:53' };
const remote = { readingRevision: 4, readingReference: 'John 1:1' };
const restore = vi.fn();
function mount(profile = user) {
  return renderHook(({ profile, visible }) => useReadingSync(profile, tab, visible, restore),
    { initialProps: { profile, visible: true } });
}
const tick = ms => act(() => vi.advanceTimersByTimeAsync(ms));
const resume = () => document.dispatchEvent(new Event('visibilitychange'));

beforeEach(() => {
  vi.useFakeTimers();
  restore.mockClear();
  vi.spyOn(api, 'getReadingPosition').mockResolvedValue(remote);
  vi.spyOn(api, 'saveReadingPosition').mockImplementation(async (_, readingReference, revision) =>
    ({ readingReference, readingRevision: revision + 1 }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([null, { id: 'a', syncReadingPosition: false }])('leaves local readers alone', async profile => {
  const { result } = mount(profile);
  expect(result.current).toBeNull();
  resume();
  await tick(3000);
  expect(api.getReadingPosition).not.toHaveBeenCalled();
  expect(api.saveReadingPosition).not.toHaveBeenCalled();
});

it('coalesces motion, skips duplicates and flushes intentional navigation on leaving', async () => {
  const { result, rerender } = mount();
  const sync = result.current.current;
  for (let n = 1; n <= 40; n++) {
    sync.record('John 1:' + n);
    await tick(50);
  }
  await tick(1949);
  expect(api.saveReadingPosition).not.toHaveBeenCalled();
  await tick(1);
  expect(api.saveReadingPosition).toHaveBeenCalledWith('a', 'John 1:40', 3);
  sync.record('John 1:40');
  await tick(2100);
  expect(api.saveReadingPosition).toHaveBeenCalledTimes(1);
  sync.record('Romans 8');
  rerender({ profile: user, visible: false });
  expect(api.saveReadingPosition).toHaveBeenLastCalledWith('a', 'Rom 8:1', 4);
});

it('deduplicates resume events and never writes back an automatic restore', async () => {
  mount();
  resume();
  resume();
  await tick(0);
  expect(api.getReadingPosition).toHaveBeenCalledTimes(1);
  expect(restore).toHaveBeenCalledWith('John 1:1');
  resume();
  await tick(3000);
  expect(restore).toHaveBeenCalledTimes(1);
  expect(api.saveReadingPosition).not.toHaveBeenCalled();
});

it('ignores a late response after reading begins or identity changes', async () => {
  const { result, rerender } = mount();
  resume();
  result.current.current.interrupt();
  await tick(0);
  expect(restore).not.toHaveBeenCalled();
  api.getReadingPosition.mockResolvedValue({ ...remote, readingRevision: 6 });
  resume();
  rerender({ profile: { ...user, id: 'b' }, visible: true });
  await tick(0);
  expect(restore).not.toHaveBeenCalled();
  result.current.current.record('John 1:4');
  rerender({ profile: null, visible: true });
  await tick(3000);
  expect(api.saveReadingPosition).not.toHaveBeenCalled();
});

it('seeds only an empty server position on enabling', async () => {
  const enabled = { id: 'a', syncReadingPosition: true };
  api.getReadingPosition.mockResolvedValueOnce({ readingReference: null, readingRevision: 1 });
  const { rerender } = mount(enabled);
  await tick(0);
  expect(api.saveReadingPosition).toHaveBeenCalledWith('a', 'Luke 24:53', 1);
  rerender({ profile: null, visible: true });
  rerender({ profile: enabled, visible: true });
  await tick(3000);
  expect(restore).toHaveBeenCalledWith('John 1:1');
  expect(api.saveReadingPosition).toHaveBeenCalledTimes(1);
});

it('does not replay failed changes or let a slow refresh undo explicit navigation', async () => {
  const { result } = mount();
  let finish;
  api.getReadingPosition.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  resume();
  result.current.current.record('Rom 8:28');
  await tick(2000);
  finish(remote);
  await tick(0);
  expect(restore).not.toHaveBeenCalled();
  api.saveReadingPosition.mockRejectedValueOnce(new Error('Disconnected'));
  result.current.current.record('Luke 1:2');
  await tick(10000);
  api.getReadingPosition.mockResolvedValue({ ...remote, readingRevision: 5 });
  resume();
  await tick(3000);
  expect(api.saveReadingPosition).toHaveBeenCalledTimes(2);
  expect(restore).toHaveBeenCalledWith('John 1:1');
});
