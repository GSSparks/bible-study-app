import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { createChapterWindow } from '../utils/chapterWindow.js';

const windows = [];
afterEach(() => {
  windows.forEach(reader => reader.dispose());
  windows.length = 0;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function response(ref) {
  const [bibleBookShortTitle, chapter] = ref.split(' ');
  return { verses: [{ bibleBookShortTitle, chapter, content: ref }] };
}

function open(book, chapter, canDrop = () => true, atEdge) {
  const keys = [];
  const onLimit = vi.fn();
  const reader = createChapterWindow('NASB1995', { book, chapter }, {
    canDrop, atEdge,
    fail: vi.fn(),
    onLimit,
    commit(slots, added) {
      if (added) expect(added.verses).toEqual(response(added.key.replace('|', ' ')).verses);
      keys.splice(0, keys.length, ...slots.map(slot => slot.key));
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys.length).toBeLessThanOrEqual(9);
      queueMicrotask(reader.fill);
    },
  });
  windows.push(reader);
  reader.fill();
  return { reader, keys, onLimit };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

it.each([
  ['Luke', 24, 'Luke|22 Luke|23 Luke|24 John|1 John|2'],
  ['Gen', 1, 'Gen|1 Gen|2 Gen|3'],
  ['Rev', 22, 'Rev|20 Rev|21 Rev|22'],
  ['Ps', 117, 'Ps|115 Ps|116 Ps|117 Ps|118 Ps|119'],
  ['Jude', 1, '2John|1 3John|1 Jude|1 Rev|1 Rev|2'],
  ['Matt', 1, 'Mal|3 Mal|4 Matt|1 Matt|2 Matt|3'],
])('fills both sides of %s %i without an observer', async (book, chapter, expected) => {
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    const result = response(ref);
    if (ref === 'Jude 1') result.verses.push(...response('Rev 1').verses);
    return result;
  });
  const { keys } = open(book, chapter);
  await settle();
  expect(keys).toEqual(expected.split(' '));
});

it('rolls twenty chapters each way, defers visible trims and reuses evictions on reversals', async () => {
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => response(ref));
  let safe = false;
  const { keys, reader } = open('Ps', 100, () => safe);
  await settle();
  reader.focus('Ps|101');
  await settle();
  expect(keys).toEqual([98, 99, 100, 101, 102, 103].map(n => 'Ps|' + n));
  safe = true;
  reader.fill();
  await settle();
  for (let i = 0; i < 10; i++) {
    reader.focus('Ps|100');
    reader.focus('Ps|101');
  }
  expect(get).toHaveBeenCalledTimes(6);
  for (const step of [1, -1]) {
    for (let i = step > 0 ? 101 : 119; i >= 100 && i <= 120; i += step) {
      expect(reader.focus('Ps|' + i)).toBe(true);
      await settle();
      expect(keys).toEqual([-2, -1, 0, 1, 2].map(n => 'Ps|' + (i + n)));
    }
  }
});

it('coalesces repeated triggers, accepts reversed replies and ignores disposed requests', async () => {
  const pending = {};
  const get = vi.spyOn(api, 'getPassage').mockImplementation((_, ref) =>
    new Promise(resolve => { pending[ref] = () => resolve(response(ref)); }));
  const { keys, reader } = open('Luke', 24);
  pending['Luke 24']();
  await settle();
  reader.fill();
  reader.fill();
  expect(get).toHaveBeenCalledTimes(3);
  pending['John 1']();
  await settle();
  pending['Luke 23']();
  await settle();
  expect(keys).toEqual(['Luke|23', 'Luke|24', 'John|1']);
  reader.dispose();
  expect(get.mock.calls.at(-1)[2].aborted).toBe(true);
  pending['John 2']();
  await settle();
  expect(keys).toHaveLength(3);
});

it('bounds retry attempts and resumes on reconnect', async () => {
  vi.useFakeTimers();
  let offline = true;
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    if (ref === 'Luke 23' && offline) throw Error('offline');
    return response(ref);
  });
  const { keys } = open('Luke', 24);
  await vi.advanceTimersByTimeAsync(60000);
  expect(get.mock.calls.filter(([, ref]) => ref === 'Luke 23')).toHaveLength(3);
  offline = false;
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(1);
  expect(keys[0]).toBe('Luke|22');
});

it.each([[7, 6, 11, -1], [11, 12, 7, 1]])(
  'renders cached Matthew %i neighbor %i before the opposite chapter clears',
  async (boundary, missing, opposite, side) => {
    vi.useFakeTimers();
    let clear = false;
    const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => response(ref));
    const { reader, keys } = open('Matt', 9, slot => slot.chapter !== opposite || clear, d => d === side);
    await vi.advanceTimersByTimeAsync(1);
    reader.prefetch(side);
    await vi.advanceTimersByTimeAsync(1);
    reader.focus('Matt|' + boundary);
    expect(keys).toContain('Matt|' + missing);
    await vi.advanceTimersByTimeAsync(6000);
    expect(keys).toContain('Matt|' + opposite);
    expect(vi.getTimerCount()).toBe(0);
    clear = true;
    reader.fill();
    expect(keys).toHaveLength(5);
    expect(keys).not.toContain('Matt|' + opposite);
    expect(keys).toContain('Matt|' + missing);
    expect(get.mock.calls.filter(([, ref]) => ref === 'Matt ' + missing)).toHaveLength(1);
  },
);

it.each([13, 23])('crosses Matthew 24 → 14 → 22 despite a stalled Matthew %i request', async stalled => {
  vi.useFakeTimers();
  const requests = [];
  let late, signal;
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref, abort) => {
    requests.push(ref);
    // Matthew 23 succeeds on the opening pass. Stall only its return trip.
    if (ref === 'Matt ' + stalled && !late && (stalled === 13 || requests.includes('Matt 13'))) {
      signal = abort;
      await new Promise(resolve => { late = resolve; }); // transport ignores cancellation
    }
    return response(ref);
  });
  const { reader, keys } = open('Matt', 24);
  async function visit(chapter, direction) {
    await vi.advanceTimersByTimeAsync(50);
    expect(reader.focus('Matt|' + chapter)).toBe(true);
    reader.prefetch(direction);
  }
  for (let ch = 24; ch >= 14; ch--) await visit(ch, -1);
  await vi.advanceTimersByTimeAsync(3200);
  expect(keys).toContain('Matt|13');
  for (let ch = 15; ch <= 22; ch++) await visit(ch, 1);
  await vi.advanceTimersByTimeAsync(3200);
  expect(keys).toContain('Matt|23');
  expect(signal.aborted).toBe(true);
  late();
  await vi.advanceTimersByTimeAsync(100);
  expect(keys).toEqual(['Matt|20', 'Matt|21', 'Matt|22', 'Matt|23', 'Matt|24']);
  expect(reader.focus('Matt|23')).toBe(true);
});

it.each([[14, 13], [22, 23]])('resumes from Matthew %i after Matthew %i exhausts its retries', async (start, blocked) => {
  vi.useFakeTimers();
  let attempts = 0;
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    if (ref === 'Matt ' + blocked && ++attempts <= 3) throw Error('temporary failure');
    return response(ref);
  });
  const { keys } = open('Matt', start, undefined, side => side === blocked - start);
  await vi.advanceTimersByTimeAsync(3000);
  expect(attempts).toBe(3);
  expect(keys).not.toContain('Matt|' + blocked);
  await vi.advanceTimersByTimeAsync(10000);
  expect(attempts).toBe(4);
  expect(keys).toContain('Matt|' + blocked);
});

it('stops the Matthew 13 cooldown when the reader moves away from the edge', async () => {
  vi.useFakeTimers();
  let blocked = true;
  let attempts = 0;
  vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    if (ref === 'Matt 13' && ++attempts <= 3) throw Error('offline');
    return response(ref);
  });
  const { reader, keys } = open('Matt', 14, undefined, side => blocked && side < 0);
  await vi.advanceTimersByTimeAsync(3000);
  blocked = false;
  await vi.advanceTimersByTimeAsync(60000);
  expect(attempts).toBe(3);
  blocked = true;
  reader.retryFailed();
  await vi.advanceTimersByTimeAsync(1);
  expect(keys).toContain('Matt|13');
});

it('keeps prefetching toward Matthew 25 when a swipe overlaps a pending chapter', async () => {
  let release;
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    if (ref === 'Matt 26') await new Promise(resolve => { release = resolve; });
    return response(ref);
  });
  const { reader, keys } = open('Mark', 1);
  await settle();
  reader.focus('Matt|28');
  reader.prefetch(-1);
  release();
  await settle();
  expect(keys[0]).toBe('Matt|26');
  expect(get.mock.calls.filter(([, ref]) => ref === 'Matt 25')).toHaveLength(1);
  reader.focus('Matt|27');
  expect(keys[0]).toBe('Matt|25');
});

it('preloads two chapters once before crossing without evicting the current window', async () => {
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => response(ref));
  const { reader, keys } = open('Luke', 22);
  await settle();
  for (let i = 0; i < 20; i++) reader.prefetch(-1);
  await settle();
  expect(get.mock.calls.slice(5).map(([, ref]) => ref)).toEqual(['Luke 19', 'Luke 18']);
  expect(keys).toEqual(['Luke|20', 'Luke|21', 'Luke|22', 'Luke|23', 'Luke|24']);
  reader.focus('Luke|21');
  expect(keys[0]).toBe('Luke|19');
  expect(get).toHaveBeenCalledTimes(7);
});

it.each([-1, 1])('bounds permanent layout failure and recovers in direction %i', async side => {
  let safe = false;
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => response(ref));
  const { reader, keys, onLimit } = open('Ps', 100, () => safe);
  await settle();
  for (let i = 1; i <= 6; i++) {
    expect(reader.focus('Ps|' + (100 + i * side))).toBe(true);
    await settle();
  }
  for (let i = 0; i < 100; i++) reader.fill();
  expect(keys).toHaveLength(9);
  expect(get).toHaveBeenCalledTimes(9);
  expect(onLimit).toHaveBeenCalledWith(side);
  safe = true;
  reader.fill();
  await settle();
  expect(onLimit).toHaveBeenLastCalledWith(0);
  expect(keys).toEqual([-2, -1, 0, 1, 2].map(n => 'Ps|' + (100 + 6 * side + n)));
});

it('reverses across a book while the old direction is pending', async () => {
  let release;
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    if (ref === 'John 3') await new Promise(resolve => { release = resolve; });
    return response(ref);
  });
  const { reader, keys } = open('Luke', 24);
  await settle();
  reader.focus('John|1');
  reader.focus('Luke|23');
  await settle();
  release();
  await settle();
  expect(keys).toEqual(['Luke|21', 'Luke|22', 'Luke|23', 'Luke|24', 'John|1']);
  reader.focus('John|1');
  await settle();
  expect(keys).toEqual(['Luke|23', 'Luke|24', 'John|1', 'John|2', 'John|3']);
  expect(get.mock.calls.filter(([, ref]) => ref === 'John 3')).toHaveLength(1);
});

it.each([
  ['Mark', 14, 13, 10, 9],
  ['Luke', 18, 17, 14, 13],
  ['Matt', 10, 11, 14, 15],
])('starts a second %s request before the leading request completes', async (book, start, next, slow, early) => {
  let release;
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref) => {
    if (ref === book + ' ' + slow) await new Promise(resolve => { release = resolve; });
    return response(ref);
  });
  const { reader, keys } = open(book, start);
  const side = next - start;
  await settle();
  reader.prefetch(side);
  await settle();
  reader.focus(book + '|' + next);
  for (let i = 0; i < 20; i++) reader.prefetch(side);
  await settle();
  const earlyCalls = () => get.mock.calls.filter(([, ref]) => ref === book + ' ' + early);
  expect(earlyCalls()).toHaveLength(1);
  expect(keys).not.toContain(book + '|' + early);
  expect(get).toHaveBeenCalledTimes(8);
  release();
  await settle();
  reader.focus(book + '|' + (next + side));
  reader.focus(book + '|' + (next + 2 * side));
  await settle();
  expect(keys).toEqual([-2, -1, 0, 1, 2].map(n => book + '|' + (next + 2 * side + n)));
  expect(earlyCalls()).toHaveLength(1);
});

it('bounds overlapping lookahead on reversals and ignores both sides after disposal', async () => {
  const pending = [];
  const get = vi.spyOn(api, 'getPassage').mockImplementation(async (_, ref, signal) => {
    if (pending.length || ref === 'Mark 11') await new Promise(resolve => pending.push({ signal, resolve }));
    return response(ref);
  });
  const { reader, keys } = open('Mark', 14);
  await settle();
  for (let i = 0; i < 30; i++) reader.prefetch(i % 2 ? 1 : -1);
  expect(get.mock.calls.slice(5).map(([, ref]) => ref)).toEqual(['Mark 11', 'Mark 10', 'Luke 1', 'Luke 2']);
  reader.dispose();
  for (const { signal, resolve } of pending.reverse()) {
    expect(signal.aborted).toBe(true);
    resolve();
  }
  await settle();
  expect(keys).toEqual(['Mark|12', 'Mark|13', 'Mark|14', 'Mark|15', 'Mark|16']);
});
