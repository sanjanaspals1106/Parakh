import { useMemo, useState } from 'react';
import type { EvalFieldRow, EvaluationPayload } from '../types';
import { displayValue, fieldLabel, formatNumber } from '../api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  SearchIcon,
  SlashCircleIcon,
} from './Icons';

interface FailuresViewProps {
  evaluation: EvaluationPayload;
}

type SplitKey = 'test' | 'dev';
type FailureFilter = 'all' | 'silent' | 'caught';

function checksMissed(row: EvalFieldRow, threshold: number): string[] {
  const missed: string[] = [];
  if (row.reads_agree) missed.push('Two prompts agreed');
  if (row.crop_agrees) missed.push('Cropped re-read agreed');
  if (row.ocr_agrees) missed.push('OCR witness matched');
  if (!row.hard_fail) missed.push('Format & hard check passed');
  if (row.score >= threshold) missed.push(`Score ${row.score.toFixed(3)} cleared ${threshold.toFixed(2)}`);
  return missed;
}

function checksCaught(row: EvalFieldRow, threshold: number): string[] {
  const caught: string[] = [];
  if (row.empty) caught.push('Empty / UNCLEAR (abstained)');
  if (row.hard_fail) caught.push('Hard check failed');
  if (!row.reads_agree) caught.push('Two prompts disagreed');
  if (!row.crop_located) caught.push('Crop not located by OCR');
  else if (!row.crop_agrees) caught.push('Cropped re-read disagreed');
  if (!row.ocr_agrees) caught.push('OCR witness missed value');
  if (!row.empty && row.score < threshold) caught.push(`Score ${row.score.toFixed(3)} below ${threshold.toFixed(2)}`);
  return caught;
}

export function FailuresView({ evaluation }: FailuresViewProps) {
  const [split, setSplit] = useState<SplitKey>('test');
  const [filter, setFilter] = useState<FailureFilter>('all');
  const [fieldFilter, setFieldFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const threshold2 = evaluation.gate.thresholds['0.02'] ?? 0.97;
  const rows = split === 'test' ? evaluation.test_fields : evaluation.dev_fields;

  const allErrors = useMemo(() => {
    const errs = rows.filter((r) => !r.correct);
    // Always sort wrongly accepted answers FIRST, then abstain/review caught errors
    errs.sort((a, b) => {
      const rank = (s: string) => (s === 'accept' ? 0 : s === 'review' ? 1 : 2);
      const d = rank(a.status_2pct) - rank(b.status_2pct);
      if (d !== 0) return d;
      return b.score - a.score;
    });
    return errs;
  }, [rows]);

  const silentCount = allErrors.filter((r) => r.status_2pct === 'accept').length;
  const caughtCount = allErrors.length - silentCount;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allErrors.filter((r) => {
      if (filter === 'silent' && r.status_2pct !== 'accept') return false;
      if (filter === 'caught' && r.status_2pct === 'accept') return false;
      if (fieldFilter !== 'all' && r.field !== fieldFilter) return false;
      if (q) {
        const hay = `${r.doc_id} ${r.field} ${r.patram_value} ${r.true_value} ${r.reasons.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allErrors, filter, fieldFilter, search]);

  return (
    <main className="doc-page">
      <div className="doc-page-inner">
        <div className="page-head">
          <div>
            <h2 className="page-title">Failures</h2>
            <p className="page-subtitle">
              Wrongly accepted answers come first at the 2% error limit (cut-off {threshold2.toFixed(2)}). All {allErrors.length} wrong fields from {split === 'test' ? evaluation.source.test_file : evaluation.source.dev_file} (n = {rows.length} fields).
            </p>
          </div>

          <div className="head-controls">
            <div className="segmented" role="group" aria-label="Evaluation split">
              <button
                type="button"
                className={`seg-btn ${split === 'test' ? 'is-active' : ''}`}
                onClick={() => setSplit('test')}
              >
                Test ({evaluation.test_fields.filter((r) => !r.correct).length} errors)
              </button>
              <button
                type="button"
                className={`seg-btn ${split === 'dev' ? 'is-active' : ''}`}
                onClick={() => setSplit('dev')}
              >
                Dev folds ({evaluation.dev_fields.filter((r) => !r.correct).length} errors)
              </button>
            </div>
          </div>
        </div>

        <div className="subfilter-bar">
          <div className="segmented" role="group" aria-label="Failure filter">
            <button
              type="button"
              className={`seg-btn tabular ${filter === 'all' ? 'is-active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All errors ({allErrors.length})
            </button>
            <button
              type="button"
              className={`seg-btn tabular ${filter === 'silent' ? 'is-active' : ''}`}
              onClick={() => setFilter('silent')}
            >
              Wrongly accepted ({silentCount})
            </button>
            <button
              type="button"
              className={`seg-btn tabular ${filter === 'caught' ? 'is-active' : ''}`}
              onClick={() => setFilter('caught')}
            >
              Caught ({caughtCount})
            </button>
          </div>

          <div className="failures-right-controls">
            <select
              className="filter-select compact-select"
              value={fieldFilter}
              onChange={(e) => setFieldFilter(e.target.value)}
              aria-label="Filter by field type"
            >
              <option value="all">All fields</option>
              <option value="company">Company</option>
              <option value="date">Date</option>
              <option value="address">Address</option>
              <option value="total">Total</option>
            </select>
            <div className="search-wrap failures-search">
              <SearchIcon size={13} className="search-icon" />
              <input
                type="search"
                className="search-input"
                placeholder="Search ID or text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search failures"
              />
            </div>
          </div>
        </div>

        <div className="failures-list">
          {filtered.length === 0 ? (
            <div className="panel-box empty-box">No failure rows match the current filters.</div>
          ) : (
            filtered.map((row) => {
              const isSilent = row.status_2pct === 'accept';
              const missed = checksMissed(row, threshold2);
              const caught = checksCaught(row, threshold2);

              return (
                <article
                  key={`${row.doc_id}-${row.field}`}
                  className={`failure-row ${isSilent ? 'is-silent' : ''}`}
                >
                  <div className="failure-row-head">
                    <div className="failure-id-group">
                      <span className="failure-doc-id tabular">{row.doc_id}</span>
                      <span className="meta-sep">·</span>
                      <span className="failure-field">{fieldLabel(row.field)}</span>
                      <span className="meta-sep">·</span>
                      <span className="meta-text tabular">Score {formatNumber(row.score, 3)}</span>
                    </div>
                    <div className="failure-status-group">
                      {isSilent && <span className="silent-label">Wrongly accepted</span>}
                      {row.status_2pct === 'accept' && (
                        <span className="status-badge status-accept"><CheckCircleIcon size={12} /><span>Accept</span></span>
                      )}
                      {row.status_2pct === 'review' && (
                        <span className="status-badge status-review"><AlertTriangleIcon size={12} /><span>Review</span></span>
                      )}
                      {row.status_2pct === 'abstain' && (
                        <span className="status-badge status-abstain"><SlashCircleIcon size={12} /><span>Abstain</span></span>
                      )}
                    </div>
                  </div>

                  <div className="failure-body">
                    <div className="failure-crop-col">
                      {row.failure_crop_url ? (
                        <img
                          src={row.failure_crop_url}
                          alt={`Crop shown to Patram for ${row.doc_id} ${row.field}`}
                          className="failure-crop-img"
                        />
                      ) : (
                        <div className="failure-crop-missing">
                          Crop not available (public receipt image is not bundled in Patram_Track3_repo).
                        </div>
                      )}
                    </div>

                    <div className="failure-detail-col">
                      <div className="compare-grid">
                        <div className="compare-cell">
                          <span className="compare-label">Model answer</span>
                          <span className="compare-val">{displayValue(row.patram_value)}</span>
                        </div>
                        <div className="compare-cell">
                          <span className="compare-label">Correct answer (label)</span>
                          <span className="compare-val">{displayValue(row.true_value)}</span>
                        </div>
                      </div>

                      {row.review_note && (
                        <div className="failure-note">{row.review_note}</div>
                      )}

                      <div className="checks-strip">
                        <span className="checks-strip-label">
                          {isSilent ? 'Checks that missed it:' : 'Checks that flagged it:'}
                        </span>
                        <div className="checks-chips">
                          {(isSilent ? missed : caught).map((item) => (
                            <span
                              key={item}
                              className={`check-chip ${isSilent ? 'chip-missed' : 'chip-caught'}`}
                            >
                              {item}
                            </span>
                          ))}
                        </div>
                      </div>

                      {isSilent && !row.ocr_agrees && (
                        <div className="failure-minor-note">
                          Note: OCR witness did not match this value, but the combined score still cleared the 0.97 cut-off.
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </main>
  );
}
