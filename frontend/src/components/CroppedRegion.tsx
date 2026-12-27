import { useEffect, useRef, useState } from 'react';

interface CroppedRegionProps {
  imageUrl: string;
  bbox: [number, number, number, number] | null;
  fieldLabel: string;
}

/**
 * Draws the exact cropped region Tesseract located and Patram re-read,
 * straight from the source page image via an HTML canvas.
 */
export function CroppedRegion({ imageUrl, bbox, fieldLabel }: CroppedRegionProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');

  useEffect(() => {
    if (!bbox) {
      setStatus('idle');
      return;
    }

    let cancelled = false;
    setStatus('loading');

    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      const [x0, y0, x1, y1] = bbox;
      const pad = 12;
      const sx = Math.max(0, x0 - pad);
      const sy = Math.max(0, y0 - pad);
      const sw = Math.max(1, Math.min(img.naturalWidth - sx, x1 - x0 + pad * 2));
      const sh = Math.max(1, Math.min(img.naturalHeight - sy, y1 - y0 + pad * 2));

      const maxDisplayW = 340;
      const maxDisplayH = 120;
      const scale = Math.min(maxDisplayW / sw, maxDisplayH / sh, 1.5);
      const dw = Math.max(1, Math.round(sw * scale));
      const dh = Math.max(1, Math.round(sh * scale));

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(dw * dpr);
      canvas.height = Math.round(dh * dpr);
      canvas.style.width = `${dw}px`;
      canvas.style.height = `${dh}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setStatus('error');
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, dw, dh);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

      // Subtle highlighter stroke around the exact bbox (inside the padding)
      ctx.strokeStyle = '#2B5B84';
      ctx.lineWidth = 1.25;
      ctx.strokeRect((x0 - sx) * scale, (y0 - sy) * scale, (x1 - x0) * scale, (y1 - y0) * scale);

      setStatus('ready');
    };
    img.onerror = () => {
      if (!cancelled) setStatus('error');
    };
    img.src = imageUrl;

    return () => {
      cancelled = true;
    };
  }, [imageUrl, bbox]);

  if (!bbox) {
    return (
      <div className="crop-empty">
        Not located on page — no crop available.
      </div>
    );
  }

  return (
    <div className="crop-frame">
      {status === 'loading' && <div className="crop-status">Loading crop…</div>}
      {status === 'error' && <div className="crop-status">Could not load page image for crop.</div>}
      <canvas
        ref={canvasRef}
        className="crop-canvas"
        style={{ display: status === 'ready' ? 'block' : 'none' }}
        aria-label={`Cropped page region for ${fieldLabel}`}
      />
    </div>
  );
}
