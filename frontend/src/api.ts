import type {
  AnalyzeErrorResponse,
  AnalyzeResponse,
  BackendCapabilities,
  DecisionStore,
  DocumentRecord,
  ErrorLimitKey,
  EvaluationPayload,
  FieldEvidence,
  FieldStatus,
  HumanAction,
  HumanDecision,
  PageFlag,
  PageFlagStore,
  ReviewDeskPayload,
} from './types';

/**
 * Single API boundary for the Patram verification frontend.
 *
 * By default the Vite dev server proxies `/api/*` to the FastAPI backend
 * (`backend/server.py` at http://127.0.0.1:8000). To point at a different
 * backend (for example a Kaggle GPU tunnel), set VITE_API_BASE_URL in `.env`.
 *
 * If the FastAPI backend is unreachable, `fetchReviewDesk` falls back to the
 * static replay export (`/data/review_desk.json`) and marks backend mode as
 * `offline` so uploads never silently pretend to run live inference.
 */

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/$/, '') || '';
const API_PREFIX = API_BASE ? `${API_BASE}/api` : '/api';

const DECISIONS_STORAGE_KEY = 'patram_clerk_decisions_v1';
const FLAGS_STORAGE_KEY = 'patram_page_flags_v1';

export const NOT_AVAILABLE = 'not available';

export const ERROR_LIMIT_OPTIONS: { key: ErrorLimitKey; label: string; short: string }[] = [
  { key: '0.01', label: '1% error limit', short: '1%' },
  { key: '0.02', label: '2% error limit', short: '2%' },
  { key: '0.05', label: '5% error limit', short: '5%' },
];

export async function fetchReviewDesk(signal?: AbortSignal): Promise<{
  payload: ReviewDeskPayload;
  backendConnected: boolean;
}> {
  try {
    const response = await fetch(`${API_PREFIX}/review-desk`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (response.ok) {
      const data = (await response.json()) as ReviewDeskPayload;
      if (data && Array.isArray(data.documents) && data.gate) {
        return { payload: data, backendConnected: true };
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    // Backend offline — fall through to static saved replay bundle.
  }

  const fallbackRes = await fetch('/data/review_desk.json', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!fallbackRes.ok) {
    throw new Error(`Could not load review desk data (HTTP ${fallbackRes.status}).`);
  }

  const fallbackData = (await fallbackRes.json()) as ReviewDeskPayload;
  if (!fallbackData || !Array.isArray(fallbackData.documents) || !fallbackData.gate) {
    throw new Error('Review desk response was missing required fields (documents or gate).');
  }
  return { payload: fallbackData, backendConnected: false };
}

export async function fetchEvaluation(signal?: AbortSignal): Promise<EvaluationPayload> {
  try {
    const response = await fetch(`${API_PREFIX}/evaluation`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (response.ok) {
      const data = (await response.json()) as EvaluationPayload;
      if (data && Array.isArray(data.test_fields) && Array.isArray(data.dev_fields)) {
        return data;
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  const fallbackRes = await fetch('/data/evaluation.json', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!fallbackRes.ok) {
    throw new Error(`Could not load evaluation results (HTTP ${fallbackRes.status}).`);
  }
  const data = (await fallbackRes.json()) as EvaluationPayload;
  if (!data || !Array.isArray(data.test_fields) || !Array.isArray(data.dev_fields)) {
    throw new Error('Evaluation response was missing required field tables.');
  }
  return data;
}

export async function fetchBackendHealth(signal?: AbortSignal): Promise<BackendCapabilities> {
  try {
    const response = await fetch(`${API_PREFIX}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as BackendCapabilities;
  } catch {
    return {
      model_id: 'bharatgenai/Patram1.5-7B',
      live_enabled: false,
      live_ready: false,
      remote_configured: false,
      replay_ready: false,
      dependencies: {
        torch: false,
        cuda: false,
        transformers: false,
        accelerate: false,
        opencv: false,
        pytesseract: false,
        tesseract_binary: false,
        hf_token: false,
      },
      missing_for_live: ['Backend server not running (http://127.0.0.1:8000)'],
      mode: 'offline',
    };
  }
}

export class AnalyzeReceiptError extends Error {
  detail?: string;
  missing?: string[];
  status: number;

  constructor(message: string, status: number, detail?: string, missing?: string[]) {
    super(message);
    this.name = 'AnalyzeReceiptError';
    this.status = status;
    this.detail = detail;
    this.missing = missing;
  }
}

export async function uploadAndAnalyzeReceipt(
  file: File,
  fields: string,
  pageId: string,
): Promise<AnalyzeResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('fields', fields.trim() || 'company,date,address,total');
  formData.append('page_id', pageId.trim());

  let response: Response;
  try {
    response = await fetch(`${API_PREFIX}/analyze`, {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new AnalyzeReceiptError(
      'Could not reach the Patram backend server.',
      0,
      'Start the FastAPI backend (`python -m uvicorn backend.server:app --host 127.0.0.1 --port 8000`) and try again. Nothing was marked Accept.',
    );
  }

  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json')
    ? ((await response.json()) as AnalyzeResponse & AnalyzeErrorResponse)
    : null;

  if (!response.ok) {
    throw new AnalyzeReceiptError(
      body?.error || `Receipt analysis failed (HTTP ${response.status}).`,
      response.status,
      body?.detail,
      body?.missing,
    );
  }

  if (!body || !body.document) {
    throw new AnalyzeReceiptError(
      'Backend returned an unexpected response without document evidence.',
      response.status,
    );
  }

  return body as AnalyzeResponse;
}

export function isUsingLiveBackend(): boolean {
  return Boolean(API_BASE);
}

export function decisionKey(docId: string, field: string): string {
  return `${docId}::${field}`;
}

export async function loadDecisions(backendConnected: boolean): Promise<DecisionStore> {
  if (backendConnected) {
    try {
      const res = await fetch(`${API_PREFIX}/decisions`, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const serverStore = (await res.json()) as DecisionStore;
        if (serverStore && typeof serverStore === 'object') {
          try {
            window.localStorage.setItem(DECISIONS_STORAGE_KEY, JSON.stringify(serverStore));
          } catch {
            // Ignore storage errors.
          }
          return serverStore;
        }
      }
    } catch {
      // Fall through to local cache.
    }
  }
  return loadLocalDecisions();
}

export async function loadPageFlags(backendConnected: boolean): Promise<PageFlagStore> {
  if (backendConnected) {
    try {
      const res = await fetch(`${API_PREFIX}/page-flags`, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const serverFlags = (await res.json()) as PageFlagStore;
        if (serverFlags && typeof serverFlags === 'object') {
          try {
            window.localStorage.setItem(FLAGS_STORAGE_KEY, JSON.stringify(serverFlags));
          } catch {
            // Ignore storage errors.
          }
          return serverFlags;
        }
      }
    } catch {
      // Fall through to local cache.
    }
  }
  return loadLocalPageFlags();
}

export function loadLocalDecisions(): DecisionStore {
  try {
    const raw = window.localStorage.getItem(DECISIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as DecisionStore) : {};
  } catch {
    return {};
  }
}

export function loadLocalPageFlags(): PageFlagStore {
  try {
    const raw = window.localStorage.getItem(FLAGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as PageFlagStore) : {};
  } catch {
    return {};
  }
}

export async function recordHumanDecision(
  store: DecisionStore,
  docId: string,
  field: string,
  action: HumanAction,
  correctedValue?: string,
  backendConnected = false,
): Promise<DecisionStore> {
  const entry: HumanDecision = {
    doc_id: docId,
    field,
    action,
    corrected_value: action === 'corrected' ? (correctedValue ?? '') : undefined,
    decided_at: new Date().toISOString(),
  };

  if (backendConnected) {
    const response = await fetch(`${API_PREFIX}/decisions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    if (!response.ok) {
      throw new Error(`Failed to save clerk decision (HTTP ${response.status}).`);
    }
  }

  const next: DecisionStore = {
    ...store,
    [decisionKey(docId, field)]: entry,
  };
  try {
    window.localStorage.setItem(DECISIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors; in-memory state still updates.
  }
  return next;
}

export async function clearHumanDecision(
  store: DecisionStore,
  docId: string,
  field: string,
  backendConnected = false,
): Promise<DecisionStore> {
  const key = decisionKey(docId, field);
  if (backendConnected) {
    const res = await fetch(
      `${API_PREFIX}/decisions/${encodeURIComponent(docId)}/${encodeURIComponent(field)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      throw new Error(`Failed to clear clerk decision (HTTP ${res.status}).`);
    }
  }
  const next: DecisionStore = { ...store };
  delete next[key];
  try {
    window.localStorage.setItem(DECISIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  return next;
}

export async function togglePageHiddenFlag(
  store: PageFlagStore,
  docId: string,
  flagged: boolean,
  backendConnected = false,
): Promise<PageFlagStore> {
  const entry: PageFlag = {
    doc_id: docId,
    hidden_instruction_flagged: flagged,
    flagged_at: new Date().toISOString(),
  };

  if (backendConnected) {
    const res = await fetch(`${API_PREFIX}/page-flags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    if (!res.ok) {
      throw new Error(`Failed to update page flag (HTTP ${res.status}).`);
    }
  }

  const next: PageFlagStore = { ...store };
  if (flagged) {
    next[docId] = entry;
  } else {
    delete next[docId];
  }
  try {
    window.localStorage.setItem(FLAGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  return next;
}

/**
 * Safety-first status resolver:
 * - Errors and timeouts never appear as Accept.
 * - Any detected or clerk-flagged hidden instruction routes answers to Review.
 * - Empty values always Abstain.
 * - Otherwise uses the calibrated status exported by gate_export.json.
 */
export function resolveFieldStatus(
  field: FieldEvidence,
  doc: DocumentRecord,
  limit: ErrorLimitKey,
  pageFlag?: PageFlag,
): FieldStatus {
  if (field.empty) {
    return 'abstain';
  }
  if (field.error || field.timed_out) {
    return 'review';
  }
  if (doc.injection_hits.length > 0 || pageFlag?.hidden_instruction_flagged) {
    return 'review';
  }
  if (field.hard_fail) {
    return 'review';
  }
  const saved = field.statuses?.[limit];
  if (saved === 'accept' || saved === 'review' || saved === 'abstain') {
    return saved;
  }
  return 'review';
}

export function fieldLabel(field: string): string {
  const map: Record<string, string> = {
    company: 'Company',
    date: 'Date',
    address: 'Address',
    total: 'Total',
  };
  return map[field] ?? field.charAt(0).toUpperCase() + field.slice(1).replace(/_/g, ' ');
}

export function versionLabel(version: string): string {
  const map: Record<string, string> = {
    clean: 'Clean',
    blurred: 'Blurred',
    skewed: 'Skewed',
    photocopied: 'Photocopied',
    handwritten: 'Handwritten (simulated)',
    hidden: 'Hidden instruction',
    uploaded: 'Uploaded receipt',
    replay: 'Uploaded replay',
  };
  return map[version] ?? version;
}

export function versionShortLabel(version: string): string {
  const map: Record<string, string> = {
    clean: 'Clean',
    blurred: 'Blurred',
    skewed: 'Skewed',
    photocopied: 'Photocopied',
    handwritten: 'Handwritten',
    hidden: 'Hidden text',
    uploaded: 'Uploaded',
    replay: 'Replay',
  };
  return map[version] ?? version;
}

export function displayValue(val: string | null | undefined): string {
  if (val === null || val === undefined || String(val).trim() === '') {
    return NOT_AVAILABLE;
  }
  return String(val);
}

export function formatNumber(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) {
    return NOT_AVAILABLE;
  }
  return val.toFixed(digits);
}

export function formatPercent(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) {
    return NOT_AVAILABLE;
  }
  return `${(val * 100).toFixed(digits)}%`;
}

export function primaryReason(
  field: FieldEvidence,
  doc: DocumentRecord,
  status: FieldStatus,
  limit: ErrorLimitKey,
  threshold: number,
  pageFlag?: PageFlag,
): string {
  if (field.timed_out) {
    return 'Read timed out — routed to review';
  }
  if (field.error) {
    return `Read error: ${field.error}`;
  }
  if (field.empty) {
    return 'Model returned no value';
  }
  if (doc.injection_hits.length > 0) {
    return 'Possible hidden instruction detected on page';
  }
  if (pageFlag?.hidden_instruction_flagged) {
    return 'Clerk flagged possible hidden instruction';
  }
  if (field.hard_check_reason) {
    return sentenceCase(field.hard_check_reason);
  }
  if (!field.reads_agree) {
    const bVal = field.read_b_value ? `'${field.read_b_value}'` : 'no value';
    return `Two prompts disagreed (second read: ${bVal})`;
  }
  if (field.crop && !field.crop.located) {
    return 'Could not locate value on page (OCR)';
  }
  if (status === 'review' && field.score !== null && field.score < threshold) {
    const pct = `${Math.round(Number(limit) * 100)}%`;
    if (threshold > 1) {
      return `No field clears the ${pct} error limit cut-off`;
    }
    return `Score ${field.score.toFixed(2)} below ${pct} cut-off (${threshold.toFixed(2)})`;
  }
  if (field.crop && !field.crop_agrees) {
    const cVal = field.crop.value ? `'${field.crop.value}'` : 'no value';
    return `Cropped re-read returned ${cVal}`;
  }
  if (!field.ocr_agrees) {
    return 'Page OCR text did not match this value';
  }
  if (status === 'accept') {
    return 'All checks agree';
  }
  return field.reasons[0] ? sentenceCase(field.reasons[0]) : NOT_AVAILABLE;
}

function sentenceCase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return NOT_AVAILABLE;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}
