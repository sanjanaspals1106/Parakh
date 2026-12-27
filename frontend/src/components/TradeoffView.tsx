import { useMemo, useState } from 'react';
import type { ErrorLimitKey, EvalFieldRow, EvalSummaryMetric, EvaluationPayload } from '../types';
import { formatPercent } from '../api';
import { AlertTriangleIcon, CheckCircleIcon, SlashCircleIcon } from './Icons';

interface TradeoffViewProps {
  evaluation: EvaluationPayload;
  errorLimit: ErrorLimitKey;
  onErrorLimitChange: (limit: ErrorLimitKey) => void;
}

type SplitKey = 'test' | 'dev';
type SubsetKey = 'public' | 'stress' | 'combined';

interface MetricsAtThreshold {
  threshold: number;
  n: number;
  accepted: number;
  review: number;
  abstain: number;
  wrongAccepted: number;
  acceptedShare: number;
  sentToPersonShare: number;
  accuracyAmongAccepted: number | null;
  silentPer1000: number;
}

function evaluateAtThreshold(rows: EvalFieldRow[], threshold: number, useSaved2Pct = false): MetricsAtThreshold {
  const n = rows.length;
  let accepted = 0;
  let review = 0;
  let abstain = 0;
  let wrongAccepted = 0;

  for (const r of rows) {
    const status = useSaved2Pct
      ? r.status_2pct
      : r.empty
        ? 'abstain'
        : r.hard_fail || r.score < threshold
          ? 'review'
          : 'accept';

    if (status === 'abstain') {
      abstain += 1;
    } else if (status === 'review') {
      review += 1;
    } else {
      accepted += 1;
      if (!r.correct) wrongAccepted += 1;
    }
  }

  return {
    threshold,
    n,
    accepted,
    review,
    abstain,
    wrongAccepted,
    acceptedShare: n > 0 ? accepted / n : 0,
    sentToPersonShare: n > 0 ? (review + abstain) / n : 0,
    accuracyAmongAccepted: accepted > 0 ? (accepted - wrongAccepted) / accepted : null,
    silentPer1000: n > 0 ? (1000 * wrongAccepted) / n : 0,
  };
}

function evaluateRaw(rows: EvalFieldRow[]): MetricsAtThreshold {
  const n = rows.length;
  let accepted = 0;
  let abstain = 0;
  let wrongAccepted = 0;
  for (const r of rows) {
    if (r.empty) {
      abstain += 1;
    } else {
      accepted += 1;
      if (!r.correct) wrongAccepted += 1;
    }
  }
  return {
    threshold: 0,
    n,
    accepted,
    review: 0,
    abstain,
    wrongAccepted,
    acceptedShare: n > 0 ? accepted / n : 0,
    sentToPersonShare: n > 0 ? abstain / n : 0,
    accuracyAmongAccepted: accepted > 0 ? (accepted - wrongAccepted) / accepted : null,
    silentPer1000: n > 0 ? (1000 * wrongAccepted) / n : 0,
  };
}

function evaluateSimple(rows: EvalFieldRow[]): MetricsAtThreshold {
  const n = rows.length;
  let accepted = 0;
  let review = 0;
  let abstain = 0;
  let wrongAccepted = 0;
  for (const r of rows) {
    if (r.empty) {
      abstain += 1;
    } else if (!r.reads_agree || r.hard_fail) {
      review += 1;
    } else {
      accepted += 1;
      if (!r.correct) wrongAccepted += 1;
    }
  }
  return {
    threshold: 0,
    n,
    accepted,
    review,
    abstain,
    wrongAccepted,
    acceptedShare: n > 0 ? accepted / n : 0,
    sentToPersonShare: n > 0 ? (review + abstain) / n : 0,
    accuracyAmongAccepted: accepted > 0 ? (accepted - wrongAccepted) / accepted : null,
    silentPer1000: n > 0 ? (1000 * wrongAccepted) / n : 0,
  };
}

const CHART_W = 660;
const CHART_H = 340;
const PAD = { top: 24, right: 24, bottom: 48, left: 58 };
const PLOT_W = CHART_W - PAD.left - PAD.right;
const PLOT_H = CHART_H - PAD.top - PAD.bottom;

export function TradeoffView({ evaluation, errorLimit, onErrorLimitChange }: TradeoffViewProps) {
  const [split, setSplit] = useState<SplitKey>('test');
  const [subset, setSubset] = useState<SubsetKey>('public');
  const [threshold, setThreshold] = useState<number>(() => evaluation.gate.thresholds[errorLimit] ?? 0.97);

  const allSplitRows = split === 'test' ? evaluation.test_fields : evaluation.dev_fields;
  const rows = useMemo(() => {
    if (subset === 'public') return allSplitRows.filter((r) => r.group === 'sroie' || r.group === 'cord');
    if (subset === 'stress') return allSplitRows.filter((r) => r.group === 'stress_forms');
    return allSplitRows;
  }, [allSplitRows, subset]);

  const publicCount = useMemo(
    () => allSplitRows.filter((r) => r.group === 'sroie' || r.group === 'cord').length,
    [allSplitRows],
  );
  const stressCount = useMemo(
    () => allSplitRows.filter((r) => r.group === 'stress_forms').length,
    [allSplitRows],
  );

  // Build curve from saved evaluation rows over dense score thresholds
  const curve = useMemo(() => {
    const pts: MetricsAtThreshold[] = [];
    for (let i = 0; i <= 100; i += 1) {
      const t = i / 100;
      pts.push(evaluateAtThreshold(rows, t));
    }
    return pts.filter((p) => p.accuracyAmongAccepted !== null);
  }, [rows]);

  const saved2Threshold = evaluation.gate.thresholds['0.02'] ?? 0.97;
  const active = useMemo(
    () => evaluateAtThreshold(rows, threshold, Math.abs(threshold - saved2Threshold) < 0.0005),
    [rows, threshold, saved2Threshold],
  );
  const rawBase = useMemo(() => evaluateRaw(rows), [rows]);
  const simpleBase = useMemo(() => evaluateSimple(rows), [rows]);

  // Compute y-axis range cleanly from actual values (never distort)
  const yDomain = useMemo(() => {
    const accs = [
      ...curve.map((p) => p.accuracyAmongAccepted as number),
      rawBase.accuracyAmongAccepted ?? 1,
      simpleBase.accuracyAmongAccepted ?? 1,
      active.accuracyAmongAccepted ?? 1,
    ];
    const minVal = Math.min(...accs);
    const floor = Math.max(0.85, Math.floor((minVal - 0.01) * 100) / 100);
    return { min: floor, max: 1.0 };
  }, [curve, rawBase, simpleBase, active]);

  const xScale = (sentShare: number) => PAD.left + sentShare * PLOT_W;
  const yScale = (acc: number) => {
    const span = Math.max(0.01, yDomain.max - yDomain.min);
    return PAD.top + (1 - (acc - yDomain.min) / span) * PLOT_H;
  };

  const curvePath = useMemo(() => {
    if (curve.length === 0) return '';
    return curve
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xScale(p.sentToPersonShare).toFixed(1)} ${yScale(p.accuracyAmongAccepted as number).toFixed(1)}`)
      .join(' ');
  }, [curve, yDomain]);

  const yTicks = useMemo(() => {
    const span = yDomain.max - yDomain.min;
    const step = span <= 0.05 ? 0.01 : span <= 0.1 ? 0.02 : 0.05;
    const ticks: number[] = [];
    for (let v = yDomain.min; v <= yDomain.max + 0.0001; v += step) {
      ticks.push(Number(v.toFixed(3)));
    }
    if (ticks[ticks.length - 1] < 1) ticks.push(1);
    return ticks;
  }, [yDomain]);

  const xTicks = [0, 0.2, 0.4, 0.6, 0.8, 1.0];

  const savedThresholds = evaluation.gate.thresholds;
  const summaryMap = split === 'test' ? evaluation.final_summary : evaluation.dev_summary;
  const removalRows = Object.entries(summaryMap).filter(([k]) => k.startsWith('removal:')) as [
    string,
    EvalSummaryMetric,
  ][];

  const applyPreset = (lim: ErrorLimitKey) => {
    onErrorLimitChange(lim);
    setThreshold(savedThresholds[lim] ?? 0.97);
  };

  const subsetDescription =
    subset === 'public'
      ? `Public benchmarks only: SROIE + CORD receipts (n = ${rows.length} fields).`
      : subset === 'stress'
        ? `Stress set only: synthetic Indian expense-claim forms across 6 versions (n = ${rows.length} fields).`
        : `Combined ${split} set (public benchmarks + stress forms, n = ${rows.length} fields).`;

  return (
    <main className="doc-page">
      <div className="doc-page-inner">
        <div className="page-head">
          <div>
            <h2 className="page-title">Accuracy and review trade-off</h2>
            <p className="page-subtitle">
              Saved evaluation results from {split === 'test' ? evaluation.source.test_file : evaluation.source.dev_file}. Public benchmarks and the synthetic stress set are kept separate.
            </p>
          </div>

          <div className="head-controls">
            <div className="segmented" role="group" aria-label="Evaluation split">
              <button
                type="button"
                className={`seg-btn ${split === 'test' ? 'is-active' : ''}`}
                onClick={() => setSplit('test')}
              >
                Test (n={evaluation.source.test_fields})
              </button>
              <button
                type="button"
                className={`seg-btn ${split === 'dev' ? 'is-active' : ''}`}
                onClick={() => setSplit('dev')}
              >
                Dev folds (n={evaluation.source.dev_fields})
              </button>
            </div>
          </div>
        </div>

        <div className="subfilter-bar">
          <div className="segmented" role="group" aria-label="Dataset subset">
            <button
              type="button"
              className={`seg-btn ${subset === 'public' ? 'is-active' : ''}`}
              onClick={() => setSubset('public')}
            >
              Public benchmarks (n={publicCount})
            </button>
            <button
              type="button"
              className={`seg-btn ${subset === 'stress' ? 'is-active' : ''}`}
              onClick={() => setSubset('stress')}
            >
              My stress set (n={stressCount})
            </button>
            <button
              type="button"
              className={`seg-btn ${subset === 'combined' ? 'is-active' : ''}`}
              onClick={() => setSubset('combined')}
            >
              Combined (n={allSplitRows.length})
            </button>
          </div>

          <span className="inline-note">{subsetDescription}</span>
        </div>

        <div className="policy-note">
          <strong>Definition:</strong> {evaluation.source.abstentions_note}
        </div>

        <div className="tradeoff-grid">
          <section className="panel-box">
            <div className="panel-box-header">
              <span className="panel-box-title">Accuracy among accepted vs. share sent to a person</span>
              <span className="panel-box-meta tabular">n = {rows.length} fields</span>
            </div>

            <div className="chart-wrap">
              <svg
                viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                className="tradeoff-svg"
                role="img"
                aria-label="Line chart of accuracy among accepted answers against share sent to a person"
              >
                {/* Horizontal gridlines */}
                {yTicks.map((tv) => (
                  <g key={tv}>
                    <line
                      x1={PAD.left}
                      y1={yScale(tv)}
                      x2={CHART_W - PAD.right}
                      y2={yScale(tv)}
                      className="chart-grid"
                    />
                    <text
                      x={PAD.left - 8}
                      y={yScale(tv) + 4}
                      textAnchor="end"
                      className="chart-tick tabular"
                    >
                      {(tv * 100).toFixed(0)}%
                    </text>
                  </g>
                ))}

                {/* Vertical gridlines */}
                {xTicks.map((xv) => (
                  <g key={xv}>
                    <line
                      x1={xScale(xv)}
                      y1={PAD.top}
                      x2={xScale(xv)}
                      y2={CHART_H - PAD.bottom}
                      className="chart-grid"
                    />
                    <text
                      x={xScale(xv)}
                      y={CHART_H - PAD.bottom + 18}
                      textAnchor="middle"
                      className="chart-tick tabular"
                    >
                      {(xv * 100).toFixed(0)}%
                    </text>
                  </g>
                ))}

                {/* Axes */}
                <line
                  x1={PAD.left}
                  y1={CHART_H - PAD.bottom}
                  x2={CHART_W - PAD.right}
                  y2={CHART_H - PAD.bottom}
                  className="chart-axis"
                />
                <line
                  x1={PAD.left}
                  y1={PAD.top}
                  x2={PAD.left}
                  y2={CHART_H - PAD.bottom}
                  className="chart-axis"
                />

                {/* Axis labels */}
                <text
                  x={PAD.left + PLOT_W / 2}
                  y={CHART_H - 10}
                  textAnchor="middle"
                  className="chart-axis-label"
                >
                  Share sent to a person (review + abstain)
                </text>
                <text
                  x={16}
                  y={PAD.top + PLOT_H / 2}
                  textAnchor="middle"
                  transform={`rotate(-90 16 ${PAD.top + PLOT_H / 2})`}
                  className="chart-axis-label"
                >
                  Accuracy among accepted
                </text>

                {/* Trade-off curve */}
                {curvePath && <path d={curvePath} className="chart-curve" />}

                {/* Raw Patram baseline */}
                {rawBase.accuracyAmongAccepted !== null && (
                  <g>
                    <rect
                      x={xScale(rawBase.sentToPersonShare) - 4}
                      y={yScale(rawBase.accuracyAmongAccepted) - 4}
                      width="8"
                      height="8"
                      className="chart-dot-raw"
                    />
                    <text
                      x={Math.min(xScale(rawBase.sentToPersonShare) + 10, CHART_W - 110)}
                      y={yScale(rawBase.accuracyAmongAccepted) + 4}
                      className="chart-point-label"
                    >
                      Raw ({formatPercent(rawBase.accuracyAmongAccepted, 1)})
                    </text>
                  </g>
                )}

                {/* Simple two-reads baseline */}
                {simpleBase.accuracyAmongAccepted !== null && (
                  <g>
                    <circle
                      cx={xScale(simpleBase.sentToPersonShare)}
                      cy={yScale(simpleBase.accuracyAmongAccepted)}
                      r="4"
                      className="chart-dot-simple"
                    />
                  </g>
                )}

                {/* Current slider threshold marker */}
                {active.accuracyAmongAccepted !== null && (
                  <g>
                    <line
                      x1={xScale(active.sentToPersonShare)}
                      y1={PAD.top}
                      x2={xScale(active.sentToPersonShare)}
                      y2={CHART_H - PAD.bottom}
                      className="chart-guide-line"
                    />
                    <circle
                      cx={xScale(active.sentToPersonShare)}
                      cy={yScale(active.accuracyAmongAccepted)}
                      r="6"
                      className="chart-dot-active"
                    />
                  </g>
                )}
              </svg>
            </div>

            <div className="chart-legend">
              <span className="legend-item">
                <span className="legend-swatch swatch-curve" />
                <span>Full checker curve</span>
              </span>
              <span className="legend-item">
                <span className="legend-swatch swatch-active" />
                <span>Current cut-off ({threshold > 1 ? 'accepts none' : threshold.toFixed(2)})</span>
              </span>
              <span className="legend-item">
                <span className="legend-swatch swatch-raw" />
                <span>Raw Patram</span>
              </span>
              <span className="legend-item">
                <span className="legend-swatch swatch-simple" />
                <span>Two reads agree</span>
              </span>
            </div>
          </section>

          <section className="panel-box">
            <div className="panel-box-header">
              <span className="panel-box-title">Threshold control</span>
              <span className="panel-box-meta tabular">
                {threshold > 1 ? '1.01 (accept none)' : threshold.toFixed(2)}
              </span>
            </div>

            <div className="slider-block">
              <label htmlFor="threshold-slider" className="slider-label">
                Score cut-off to auto-accept a field
              </label>
              <input
                id="threshold-slider"
                type="range"
                min="0"
                max="1.01"
                step="0.01"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="flat-slider"
              />
              <div className="slider-scale tabular">
                <span>0.00 (accept all)</span>
                <span>0.50</span>
                <span>1.01 (none)</span>
              </div>

              <div className="preset-row">
                <span className="preset-label">Saved cut-offs:</span>
                {(['0.01', '0.02', '0.05'] as ErrorLimitKey[]).map((lim) => (
                  <button
                    key={lim}
                    type="button"
                    className={`btn-compact ${Math.abs(threshold - savedThresholds[lim]) < 0.005 ? 'is-active-preset' : ''}`}
                    onClick={() => applyPreset(lim)}
                  >
                    {Math.round(Number(lim) * 100)}% limit ({savedThresholds[lim] > 1 ? '1.01' : savedThresholds[lim].toFixed(2)})
                  </button>
                ))}
              </div>
            </div>

            <table className="data-table compact-table">
              <tbody>
                <tr>
                  <td>Sample size</td>
                  <td className="num-cell tabular">{active.n} fields</td>
                </tr>
                <tr>
                  <td>
                    <span className="status-inline">
                      <span className="status-badge status-accept"><CheckCircleIcon size={12} /><span>Accept</span></span>
                    </span>
                  </td>
                  <td className="num-cell tabular">
                    {active.accepted} ({formatPercent(active.acceptedShare, 1)})
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className="status-inline">
                      <span className="status-badge status-review"><AlertTriangleIcon size={12} /><span>Review</span></span>
                    </span>
                  </td>
                  <td className="num-cell tabular">
                    {active.review} ({formatPercent(active.n > 0 ? active.review / active.n : 0, 1)})
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className="status-inline">
                      <span className="status-badge status-abstain"><SlashCircleIcon size={12} /><span>Abstain</span></span>
                    </span>
                  </td>
                  <td className="num-cell tabular">
                    {active.abstain} ({formatPercent(active.n > 0 ? active.abstain / active.n : 0, 1)})
                  </td>
                </tr>
                <tr>
                  <td><strong>Sent to a person (review + abstain)</strong></td>
                  <td className="num-cell tabular">
                    <strong>{active.review + active.abstain} ({formatPercent(active.sentToPersonShare, 1)})</strong>
                  </td>
                </tr>
                <tr>
                  <td>Accuracy among accepted</td>
                  <td className="num-cell tabular">
                    {active.accuracyAmongAccepted === null
                      ? 'not available'
                      : formatPercent(active.accuracyAmongAccepted, 1)}
                  </td>
                </tr>
                <tr>
                  <td>Wrongly accepted (silent errors)</td>
                  <td className="num-cell tabular">
                    {active.wrongAccepted} ({active.silentPer1000.toFixed(1)} / 1,000)
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="panel-footnote">
              At the 1% error limit, the cut-off is 1.01 (accepts nothing) because the evaluation set is too small to certify 1% error at 95% confidence.
            </div>
          </section>
        </div>

        <section className="panel-box section-gap">
          <div className="panel-box-header">
            <span className="panel-box-title">Baseline comparison on selected subset</span>
            <span className="panel-box-meta tabular">n = {rows.length} fields</span>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>System</th>
                <th className="num-head">Accepted</th>
                <th className="num-head">Accuracy of accepted</th>
                <th className="num-head">Sent to person</th>
                <th className="num-head">Silent errors / 1,000</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Raw Patram (accept non-empty)</td>
                <td className="num-cell tabular">{rawBase.accepted} ({formatPercent(rawBase.acceptedShare, 1)})</td>
                <td className="num-cell tabular">{formatPercent(rawBase.accuracyAmongAccepted, 1)}</td>
                <td className="num-cell tabular">{rawBase.review + rawBase.abstain} ({formatPercent(rawBase.sentToPersonShare, 1)})</td>
                <td className="num-cell tabular">{rawBase.silentPer1000.toFixed(1)}</td>
              </tr>
              <tr>
                <td>Simple check (two reads agree + hard checks)</td>
                <td className="num-cell tabular">{simpleBase.accepted} ({formatPercent(simpleBase.acceptedShare, 1)})</td>
                <td className="num-cell tabular">{formatPercent(simpleBase.accuracyAmongAccepted, 1)}</td>
                <td className="num-cell tabular">{simpleBase.review + simpleBase.abstain} ({formatPercent(simpleBase.sentToPersonShare, 1)})</td>
                <td className="num-cell tabular">{simpleBase.silentPer1000.toFixed(1)}</td>
              </tr>
              <tr className="highlight-row">
                <td>Full system at current slider ({threshold > 1 ? '1.01' : threshold.toFixed(2)})</td>
                <td className="num-cell tabular">{active.accepted} ({formatPercent(active.acceptedShare, 1)})</td>
                <td className="num-cell tabular">{active.accuracyAmongAccepted === null ? 'not available' : formatPercent(active.accuracyAmongAccepted, 1)}</td>
                <td className="num-cell tabular">{active.review + active.abstain} ({formatPercent(active.sentToPersonShare, 1)})</td>
                <td className="num-cell tabular">{active.silentPer1000.toFixed(1)}</td>
              </tr>
            </tbody>
          </table>
        </section>

        {removalRows.length > 0 && (
          <section className="panel-box section-gap">
            <div className="panel-box-header">
              <span className="panel-box-title">Signal-removal test at 2% limit (combined {split} set)</span>
              <span className="panel-box-meta tabular">
                n = {split === 'test' ? evaluation.source.test_fields : evaluation.source.dev_fields} fields
              </span>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Variant</th>
                  <th className="num-head">Accepted</th>
                  <th className="num-head">Accuracy of accepted</th>
                  <th className="num-head">Sent to person</th>
                  <th className="num-head">Silent errors / 1,000</th>
                </tr>
              </thead>
              <tbody>
                {removalRows.map(([label, m]) => (
                  <tr key={label}>
                    <td>{label.replace('removal: ', '')}</td>
                    <td className="num-cell tabular">{Math.round(m.accepted)} ({formatPercent(m.accepted_share, 1)})</td>
                    <td className="num-cell tabular">{m.accuracy_among_accepted === null ? 'not available' : formatPercent(m.accuracy_among_accepted, 1)}</td>
                    <td className="num-cell tabular">{formatPercent(m.sent_to_person, 1)}</td>
                    <td className="num-cell tabular">{m.silent_errors_per_1000.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="panel-footnote">
              Most of the gain at the 2% limit comes from the field type signal (company names carry more label mismatches in SROIE). Saved summary values match results/{split === 'test' ? 'final_results.json' : 'dev_results.json'}.
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
