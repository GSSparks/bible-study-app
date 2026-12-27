// Share only in-flight reads. Leave room for chapter requests, direct note
// opens and writes even when many linked panes refresh together.
const reads = new Map();
const waiting = new Set();
let running = 0;

function drain() {
  while (running < 2 && waiting.size) waiting.values().next().value.start(false);
}

export function studyRead(request, path, signal, urgent, version) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const key = JSON.stringify([version, path]);
  let entry = reads.get(key);
  if (!entry) {
    const controller = new AbortController();
    let resolve, reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    entry = {
      controller, promise, reject, consumers: 0,
      async start(high) {
        waiting.delete(entry);
        if (!high) running++;
        try {
          const result = await request(path, {
            signal: controller.signal, priority: high ? 'high' : 'low',
          });
          resolve(result);
        } catch (err) {
          reject(err);
        } finally {
          if (reads.get(key) === entry) reads.delete(key);
          if (!high) running--;
          drain();
        }
      },
    };
    reads.set(key, entry);
    waiting.add(entry);
  }
  entry.consumers++;
  if (urgent && waiting.has(entry)) entry.start(true);
  else drain();
  if (!signal) return entry.promise;
  function release() {
    if (--entry.consumers || reads.get(key) !== entry) return;
    reads.delete(key);
    if (waiting.delete(entry)) entry.reject(signal.reason);
    else entry.controller.abort();
  }
  signal.addEventListener('abort', release, { once: true });
  return entry.promise.finally(() => signal.removeEventListener('abort', release));
}
