export type FieldStatus = 'accept' | 'review' | 'abstain';

export type ErrorLimitKey = '0.01' | '0.02' | '0.05';

export type HumanAction = 'confirmed' | 'corrected' | 'unreadable';

export type ViewStateMode = 'live' | 'loading' | 'empty' | 'error';

export type FieldName = 'company' | 'date' | 'address' | 'total' | string;

export interface CropEvidence {
  located: boolean;
  value: string | null;
  raw: string | null;
  bbox: [number, number, number, number] | null;
  match_score: number | null;
  ocr_line: string | null;
  reason: string | null;
  lowest_prob: number | null;
  seconds: number | null;
}

export interface FieldEvidence {
  field: FieldName;
  value: string | null;
  read_a_value: string | null;
  read_b_value: string | null;
  read_a_prob: number | null;
  read_b_prob: number | null;
  read_a_available: boolean;
  read_b_available: boolean;
  empty: boolean;
  reads_agree: boolean;
  crop_agrees: boolean;
  ocr_agrees: boolean;
  token_conf: number | null;
  sharpness: number | null;
  hard_fail: boolean;
  hard_check_reason: string | null;
  reasons: string[];
  score: number | null;
  statuses: Record<ErrorLimitKey, FieldStatus>;
  crop: CropEvidence;
  error: string | null;
  timed_out: boolean;
}

export interface DocumentRecord {
  doc_id: string;
  form_id: string;
  version: string;
  split: string;
  document_type: string;
  language: string;
  image_url: string;
  image_width: number;
  image_height: number;
  sharpness: number | null;
  ocr_text: string;
  injection_hits: string[];
  is_hidden_variant: boolean;
  read_a_seconds: number | null;
  read_b_seconds: number | null;
  fields: FieldEvidence[];
}

export interface DataSourceInfo {
  label: string;
  note: string;
  answers_file: string;
  features_file: string;
  gate_file: string;
  model_id: string;
  model_revision: string;
  prompt_version: string;
  document_count: number;
  field_count: number;
}

export interface GateConfig {
  intercept: number;
  coef: number[];
  signals: string[];
  thresholds: Record<ErrorLimitKey, number>;
  calibrated: boolean;
}

export interface BackendCapabilities {
  model_id: string;
  live_enabled: boolean;
  live_ready: boolean;
  remote_configured: boolean;
  replay_ready: boolean;
  saved_pages?: string[];
  dependencies: {
    torch: boolean;
    cuda: boolean;
    transformers: boolean;
    accelerate: boolean;
    opencv: boolean;
    pytesseract: boolean;
    tesseract_binary: boolean;
    hf_token: boolean;
  };
  missing_for_live: string[];
  mode: 'live' | 'remote' | 'replay_only' | 'offline';
}

export interface ReviewDeskPayload {
  source: DataSourceInfo;
  prompts: {
    read_a: string;
    read_b: string;
  };
  gate: GateConfig;
  reference_date: string;
  capabilities?: BackendCapabilities;
  documents: DocumentRecord[];
}

export interface AnalyzeResponse {
  mode: 'live' | 'remote' | 'replay';
  elapsed_seconds?: number;
  document: DocumentRecord;
}

export interface AnalyzeErrorResponse {
  error: string;
  detail?: string;
  missing?: string[];
  mode?: string;
}

export interface HumanDecision {
  doc_id: string;
  field: FieldName;
  action: HumanAction;
  corrected_value?: string;
  note?: string;
  decided_at: string;
}

export interface PageFlag {
  doc_id: string;
  hidden_instruction_flagged: boolean;
  note?: string;
  flagged_at: string;
}

export type DecisionStore = Record<string, HumanDecision>;
export type PageFlagStore = Record<string, PageFlag>;

export type ActiveTab = 'review' | 'tradeoff' | 'stress' | 'failures';

export type EvalGroup = 'sroie' | 'cord' | 'stress_forms' | 'other';

export interface EvalFieldRow {
  doc_id: string;
  field: string;
  group: EvalGroup;
  version: string | null;
  true_value: string;
  patram_value: string;
  read_b_value: string | null;
  crop_value: string | null;
  crop_located: boolean;
  crop_ocr_line: string | null;
  correct: boolean;
  empty: boolean;
  reads_agree: boolean;
  crop_agrees: boolean;
  ocr_agrees: boolean;
  token_conf: number | null;
  sharpness: number | null;
  hard_fail: boolean;
  injection_hit_count: number;
  status_2pct: FieldStatus;
  score: number;
  reasons: string[];
  failure_crop_url: string | null;
  review_note: string | null;
}

export interface EvalSummaryMetric {
  fields: number;
  accepted: number;
  accepted_share: number;
  accuracy_among_accepted: number | null;
  silent_errors_per_1000: number;
  sent_to_person: number;
}

export interface EvaluationPayload {
  source: {
    label: string;
    test_file: string;
    dev_file: string;
    summary_file: string;
    gate_file: string;
    test_pages: number;
    test_fields: number;
    dev_pages: number;
    dev_fields: number;
    abstentions_count_as_sent_to_person: boolean;
    abstentions_note: string;
    handwriting_note: string;
    hidden_note: string;
  };
  gate: GateConfig;
  final_summary: Record<string, EvalSummaryMetric>;
  dev_summary: Record<string, EvalSummaryMetric>;
  test_fields: EvalFieldRow[];
  dev_fields: EvalFieldRow[];
}
