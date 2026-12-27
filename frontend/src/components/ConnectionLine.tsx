import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

interface ConnectionLineProps {
  workspaceRef: RefObject<HTMLDivElement | null>;
  recomputeKey: number;
}

interface LineGeometry {
  d: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/**
 * Draws a crisp thin line joining the highlighter mark on the document page
 * directly to the selected answer row on the right.
 */
export function ConnectionLine({ workspaceRef, recomputeKey }: ConnectionLineProps) {
  const [geom, setGeom] = useState<LineGeometry | null>(null);

  useEffect(() => {
    let rafId = 0;

    const measure = () => {
      const container = workspaceRef.current;
      if (!container) {
        setGeom(null);
        return;
      }

      const bboxEl = container.querySelector<HTMLElement>('[data-selected-bbox="true"]');
      const rowEl = container.querySelector<HTMLElement>('[data-selected-answer="true"]');
      const viewerViewport = container.querySelector<HTMLElement>('[data-viewer-viewport="true"]');
      const answerViewport = container.querySelector<HTMLElement>('[data-answers-viewport="true"]');

      if (!bboxEl || !rowEl || !viewerViewport || !answerViewport) {
        setGeom(null);
        return;
      }

      const cRect = container.getBoundingClientRect();
      const bRect = bboxEl.getBoundingClientRect();
      const rRect = rowEl.getBoundingClientRect();
      const vRect = viewerViewport.getBoundingClientRect();
      const aRect = answerViewport.getBoundingClientRect();

      // Hide cleanly if the highlighter mark or row is scrolled completely out of view
      const bboxVisible =
        bRect.bottom > vRect.top + 4 &&
        bRect.top < vRect.bottom - 4 &&
        bRect.right > vRect.left + 4 &&
        bRect.left < vRect.right - 4;
      const rowVisible = rRect.bottom > aRect.top + 6 && rRect.top < aRect.bottom - 6;

      if (!bboxVisible || !rowVisible) {
        setGeom(null);
        return;
      }

      const rawStartX = Math.min(bRect.right, vRect.right - 26);
      const rawStartY = Math.max(vRect.top + 10, Math.min(vRect.bottom - 10, bRect.top + bRect.height / 2));

      const rawEndX = rRect.left;
      const targetRowY = rRect.top + Math.min(26, rRect.height / 2);
      const rawEndY = Math.max(aRect.top + 10, Math.min(aRect.bottom - 10, targetRowY));

      const startX = rawStartX - cRect.left;
      const startY = rawStartY - cRect.top;
      const endX = rawEndX - cRect.left;
      const endY = rawEndY - cRect.top;

      if (endX <= startX + 4) {
        setGeom(null);
        return;
      }

      // Place the vertical elbow neatly in the desk mat left of the viewer scrollbar
      const viewerRightInner = vRect.right - cRect.left - 18;
      const elbowX = Math.max(startX + 8, Math.min(endX - 18, viewerRightInner));

      const d = `M ${startX.toFixed(1)} ${startY.toFixed(1)} L ${elbowX.toFixed(1)} ${startY.toFixed(1)} L ${elbowX.toFixed(1)} ${endY.toFixed(1)} L ${endX.toFixed(1)} ${endY.toFixed(1)}`;
      setGeom({ d, startX, startY, endX, endY });
    };

    const schedule = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    schedule();
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
    };
  }, [workspaceRef, recomputeKey]);

  if (!geom) return null;

  return (
    <svg className="connector-overlay" aria-hidden="true">
      <path d={geom.d} className="connector-halo" />
      <path d={geom.d} className="connector-line" />
      <circle cx={geom.startX} cy={geom.startY} r="3" className="connector-dot" />
      <circle cx={geom.endX} cy={geom.endY} r="3" className="connector-dot" />
    </svg>
  );
}
