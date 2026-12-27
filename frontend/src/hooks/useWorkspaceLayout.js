import { useLayoutEffect, useRef, useState } from 'react';
import { BIBLE_BOOKS } from '../utils/bibleBooks.js';

const DEFAULT_REFERENCE = 'John 3:16';
export const HISTORY_LIMIT = 100;

let nextId = 1;
function uid() { return `wp-${nextId++}`; }

export const PANE_TYPES = [
  { value: 'bible', label: 'Bible', moduleType: 'BIBLE' },
  { value: 'commentary', label: 'Commentary', moduleType: 'COMMENTARY' },
  { value: 'dictionary', label: 'Dictionary', moduleType: 'DICT' },
  { value: 'crossrefs', label: 'Cross-References', moduleType: null },
  { value: 'passageguide', label: 'Passage Guide', moduleType: null },
  { value: 'links', label: 'Resource Links', moduleType: null },
  { value: 'document', label: 'Documents', moduleType: 'document' },
  { value: 'search', label: 'Search Results', moduleType: null },
  { value: 'notes', label: 'Notes', moduleType: null },
  { value: 'personal_commentary', label: 'My Commentary', moduleType: null },
];

function makeTab(module = '', title = '') {
  return { id: uid(), module, title, reference: null, parallels: [] };
}

function makePane(type = 'bible', preferred) {
  const needsTabs = ['bible', 'commentary', 'dictionary', 'document'].includes(type);
  const tabs = needsTabs ? [makeTab()] : [];
  if (type === 'bible') {
    tabs[0].module = preferred?.name || '';
    tabs[0].title = preferred?.description || tabs[0].module;
    tabs[0].reference = DEFAULT_REFERENCE;
  }
  return { id: uid(), type, tabs, activeTabId: tabs[0]?.id ?? null, flex: 1, minimized: false, savedFlex: null, reference: null };
}

function makeColumn(type = 'bible', flex = 1, preferred) {
  return { id: uid(), flex, rows: [makePane(type, preferred)] };
}

function defaultLayout(preferred) {
  return [makeColumn('bible', 1, preferred), makeColumn('commentary', 0.65)];
}

// ReaderPane resolves missing verses against the actual edition.
export function position(value) {
  const m = typeof value === 'string' && value.trim().match(/^(.+?) (\d+)(?::(\d+))?(?:[-–]\d+)?$/);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const book = BIBLE_BOOKS.find(b => b.osis.toLowerCase() === name || b.name.toLowerCase() === name);
  if (!book || +m[2] < 1 || +m[2] > book.chapters || (m[3] && (+m[3] < 1 || +m[3] > 999))) return null;
  return book.osis + ' ' + Number(m[2]) + (m[3] ? ':' + Number(m[3]) : '');
}

function loadFromStorage(key, modules, preferred) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    // Legacy keys had no owner. Reuse pane geometry, never history or content.
    const parsed = saved ? saved.columns : JSON.parse(localStorage.getItem('workspace-layout-v1'));
    if (!Array.isArray(parsed) || !parsed.length || parsed.some(c => !c.rows.length)) return null;
    const installed = new Map(modules?.map(m => [m.name, m]));
    const columns = parsed.map((col) => ({
      flex: col.flex,
      id: uid(),
      rows: col.rows.map((row) => {
        const type = row.type === 'aichat' ? 'passageguide' : row.type;
        if (!PANE_TYPES.some(p => p.value === type)) throw Error('Unknown pane');
        if (!saved) return { ...makePane(type, preferred), flex: row.flex, minimized: row.minimized };
        const tabs = row.tabs.map((tab) => {
          if (typeof tab.module !== 'string' || typeof tab.title !== 'string') throw Error('Invalid tab');
          if (row.type !== 'bible') return makeTab(tab.module, tab.title);
          const mod = installed.get(tab.module) || preferred;
          const current = modules ? makeTab(mod?.name, mod?.description || mod?.name) : makeTab(tab.module, tab.title);
          current.reference = position(tab.reference);
          current.parallels = (tab.parallels || [])
            .filter(p => typeof p?.module === 'string' && typeof p.title === 'string' && (!modules || installed.has(p.module)))
            .map(p => ({ id: uid(), module: p.module, title: p.title }));
          return current;
        });
        const idx = typeof row.activeTabIndex === 'number' ? row.activeTabIndex : 0;
        const activeTabId = tabs[idx]?.id ?? tabs[0]?.id ?? null;
        return { ...row, id: uid(), type, tabs, activeTabId, minimized: row.minimized ?? false, savedFlex: row.savedFlex ?? null, reference: row.reference ?? null };
      }),
    }));
    const bibles = columns.flatMap(c => c.rows).filter(r => r.type === 'bible');
    const active = bibles
      .map(r => r.tabs.find(t => t.id === r.activeTabId)?.reference).filter(Boolean);
    const focus = position(saved?.focus);
    const reference = active.includes(focus) ? focus : active[0] || focus || DEFAULT_REFERENCE;
    for (const row of bibles) {
      for (const tab of row.tabs) tab.reference ??= reference;
    }
    const history = saved?.history;
    const entries = history?.entries;
    const valid = Array.isArray(entries) && entries.length <= HISTORY_LIMIT && Number.isInteger(history.index)
      && entries[history.index] && entries.every(position);
    return { columns, reference, history: valid ? history : null, readingRevision: saved?.readingRevision };
  } catch {
    return null;
  }
}

function saveToStorage(key, columns, focus, history, readingRevision) {
  try {
    const slim = columns.map((col) => ({
      flex: col.flex,
      rows: col.rows.map((row) => ({
        type: row.type,
        flex: row.flex,
        minimized: row.minimized ?? false,
        savedFlex: row.savedFlex ?? null,
        tabs: row.tabs.map(({ module, title, reference, parallels }) => ({
          module,
          title,
          reference: position(reference),
          parallels: (parallels || []).map(({ module: pm, title: pt }) => ({ module: pm, title: pt })),
        })),
        activeTabIndex: row.tabs.findIndex((t) => t.id === row.activeTabId),
        reference: row.reference ?? null,
      })),
    }));
    localStorage.setItem(key, JSON.stringify({ columns: slim, focus: position(focus), history, readingRevision }));
  } catch {}
}

export function useWorkspaceLayout(key, modules, preferred, visible, resume, revision) {
  const [initial] = useState(() => {
    const saved = loadFromStorage(key, modules, preferred);
    const reference = position(resume);
    if (!reference || saved?.readingRevision === revision?.current) return saved;
    // Apply before mounting the reader so we only fetch the requested chapter.
    const columns = saved?.columns ?? defaultLayout(preferred);
    const row = columns.flatMap(c => c.rows).find(r => r.type === 'bible');
    const tab = row?.tabs.find(t => t.id === row.activeTabId);
    if (!tab?.module) return saved;
    tab.reference = reference;
    return { ...saved, columns, reference };
  });
  const [columns, update] = useState(() => initial?.columns || defaultLayout(preferred));
  const [focusedReference, setFocusedReference] = useState(initial?.reference || DEFAULT_REFERENCE);
  const [navHistory, setNavHistory] = useState(() => initial?.history || { entries: [focusedReference], index: 0 });

  // Only dirty sessions write. An idle browser tab must not replace another
  // tab's latest position on pagehide or during StrictMode effect replay.
  const previous = useRef({ columns, focusedReference, navHistory });
  const pending = useRef(null);
  function flush() {
    pending.current?.();
    pending.current = null;
  }

  useLayoutEffect(() => {
    function hide() { if (document.hidden) flush(); }
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  useLayoutEffect(() => {
    const prev = previous.current;
    if (prev.columns !== columns || prev.focusedReference !== focusedReference || prev.navHistory !== navHistory) {
      previous.current = { columns, focusedReference, navHistory };
      pending.current = () => saveToStorage(key, columns, focusedReference, navHistory, revision?.current);
    }
    if (!pending.current) return;
    if (!visible || document.hidden) return flush();
    const timer = setTimeout(flush, 200);
    return () => clearTimeout(timer);
  }, [key, columns, focusedReference, navHistory, visible]);

  function addColumn(type = 'commentary') {
    update((cols) => [...cols, makeColumn(type, 0.65)]);
  }

  function removePane(colId, rowId) {
    update((cols) => {
      const col = cols.find((c) => c.id === colId);
      if (!col) return cols;
      if (col.rows.length === 1) {
        // Remove the whole column if it's the last pane, but keep at least one column
        const next = cols.filter((c) => c.id !== colId);
        return next.length > 0 ? next : cols;
      }
      return cols.map((c) =>
        c.id === colId ? { ...c, rows: c.rows.filter((r) => r.id !== rowId) } : c
      );
    });
  }

  function splitPane(colId, rowId, type = 'crossrefs') {
    const newPane = makePane(type, preferred);
    if (type === 'bible') newPane.tabs[0].reference = focusedReference;
    update((cols) =>
      cols.map((col) => {
        if (col.id !== colId) return col;
        const idx = col.rows.findIndex((r) => r.id === rowId);
        if (idx === -1) return col;
        const rows = [...col.rows];
        rows.splice(idx + 1, 0, newPane);
        return { ...col, rows };
      })
    );
    return newPane.id;
  }

  function setPaneType(colId, rowId, type) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId
          ? col
          : {
              ...col,
              rows: col.rows.map((row) => {
                if (row.id !== rowId) return row;
                const needsTabs = ['bible', 'commentary', 'dictionary', 'document'].includes(type);
                const tabs = needsTabs && row.tabs.length === 0 ? [makeTab()] : row.tabs;
                const activeTabId = needsTabs
                  ? (tabs.find((t) => t.id === row.activeTabId) ? row.activeTabId : tabs[0]?.id ?? null)
                  : null;
                return { ...row, type, tabs, activeTabId };
              }),
            }
      )
    );
  }

  function resizeColumn(colId, nextColId, pixelDelta, containerWidth) {
    if (containerWidth <= 0) return;
    update((cols) => {
      const ci = cols.findIndex((c) => c.id === colId);
      const ni = cols.findIndex((c) => c.id === nextColId);
      if (ci === -1 || ni === -1) return cols;
      const totalFlex = cols.reduce((s, c) => s + c.flex, 0);
      const deltaFlex = (pixelDelta / containerWidth) * totalFlex;
      const MIN = 0.15;
      const aFlex = cols[ci].flex + deltaFlex;
      const bFlex = cols[ni].flex - deltaFlex;
      if (aFlex < MIN || bFlex < MIN) return cols;
      return cols.map((c) => {
        if (c.id === colId) return { ...c, flex: aFlex };
        if (c.id === nextColId) return { ...c, flex: bFlex };
        return c;
      });
    });
  }

  function resizeRow(colId, rowId, nextRowId, pixelDelta, containerHeight) {
    if (containerHeight <= 0) return;
    update((cols) =>
      cols.map((col) => {
        if (col.id !== colId) return col;
        const ri = col.rows.findIndex((r) => r.id === rowId);
        const ni = col.rows.findIndex((r) => r.id === nextRowId);
        if (ri === -1 || ni === -1) return col;
        const totalFlex = col.rows.reduce((s, r) => s + r.flex, 0);
        const deltaFlex = (pixelDelta / containerHeight) * totalFlex;
        const MIN = 0.1;
        const aFlex = col.rows[ri].flex + deltaFlex;
        const bFlex = col.rows[ni].flex - deltaFlex;
        if (aFlex < MIN || bFlex < MIN) return col;
        const rows = col.rows.map((r) => {
          if (r.id === rowId) return { ...r, flex: aFlex };
          if (r.id === nextRowId) return { ...r, flex: bFlex };
          return r;
        });
        return { ...col, rows };
      })
    );
  }

  function addTab(colId, rowId, module, title, initialReference = null) {
    const tab = { ...makeTab(module, title), reference: initialReference };
    update((cols) =>
      cols.map((col) =>
        col.id !== colId
          ? col
          : {
              ...col,
              rows: col.rows.map((row) => {
                if (row.id !== rowId) return row;
                return { ...row, tabs: [...row.tabs, tab], activeTabId: tab.id };
              }),
            }
      )
    );
    return tab.id;
  }

  function removeTab(colId, rowId, tabId) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId
          ? col
          : {
              ...col,
              rows: col.rows.map((row) => {
                if (row.id !== rowId) return row;
                const tabs = row.tabs.filter((t) => t.id !== tabId);
                const activeTabId =
                  row.activeTabId === tabId ? (tabs[0]?.id ?? null) : row.activeTabId;
                return { ...row, tabs, activeTabId };
              }),
            }
      )
    );
  }

  function setActiveTab(colId, rowId, tabId) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId
          ? col
          : {
              ...col,
              rows: col.rows.map((row) =>
                row.id === rowId ? { ...row, activeTabId: tabId } : row
              ),
            }
      )
    );
  }

  function movePane(fromColId, fromRowId, toColId, toRowId, position) {
    update((cols) => {
      const fromCol = cols.find((c) => c.id === fromColId);
      if (!fromCol) return cols;
      const fromRow = fromCol.rows.find((r) => r.id === fromRowId);
      if (!fromRow) return cols;

      // No-op: dropping before/after itself
      if ((position === 'before' || position === 'after') && fromColId === toColId && fromRowId === toRowId) {
        return cols;
      }

      // Remove from source column
      const afterRemoval = cols.map((col) =>
        col.id !== fromColId ? col : { ...col, rows: col.rows.filter((r) => r.id !== fromRowId) }
      );

      // Drop empty columns, but never go below 1
      const nonEmpty = afterRemoval.filter((c) => c.rows.length > 0);
      const pruned = nonEmpty.length > 0 ? nonEmpty : [afterRemoval[0]];

      if (position === 'new-col-before' || position === 'new-col-after') {
        const targetIdx = pruned.findIndex((c) => c.id === toColId);
        const newCol = { id: uid(), flex: 0.65, rows: [{ ...fromRow, flex: 1 }] };
        if (targetIdx === -1) return [...pruned, newCol];
        const result = [...pruned];
        result.splice(position === 'new-col-before' ? targetIdx : targetIdx + 1, 0, newCol);
        return result;
      }

      return pruned.map((col) => {
        if (col.id !== toColId) return col;
        const targetIdx = col.rows.findIndex((r) => r.id === toRowId);
        const insertIdx =
          targetIdx === -1
            ? col.rows.length
            : position === 'before'
            ? targetIdx
            : targetIdx + 1;
        const newRows = [...col.rows];
        newRows.splice(insertIdx, 0, fromRow);
        return { ...col, rows: newRows };
      });
    });
  }

  function minimizePane(colId, rowId) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId ? col : {
          ...col,
          rows: col.rows.map((row) =>
            row.id !== rowId ? row : { ...row, minimized: true, savedFlex: row.flex }
          ),
        }
      )
    );
  }

  function restorePane(colId, rowId) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId ? col : {
          ...col,
          rows: col.rows.map((row) =>
            row.id !== rowId ? row : { ...row, minimized: false, flex: row.savedFlex ?? row.flex }
          ),
        }
      )
    );
  }

  function setBibleTabReference(colId, rowId, tabId, ref) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId ? col : {
          ...col,
          rows: col.rows.map((row) =>
            row.id !== rowId ? row : {
              ...row,
              tabs: row.tabs.map((t) => t.id !== tabId ? t : { ...t, reference: ref }),
            }
          ),
        }
      )
    );
  }

  function addTabParallel(colId, rowId, tabId, module, title) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId ? col : {
          ...col,
          rows: col.rows.map((row) =>
            row.id !== rowId ? row : {
              ...row,
              tabs: row.tabs.map((t) =>
                t.id !== tabId ? t : {
                  ...t,
                  parallels: [...(t.parallels || []), { id: uid(), module, title }],
                }
              ),
            }
          ),
        }
      )
    );
  }

  function removeTabParallel(colId, rowId, tabId, parallelId) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId ? col : {
          ...col,
          rows: col.rows.map((row) =>
            row.id !== rowId ? row : {
              ...row,
              tabs: row.tabs.map((t) =>
                t.id !== tabId ? t : {
                  ...t,
                  parallels: (t.parallels || []).filter((p) => p.id !== parallelId),
                }
              ),
            }
          ),
        }
      )
    );
  }

  function swapTabParallel(colId, rowId, tabId, parallelId, module, title) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId ? col : {
          ...col,
          rows: col.rows.map((row) =>
            row.id !== rowId ? row : {
              ...row,
              tabs: row.tabs.map((t) =>
                t.id !== tabId ? t : {
                  ...t,
                  parallels: (t.parallels || []).map((p) =>
                    p.id !== parallelId ? p : { ...p, module, title }
                  ),
                }
              ),
            }
          ),
        }
      )
    );
  }

  function swapTabModule(colId, rowId, tabId, module, title) {
    update((cols) =>
      cols.map((col) =>
        col.id !== colId
          ? col
          : {
              ...col,
              rows: col.rows.map((row) =>
                row.id !== rowId
                  ? row
                  : {
                      ...row,
                      tabs: row.tabs.map((t) =>
                        t.id === tabId ? { ...t, module, title } : t
                      ),
                    }
              ),
            }
      )
    );
  }

  return {
    focusedReference, setFocusedReference, navHistory, setNavHistory,
    columns,
    addColumn,
    removePane,
    splitPane,
    setPaneType,
    resizeColumn,
    resizeRow,
    addTab,
    removeTab,
    setActiveTab,
    swapTabModule,
    setBibleTabReference,
    addTabParallel,
    removeTabParallel,
    swapTabParallel,
    movePane,
    minimizePane,
    restorePane,
  };
}
