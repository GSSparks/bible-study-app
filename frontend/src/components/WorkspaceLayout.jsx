import { Fragment, useEffect, useRef, useState } from 'react';
import { useHorizontalScroll } from '../hooks/useHorizontalScroll.js';
import { BookOpen, ScrollText, BookA, GitBranch, Compass, FileText, Search, Link, MapPin, StickyNote, Sparkles, X, ChevronDown, ChevronUp } from 'lucide-react';
import PassageMapsModal from './PassageMapsModal.jsx';

const PANE_ICONS = {
  bible: BookOpen, commentary: ScrollText, dictionary: BookA,
  crossrefs: GitBranch, passageguide: Compass, document: FileText,
  search: Search, links: Link, notes: StickyNote,
};
const PANE_LABELS = {
  bible: 'Bible', commentary: 'Commentary', dictionary: 'Dictionary',
  crossrefs: 'Cross-refs', passageguide: 'Guide', document: 'Docs',
  search: 'Search', links: 'Links', notes: 'Notes', personal_commentary: 'My Commentary',
};
const MOBILE_TAB_TYPES = ['bible', 'commentary', 'dictionary', 'crossrefs', 'passageguide', 'document', 'search', 'links', 'notes', 'personal_commentary'];
// Fixed order for the mobile tab strip — always shows all pane types so the
// strip doubles as the open/close control (replacing the desktop window toggles).
import { api } from '../api/client.js';
import { PANE_TYPES } from '../hooks/useWorkspaceLayout.js';
import { abbreviateTitle } from '../utils/abbreviateTitle.js';
import ReaderPane from './ReaderPane.jsx';
import CommentaryPane from './CommentaryPane.jsx';
import DictionaryPane from './DictionaryPane.jsx';
import CrossRefPane from './CrossRefPane.jsx';
import PassageGuidePane from './PassageGuidePane.jsx';
import SearchResultsPane from './SearchResultsPane.jsx';
import DocumentReader from './DocumentReader.jsx';
import DocumentTabStrip from './DocumentTabStrip.jsx';
import TabStrip from './TabStrip.jsx';
import StrongsDrawer from './StrongsDrawer.jsx';
import VerseDrawer from './VerseDrawer.jsx';
import RefNav from './RefNav.jsx';
import ModulePicker from './ModulePicker.jsx';
import LinksPane from './LinksPane.jsx';
import CellNotePane from './CellNotePane.jsx';
import PersonalCommentaryPane from './PersonalCommentaryPane.jsx';

// ─── Resize handles (shown when not dragging) ─────────────────────────────────

function ColResizeHandle({ onMouseDown }) {
  return (
    <div
      onMouseDown={onMouseDown}
      className="w-1 shrink-0 cursor-col-resize bg-rule hover:bg-brass active:bg-brass"
      title="Drag to resize"
    />
  );
}

function RowResizeHandle({ onMouseDown }) {
  return (
    <div
      onMouseDown={onMouseDown}
      className="h-1 shrink-0 cursor-row-resize bg-rule hover:bg-brass active:bg-brass"
      title="Drag to resize"
    />
  );
}

// ─── Drop zones (shown while a pane is being dragged) ────────────────────────

function RowDropZone({ colId, rowId, position, isActive, onDragOver, onDrop }) {
  return (
    <div
      className={`shrink-0 transition-all duration-75 ${
        isActive ? 'h-2 bg-brass/70' : 'h-0.5 bg-rule/20'
      }`}
      onDragOver={(e) => { e.preventDefault(); onDragOver({ type: 'row', colId, rowId, position }); }}
      onDrop={(e) => { e.preventDefault(); onDrop({ type: 'row', colId, rowId, position }); }}
    />
  );
}

function ColDropZone({ colId, position, isActive, onDragOver, onDrop }) {
  return (
    <div
      className={`shrink-0 flex items-stretch transition-all duration-75 ${isActive ? 'w-8' : 'w-1'}`}
      onDragOver={(e) => { e.preventDefault(); onDragOver({ type: 'col', colId, position }); }}
      onDrop={(e) => { e.preventDefault(); onDrop({ type: 'col', colId, position }); }}
    >
      <div className={`flex-1 ${isActive ? 'bg-brass/40' : 'bg-rule/20'}`} />
    </div>
  );
}

// ─── Individual pane shell ────────────────────────────────────────────────────

function PaneShell({ col, row, shared, layoutOps, primaryBiblePaneId, isDragging, onDragStart, onDragEnd, isMobile }) {
  const comparison = useRef(null);
  const [interlinearMode, setInterlinearMode] = useState(false);
  const bibleTabScrollRef = useHorizontalScroll();

  const {
    focusedReference,
    onNavigate,
    defaultBibleModule,
    auth,
    onAnnotate,
    onAskAboutPassage,
    onPhraseStudy,
    openStrongsInDictionary,
    openTopicalSearch,
    pendingDictKey,
    pendingDictFilter,
    pendingDictTabId,
    onAskAiAboutDocument,
    pendingAiRequest,
    pendingSearch,
    strongsDrawer,
    setStrongsDrawer,
    verseDrawer,
    setVerseDrawer,
    openVerseTab,
    openExternalRef,
    syncFocusedReference,
    commentaryRefreshNonce,
    dictionaryRefreshNonce,
    onPersonalCommentarySaved,
    onPersonalDictionarySaved,
  } = shared;

  const { removePane, splitPane, setPaneType, addTab, removeTab, setActiveTab, swapTabModule,
          setBibleTabReference, addTabParallel, removeTabParallel, swapTabParallel,
          minimizePane, restorePane } = layoutOps;

  const activeTab = row.tabs.find((t) => t.id === row.activeTabId) || null;

  // Keep editors mounted, but fetch linked study content only when visible.
  const visible = !shared.inactiveLayout && (!isMobile || row.id === shared.activeMobilePaneId);
  const linkedReference = visible && !shared.followPaused ? focusedReference : null;
  const paneRef = row.type === 'bible'
    ? (shared.inactiveLayout ? null : activeTab?.reference ?? focusedReference)
    : focusedReference;

  const [hasMaps, setHasMaps] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  useEffect(() => {
    if (row.type !== 'bible' || !paneRef || shared.followPaused) { setHasMaps(false); return; }
    const controller = new AbortController();
    api.getMapsForReference(paneRef, controller.signal)
      .then((maps) => { if (!controller.signal.aborted) setHasMaps(maps.length > 0); })
      .catch(() => { if (!controller.signal.aborted) setHasMaps(false); });
    return () => controller.abort();
  }, [paneRef, row.type, shared.followPaused]);

  function handleBibleNavigate(ref) {
    if (activeTab) setBibleTabReference(col.id, row.id, activeTab.id, ref);
    shared.commitFocus(ref, row.id);
  }

  const tabStripKind =
    ['commentary', 'dictionary'].includes(row.type) ? row.type : undefined;
  const activeModule = activeTab?.module || '';

  const drawerTargetRowId = row.id;

  function onStrongsClick(key, event, morph, wordText, module) {
    setVerseDrawer(null);
    setStrongsDrawer({ key, morph, wordText, module, targetRowId: drawerTargetRowId });
  }

  function onVerseRefClick(osisRef) {
    setStrongsDrawer(null);
    setVerseDrawer({ osisRef, targetRowId: drawerTargetRowId });
  }

  function renderContent() {
    switch (row.type) {
      case 'bible': {
        const activeParallels = activeTab?.parallels || [];
        const allColumns = activeTab
          ? [{ id: `_p_${activeTab.id}`, module: activeTab.module, title: activeTab.title }, ...activeParallels].filter((c) => c.module)
          : [];

        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Tab strip — each tab is an independent position */}
            <div ref={bibleTabScrollRef} className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-rule bg-panel px-1 py-0.5">
              {row.tabs.map((tab) => {
                const isActive = tab.id === row.activeTabId;
                const tabLabel = [tab.title || tab.module, ...(tab.parallels || []).map((p) => p.title || p.module)]
                  .filter(Boolean).map((t) => abbreviateTitle(t, 18)).join(' | ') || 'Bible';
                return (
                  <div
                    key={tab.id}
                    className={`flex shrink-0 items-center rounded text-xs whitespace-nowrap ${
                      isActive ? 'bg-ink text-brass' : 'text-muted'
                    }`}
                  >
                    <button
                      onClick={() => { shared.readingSync?.current?.interrupt(); setActiveTab(col.id, row.id, tab.id); syncFocusedReference(tab.reference || focusedReference); }}
                      className={`px-2 py-1 ${isActive ? '' : 'hover:text-parchment'}`}
                      title={[tab.title || tab.module, ...(tab.parallels || []).map((p) => p.title || p.module)].filter(Boolean).join(' | ') || undefined}
                    >
                      {tabLabel}
                    </button>
                    {row.tabs.length > 1 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isActive) syncFocusedReference(row.tabs.find(t => t.id !== tab.id)?.reference || focusedReference);
                          removeTab(col.id, row.id, tab.id);
                        }}
                        className="px-1.5 py-1 hover:text-red-400"
                        title="Close tab"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
              <ModulePicker
                kind="bible"
                excludeModules={[]}
                label="+"
                title="Open a new tab at a different position"
                onSelect={(module, title) => addTab(col.id, row.id, module, title, paneRef)}
              />
            </div>

            {/* RefNav header — reference for the active tab, with add-parallel button */}
            {activeTab && (
              <div className="flex shrink-0 items-center border-b border-rule bg-panel px-3 py-1.5">
                <RefNav reference={paneRef} onNavigate={handleBibleNavigate} />
                {hasMaps && (
                  <button
                    onClick={() => setMapModalOpen(true)}
                    title="View maps for this passage"
                    className="ml-2 shrink-0 text-verdigris opacity-70 hover:opacity-100"
                  >
                    <MapPin size={13} strokeWidth={2} />
                  </button>
                )}
                <div className="flex-1" />
                <button
                  onClick={() => setInterlinearMode((m) => !m)}
                  title="Toggle interlinear mode"
                  className={`mr-2 rounded border px-2 py-0.5 text-xs transition-colors ${interlinearMode ? 'border-verdigris text-verdigris' : 'border-rule text-muted hover:border-verdigris hover:text-parchment'}`}
                >
                  Interlinear
                </button>
                <ModulePicker
                  kind="bible"
                  excludeModules={[]}
                  label="∥"
                  title="Show a parallel translation alongside this one"
                  onSelect={(module, title) => addTabParallel(col.id, row.id, activeTab.id, module, title)}
                />
              </div>
            )}

            {/* Content — single column: shared scroll; parallel: each column scrolls independently */}
            <div className={`flex min-h-0 flex-1 bg-page${allColumns.length === 1 ? ' overflow-y-auto' : ''}`}>
              <div className="flex min-h-full w-full">
                {!activeTab && <EmptyPaneContent label="No Bible tab open — click + above to add one." />}
                {allColumns.map((item, i) => (
                  <div key={item.id} className={`flex min-w-0 flex-1 flex-col${allColumns.length > 1 ? ' overflow-y-auto' : ''}`}>
                    {allColumns.length > 1 && (
                      <div className="sticky top-0 z-10 flex items-center border-b border-pageBorder bg-page px-3 py-1">
                        <ModulePicker
                          kind="bible"
                          excludeModules={[]}
                          label={abbreviateTitle(item.title || item.module || 'Bible', 18)}
                          title={item.title || item.module || 'Bible'}
                          onSelect={i === 0
                            ? (m, t) => swapTabModule(col.id, row.id, activeTab.id, m, t)
                            : (m, t) => swapTabParallel(col.id, row.id, activeTab.id, item.id, m, t)
                          }
                        />
                        {i > 0 && (
                          <button
                            onClick={() => removeTabParallel(col.id, row.id, activeTab.id, item.id)}
                            className="ml-1 rounded px-1 py-0.5 text-xs text-muted hover:text-red-400"
                            title="Remove parallel"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    )}
                    <ReaderPane
                      module={item.module}
                      reference={paneRef}
                      focusMode
                      noScroll
                      interlinearMode={interlinearMode}
                      onInterlinearToggle={() => setInterlinearMode((m) => !m)}
                      onNavigate={handleBibleNavigate}
                      readingSync={visible && shared.visible !== false && !row.minimized &&
                        row.id === primaryBiblePaneId && i === 0 ? shared.readingSync : null}
                      onScrollNavigate={!visible || shared.visible === false || row.minimized ? null : (ref) => {
                        if (activeTab) setBibleTabReference(col.id, row.id, activeTab.id, ref);
                        shared.onReaderScroll(ref);
                        syncFocusedReference(ref);
                      }}
                      onOpenInTab={(ref) => openVerseTab(item.module, ref)}
                      onStrongsClick={onStrongsClick}
                      onVerseRefClick={onVerseRefClick}
                      onAnnotate={onAnnotate}
                      onAskAboutPassage={onAskAboutPassage}
                      onPhraseStudy={onPhraseStudy}
                      onStudyInCodex={shared.onStudyInCodex}
                      onPersonalCommentarySaved={onPersonalCommentarySaved}
                      onSearchTopical={openTopicalSearch}
                      isLoggedIn={Boolean(auth?.user)}
                    />
                  </div>
                ))}
              </div>
            </div>

            {!isMobile && strongsDrawer?.targetRowId === row.id && (
              <StrongsDrawer
                strongsKey={strongsDrawer.key}
                morph={strongsDrawer.morph}
                wordText={strongsDrawer.wordText}
                module={strongsDrawer.module}
                onClose={() => setStrongsDrawer(null)}
                onNavigateKey={(key) => setStrongsDrawer((prev) => ({ ...prev, key, morph: undefined }))}
                onOpenInDictionary={openStrongsInDictionary}
                onSearchTopical={openTopicalSearch}
              />
            )}
            {!isMobile && verseDrawer?.targetRowId === row.id && (
              <VerseDrawer
                osisRef={verseDrawer.osisRef}
                module={defaultBibleModule}
                onClose={() => setVerseDrawer(null)}
                onOpenInTab={openVerseTab}
              />
            )}
          </div>
        );
      }

      case 'commentary':
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-hidden">
              {row.tabs.length === 0 && <EmptyPaneContent label="No commentaries open — click + above to add one." />}
              {row.tabs.map((tab) => (
                <div key={tab.id} className={tab.id === row.activeTabId ? 'h-full' : 'hidden'}>
                  <CommentaryPane
                    module={tab.module}
                    reference={tab.id === row.activeTabId ? linkedReference : null}
                    bibleModule={defaultBibleModule}
                    onNavigate={onNavigate}
                    onStrongsClick={onStrongsClick}
                    onVerseRefClick={onVerseRefClick}
                    refreshNonce={commentaryRefreshNonce}
                    isLoggedIn={Boolean(auth?.user)}
                  />
                </div>
              ))}
            </div>
            {!isMobile && strongsDrawer?.targetRowId === row.id && (
              <StrongsDrawer
                strongsKey={strongsDrawer.key}
                morph={strongsDrawer.morph}
                wordText={strongsDrawer.wordText}
                module={strongsDrawer.module}
                onClose={() => setStrongsDrawer(null)}
                onNavigateKey={(key) => setStrongsDrawer((prev) => ({ ...prev, key, morph: undefined }))}
                onOpenInDictionary={openStrongsInDictionary}
                onSearchTopical={openTopicalSearch}
              />
            )}
            {!isMobile && verseDrawer?.targetRowId === row.id && (
              <VerseDrawer
                osisRef={verseDrawer.osisRef}
                module={defaultBibleModule}
                onClose={() => setVerseDrawer(null)}
                onOpenInTab={openVerseTab}
              />
            )}
          </div>
        );

      case 'dictionary':
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-hidden">
              {row.tabs.length === 0 && <EmptyPaneContent label="No dictionaries open — click + above to add one." />}
              {row.tabs.map((tab) => (
                <div key={tab.id} className={tab.id === row.activeTabId ? 'h-full' : 'hidden'}>
                  <DictionaryPane
                    comparison={comparison}
                    active={visible && tab.id === row.activeTabId}
                    module={tab.module}
                    focusedReference={visible && tab.id === row.activeTabId ? linkedReference : null}
                    onVerseRefClick={onVerseRefClick}
                    onStrongsClick={onStrongsClick}
                    onOpenInDictionary={openStrongsInDictionary}
                    initialKey={tab.id === pendingDictTabId ? pendingDictKey : null}
                    initialFilter={tab.id === pendingDictTabId ? pendingDictFilter : null}
                    refreshNonce={dictionaryRefreshNonce}
                    isLoggedIn={Boolean(auth?.user)}
                  />
                </div>
              ))}
            </div>
            {!isMobile && strongsDrawer?.targetRowId === row.id && (
              <StrongsDrawer
                strongsKey={strongsDrawer.key}
                morph={strongsDrawer.morph}
                wordText={strongsDrawer.wordText}
                module={strongsDrawer.module}
                onClose={() => setStrongsDrawer(null)}
                onNavigateKey={(key) => setStrongsDrawer((prev) => ({ ...prev, key, morph: undefined }))}
                onOpenInDictionary={openStrongsInDictionary}
                onSearchTopical={openTopicalSearch}
              />
            )}
            {!isMobile && verseDrawer?.targetRowId === row.id && (
              <VerseDrawer
                osisRef={verseDrawer.osisRef}
                module={defaultBibleModule}
                onClose={() => setVerseDrawer(null)}
                onOpenInTab={openVerseTab}
              />
            )}
          </div>
        );

      case 'crossrefs':
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-hidden">
              <CrossRefPane
                reference={linkedReference}
                module={defaultBibleModule}
                onVerseRefClick={onVerseRefClick}
                onNavigate={openExternalRef}
              />
            </div>
            {!isMobile && verseDrawer?.targetRowId === row.id && (
              <VerseDrawer
                osisRef={verseDrawer.osisRef}
                module={defaultBibleModule}
                onClose={() => setVerseDrawer(null)}
                onOpenInTab={openVerseTab}
              />
            )}
          </div>
        );

      case 'passageguide':
        return (
          <div className="min-h-0 flex-1 overflow-hidden">
            <PassageGuidePane
              reference={focusedReference}
              module={defaultBibleModule}
              isLoggedIn={Boolean(auth?.user)}
              pendingAiRequest={pendingAiRequest}
              onPersonalDictionarySaved={onPersonalDictionarySaved}
            />
          </div>
        );

      case 'links':
        return (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-hidden">
              <LinksPane
                focusedReference={linkedReference}
                refreshNonce={commentaryRefreshNonce}
                defaultBibleModule={defaultBibleModule}
                onStrongsClick={onStrongsClick}
                onVerseRefClick={onVerseRefClick}
                isLoggedIn={Boolean(auth?.user)}
              />
            </div>
            {!isMobile && strongsDrawer?.targetRowId === row.id && (
              <StrongsDrawer
                strongsKey={strongsDrawer.key}
                morph={strongsDrawer.morph}
                wordText={strongsDrawer.wordText}
                module={strongsDrawer.module}
                onClose={() => setStrongsDrawer(null)}
                onNavigateKey={(key) => setStrongsDrawer((prev) => ({ ...prev, key, morph: undefined }))}
                onOpenInDictionary={openStrongsInDictionary}
                onSearchTopical={openTopicalSearch}
              />
            )}
            {!isMobile && verseDrawer?.targetRowId === row.id && (
              <VerseDrawer
                osisRef={verseDrawer.osisRef}
                module={defaultBibleModule}
                onClose={() => setVerseDrawer(null)}
                onOpenInTab={openVerseTab}
              />
            )}
          </div>
        );

      case 'search':
        return (
          <div className="min-h-0 flex-1 overflow-hidden">
            <SearchResultsPane
              pendingSearch={pendingSearch}
              onNavigate={onNavigate}
              defaultBibleModule={defaultBibleModule}
            />
          </div>
        );

      case 'document':
        return (
          <div className="min-h-0 flex-1 overflow-hidden">
            {row.tabs.length === 0 && <EmptyPaneContent label="No document open — click + above to open one." />}
            {row.tabs.map((tab) => (
              <div key={tab.id} className={tab.id === row.activeTabId ? 'h-full' : 'hidden'}>
                <DocumentReader
                  documentId={tab.module}
                  isLoggedIn={Boolean(auth?.user)}
                  isAdmin={auth?.user?.role === 'admin'}
                  onAskAI={onAskAiAboutDocument}
                  onRenamed={(updated) => swapTabModule(col.id, row.id, tab.id, updated.id, updated.title)}
                  onDeleted={() => removeTab(col.id, row.id, tab.id)}
                />
              </div>
            ))}
          </div>
        );

      case 'notes':
        return (
          <div className="min-h-0 flex-1 overflow-hidden">
            <CellNotePane visible={visible} key={auth?.user?.id ?? 'guest'} isLoggedIn={Boolean(auth?.user)} focusedReference={linkedReference}
              bibleModule={defaultBibleModule} onNavigate={onNavigate} />
          </div>
        );

      case 'personal_commentary':
        return (
          <div className="min-h-0 flex-1 overflow-hidden">
            <PersonalCommentaryPane
              key={auth?.user?.id ?? 'guest'}
              visible={visible}
              reference={linkedReference}
              onNavigate={onNavigate}
              isLoggedIn={Boolean(auth?.user)}
            />
          </div>
        );

      default:
        return <EmptyPaneContent label={`Unknown pane type: ${row.type}`} />;
    }
  }

  return (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden transition-opacity duration-100 ${isDragging ? 'opacity-30' : ''}`}>
      {/* Chrome row — drag handle (desktop only; useless on touch) */}
      {!isMobile && <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', `${col.id}:${row.id}`);
          // Delay so the browser captures the ghost before opacity change
          setTimeout(() => onDragStart(col.id, row.id), 0);
        }}
        onDragEnd={onDragEnd}
        className="flex shrink-0 cursor-grab items-center border-b border-rule bg-panel px-1 py-0.5 active:cursor-grabbing"
      >
        <span className="px-1 text-xs text-muted">
          {PANE_TYPES.find((p) => p.value === row.type)?.label || row.type}
        </span>
        <div className="flex-1" />
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => row.minimized ? restorePane(col.id, row.id) : minimizePane(col.id, row.id)}
            className="rounded px-1.5 py-1 text-muted hover:bg-ink hover:text-parchment"
            title={row.minimized ? 'Restore pane' : 'Minimize pane'}
          >
            {row.minimized ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
          <button
            onClick={() => removePane(col.id, row.id)}
            className="rounded px-1.5 py-1 text-xs text-muted hover:bg-ink hover:text-red-400"
            title="Close pane"
          >
            ✕
          </button>
        </div>
      </div>}

      {/* Tab strip (only for pane types with tabs; hidden when minimized) */}
      {!row.minimized && row.type === 'document' && (
        <DocumentTabStrip
          tabs={row.tabs}
          activeTabId={row.activeTabId}
          onSetActiveTab={(tabId) => setActiveTab(col.id, row.id, tabId)}
          onCloseTab={(tabId) => removeTab(col.id, row.id, tabId)}
          onSwapTab={(tabId, docId, title) => swapTabModule(col.id, row.id, tabId, docId, title)}
          onAddTab={(docId, title) => addTab(col.id, row.id, docId, title)}
        />
      )}
      {!row.minimized && tabStripKind && (
        <TabStrip
          kind={tabStripKind}
          tabs={row.tabs}
          activeTabId={row.activeTabId}
          onSetActiveTab={(tabId) => setActiveTab(col.id, row.id, tabId)}
          onCloseTab={(tabId) => removeTab(col.id, row.id, tabId)}
          onSwapTabModule={(tabId, module, title) => swapTabModule(col.id, row.id, tabId, module, title)}
          onAddTab={(module, title) => addTab(col.id, row.id, module, title)}
        />
      )}

      {!row.minimized && renderContent()}

      {mapModalOpen && (
        <PassageMapsModal
          reference={paneRef}
          onClose={() => setMapModalOpen(false)}
        />
      )}
    </div>
  );
}

function EmptyPaneContent({ label }) {
  return (
    <div className="flex h-full items-center justify-center bg-page px-6 text-center text-sm text-pageMuted">
      {label}
    </div>
  );
}

// ─── Column ───────────────────────────────────────────────────────────────────

function Column({ col, shared, layoutOps, containerRef, primaryBiblePaneId, dragging, over, onDragOver, onDrop, onPaneDragStart, onPaneDragEnd }) {
  const { resizeRow } = layoutOps;
  const isAnyDragging = dragging !== null;

  function startRowResize(rowId, nextRowId) {
    return (e) => {
      e.preventDefault();
      let lastY = e.clientY;
      function onMove(me) {
        const delta = me.clientY - lastY;
        lastY = me.clientY;
        const height = containerRef.current?.clientHeight || 1;
        resizeRow(col.id, rowId, nextRowId, delta, height);
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    };
  }

  function isRowDZ(rowId, position) {
    return over?.type === 'row' && over.colId === col.id && over.rowId === rowId && over.position === position;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {col.rows.map((row, ri) => (
        <Fragment key={row.id}>
          {/* Separator above each row: resize handle or drop zone */}
          {ri === 0 && isAnyDragging && (
            <RowDropZone
              colId={col.id} rowId={row.id} position="before"
              isActive={isRowDZ(row.id, 'before')}
              onDragOver={onDragOver} onDrop={onDrop}
            />
          )}
          {ri > 0 && !isAnyDragging && !col.rows[ri - 1].minimized && !row.minimized && (
            <RowResizeHandle onMouseDown={startRowResize(col.rows[ri - 1].id, row.id)} />
          )}
          {ri > 0 && isAnyDragging && (
            <RowDropZone
              colId={col.id} rowId={row.id} position="before"
              isActive={isRowDZ(row.id, 'before')}
              onDragOver={onDragOver} onDrop={onDrop}
            />
          )}

          <div className="flex min-h-0 flex-col overflow-hidden" style={row.minimized ? { flex: 'none' } : { flex: row.flex }}>
            <PaneShell
              col={col}
              row={row}
              shared={shared}
              layoutOps={layoutOps}
              primaryBiblePaneId={primaryBiblePaneId}
              isDragging={dragging?.colId === col.id && dragging?.rowId === row.id}
              onDragStart={onPaneDragStart}
              onDragEnd={onPaneDragEnd}
            />
          </div>
        </Fragment>
      ))}

      {/* Drop zone below last row */}
      {isAnyDragging && col.rows.length > 0 && (
        <RowDropZone
          colId={col.id} rowId={col.rows[col.rows.length - 1].id} position="after"
          isActive={isRowDZ(col.rows[col.rows.length - 1].id, 'after')}
          onDragOver={onDragOver} onDrop={onDrop}
        />
      )}
    </div>
  );
}

// ─── WorkspaceLayout ──────────────────────────────────────────────────────────

export default function WorkspaceLayout({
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
  shared,
}) {
  const containerRef = useRef(null);
  const [dragging, setDragging] = useState(null); // { colId, rowId }
  const [over, setOver] = useState(null);
  const [mobilePaneId, setMobilePaneId] = useState(null);
  useEffect(() => {
    if (!shared.pendingDictKey) return;
    const target = columns.flatMap(c => c.rows).find(row => row.tabs?.some(t => t.id === shared.pendingDictTabId));
    if (target) setMobilePaneId(target.id);
  }, [shared.pendingDictKey, shared.pendingDictTabId]);
  // Bible focus follows the wheel immediately. Linked panes only need the
  // final verse. Direct navigation and opening a mobile pane remain immediate.
  const [scrollTarget, setScrollTarget] = useState(null);
  useEffect(() => {
    if (!scrollTarget) return;
    const timer = setTimeout(() => setScrollTarget(null), 150);
    return () => clearTimeout(timer);
  }, [scrollTarget]);
  // Both layouts stay mounted. Only the current breakpoint should drive
  // passage and map requests for the shared Bible tabs.
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const update = () => setDesktop(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const prevPaneIdsRef = useRef(null);
  const touchStartRef = useRef(null);
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [quickNoteError, setQuickNoteError] = useState(null);
  const [quickNoteSaving, setQuickNoteSaving] = useState(false);

  // Flat ordered list of all panes for the mobile view.
  const allPanes = columns.flatMap((col) => col.rows.map((row) => ({ col, row })));
  const activeMobilePaneId = mobilePaneId ?? allPanes[0]?.row.id ?? null;

  // Auto-switch to a newly added pane on mobile; clear stale ID when a pane is removed.
  useEffect(() => {
    const currentIds = new Set(columns.flatMap((col) => col.rows.map((r) => r.id)));
    const prev = prevPaneIdsRef.current;
    if (prev !== null) {
      setMobilePaneId((cur) => {
        if (cur && !currentIds.has(cur)) return null;
        const newId = [...currentIds].find((id) => !prev.has(id));
        return newId ?? cur;
      });
    }
    prevPaneIdsRef.current = currentIds;
  }, [columns]);

  const primaryBiblePaneId = (() => {
    for (const col of columns) {
      for (const row of col.rows) {
        if (row.type === 'bible') return row.id;
      }
    }
    return null;
  })();

  const layoutOps = {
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
    minimizePane,
    restorePane,
  };

  function handlePaneDragStart(colId, rowId) {
    setDragging({ colId, rowId });
  }

  function handlePaneDragEnd() {
    setDragging(null);
    setOver(null);
  }

  function handleDragOver(target) {
    setOver((prev) => {
      if (
        prev?.type === target.type &&
        prev?.colId === target.colId &&
        prev?.rowId === target.rowId &&
        prev?.position === target.position
      ) {
        return prev;
      }
      return target;
    });
  }

  function handleDrop(target) {
    if (!dragging) return;
    const { colId, rowId } = dragging;
    setDragging(null);
    setOver(null);
    if (target.type === 'row') {
      movePane(colId, rowId, target.colId, target.rowId, target.position);
    } else {
      movePane(colId, rowId, target.colId, null, target.position);
    }
  }

  function startColResize(colId, nextColId) {
    return (e) => {
      e.preventDefault();
      let lastX = e.clientX;
      function onMove(me) {
        const delta = me.clientX - lastX;
        lastX = me.clientX;
        const width = containerRef.current?.clientWidth || 1;
        resizeColumn(colId, nextColId, delta, width);
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    };
  }

  function isColDZ(colId, position) {
    return over?.type === 'col' && over.colId === colId && over.position === position;
  }

  const isAnyDragging = dragging !== null;
  const firstCol = columns[0];
  const lastCol = columns[columns.length - 1];

  function handleTouchStart(e) {
    if (e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }

  function handleTouchEnd(e) {
    if (!touchStartRef.current || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy)) return;
    const idx = allPanes.findIndex(({ row }) => row.id === activeMobilePaneId);
    if (dx < 0 && idx < allPanes.length - 1) setMobilePaneId(allPanes[idx + 1].row.id);
    if (dx > 0 && idx > 0) setMobilePaneId(allPanes[idx - 1].row.id);
  }

  async function saveQuickNote() {
    const text = quickNoteText.trim();
    if (!text) { setQuickNoteOpen(false); setQuickNoteText(''); return; }
    setQuickNoteSaving(true);
    setQuickNoteError(null);
    try {
      await api.createNote({ title: null, body: text, reference: shared.focusedReference || null });
      setQuickNoteText('');
      setQuickNoteOpen(false);
    } catch (e) {
      setQuickNoteError(e.message);
    } finally {
      setQuickNoteSaving(false);
    }
  }

  async function handleMobileAiTap() {
    const guidePane = allPanes.find(({ row }) => row.type === 'passageguide');
    if (guidePane) setMobilePaneId(guidePane.row.id);
    if (!shared.focusedReference) return;
    const existing = await api.getSessionsByReference(shared.focusedReference).catch(() => []);
    if (!existing.length) {
      shared.onAskAboutPassage(shared.defaultBibleModule, shared.focusedReference);
    }
  }

  return (
    <div className="h-full min-h-0 overflow-hidden">

      {/* ── Mobile layout: one pane at a time with a scrollable tab strip ── */}
      {(() => {
        const biblePaneId = allPanes.find(({ row }) => row.type === 'bible')?.row.id ?? null;
        // On mobile, navigating a verse reference should also switch the visible pane
        // to Bible so the user sees the result immediately.
        const mobileShared = {
          ...shared,
          inactiveLayout: desktop,
          activeMobilePaneId,
          onReaderScroll: setScrollTarget,
          followPaused: activeMobilePaneId === biblePaneId && scrollTarget === shared.focusedReference,
          onNavigate: (ref) => {
            shared.onNavigate(ref);
            if (biblePaneId) setMobilePaneId(biblePaneId);
          },
        };
        return (
          <div className="relative flex h-full min-h-0 flex-col lg:hidden">
            {/* Pane tab bar — shows all pane types; open ones are highlighted (tap to
                switch), closed ones are dimmed (tap to open). Replaces the desktop
                window-toggle icons which are hidden on mobile. */}
            <div className="flex shrink-0 overflow-x-auto border-b border-rule bg-panel">
              {MOBILE_TAB_TYPES.map((type) => {
                const Icon = PANE_ICONS[type] ?? FileText;
                const openPane = allPanes.find(({ row }) => row.type === type);
                const isOpen = Boolean(openPane);
                const isActive = openPane?.row.id === activeMobilePaneId;
                return (
                  <button
                    key={type}
                    onClick={() => {
                      if (isOpen) {
                        setMobilePaneId(openPane.row.id);
                      } else {
                        const lastCol = columns[columns.length - 1];
                        const lastRow = lastCol.rows[lastCol.rows.length - 1];
                        layoutOps.splitPane(lastCol.id, lastRow.id, type);
                        // mobilePaneId auto-updates via the columns useEffect
                      }
                    }}
                    className={`flex shrink-0 flex-col items-center gap-0.5 px-4 py-2 text-xs transition-colors ${
                      isActive ? 'border-b-2 border-brass text-brass'
                      : isOpen  ? 'text-parchment hover:text-brass'
                      :           'text-muted/50 hover:text-muted'
                    }`}
                    title={isOpen ? PANE_LABELS[type] : `Open ${PANE_LABELS[type]}`}
                  >
                    <Icon size={15} strokeWidth={2} />
                    <span>{PANE_LABELS[type] ?? type}</span>
                  </button>
                );
              })}
            </div>
            {/* Pane position indicator — dots show swipe position when multiple panes open */}
            {allPanes.length > 1 && (
              <div className="flex shrink-0 justify-center gap-2 border-b border-rule bg-panel py-1.5">
                {allPanes.map(({ row }) => (
                  <button
                    key={row.id}
                    onClick={() => setMobilePaneId(row.id)}
                    className={`h-1.5 rounded-full transition-all ${
                      row.id === activeMobilePaneId ? 'w-4 bg-brass' : 'w-1.5 bg-muted/30'
                    }`}
                  />
                ))}
              </div>
            )}
            {/* Pane content — all mounted, CSS toggles visibility. Touch handlers enable swipe-between-panes. */}
            <div
              className="relative min-h-0 flex-1 overflow-hidden"
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            >
              {allPanes.map(({ col, row }) => (
                <div key={row.id} className={`absolute inset-0 flex flex-col ${row.id === activeMobilePaneId ? '' : 'hidden'}`}>
                  <PaneShell
                    col={col} row={row} shared={mobileShared} layoutOps={layoutOps}
                    primaryBiblePaneId={primaryBiblePaneId}
                    isDragging={false} onDragStart={() => {}} onDragEnd={() => {}}
                    isMobile
                  />
                </div>
              ))}
            </div>
            {/* FABs: AI (bottom-left) and quick note (bottom-right); hidden when drawers or note sheet are open */}
            {!quickNoteOpen && !shared.strongsDrawer && !shared.verseDrawer && (
              <div className="pointer-events-none absolute bottom-5 left-0 right-0 z-20 flex items-end justify-between px-4">
                <button
                  className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-ink/90 shadow-lg ring-1 ring-rule"
                  title="Ask AI about this passage"
                  onClick={handleMobileAiTap}
                >
                  <Sparkles size={20} className="text-brass" />
                </button>
                <button
                  className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-brass shadow-lg"
                  title="Quick capture note"
                  onClick={() => { setQuickNoteOpen(true); setQuickNoteError(null); }}
                >
                  <StickyNote size={20} className="text-ink" />
                </button>
              </div>
            )}
            {/* Quick note bottom-sheet */}
            {quickNoteOpen && (
              <div
                className="absolute inset-0 z-40 flex flex-col justify-end bg-ink/60"
                onClick={() => { setQuickNoteOpen(false); setQuickNoteText(''); }}
              >
                <div className="rounded-t-2xl bg-panel p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-semibold text-parchment">Quick Note</span>
                    <div className="flex items-center gap-3">
                      {shared.focusedReference && (
                        <span className="text-xs text-muted">{shared.focusedReference}</span>
                      )}
                      <button onClick={() => { setQuickNoteOpen(false); setQuickNoteText(''); }}>
                        <X size={16} className="text-muted" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    autoFocus
                    className="mb-3 h-32 w-full resize-none rounded border border-rule bg-ink/40 p-2 text-sm text-parchment placeholder:text-muted/60 focus:outline-none focus:ring-1 focus:ring-brass"
                    placeholder="Type your note…"
                    value={quickNoteText}
                    onChange={(e) => setQuickNoteText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') { setQuickNoteOpen(false); setQuickNoteText(''); }
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') saveQuickNote();
                    }}
                  />
                  {quickNoteError && <p className="mb-2 text-xs text-red-400">{quickNoteError}</p>}
                  <button
                    onClick={saveQuickNote}
                    disabled={quickNoteSaving || !quickNoteText.trim()}
                    className="w-full rounded-lg bg-brass py-2.5 text-sm font-semibold text-ink disabled:opacity-40"
                  >
                    {quickNoteSaving ? 'Saving…' : 'Save Note'}
                  </button>
                </div>
              </div>
            )}
            {/* Strong's and verse drawers — rendered as bottom-sheet overlays on mobile
                (suppressed inside PaneShell via isMobile so they don't clip) */}
            {shared.strongsDrawer && (
              <div className="absolute bottom-0 left-0 right-0 z-50 shadow-lg">
                <StrongsDrawer
                  strongsKey={shared.strongsDrawer.key}
                  morph={shared.strongsDrawer.morph}
                  wordText={shared.strongsDrawer.wordText}
                  module={shared.strongsDrawer.module}
                  onClose={() => shared.setStrongsDrawer(null)}
                  onNavigateKey={(key) => shared.setStrongsDrawer((prev) => ({ ...prev, key, morph: undefined }))}
                  onOpenInDictionary={shared.openStrongsInDictionary}
                  onSearchTopical={shared.openTopicalSearch}
                />
              </div>
            )}
            {shared.verseDrawer && (
              <div className="absolute bottom-0 left-0 right-0 z-50 shadow-lg">
                <VerseDrawer
                  osisRef={shared.verseDrawer.osisRef}
                  module={shared.defaultBibleModule}
                  onClose={() => shared.setVerseDrawer(null)}
                  onOpenInTab={shared.openVerseTab}
                />
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Desktop layout: multi-column resizable panes ── */}
      <div ref={containerRef} className="hidden h-full min-h-0 lg:flex overflow-hidden">
      {/* Left-edge column drop zone */}
      {isAnyDragging && (
        <ColDropZone
          colId={firstCol.id} position="new-col-before"
          isActive={isColDZ(firstCol.id, 'new-col-before')}
          onDragOver={handleDragOver} onDrop={handleDrop}
        />
      )}

      {columns.map((col, ci) => (
        <Fragment key={col.id}>
          {/* Between-column separator: resize handle or drop zone */}
          {ci > 0 && !isAnyDragging && (
            <ColResizeHandle onMouseDown={startColResize(columns[ci - 1].id, col.id)} />
          )}
          {ci > 0 && isAnyDragging && (
            <ColDropZone
              colId={col.id} position="new-col-before"
              isActive={isColDZ(col.id, 'new-col-before')}
              onDragOver={handleDragOver} onDrop={handleDrop}
            />
          )}

          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden" style={{ flex: col.flex }}>
            <Column
              col={col}
              shared={{ ...shared, inactiveLayout: !desktop, onReaderScroll: setScrollTarget,
                followPaused: scrollTarget !== null && scrollTarget === shared.focusedReference }}
              layoutOps={layoutOps}
              containerRef={containerRef}
              primaryBiblePaneId={primaryBiblePaneId}
              dragging={dragging}
              over={over}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onPaneDragStart={handlePaneDragStart}
              onPaneDragEnd={handlePaneDragEnd}
            />
          </div>
        </Fragment>
      ))}

      {/* Right-edge column drop zone */}
      {isAnyDragging && (
        <ColDropZone
          colId={lastCol.id} position="new-col-after"
          isActive={isColDZ(lastCol.id, 'new-col-after')}
          onDragOver={handleDragOver} onDrop={handleDrop}
        />
      )}

      {/* Add column buttons — hidden while dragging to avoid accidental clicks */}
      {!isAnyDragging && (
        <div className="flex shrink-0 self-stretch flex-col border-l border-rule divide-y divide-rule">
          <button
            onClick={() => addColumn('commentary')}
            className="flex flex-1 items-center bg-panel/50 px-1.5 text-sm text-muted hover:bg-panel hover:text-parchment"
            title="Add Commentary column"
          >
            +
          </button>
          <button
            onClick={() => addColumn('links')}
            className="flex flex-1 items-center bg-panel/50 px-1.5 text-label text-muted hover:bg-panel hover:text-parchment"
            title="Add Resource Links panel"
          >
            ≡
          </button>
        </div>
      )}
      </div>{/* end desktop layout */}

    </div>
  );
}
