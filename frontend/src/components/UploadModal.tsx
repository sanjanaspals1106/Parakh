import { useEffect, useState } from 'react';
import type { AnalyzeResponse, BackendCapabilities } from '../types';
import {
  AnalyzeReceiptError,
  fetchBackendHealth,
  uploadAndAnalyzeReceipt,
} from '../api';
import { AlertTriangleIcon, CheckCircleIcon, SlashCircleIcon, UploadIcon, XIcon } from './Icons';

interface UploadModalProps {
  onClose: () => void;
  onAnalyzed: (result: AnalyzeResponse) => void;
}

export function UploadModal({ onClose, onAnalyzed }: UploadModalProps) {
  const [caps, setCaps] = useState<BackendCapabilities | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fields, setFields] = useState('company,date,address,total');
  const [pageId, setPageId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    detail?: string;
    missing?: string[];
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBackendHealth(controller.signal).then(setCaps);
    return () => controller.abort();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setErrorInfo({ message: 'Select a receipt or form image first.' });
      return;
    }
    setSubmitting(true);
    setErrorInfo(null);
    try {
      const result = await uploadAndAnalyzeReceipt(file, fields, pageId);
      onAnalyzed(result);
    } catch (err) {
      if (err instanceof AnalyzeReceiptError) {
        setErrorInfo({
          message: err.message,
          detail: err.detail,
          missing: err.missing,
        });
      } else {
        setErrorInfo({
          message: err instanceof Error ? err.message : 'Unexpected upload error.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const modeBadge = (() => {
    if (!caps) return <span className="status-badge">Checking backend…</span>;
    if (caps.mode === 'live') {
      return (
        <span className="status-badge status-accept">
          <CheckCircleIcon size={13} />
          <span>Live Patram 1.5-7B ready</span>
        </span>
      );
    }
    if (caps.mode === 'remote') {
      return (
        <span className="status-badge status-accept">
          <CheckCircleIcon size={13} />
          <span>Remote GPU connected</span>
        </span>
      );
    }
    if (caps.mode === 'replay_only') {
      return (
        <span className="status-badge status-review">
          <AlertTriangleIcon size={13} />
          <span>Replay mode only</span>
        </span>
      );
    }
    return (
      <span className="status-badge status-abstain">
        <SlashCircleIcon size={13} />
        <span>Backend offline</span>
      </span>
    );
  })();

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel modal-panel-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="upload-modal-title" className="modal-title">Upload receipt</h2>
          <button
            type="button"
            className="modal-close"
            aria-label="Close upload dialog"
            onClick={onClose}
          >
            <XIcon size={15} />
          </button>
        </div>

        <form className="upload-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="upload-status-box">
            <div className="upload-status-top">
              <span className="upload-status-label">Model backend</span>
              {modeBadge}
            </div>
            {caps && (caps.mode === 'replay_only' || caps.mode === 'offline') && (
              <p className="upload-status-note">
                {caps.mode === 'offline'
                  ? 'FastAPI backend is not reachable at /api. Start backend/server.py to enable uploads and replay.'
                  : `Live Patram 1.5-7B is not loaded locally (missing: ${caps.missing_for_live.join(', ')}). You can still upload a receipt image with a saved page ID (for example F005_hidden, sroie_test_134, or cord_test_071) to run the real evidence checker, or connect a Kaggle T4 x2 server via PATRAM_REMOTE_URL.`}
              </p>
            )}
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="receipt-file">
              Receipt or form image (PNG, JPG, WebP)
            </label>
            <input
              id="receipt-file"
              type="file"
              accept="image/*"
              className="file-input"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setErrorInfo(null);
              }}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="receipt-fields">
              Fields to extract (comma-separated)
            </label>
            <input
              id="receipt-fields"
              type="text"
              className="edit-input"
              value={fields}
              onChange={(e) => setFields(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="receipt-page-id">
              Saved page ID (optional, for GPU-free replay)
            </label>
            <input
              id="receipt-page-id"
              type="text"
              className="edit-input"
              placeholder="e.g. F005_hidden or sroie_test_134"
              value={pageId}
              onChange={(e) => setPageId(e.target.value)}
            />
          </div>

          {errorInfo && (
            <div className="upload-error-box" role="alert">
              <div className="upload-error-title">{errorInfo.message}</div>
              {errorInfo.detail && <div className="upload-error-detail">{errorInfo.detail}</div>}
            </div>
          )}

          <div className="upload-actions">
            <button type="submit" className="btn-action btn-primary-flat" disabled={submitting}>
              <UploadIcon size={13} />
              <span>{submitting ? 'Analyzing…' : 'Analyze receipt'}</span>
            </button>
            <button type="button" className="btn-action" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
