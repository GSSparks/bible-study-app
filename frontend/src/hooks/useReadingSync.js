import { useLayoutEffect, useRef } from 'react';
import { api } from '../api/client.js';
import { position } from './useWorkspaceLayout.js';

function verse(value) {
  const ref = position(value);
  return ref && (ref.includes(':') ? ref : ref + ':1');
}

// One controller per mounted account. Only reader input and deliberate
// navigation call record(). Local workspace changes never imply intent.
export function useReadingSync(user, tab, visible, restore, baseline) {
  const account = user?.syncReadingPosition && user.id;
  const current = useRef(null);
  const controller = useRef(null);
  useLayoutEffect(() => {
    current.current = { tab, visible, restore };
  });

  useLayoutEffect(() => {
    if (!account) {
      if (baseline) baseline.current = undefined;
      return;
    }
    let revision = user.readingRevision;
    let acknowledged = user.readingReference;
    let pending = null;
    let uncertain = false;
    let timer, writing, checking;
    let activity = 0;
    let disposed = false;

    async function flush() {
      clearTimeout(timer);
      timer = null;
      if (disposed || writing || !pending) return;
      if (revision == null || uncertain) return check(false);
      const reference = pending;
      pending = null;
      if (reference === acknowledged) return;
      writing = true;
      try {
        const saved = await api.saveReadingPosition(account, reference, revision);
        if (disposed) return;
        revision = saved.readingRevision;
        if (baseline) baseline.current = revision;
        acknowledged = reference;
      } catch (error) {
        if (error.status === 401 || error.status === 403) disposed = true;
        // A competing reader or an interrupted response invalidates our
        // baseline. Never replay an old write against a fresher revision.
        uncertain = true;
        pending = null;
      } finally {
        writing = false;
        if (pending && !timer) flush();
      }
    }

    async function check(allowRestore = true, initialize = false) {
      if (checking || writing || disposed || (pending && revision != null && !uncertain)) return;
      const before = activity;
      const target = current.current.tab?.id;
      const request = new AbortController();
      checking = request;
      const timeout = setTimeout(() => request.abort(), 8000);
      try {
        const result = await api.getReadingPosition(account, request.signal);
        if (disposed || request.signal.aborted || writing) return;
        if (revision != null && result.readingRevision < revision) return;
        if (revision != null && before !== activity && !uncertain) return;
        const newer = result.readingRevision !== revision;
        uncertain = false;
        revision = result.readingRevision;
        if (baseline) baseline.current = revision;
        acknowledged = result.readingReference;
        const view = current.current;
        if (pending) {
          if (!timer) flush();
          return;
        }
        if (!newer || before !== activity || target !== view.tab?.id || !view.tab?.module) return;
        if (!acknowledged && initialize) {
          pending = verse(view.tab.reference);
          flush();
        } else if (acknowledged && allowRestore && acknowledged !== view.tab.reference) {
          view.restore(acknowledged);
        }
      } catch (error) {
        if (error.status === 401 || error.status === 403) disposed = true;
        if (revision == null || uncertain) pending = null;
      } finally {
        clearTimeout(timeout);
        checking = null;
      }
    }

    function record(value) {
      const reference = verse(value);
      if (!reference || disposed) return;
      activity++;
      pending = reference;
      clearTimeout(timer);
      timer = setTimeout(flush, 2000);
    }

    function onVisibility() {
      if (document.hidden) flush();
      else if (current.current.visible) check();
    }
    function onShow(event) {
      if (event.persisted) onVisibility();
    }
    controller.current = { record, flush, check, interrupt: () => { activity++; } };
    // Cold starts already have the signed-in profile. Enabling in Settings
    // needs a fresh read before deciding whether to seed an empty position.
    if (revision == null) check(true, true);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('pageshow', onShow);
    return () => {
      disposed = true;
      clearTimeout(timer);
      checking?.abort();
      controller.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('pageshow', onShow);
    };
  }, [account]);

  const wasVisible = useRef(visible);
  useLayoutEffect(() => {
    if (visible !== wasVisible.current) {
      if (visible) controller.current?.check();
      else controller.current?.flush();
      wasVisible.current = visible;
    }
  }, [visible]);

  return account ? controller : null;
}
