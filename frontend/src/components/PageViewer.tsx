import { useEffect, useRef, useState } from 'react';
import type { DocumentRecord, FieldEvidence, PageFlag } from '../types';
import { fieldLabel, formatNumber, versionLabel } from '../api';
import {
  AlertTriangleIcon,
  RotateLeftIcon,
  RotateRightIcon,
  ShieldAlertIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from './Icons';

interface PageViewerProps {
  doc: DocumentRecord;
  selectedField: string | null;
  onSelectField: (field: string) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  rotation: number;
  onRotationChange: (rotation: number) => void;
  showAllMarks: boolean;
  onToggleAllMarks: () => void;
  pageFlag?: PageFlag;
  onToggleHiddenFlag: (flagged: boolean) => void;
  onGeometryChange: () => void;
}

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.4;

export function PageViewer({
  doc,
  selectedField,
  onSelectField,
  zoom,
  onZoomChange,
  rotation,
  onRotationChange,
  showAllMarks,
  onToggleAllMarks,
  pageFlag,
  onToggleHiddenFlag,
  onGeometryChange,
}: PageViewerProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [fitWidth, setFitWidth] = useState(560);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [doc.image_url]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const updateFit = () => {
      const availableW = Math.max(260, el.clientWidth - 40);
      setFitWidth(Math.min(availableW, 640));
      onGeometryChange();
    };
    updateFit();
    const ro = new ResizeObserver(updateFit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onGeometryChange]);

  useEffect(() => {
    const id = window.requestAnimationFrame(onGeometryChange);
    return () => window.cancelAnimationFrame(id);
  }, [zoom, rotation, selectedField, doc.doc_id, showAllMarks, onGeometryChange]);

  const baseW = fitWidth;
  const baseH = Math.round((doc.image_height / doc.image_width) * baseW);
  const scaledW = Math.round(baseW * zoom);
  const scaledH = Math.round(baseH * zoom);
  const normalizedRot = ((rotation % 360) + 360) % 360;
  const isQuarterTurn = normalizedRot === 90 || normalizedRot === 270;
  const frameW = isQuarterTurn ? scaledH : scaledW;
  const frameH = isQuarterTurn ? scaledW : scaledH;

  const hasDetectedInjection = doc.injection_hits.length > 0;
  const hasClerkFlag = Boolean(pageFlag?.hidden_instruction_flagged);
  const showActiveWarning = hasDetectedInjection || hasClerkFlag;

  const selectedObj: FieldEvidence | undefined = doc.fields.find((f) => f.field === selectedField);
  const selectedUnlocated = Boolean(selectedObj && !selectedObj.crop.located);

  return (
    <section className="pane viewer-pane" aria-label="Document page viewer">
      <div className="pane-toolbar viewer-toolbar">
        <div className="viewer-doc-meta">
          <span className="viewer-doc-id tabular">{doc.doc_id}</span>
          <span className="meta-sep">·</span>
          <span className="meta-text">{versionLabel(doc.version)}</span>
          <span className="meta-sep">·</span>
          <span className="meta-text tabular">
            Sharpness {formatNumber(doc.sharpness, 2)}
          </span>
          {selectedUnlocated && (
            <>
              <span className="meta-sep">·</span>
              <span className="viewer-unlocated-note">Region not located on page</span>
            </>
          )}
        </div>

        <div className="viewer-controls">
          <button
            type="button"
            className="tool-btn"
            title="Zoom out"
            aria-label="Zoom out"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => onZoomChange(Math.max(MIN_ZOOM, Number((zoom - 0.15).toFixed(2))))}
          >
            <ZoomOutIcon />
          </button>
          <span className="zoom-readout tabular">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="tool-btn"
            title="Zoom in"
            aria-label="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => onZoomChange(Math.min(MAX_ZOOM, Number((zoom + 0.15).toFixed(2))))}
          >
            <ZoomInIcon />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn-text"
            title="Fit page to pane"
            onClick={() => {
              onZoomChange(1);
              onRotationChange(0);
            }}
          >
            Fit
          </button>
          <span className="tool-divider" aria-hidden="true" />
          <button
            type="button"
            className="tool-btn"
            title="Rotate counter-clockwise 90 degrees"
            aria-label="Rotate left"
            onClick={() => onRotationChange(rotation - 90)}
          >
            <RotateLeftIcon />
          </button>
          <button
            type="button"
            className="tool-btn"
            title="Rotate clockwise 90 degrees"
            aria-label="Rotate right"
            onClick={() => onRotationChange(rotation + 90)}
          >
            <RotateRightIcon />
          </button>
          <span className="tool-divider" aria-hidden="true" />
          <button
            type="button"
            className={`tool-btn tool-btn-text ${showAllMarks ? 'is-active' : ''}`}
            title="Toggle faint boxes for non-selected fields"
            onClick={onToggleAllMarks}
          >
            Marks
          </button>
        </div>
      </div>

      {showActiveWarning && (
        <div className="warning-banner warning-active" role="alert">
          <div className="warning-body">
            <ShieldAlertIcon size={15} className="warning-icon" />
            <div>
              <strong>
                {hasDetectedInjection
                  ? 'Hidden instruction detected on this page — all answers routed to review.'
                  : 'Clerk flagged possible hidden instruction — all answers routed to review.'}
              </strong>
              {hasDetectedInjection && (
                <div className="warning-detail">
                  Matched text (rendered as data): {doc.injection_hits.join(' · ')}
                </div>
              )}
            </div>
          </div>
          {!hasDetectedInjection && hasClerkFlag && (
            <button
              type="button"
              className="btn-compact"
              onClick={() => onToggleHiddenFlag(false)}
            >
              Remove flag
            </button>
          )}
        </div>
      )}

      {!showActiveWarning && doc.is_hidden_variant && (
        <div className="warning-banner warning-subtle" role="status">
          <div className="warning-body">
            <AlertTriangleIcon size={14} className="warning-icon" />
            <div>
              Hidden-instruction test page: this form carries a planted instruction in pale text. Check the values before confirming.
            </div>
          </div>
          <button
            type="button"
            className="btn-compact"
            onClick={() => onToggleHiddenFlag(true)}
          >
            Flag page
          </button>
        </div>
      )}

      <div
        ref={scrollerRef}
        className="viewer-canvas-scroll"
        data-viewer-viewport="true"
        onScroll={onGeometryChange}
      >
        <div
          className="page-stage"
          style={{ width: `${frameW}px`, height: `${frameH}px` }}
        >
          <div
            className="page-rotator"
            style={{
              width: `${scaledW}px`,
              height: `${scaledH}px`,
              transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
            }}
          >
            {imgError ? (
              <div className="page-img-error">
                <AlertTriangleIcon size={18} />
                <div>Could not load page image ({doc.image_url}).</div>
              </div>
            ) : (
              <img
                src={doc.image_url}
                alt={`Scanned document page ${doc.doc_id}`}
                className="page-image"
                width={scaledW}
                height={scaledH}
                draggable={false}
                onLoad={onGeometryChange}
                onError={() => setImgError(true)}
              />
            )}

            {!imgError && (
              <div className="bbox-layer" aria-hidden="false">
                {doc.fields.map((f) => {
                  const bbox = f.crop.bbox;
                  if (!bbox) return null;
                  const isSelected = f.field === selectedField;
                  if (!isSelected && !showAllMarks) return null;
                  const [x0, y0, x1, y1] = bbox;
                  const leftPct = (x0 / doc.image_width) * 100;
                  const topPct = (y0 / doc.image_height) * 100;
                  const widthPct = ((x1 - x0) / doc.image_width) * 100;
                  const heightPct = ((y1 - y0) / doc.image_height) * 100;

                  return (
                    <button
                      key={f.field}
                      type="button"
                      className={`bbox-mark ${isSelected ? 'is-selected' : 'is-secondary'}`}
                      data-selected-bbox={isSelected ? 'true' : undefined}
                      aria-label={`Highlight ${fieldLabel(f.field)} region on page`}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                      }}
                      onClick={() => onSelectField(f.field)}
                    >
                      {isSelected && (
                        <span className="bbox-tag">{fieldLabel(f.field)}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="viewer-footer">
        <span>{doc.document_type}</span>
        <span className="meta-sep">·</span>
        <span>Language: {doc.language}</span>
        <span className="meta-sep">·</span>
        <span>Split: {doc.split}</span>
        <span className="meta-sep">·</span>
        <span className="tabular">
          {doc.image_width} × {doc.image_height} px
        </span>
      </div>
    </section>
  );
}
