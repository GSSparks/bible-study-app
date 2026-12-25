import { hasVerseContent, readChapter } from './readChapter.js';
import { getAdjacentChapter } from './bibleBooks.js';

const TARGET = 5;
// Allow a full two-chapter refill behind a blocked trim. Reserve the
// last two slots for actual crossings, even if layout never recovers.
const OVERFLOW = TARGET + 2;
const LIMIT = OVERFLOW + 2;
const keyOf = ({ book, chapter }) => `${book}|${chapter}`;

// Each navigation owns its requests, timers and recently evicted Scripture.
// Only extend a contiguous edge, even when the two directions finish out of order.
export function createChapterWindow(module, initial, { commit, canDrop, atEdge, fail, onLimit, onBlocked }) {
  const slots = [];
  const pending = new Map();
  const retries = new Map();
  const failures = new Map();
  const recent = new Map();
  let active = keyOf(initial);
  let direction = 1;
  let prefetchedSide = 0;
  let disposed = false;

  function remember(slot) {
    recent.set(slot.key, slot.verses);
    if (recent.size > TARGET) recent.delete(recent.keys().next().value);
  }

  // Admission never asks permission to evict. Batch any safe removals
  // into the same render and revisit the rest on layout or input.
  function publish(added) {
    const removed = [];
    const first = slots[0];
    if (slots.length > TARGET) {
      const index = slots.findIndex(slot => slot.key === active);
      for (let i = slots.length - 1; i > index + 2 && slots.length > TARGET; i--) {
        if (!canDrop(slots[i], -1)) break;
        removed.push(slots.pop());
      }
      for (let i = index; i > 2 && slots.length > TARGET; i--) {
        if (!canDrop(slots[0], 1)) break;
        removed.push(slots.shift());
      }
    }
    for (const slot of removed) remember(slot);
    if (added || removed.length) commit(slots, added, removed, slots[0] !== first || first === added);
    if (slots.length === LIMIT) {
      const edge = slots.find(slot => slot.key === active);
      const side = edge === slots[0] ? -1 : edge === slots.at(-1) ? 1 : 0;
      onLimit?.(side && getAdjacentChapter(edge.book, edge.chapter, side) ? side : 0);
    } else if (removed.length) {
      onLimit?.(0);
    }
  }

  function needed(side, ahead = false) {
    if (!slots.length) return side === 0 ? initial : null;
    if (!side) return null;
    const index = slots.findIndex(slot => slot.key === active);
    const distance = side < 0 ? index : slots.length - 1 - index;
    if (distance > 2 || (distance === 2 && !ahead)) return null;
    if (slots.length >= LIMIT || (slots.length >= OVERFLOW && (ahead || distance > 0))) return null;
    const edge = side < 0 ? slots[0] : slots.at(-1);
    return getAdjacentChapter(edge.book, edge.chapter, side);
  }

  function isNeeded(side, key) {
    const wanted = needed(side);
    return wanted && keyOf(wanted) === key;
  }

  // Overlap the next two reads in the direction of travel. A slow first
  // request must not serialize the second. Only adjacent replies can commit.
  function preload(side) {
    let target = needed(side, true);
    for (let i = 0; target && i < 2; i++) {
      if (!recent.has(keyOf(target))) extend(side, target);
      target = getAdjacentChapter(target.book, target.chapter, side);
    }
  }

  async function extend(side, target = needed(side)) {
    if (!target) return;
    const key = keyOf(target);
    if (pending.has(key) || retries.has(key)) return;
    if (side && failures.get(key) >= 3) onBlocked?.(side, null);
    const controller = new AbortController();
    pending.set(key, controller);
    // A stalled prefetch owns the same key a swipe needs. Give the first
    // neighbor request a short deadline, then allow slower transfers.
    const deadline = side && !failures.has(key) ? 2500 : 15000;
    const timeout = setTimeout(() => controller.abort(), deadline);
    let verses;
    try {
      verses = recent.get(key);
      if (!verses) {
        // Release the pending key even if the transport ignores abort.
        const { signal } = controller;
        const cancelled = new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Chapter request timed out')), { once: true });
        });
        verses = await Promise.race([
          readChapter(module, target.book, target.chapter, signal),
          cancelled,
        ]);
        if (!verses.some(hasVerseContent)) throw new Error('Chapter unavailable');
      }
    } catch (error) {
      if (disposed || !isNeeded(side, key)) return;
      if (!side) fail(error.message);
      const attempts = failures.get(key) || 0;
      failures.set(key, attempts + 1);
      // Once a reader reaches the last available chapter, no further
      // scroll event is guaranteed. Recheck that edge after a cooldown.
      const shouldRetry = () => attempts < 2 || (side && atEdge?.(side) && !document.hidden);
      const delay = [500, 2000, 10000][attempts] ?? 30000;
      const timer = shouldRetry() ? setTimeout(() => {
        if (!shouldRetry()) return retries.set(key, null);
        retries.delete(key);
        fill();
      }, delay) : null;
      retries.set(key, timer);
      if (side) {
        const reason = controller.signal.aborted ? 'Request timed out' :
          error?.status ? `HTTP ${error.status}` : 'Chapter unavailable';
        onBlocked?.(side, { reason, canRetry: attempts >= 2 });
      }
      return;
    } finally {
      clearTimeout(timeout);
      pending.delete(key);
    }

    if (disposed) return;
    if (failures.delete(key) && side) onBlocked?.(side, null);
    recent.delete(key);
    const slot = { ...target, key, verses };
    if (isNeeded(side, key)) {
      if (side < 0) slots.unshift(slot);
      else slots.push(slot);
      publish(slot);
      if (side && prefetchedSide === side) preload(side);
    } else {
      remember(slot);
    }
  }

  function fill() {
    if (disposed) return;
    if (!slots.length) return extend(0);
    if (slots.length > TARGET) publish();
    extend(direction);
    extend(-direction);
  }

  function recover() {
    if (failures.size) onBlocked?.(0, null);
    for (const timer of retries.values()) clearTimeout(timer);
    retries.clear();
    failures.clear();
    fill();
  }

  window.addEventListener('online', recover);
  return {
    fill,
    get ready() { return slots.length > 0; },
    prefetch(side) {
      if (disposed || !slots.length || prefetchedSide === side) return;
      prefetchedSide = side;
      preload(side);
    },
    contains: slot => slots.includes(slot),
    retryFailed() {
      if ([...retries.keys()].some(key => failures.get(key) >= 3)) recover();
    },
    focus(key) {
      const index = slots.findIndex(slot => slot.key === key);
      if (index < 0) return false;
      if (active !== key) {
        direction = Math.sign(index - slots.findIndex(slot => slot.key === active));
        active = key;
        prefetchedSide = 0;
        recover();
      }
      return true;
    },
    dispose() {
      disposed = true;
      window.removeEventListener('online', recover);
      for (const controller of pending.values()) controller.abort();
      for (const timer of retries.values()) clearTimeout(timer);
    },
  };
}
