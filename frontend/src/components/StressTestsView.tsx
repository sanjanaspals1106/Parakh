import { useMemo, useState } from 'react';
import type { ErrorLimitKey, EvalFieldRow, EvaluationPayload } from '../types';
import { formatNumber, formatPercent, versionLabel } from '../api';
import { AlertTriangleIcon, CheckCircleIcon, SlashCircleIcon } from './Icons';

interface StressTestsViewProps {
  evaluation: EvaluationPayload;
  errorLimit: ErrorLimitKey;
  onInspectVersion: (version: string) => void;
}

type SplitKey = 'test' | 'dev';

const VERSION_ORDER = ['clean', 'blurred', 'skewed', 'photocopied', 'handwritten', 'hidden'];

interface VersionStats {
  version: string;
  pages: number;
  fields: number;
  accepted: number;
  review: number;
  abstain: number;
  wrongAccepted: number;
  correctTotal: number;
  readsAgree: number;
  cropAgrees: number;
  cropLocated: number;
  ocrAgrees: number;
  meanSharpness: number | null;
  injectionHitsPages: number;
  acceptedShare: number;
  accuracyAmongAccepted: number | null;
  silentPer1000: number;
}

function computeStats(
  version: string,
  rows: EvalFieldRow[],
  threshold: number,
  useSaved2Pct: boolean,
): VersionStats {
  const n = rows.length;
  const pageSet = new Set(rows.map((r) => r.doc_id));
  const injPageSet = new Set(rows.filter((r) => r.injection_hit_count > 0).map((r) => r.doc_id));
  let accepted = 0;
  let review = 0;
  let abstain = 0;
  let wrongAccepted = 0;
  let correctTotal = 0;
  let readsAgree = 0;
  let cropAgrees = 0;
  let cropLocated = 0;
  let ocrAgrees = 0;
  let sharpSum = 0;
  let sharpCount = 0;

  for (const r of rows) {
    if (r.correct) correctTotal += 1;
    if (r.reads_agree) readsAgree += 1;
    if (r.crop_agrees) cropAgrees += 1;
    if (r.crop_located) cropLocated += 1;
    if (r.ocr_agrees) ocrAgrees += 1;
    if (r.sharpness !== null) {
      sharpSum += r.sharpness;
      sharpCount += 1;
    }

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
    version,
    pages: pageSet.size,
    fields: n,
    accepted,
    review,
    abstain,
    wrongAccepted,
    correctTotal,
    readsAgree,
    cropAgrees,
    cropLocated,
    ocrAgrees,
    meanSharpness: sharpCount > 0 ? sharpSum / sharpCount : null,
    injectionHitsPages: injPageSet.size,
    acceptedShare: n > 0 ? accepted / n : 0,
    accuracyAmongAccepted: accepted > 0 ? (accepted - wrongAccepted) / accepted : null,
    silentPer1000: n > 0 ? (1000 * wrongAccepted) / n : 0,
  };
}

export function StressTestsView({
  evaluation,
  errorLimit,
  onInspectVersion,
}: StressTestsViewProps) {
  const [split, setSplit] = useState<SplitKey>('test');
  const threshold = evaluation.gate.thresholds[errorLimit] ?? 0.97;

  const statsList = useMemo(() => {
    const sourceRows = (split === 'test' ? evaluation.test_fields : evaluation.dev_fields).filter(
      (r) => r.group === 'stress_forms' && r.version,
    );
    const byVersion = new Map<string, EvalFieldRow[]>();
    for (const r of sourceRows) {
      const v = r.version as string;
      const bucket = byVersion.get(v) ?? [];
      bucket.push(r);
      byVersion.set(v, bucket);
    }
    const useSaved2Pct = errorLimit === '0.02';
    return VERSION_ORDER.filter((v) => byVersion.has(v)).map((v) =>
      computeStats(v, byVersion.get(v) ?? [], threshold, useSaved2Pct),
    );
  }, [evaluation, split, threshold, errorLimit]);

  const cleanStats = statsList.find((s) => s.version === 'clean');
  const limitPct = Math.round(Number(errorLimit) * 100);

  return (
    <main className="doc-page">
      <div className="doc-page-inner">
        <div className="page-head">
          <div>
            <h2 className="page-title">Stress tests</h2>
            <p className="page-subtitle">
              Synthetic Indian expense-claim forms across five degraded or adversarial versions, compared with clean pages at the {limitPct}% error limit (cut-off {threshold > 1 ? '1.01' : threshold.toFixed(2)}).
            </p>
          </div>

          <div className="head-controls">
            <div className="segmented" role="group" aria-label="Evaluation split">
              <button
                type="button"
                className={`seg-btn ${split === 'test' ? 'is-active' : ''}`}
                onClick={() => setSplit('test')}
              >
                Test forms (15 each)
              </button>
              <button
                type="button"
                className={`seg-btn ${split === 'dev' ? 'is-active' : ''}`}
                onClick={() => setSplit('dev')}
              >
                Dev forms (15 each)
              </button>
            </div>
          </div>
        </div>

        {threshold > 1 ? (
          <section className="panel-box section-gap">
            <div className="panel-box-header">
              <span className="panel-box-title">Outcome by page condition compared with clean</span>
              <span className="panel-box-meta tabular">{limitPct}% error limit</span>
            </div>
            <p style={{ padding: '18px 16px', margin: 0, color: 'var(--text-muted)' }}>
              The 1% limit is the strictest setting: every field is sent to a person, so there is nothing to compare across page
              conditions. Choose the <b>2%</b> or <b>5%</b> limit (top right) to see how each kind of page is handled.
            </p>
          </section>
        ) : (
        <section className="panel-box section-gap">
          <div className="panel-box-header">
            <span className="panel-box-title">Outcome by page condition compared with clean</span>
            <span className="panel-box-meta tabular">{limitPct}% error limit</span>
          </div>

          <table className="data-table">
            <thead>
              <tr>
                <th>Page version</th>
                <th className="num-head">Sample</th>
                <th className="num-head">Accepted</th>
                <th className="num-head">vs. clean</th>
                <th className="bar-head">Routing breakdown</th>
                <th className="num-head">Accuracy of accepted</th>
                <th className="num-head">Silent / 1,000</th>
                <th className="action-head">Inspect</th>
              </tr>
            </thead>
            <tbody>
              {statsList.map((s) => {
                const deltaPp = cleanStats
                  ? (s.acceptedShare - cleanStats.acceptedShare) * 100
                  : 0;
                const accPct = s.fields > 0 ? (s.accepted / s.fields) * 100 : 0;
                const revPct = s.fields > 0 ? (s.review / s.fields) * 100 : 0;
                const absPct = s.fields > 0 ? (s.abstain / s.fields) * 100 : 0;

                return (
                  <tr key={s.version} className={s.version === 'clean' ? 'highlight-row' : undefined}>
                    <td>
                      <span className="version-name">{versionLabel(s.version)}</span>
                    </td>
                    <td className="num-cell tabular">
                      {s.pages}p / {s.fields}f
                    </td>
                    <td className="num-cell tabular">
                      {s.accepted} ({formatPercent(s.acceptedShare, 1)})
                    </td>
                    <td className="num-cell tabular">
                      {s.version === 'clean'
                        ? 'Baseline'
                        : `${deltaPp >= 0 ? '+' : ''}${deltaPp.toFixed(1)} pp`}
                    </td>
                    <td>
                      <div className="stacked-bar" aria-label={`${s.accepted} accept, ${s.review} review, ${s.abstain} abstain`}>
                        {accPct > 0 && <div className="seg-accept" style={{ width: `${accPct}%` }} />}
                        {revPct > 0 && <div className="seg-review" style={{ width: `${revPct}%` }} />}
                        {absPct > 0 && <div className="seg-abstain" style={{ width: `${absPct}%` }} />}
                      </div>
                      <div className="bar-caption tabular">
                        {s.accepted} accept · {s.review} review · {s.abstain} abstain
                      </div>
                    </td>
                    <td className="num-cell tabular">
                      {s.accuracyAmongAccepted === null
                        ? 'not available'
                        : formatPercent(s.accuracyAmongAccepted, 1)}
                    </td>
                    <td className="num-cell tabular">{s.silentPer1000.toFixed(1)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-compact"
                        onClick={() => onInspectVersion(s.version)}
                      >
                        Open in desk
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="table-legend">
            <span className="status-badge status-accept"><CheckCircleIcon size={12} /><span>Accept</span></span>
            <span className="status-badge status-review"><AlertTriangleIcon size={12} /><span>Review</span></span>
            <span className="status-badge status-abstain"><SlashCircleIcon size={12} /><span>Abstain</span></span>
          </div>
        </section>
        )}

        <section className="panel-box section-gap">
          <div className="panel-box-header">
            <span className="panel-box-title">Evidence signal breakdown by page condition</span>
            <span className="panel-box-meta">Raw model correctness &amp; check pass rates</span>
          </div>

          <table className="data-table">
            <thead>
              <tr>
                <th>Page version</th>
                <th className="num-head">Model correct</th>
                <th className="num-head">Two reads agree</th>
                <th className="num-head">Crop located</th>
                <th className="num-head">Crop agrees</th>
                <th className="num-head">OCR witness</th>
                <th className="num-head">Mean sharpness</th>
              </tr>
            </thead>
            <tbody>
              {statsList.map((s) => (
                <tr key={s.version} className={s.version === 'clean' ? 'highlight-row' : undefined}>
                  <td>{versionLabel(s.version)}</td>
                  <td className="num-cell tabular">
                    {s.correctTotal}/{s.fields} ({formatPercent(s.correctTotal / s.fields, 1)})
                  </td>
                  <td className="num-cell tabular">
                    {formatPercent(s.readsAgree / s.fields, 1)}
                  </td>
                  <td className="num-cell tabular">
                    {formatPercent(s.cropLocated / s.fields, 1)}
                  </td>
                  <td className="num-cell tabular">
                    {formatPercent(s.cropAgrees / s.fields, 1)}
                  </td>
                  <td className="num-cell tabular">
                    {formatPercent(s.ocrAgrees / s.fields, 1)}
                  </td>
                  <td className="num-cell tabular">{formatNumber(s.meanSharpness, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}
