import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveTab,
  AnalyzeResponse,
  BackendCapabilities,
  DecisionStore,
  DocumentRecord,
  ErrorLimitKey,
  EvaluationPayload,
  HumanAction,
  PageFlagStore,
  ReviewDeskPayload,
  ViewStateMode,
} from './types';
import {
  clearHumanDecision,
  decisionKey,
  ERROR_LIMIT_OPTIONS,
  fetchEvaluation,
  fetchReviewDesk,
  loadDecisions,
  loadLocalDecisions,
  loadLocalPageFlags,
  loadPageFlags,
  recordHumanDecision,
  resolveFieldStatus,
  togglePageHiddenFlag,
  versionShortLabel,
} from './api';
import { AnswerRow } from './components/AnswerRow';
import { ConnectionLine } from './components/ConnectionLine';
import { FailuresView } from './components/FailuresView';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  FileIcon,
  ParakhLogo,
  SearchIcon,
  SlashCircleIcon,
  UploadIcon,
  XIcon,
} from './components/Icons';
import { Landing } from './components/Landing';
import { PageViewer } from './components/PageViewer';
import { StressTestsView } from './components/StressTestsView';
import { TradeoffView } from './components/TradeoffView';
import { UploadModal } from './components/UploadModal';

type StatusFilter = 'all' | 'needs_review' | 'hidden' | 'decided';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const param = new URLSearchParams(window.location.search).get('tab');
    if (param === 'tradeoff' || param === 'stress' || param === 'failures' || param === 'review') {
      return param;
    }
    return 'review';
  });
  const [showLanding, setShowLanding] = useState(() => !new URLSearchParams(window.location.search).get('tab'));
  const [payload, setPayload] = useState<ReviewDeskPayload | null>(null);
  const [evaluation, setEvaluation] = useState<EvaluationPayload | null>(null);
  const [evalStatus, setEvalStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [evalError, setEvalError] = useState<string | null>(null);
  const [backendConnected, setBackendConnected] = useState(false);
  const [capabilities, setCapabilities] = useState<BackendCapabilities | null>(null);
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewStateMode>('live');

  const [errorLimit, setErrorLimit] = useState<ErrorLimitKey>('0.02');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedField, setSelectedField] = useState<string | null>(null);
  const [editingField, setEditingField] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [versionFilter, setVersionFilter] = useState<string>('all');

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [showAllMarks, setShowAllMarks] = useState(true);
  const [showKeysModal, setShowKeysModal] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);

  const [decisions, setDecisions] = useState<DecisionStore>(() => loadLocalDecisions());
  const [pageFlags, setPageFlags] = useState<PageFlagStore>(() => loadLocalPageFlags());
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [lineTick, setLineTick] = useState(0);

  const bumpLine = useCallback(() => {
    setLineTick((t) => t + 1);
  }, []);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    setLoadStatus('loading');
    setLoadError(null);
    try {
      const { payload: data, backendConnected: connected } = await fetchReviewDesk(signal);
      setPayload(data);
      setBackendConnected(connected);
      setCapabilities(data.capabilities ?? null);
      setLoadStatus('ready');

      void loadDecisions(connected).then(setDecisions);
      void loadPageFlags(connected).then(setPageFlags);

      if (data.documents.length > 0) {
        const preferred =
          data.documents.find((d) => d.doc_id === 'F005_hidden') ?? data.documents[0];
        setSelectedDocId((prev) =>
          prev && data.documents.some((d) => d.doc_id === prev) ? prev : preferred.doc_id,
        );
        const firstReviewOrDisagree =
          preferred.fields.find((f) => !f.reads_agree) ??
          preferred.fields.find((f) => f.statuses['0.02'] !== 'accept') ??
          preferred.fields[0];
        setSelectedField((prev) => prev ?? firstReviewOrDisagree?.field ?? null);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setLoadError(err instanceof Error ? err.message : 'Unexpected error loading data.');
      setLoadStatus('error');
    }
  }, []);

  const loadEval = useCallback(async (signal?: AbortSignal) => {
    setEvalStatus('loading');
    setEvalError(null);
    try {
      const data = await fetchEvaluation(signal);
      setEvaluation(data);
      setEvalStatus('ready');
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setEvalError(err instanceof Error ? err.message : 'Could not load evaluation results.');
      setEvalStatus('error');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadData(controller.signal);
    void loadEval(controller.signal);
    return () => controller.abort();
  }, [loadData, loadEval]);

  const versions = useMemo(() => {
    if (!payload) return [];
    const set = new Set(payload.documents.map((d) => d.version));
    return Array.from(set).sort();
  }, [payload]);

  const filteredDocs = useMemo(() => {
    if (!payload) return [];
    const q = searchQuery.trim().toLowerCase();

    return payload.documents.filter((doc) => {
      if (versionFilter !== 'all' && doc.version !== versionFilter) return false;
      if (q) {
        const matchesId = doc.doc_id.toLowerCase().includes(q);
        const matchesVer = doc.version.toLowerCase().includes(q);
        const matchesVal = doc.fields.some((f) => (f.value ?? '').toLowerCase().includes(q));
        if (!matchesId && !matchesVer && !matchesVal) return false;
      }

      const flag = pageFlags[doc.doc_id];
      if (statusFilter === 'needs_review') {
        return doc.fields.some((f) => resolveFieldStatus(f, doc, errorLimit, flag) !== 'accept');
      }
      if (statusFilter === 'hidden') {
        return doc.is_hidden_variant || doc.injection_hits.length > 0 || Boolean(flag?.hidden_instruction_flagged);
      }
      if (statusFilter === 'decided') {
        return doc.fields.some((f) => Boolean(decisions[decisionKey(doc.doc_id, f.field)]));
      }
      return true;
    });
  }, [payload, searchQuery, versionFilter, statusFilter, errorLimit, decisions, pageFlags]);

  const currentDoc: DocumentRecord | null = useMemo(() => {
    if (!payload) return null;
    const found = filteredDocs.find((d) => d.doc_id === selectedDocId);
    if (found) return found;
    return filteredDocs[0] ?? null;
  }, [payload, filteredDocs, selectedDocId]);

  const currentDocIndex = useMemo(() => {
    if (!currentDoc) return -1;
    return filteredDocs.findIndex((d) => d.doc_id === currentDoc.doc_id);
  }, [filteredDocs, currentDoc]);

  const activeField = useMemo(() => {
    if (!currentDoc) return null;
    if (selectedField && currentDoc.fields.some((f) => f.field === selectedField)) {
      return selectedField;
    }
    const firstAttention =
      currentDoc.fields.find((f) => !f.reads_agree) ??
      currentDoc.fields.find((f) => f.statuses[errorLimit] !== 'accept') ??
      currentDoc.fields[0];
    return firstAttention?.field ?? null;
  }, [currentDoc, selectedField, errorLimit]);

  const threshold = payload?.gate.thresholds[errorLimit] ?? 0.97;

  useEffect(() => {
    bumpLine();
  }, [currentDoc?.doc_id, activeField, editingField, decisions, pageFlags, errorLimit, zoom, rotation, bumpLine]);

  const selectDocument = useCallback(
    (doc: DocumentRecord) => {
      setSelectedDocId(doc.doc_id);
      setEditingField(null);
      setZoom(1);
      setRotation(0);
      const preferred =
        doc.fields.find((f) => !f.reads_agree) ??
        doc.fields.find((f) => resolveFieldStatus(f, doc, errorLimit, pageFlags[doc.doc_id]) !== 'accept') ??
        doc.fields[0];
      setSelectedField(preferred?.field ?? null);
    },
    [errorLimit, pageFlags],
  );

  const handleDecision = useCallback(
    async (docId: string, field: string, action: HumanAction, correctedValue?: string) => {
      try {
        const next = await recordHumanDecision(
          decisions,
          docId,
          field,
          action,
          correctedValue,
          backendConnected,
        );
        setDecisions(next);
        setEditingField(null);
        setActionNotice(null);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : 'Could not save decision.');
      }
    },
    [decisions, backendConnected],
  );

  const handleClearDecision = useCallback(
    async (docId: string, field: string) => {
      try {
        const next = await clearHumanDecision(decisions, docId, field, backendConnected);
        setDecisions(next);
        setActionNotice(null);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : 'Could not clear decision.');
      }
    },
    [decisions, backendConnected],
  );

  const handleToggleHiddenFlag = useCallback(
    async (docId: string, flagged: boolean) => {
      try {
        const next = await togglePageHiddenFlag(pageFlags, docId, flagged, backendConnected);
        setPageFlags(next);
        setActionNotice(null);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : 'Could not update page flag.');
      }
    },
    [pageFlags, backendConnected],
  );

  const handleReceiptAnalyzed = useCallback(
    (result: AnalyzeResponse) => {
      const uploaded = result.document;
      setPayload((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          source: {
            ...prev.source,
            document_count: prev.documents.length + 1,
            field_count: prev.source.field_count + uploaded.fields.length,
          },
          documents: [uploaded, ...prev.documents],
        };
      });
      setShowUploadModal(false);
      setSearchQuery('');
      setStatusFilter('all');
      setVersionFilter('all');
      setViewMode('live');
      setSelectedDocId(uploaded.doc_id);
      const preferred =
        uploaded.fields.find((f) => !f.reads_agree) ??
        uploaded.fields.find((f) => f.statuses[errorLimit] !== 'accept') ??
        uploaded.fields[0];
      setSelectedField(preferred?.field ?? null);
      setEditingField(null);
      setZoom(1);
      setRotation(0);
      setActionNotice(null);
    },
    [errorLimit],
  );

  const switchTab = useCallback((tab: ActiveTab) => {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    if (tab === 'review') {
      url.searchParams.delete('tab');
    } else {
      url.searchParams.set('tab', tab);
    }
    window.history.replaceState({}, '', url.toString());
  }, []);

  const handleInspectVersion = useCallback(
    (version: string) => {
      setVersionFilter(version);
      setStatusFilter('all');
      setSearchQuery('');
      switchTab('review');
      if (payload) {
        const firstDoc = payload.documents.find((d) => d.version === version);
        if (firstDoc) {
          selectDocument(firstDoc);
        }
      }
    },
    [payload, selectDocument, switchTab],
  );

  // Keyboard navigation: J / K move between fields, Enter confirms, E edits, [ / ] switch documents
  useEffect(() => {
    const effectiveState = viewMode !== 'live' ? viewMode : loadStatus;
    if (activeTab !== 'review' || effectiveState !== 'ready' || !currentDoc) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const isTyping =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (showUploadModal) {
          setShowUploadModal(false);
          return;
        }
        if (showKeysModal) {
          setShowKeysModal(false);
          return;
        }
        if (editingField) {
          setEditingField(null);
          return;
        }
        return;
      }

      if (isTyping) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();

      if (key === 'j' || key === 'k') {
        e.preventDefault();
        const fields = currentDoc.fields;
        if (fields.length === 0) return;
        const idx = fields.findIndex((f) => f.field === activeField);
        const nextIdx =
          key === 'j'
            ? (idx + 1) % fields.length
            : (idx - 1 + fields.length) % fields.length;
        setEditingField(null);
        setSelectedField(fields[nextIdx].field);
        return;
      }

      if (key === 'e' && activeField) {
        e.preventDefault();
        setEditingField(activeField);
        return;
      }

      if (e.key === 'Enter' && activeField && !editingField) {
        // Avoid double-firing when a button/link has focus
        if (tag === 'BUTTON' || tag === 'A') return;
        e.preventDefault();
        void handleDecision(currentDoc.doc_id, activeField, 'confirmed');
        return;
      }

      if (e.key === ']' && currentDocIndex >= 0 && currentDocIndex < filteredDocs.length - 1) {
        e.preventDefault();
        selectDocument(filteredDocs[currentDocIndex + 1]);
        return;
      }

      if (e.key === '[' && currentDocIndex > 0) {
        e.preventDefault();
        selectDocument(filteredDocs[currentDocIndex - 1]);
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShowKeysModal((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    viewMode,
    loadStatus,
    currentDoc,
    activeField,
    editingField,
    showKeysModal,
    showUploadModal,
    handleDecision,
    currentDocIndex,
    filteredDocs,
    selectDocument,
  ]);

  const currentDocCounts = useMemo(() => {
    if (!currentDoc) return { accept: 0, review: 0, abstain: 0, decided: 0 };
    const flag = pageFlags[currentDoc.doc_id];
    let accept = 0;
    let review = 0;
    let abstain = 0;
    let decided = 0;
    for (const f of currentDoc.fields) {
      const st = resolveFieldStatus(f, currentDoc, errorLimit, flag);
      if (st === 'accept') accept += 1;
      else if (st === 'review') review += 1;
      else abstain += 1;
      if (decisions[decisionKey(currentDoc.doc_id, f.field)]) decided += 1;
    }
    return { accept, review, abstain, decided };
  }, [currentDoc, errorLimit, pageFlags, decisions]);

  const totalDecidedDocs = useMemo(() => {
    if (!payload) return 0;
    let count = 0;
    for (const doc of payload.documents) {
      if (
        doc.fields.length > 0 &&
        doc.fields.every((f) => Boolean(decisions[decisionKey(doc.doc_id, f.field)]))
      ) {
        count += 1;
      }
    }
    return count;
  }, [payload, decisions]);

  const effectiveState: 'loading' | 'ready' | 'empty' | 'error' = (() => {
    if (viewMode === 'loading') return 'loading';
    if (viewMode === 'empty') return 'empty';
    if (viewMode === 'error') return 'error';
    if (loadStatus === 'loading') return 'loading';
    if (loadStatus === 'error') return 'error';
    if (!payload || payload.documents.length === 0) return 'empty';
    return 'ready';
  })();

  if (showLanding) {
    return (
      <Landing
        onEnter={(tab) => {
          setActiveTab(tab);
          setShowLanding(false);
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-lockup" role="button" tabIndex={0} title="Back to the overview" style={{ cursor: 'pointer' }} onClick={() => setShowLanding(true)} onKeyDown={(e) => { if (e.key === 'Enter') setShowLanding(true); }}>
            <ParakhLogo size={27} className="brand-logo" />
            <h1 className="app-title">Parakh</h1>
          </div>
          <span className="app-title-sub">Verification desk for Patram</span>
        </div>

        <nav className="topbar-nav" aria-label="Screens">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'review' ? 'is-active' : ''}`}
            aria-current={activeTab === 'review' ? 'page' : undefined}
            onClick={() => switchTab('review')}
          >
            Review desk
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'tradeoff' ? 'is-active' : ''}`}
            aria-current={activeTab === 'tradeoff' ? 'page' : undefined}
            onClick={() => switchTab('tradeoff')}
          >
            Trade-off
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'stress' ? 'is-active' : ''}`}
            aria-current={activeTab === 'stress' ? 'page' : undefined}
            onClick={() => switchTab('stress')}
          >
            Stress tests
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'failures' ? 'is-active' : ''}`}
            aria-current={activeTab === 'failures' ? 'page' : undefined}
            onClick={() => switchTab('failures')}
          >
            Failures
          </button>
        </nav>

        <div className="topbar-right">
          <div className="limit-control">
            <span className="limit-label">Error limit</span>
            <div className="segmented" role="group" aria-label="Tolerable error limit">
              {ERROR_LIMIT_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`seg-btn tabular ${errorLimit === opt.key ? 'is-active' : ''}`}
                  title={opt.label}
                  onClick={() => setErrorLimit(opt.key)}
                >
                  {opt.short}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="btn-top-upload"
            onClick={() => setShowUploadModal(true)}
          >
            <UploadIcon size={13} />
            <span>Upload receipt</span>
          </button>

          <button
            type="button"
            className="btn-top-keys"
            onClick={() => setShowKeysModal(true)}
            title="Show keyboard shortcuts"
          >
            Keys
          </button>
        </div>
      </header>

      <div className="provenance-strip">
        <div className="provenance-text">
          <span className="provenance-badge">
            {activeTab === 'review'
              ? backendConnected
                ? capabilities?.mode === 'live'
                  ? 'Live Patram 1.5-7B'
                  : capabilities?.mode === 'remote'
                    ? 'Remote GPU backend'
                    : 'API connected · replay mode'
                : 'Static replay (API offline)'
              : 'Saved evaluation data'}
          </span>
          <span>
            {activeTab === 'review'
              ? payload
                ? `${payload.source.model_id} · ${payload.source.answers_file} · ${payload.source.document_count} pages (${payload.source.field_count} fields)`
                : 'Loading data source metadata from src/api.ts'
              : evaluation
                ? `${evaluation.source.test_file} (${evaluation.source.test_fields} test fields) · ${evaluation.source.dev_file} (${evaluation.source.dev_fields} dev fields)`
                : 'Loading saved evaluation results from src/api.ts'}
          </span>
        </div>

        <div className="state-preview-group">
          <span className="state-preview-label">State view</span>
          <div className="segmented" role="group" aria-label="Preview UI states">
            {(['live', 'loading', 'empty', 'error'] as ViewStateMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`seg-btn ${viewMode === mode ? 'is-active' : ''}`}
                onClick={() => setViewMode(mode)}
              >
                {mode === 'live' ? 'Normal' : mode.charAt(0).toUpperCase() + mode.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {effectiveState === 'loading' && (
        <main className="state-panel-wrap" aria-busy="true">
          <div className="state-panel">
            <h2 className="state-title">Loading review queue</h2>
            <p className="state-message">
              Fetching saved page evidence, bounding boxes, and calibrated cut-offs from the API layer.
            </p>
            <div className="loading-skeleton" aria-hidden="true">
              <div className="skel-line skel-line-wide" />
              <div className="skel-line skel-line-med" />
              <div className="skel-line skel-line-wide" />
              <div className="skel-line skel-line-short" />
            </div>
          </div>
        </main>
      )}

      {effectiveState === 'empty' && (
        <main className="state-panel-wrap">
          <div className="state-panel">
            <h2 className="state-title">No documents in queue</h2>
            <p className="state-message">
              There are no pages waiting for verification right now. When Patram finishes reading a batch, pages and field checks appear here.
            </p>
            <div className="state-note-list">
              Endpoint checked: <span className="tabular">{backendConnected ? '/api/review-desk' : '/data/review_desk.json'}</span>
            </div>
            <div className="state-actions">
              <button
                type="button"
                className="btn-action"
                onClick={() => {
                  setViewMode('live');
                  void loadData();
                }}
              >
                Refresh queue
              </button>
            </div>
          </div>
        </main>
      )}

      {effectiveState === 'error' && (
        <main className="state-panel-wrap">
          <div className="state-panel state-panel-error" role="alert">
            <h2 className="state-title">Could not load review desk</h2>
            <p className="state-message">
              {viewMode === 'error'
                ? 'Previewing API error state. Errors and timeouts are never shown as Accept; affected items stay held for review until data is available.'
                : loadError ?? 'Request failed or timed out before a valid response arrived.'}
            </p>
            <div className="state-note-list">
              No field has been auto-accepted. Check backend availability and try again.
            </div>
            <div className="state-actions">
              <button
                type="button"
                className="btn-action"
                onClick={() => {
                  setViewMode('live');
                  void loadData();
                }}
              >
                Retry request
              </button>
            </div>
          </div>
        </main>
      )}

      {effectiveState === 'ready' && payload && activeTab === 'review' && (
        <main className="workspace" ref={workspaceRef}>
          {/* Left pane: Queue */}
          <aside className="pane queue-pane" aria-label="Document queue">
            <div className="pane-header">
              <h2 className="pane-title">Queue</h2>
              <span className="pane-count tabular">
                {filteredDocs.length} / {payload.documents.length}
              </span>
            </div>

            <div className="queue-controls">
              <div className="search-wrap">
                <SearchIcon size={13} className="search-icon" />
                <input
                  type="search"
                  className="search-input"
                  placeholder="Search ID or value"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search documents"
                />
              </div>

              <div className="filter-row">
                <select
                  className="filter-select"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  aria-label="Filter by review status"
                >
                  <option value="all">All pages</option>
                  <option value="needs_review">Needs review</option>
                  <option value="hidden">Hidden-text set</option>
                  <option value="decided">Has decision</option>
                </select>
                <select
                  className="filter-select"
                  value={versionFilter}
                  onChange={(e) => setVersionFilter(e.target.value)}
                  aria-label="Filter by page version"
                >
                  <option value="all">All versions</option>
                  {versions.map((v) => (
                    <option key={v} value={v}>
                      {versionShortLabel(v)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="queue-list" role="listbox" aria-label="Queued documents">
              {filteredDocs.length === 0 ? (
                <div className="queue-empty">
                  No pages match these filters. Clear the search or switch back to All pages.
                </div>
              ) : (
                filteredDocs.map((doc) => {
                  const isSel = currentDoc?.doc_id === doc.doc_id;
                  const flag = pageFlags[doc.doc_id];
                  let rev = 0;
                  let abs = 0;
                  let dec = 0;
                  for (const f of doc.fields) {
                    const st = resolveFieldStatus(f, doc, errorLimit, flag);
                    if (st === 'review') rev += 1;
                    else if (st === 'abstain') abs += 1;
                    if (decisions[decisionKey(doc.doc_id, f.field)]) dec += 1;
                  }
                  const hasHiddenWarn =
                    doc.injection_hits.length > 0 || Boolean(flag?.hidden_instruction_flagged);

                  return (
                    <button
                      key={doc.doc_id}
                      type="button"
                      role="option"
                      aria-selected={isSel}
                      className={`queue-item ${isSel ? 'is-selected' : ''}`}
                      onClick={() => selectDocument(doc)}
                    >
                      <div className="queue-item-top">
                        <span className="queue-doc-id tabular">{doc.doc_id}</span>
                        <span className="queue-ver">{versionShortLabel(doc.version)}</span>
                      </div>
                      <div className="queue-item-bottom">
                        <span className="queue-status-counts">
                          {rev > 0 && (
                            <span className="mini-pill mini-pill-review tabular">
                              <AlertTriangleIcon size={10} />
                              <span>{rev} review</span>
                            </span>
                          )}
                          {abs > 0 && (
                            <span className="mini-pill mini-pill-abstain tabular">
                              <SlashCircleIcon size={10} />
                              <span>{abs} abstain</span>
                            </span>
                          )}
                          {rev === 0 && abs === 0 && (
                            <span className="mini-pill mini-pill-accept tabular">
                              <CheckCircleIcon size={10} />
                              <span>All accept</span>
                            </span>
                          )}
                        </span>
                        <span className="queue-decided-note tabular">
                          {hasHiddenWarn
                            ? 'Flagged'
                            : dec > 0
                              ? `${dec}/${doc.fields.length} done`
                              : doc.split}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="queue-footer">
              <span className="tabular">{totalDecidedDocs} completed</span>
              <span>[ / ] prev · next</span>
            </div>
          </aside>

          {/* Middle pane: Page image */}
          {currentDoc ? (
            <PageViewer
              doc={currentDoc}
              selectedField={activeField}
              onSelectField={(field) => {
                setEditingField(null);
                setSelectedField(field);
              }}
              zoom={zoom}
              onZoomChange={setZoom}
              rotation={rotation}
              onRotationChange={setRotation}
              showAllMarks={showAllMarks}
              onToggleAllMarks={() => setShowAllMarks((v) => !v)}
              pageFlag={pageFlags[currentDoc.doc_id]}
              onToggleHiddenFlag={(flagged) => void handleToggleHiddenFlag(currentDoc.doc_id, flagged)}
              onGeometryChange={bumpLine}
            />
          ) : (
            <section className="pane viewer-pane">
              <div className="state-panel-wrap">
                <div className="state-panel">
                  <FileIcon size={18} />
                  <h2 className="state-title">No page selected</h2>
                  <p className="state-message">Choose a document from the queue on the left.</p>
                </div>
              </div>
            </section>
          )}

          {/* Right pane: Answers */}
          <aside className="pane answers-pane" aria-label="Extracted field answers">
            <div className="pane-header">
              <h2 className="pane-title">Answers</h2>
              <span className="pane-count tabular">
                {threshold > 1
                  ? `${Math.round(Number(errorLimit) * 100)}% limit: accepts none`
                  : `${Math.round(Number(errorLimit) * 100)}% cut-off ${threshold.toFixed(2)}`}
              </span>
            </div>

            {currentDoc && (
              <div className="answers-summary-counts tabular">
                <span className="mini-pill mini-pill-accept">
                  <CheckCircleIcon size={10} />
                  <span>{currentDocCounts.accept} accept</span>
                </span>
                <span className="mini-pill mini-pill-review">
                  <AlertTriangleIcon size={10} />
                  <span>{currentDocCounts.review} review</span>
                </span>
                <span className="mini-pill mini-pill-abstain">
                  <SlashCircleIcon size={10} />
                  <span>{currentDocCounts.abstain} abstain</span>
                </span>
                <span className="meta-sep">·</span>
                <span>
                  {currentDocCounts.decided}/{currentDoc.fields.length} decided
                </span>
              </div>
            )}

            {actionNotice && (
              <div className="warning-banner warning-active" role="alert">
                <span>{actionNotice}</span>
              </div>
            )}

            <div
              className="answers-list"
              role="list"
              data-answers-viewport="true"
              onScroll={bumpLine}
            >
              {currentDoc ? (
                currentDoc.fields.map((field) => {
                  const flag = pageFlags[currentDoc.doc_id];
                  const status = resolveFieldStatus(field, currentDoc, errorLimit, flag);
                  const decision = decisions[decisionKey(currentDoc.doc_id, field.field)];
                  const isSelected = field.field === activeField;

                  return (
                    <AnswerRow
                      key={`${currentDoc.doc_id}-${field.field}`}
                      doc={currentDoc}
                      field={field}
                      status={status}
                      limit={errorLimit}
                      threshold={threshold}
                      pageFlag={flag}
                      decision={decision}
                      isSelected={isSelected}
                      isEditing={editingField === field.field}
                      onSelect={() => {
                        setEditingField(null);
                        setSelectedField(field.field);
                      }}
                      onConfirm={() => void handleDecision(currentDoc.doc_id, field.field, 'confirmed')}
                      onStartEdit={() => {
                        setSelectedField(field.field);
                        setEditingField(field.field);
                      }}
                      onCancelEdit={() => setEditingField(null)}
                      onSaveCorrection={(val) =>
                        void handleDecision(currentDoc.doc_id, field.field, 'corrected', val)
                      }
                      onMarkUnreadable={() =>
                        void handleDecision(currentDoc.doc_id, field.field, 'unreadable')
                      }
                      onClearDecision={() =>
                        void handleClearDecision(currentDoc.doc_id, field.field)
                      }
                    />
                  );
                })
              ) : (
                <div className="queue-empty">Select a page to inspect its fields and evidence.</div>
              )}
            </div>

            <div className="answers-footer">
              <span>J / K move · Enter confirm · E edit</span>
              <div className="doc-nav-btns">
                <button
                  type="button"
                  className="btn-compact"
                  disabled={currentDocIndex <= 0}
                  onClick={() => selectDocument(filteredDocs[currentDocIndex - 1])}
                >
                  Prev
                </button>
                <button
                  type="button"
                  className="btn-compact"
                  disabled={currentDocIndex < 0 || currentDocIndex >= filteredDocs.length - 1}
                  onClick={() => selectDocument(filteredDocs[currentDocIndex + 1])}
                >
                  Next
                </button>
              </div>
            </div>
          </aside>

          {/* Single distinctive element: thin line linking highlighted bbox to selected row */}
          <ConnectionLine workspaceRef={workspaceRef} recomputeKey={lineTick} />
        </main>
      )}

      {effectiveState === 'ready' && activeTab !== 'review' && (
        evalStatus === 'loading' ? (
          <main className="state-panel-wrap" aria-busy="true">
            <div className="state-panel">
              <h2 className="state-title">Loading saved evaluation</h2>
              <p className="state-message">Reading saved test and dev evaluation tables.</p>
              <div className="loading-skeleton" aria-hidden="true">
                <div className="skel-line skel-line-wide" />
                <div className="skel-line skel-line-med" />
              </div>
            </div>
          </main>
        ) : evalStatus === 'error' || !evaluation ? (
          <main className="state-panel-wrap">
            <div className="state-panel state-panel-error" role="alert">
              <h2 className="state-title">Could not load evaluation results</h2>
              <p className="state-message">{evalError ?? 'Saved evaluation file is unavailable.'}</p>
              <div className="state-actions">
                <button type="button" className="btn-action" onClick={() => void loadEval()}>
                  Retry
                </button>
              </div>
            </div>
          </main>
        ) : activeTab === 'tradeoff' ? (
          <TradeoffView
            evaluation={evaluation}
            errorLimit={errorLimit}
            onErrorLimitChange={setErrorLimit}
          />
        ) : activeTab === 'stress' ? (
          <StressTestsView
            evaluation={evaluation}
            errorLimit={errorLimit}
            onInspectVersion={handleInspectVersion}
          />
        ) : (
          <FailuresView evaluation={evaluation} />
        )
      )}

      {showUploadModal && (
        <UploadModal
          onClose={() => setShowUploadModal(false)}
          onAnalyzed={handleReceiptAnalyzed}
        />
      )}

      {showKeysModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="keys-modal-title"
          onClick={() => setShowKeysModal(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="keys-modal-title" className="modal-title">Keyboard shortcuts</h2>
              <button
                type="button"
                className="modal-close"
                aria-label="Close keyboard shortcuts"
                onClick={() => setShowKeysModal(false)}
              >
                <XIcon size={15} />
              </button>
            </div>
            <table className="shortcut-table">
              <tbody>
                <tr>
                  <td className="shortcut-key">J / K</td>
                  <td>Move to next or previous answer row</td>
                </tr>
                <tr>
                  <td className="shortcut-key">Enter</td>
                  <td>Confirm the model answer for the selected field</td>
                </tr>
                <tr>
                  <td className="shortcut-key">E</td>
                  <td>Edit and save a separate human correction</td>
                </tr>
                <tr>
                  <td className="shortcut-key">Escape</td>
                  <td>Cancel inline edit or close this sheet</td>
                </tr>
                <tr>
                  <td className="shortcut-key">[ / ]</td>
                  <td>Move to previous or next document in queue</td>
                </tr>
                <tr>
                  <td className="shortcut-key">?</td>
                  <td>Toggle this shortcut reference</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
