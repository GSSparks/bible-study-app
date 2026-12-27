import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';

afterEach(() => vi.restoreAllMocks());

function pendingReads() {
  const calls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((path, options) => new Promise((resolve, reject) => {
    calls.push({ path, ...options, finish: value => resolve({ ok: true, json: async () => value }) });
    options.signal?.addEventListener('abort', () => reject(options.signal.reason));
  }));
  return calls;
}

it('shares a linked request until its last subscriber leaves, then starts fresh', async () => {
  const calls = pendingReads();
  const a = new AbortController();
  const b = new AbortController();
  const first = api.getCommentary('TEST', 'John 1:1', a.signal);
  const second = api.getCommentary('TEST', 'John 1:1', b.signal);
  expect(calls).toHaveLength(1);
  a.abort();
  expect(calls[0].signal.aborted).toBe(false);
  b.abort();
  expect(calls[0].signal.aborted).toBe(true);
  await Promise.allSettled([first, second]);
  const fresh = api.getCommentary('TEST', 'John 1:1');
  calls[1].finish({ verses: [] });
  await expect(fresh).resolves.toEqual({ verses: [] });
});

it('promotes queued note opens, skips abandoned work and lets Scripture bypass the limit', async () => {
  const calls = pendingReads();
  const controller = new AbortController();
  const requests = [
    api.getCommentary('TEST', 'John 1:1'),
    api.getScriptureNotes('John 1'),
    api.getScriptureNotes('John 2', { signal: controller.signal }),
    api.getScriptureNotes('John 1:1', { details: true }),
  ];
  expect(calls).toHaveLength(2);
  controller.abort();
  requests.push(api.getScriptureNotes('John 1:1', { details: true, urgent: true }));
  requests.push(api.getPassage('BSB', 'John 3', new AbortController().signal));
  expect(calls.map(c => c.priority)).toEqual(['low', 'low', 'high', 'high']);
  calls.forEach(c => c.finish([]));
  const results = await Promise.allSettled(requests);
  expect(results[2].status).toBe('rejected');
  expect(calls).toHaveLength(4);
  expect(calls.some(c => c.path.includes('John+2'))).toBe(false);
});

it('never shares completed reads or a pending lookup across a note write', async () => {
  const calls = pendingReads();
  const read = () => api.getScriptureNotes('John 1:1', { details: true });
  const old = read();
  const write = api.updateNote('id', { body: 'new' });
  calls[1].finish({});
  await write;
  const fresh = read();
  calls[2].finish(['new']);
  await expect(fresh).resolves.toEqual(['new']);
  calls[0].finish(['old']);
  await old;
  const again = read();
  calls[3].finish(['updated']);
  await expect(again).resolves.toEqual(['updated']);
});
