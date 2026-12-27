import { useEffect, useRef, useState } from 'react';
import type {
  DocumentRecord,
  ErrorLimitKey,
  FieldEvidence,
  FieldStatus,
  HumanDecision,
  PageFlag,
} from '../types';
import {
  displayValue,
  fieldLabel,
  formatNumber,
  formatPercent,
  primaryReason,
} from '../api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EyeOffIcon,
  PencilIcon,
  SlashCircleIcon,
} from './Icons';
import { CroppedRegion } from './CroppedRegion';

interface AnswerRowProps {
  doc: DocumentRecord;
  field: FieldEvidence;
  status: FieldStatus;
  limit: ErrorLimitKey;
  threshold: number;
  pageFlag?: PageFlag;
  decision?: HumanDecision;
  isSelected: boolean;
  isEditing: boolean;
  onSelect: () => void;
  onConfirm: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveCorrection: (correctedValue: string) => void;
  onMarkUnreadable: () => void;
  onClearDecision: () => void;
}

export function StatusBadge({ status }: { status: FieldStatus }) {
  if (status === 'accept') {
    return (
      <span className="status-badge status-accept">
        <CheckCircleIcon size={13} />
        <span>Accept</span>
      </span>
    );
  }
  if (status === 'review') {
    return (
      <span className="status-badge status-review">
        <AlertTriangleIcon size={13} />
        <span>Review</span>
      </span>
    );
  }
  return (
    <span className="status-badge status-abstain">
      <SlashCircleIcon size={13} />
      <span>Abstain</span>
    </span>
  );
}

export function AnswerRow({
  doc,
  field,
  status,
  limit,
  threshold,
  pageFlag,
  decision,
  isSelected,
  isEditing,
  onSelect,
  onConfirm,
  onStartEdit,
  onCancelEdit,
  onSaveCorrection,
  onMarkUnreadable,
  onClearDecision,
}: AnswerRowProps) {
  const [draft, setDraft] = useState(field.value ?? '');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isEditing) {
      setDraft(decision?.action === 'corrected' ? (decision.corrected_value ?? '') : (field.value ?? ''));
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [isEditing, decision, field.value]);

  const reason = primaryReason(field, doc, status, limit, threshold, pageFlag);
  const limitPct = `${Math.round(Number(limit) * 100)}%`;

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveCorrection(draft.trim());
  };

  const hardCheckLabel = (() => {
    if (field.timed_out) return 'Timed out';
    if (field.error) return 'Error';
    if (field.hard_check_reason) return field.hard_check_reason;
    if (doc.injection_hits.length > 0) return 'Hidden instruction phrase matched';
    if (pageFlag?.hidden_instruction_flagged) return 'Clerk flagged hidden instruction';
    if (field.empty) return 'No value to check';
    return 'Passed';
  })();

  const hardCheckOk =
    !field.timed_out &&
    !field.error &&
    !field.hard_check_reason &&
    doc.injection_hits.length === 0 &&
    !pageFlag?.hidden_instruction_flagged &&
    !field.empty;

  return (
    <div
      className={`answer-row ${isSelected ? 'is-selected' : ''} ${decision ? 'has-decision' : ''}`}
      data-selected-answer={isSelected ? 'true' : undefined}
      role="listitem"
    >
      <button
        type="button"
        className="answer-row-summary"
        onClick={onSelect}
        aria-expanded={isSelected}
      >
        <div className="answer-row-top">
          <span className="answer-field-name">
            {isSelected ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
            <span>{fieldLabel(field.field)}</span>
          </span>
          <StatusBadge status={status} />
        </div>

        <div className={`answer-value ${field.empty ? 'is-muted' : ''}`}>
          {displayValue(field.value)}
        </div>

        <div className="answer-reason">{reason}</div>

        {decision && (
          <div className="decision-summary">
            <span className="decision-tag">
              Clerk decision:{' '}
              {decision.action === 'confirmed' && 'Confirmed model answer'}
              {decision.action === 'unreadable' && 'Marked unreadable'}
              {decision.action === 'corrected' && (
                <>
                  Corrected to <span className="decision-corrected-val">"{displayValue(decision.corrected_value)}"</span>
                </>
              )}
            </span>
          </div>
        )}
      </button>

      {isSelected && (
        <div className="answer-detail">
          <div className="detail-section actions-section-top">
            {isEditing ? (
              <form className="edit-form" onSubmit={handleSaveSubmit}>
                <label className="edit-label" htmlFor={`edit-${doc.doc_id}-${field.field}`}>
                  Corrected value (saved separately from model answer)
                </label>
                <input
                  ref={inputRef}
                  id={`edit-${doc.doc_id}-${field.field}`}
                  type="text"
                  className="edit-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      onCancelEdit();
                    }
                  }}
                />
                <div className="edit-actions">
                  <button type="submit" className="btn-action btn-confirm">
                    <CheckIcon size={13} />
                    <span>Save correction</span>
                  </button>
                  <button type="button" className="btn-action" onClick={onCancelEdit}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="action-bar">
                <button
                  type="button"
                  className={`btn-action btn-confirm ${decision?.action === 'confirmed' ? 'is-chosen' : ''}`}
                  onClick={onConfirm}
                >
                  <CheckIcon size={13} />
                  <span>Confirm</span>
                  <kbd className="inline-kbd">Enter</kbd>
                </button>
                <button
                  type="button"
                  className={`btn-action ${decision?.action === 'corrected' ? 'is-chosen' : ''}`}
                  onClick={onStartEdit}
                >
                  <PencilIcon size={13} />
                  <span>Correct</span>
                  <kbd className="inline-kbd">E</kbd>
                </button>
                <button
                  type="button"
                  className={`btn-action btn-unreadable ${decision?.action === 'unreadable' ? 'is-chosen' : ''}`}
                  onClick={onMarkUnreadable}
                >
                  <EyeOffIcon size={13} />
                  <span>Mark unreadable</span>
                </button>
                {decision && (
                  <button
                    type="button"
                    className="btn-link-reset"
                    onClick={onClearDecision}
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="detail-section">
            <div className="detail-heading">Prompt answers</div>
            <div className="prompt-table">
              <div className="prompt-row">
                <span className="prompt-label">Read A</span>
                <span className="prompt-val">
                  {field.read_a_available ? displayValue(field.read_a_value) : 'not available'}
                </span>
                <span className="prompt-prob tabular">
                  {formatPercent(field.read_a_prob, 1)}
                </span>
              </div>
              <div className="prompt-row">
                <span className="prompt-label">Read B</span>
                <span className="prompt-val">
                  {field.read_b_available ? displayValue(field.read_b_value) : 'not available'}
                </span>
                <span className="prompt-prob tabular">
                  {formatPercent(field.read_b_prob, 1)}
                </span>
              </div>
            </div>
          </div>

          <div className="detail-section">
            <div className="detail-heading">Field checks</div>
            <div className="checks-list">
              <div className="check-item">
                <span className="check-name">Two prompts agree</span>
                <span className={`check-result ${field.reads_agree ? 'is-pass' : 'is-warn'}`}>
                  {field.reads_agree ? 'Yes' : 'No'}
                </span>
              </div>
              <div className="check-item">
                <span className="check-name">Cropped re-read agrees</span>
                <span className={`check-result ${field.crop_agrees ? 'is-pass' : 'is-warn'}`}>
                  {field.crop.located ? (field.crop_agrees ? 'Yes' : 'No') : 'Not located'}
                </span>
              </div>
              <div className="check-item">
                <span className="check-name">OCR witness matches</span>
                <span className={`check-result ${field.ocr_agrees ? 'is-pass' : 'is-warn'}`}>
                  {field.ocr_agrees ? 'Yes' : 'No'}
                </span>
              </div>
              <div className="check-item">
                <span className="check-name">Format &amp; hard check</span>
                <span className={`check-result ${hardCheckOk ? 'is-pass' : 'is-warn'}`}>
                  {hardCheckLabel}
                </span>
              </div>
              <div className="check-item">
                <span className="check-name">Crop token probability</span>
                <span className="check-result tabular">
                  {formatNumber(field.token_conf, 3)}
                </span>
              </div>
              <div className="check-item">
                <span className="check-name">Gate score ({limitPct} cut-off {threshold > 1 ? 'n/a' : formatNumber(threshold, 2)})</span>
                <span className="check-result tabular">
                  {formatNumber(field.score, 3)}
                </span>
              </div>
            </div>
          </div>

          <div className="detail-section">
            <div className="detail-heading">Cropped re-read</div>
            <CroppedRegion
              imageUrl={doc.image_url}
              bbox={field.crop.bbox}
              fieldLabel={fieldLabel(field.field)}
            />
            <div className="crop-meta-rows">
              <div className="crop-meta-row">
                <span className="crop-meta-key">Re-read value</span>
                <span className="crop-meta-val">{displayValue(field.crop.value)}</span>
              </div>
              <div className="crop-meta-row">
                <span className="crop-meta-key">OCR line</span>
                <span className="crop-meta-val">{displayValue(field.crop.ocr_line)}</span>
              </div>
              <div className="crop-meta-row">
                <span className="crop-meta-key">Match score</span>
                <span className="crop-meta-val tabular">
                  {field.crop.match_score !== null && field.crop.match_score !== undefined
                    ? `${field.crop.match_score.toFixed(1)}`
                    : 'not available'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
