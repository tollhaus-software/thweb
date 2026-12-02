import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { RefreshCw } from 'lucide-react';
import './PdfPagesViewer.css';

export interface PdfPagesViewerProps {
  /** URL of the PDF to render (optional if `data` is provided) */
  url?: string;
  /** Pre-fetched PDF bytes to render directly without an extra network request */
  data?: Uint8Array | null;
  /** Optional bearer token used when fetching the PDF */
  token?: string | null;
  /** Zoom factor relative to "fit to width" (1 = fit width). */
  zoom?: number;
  /** Optional upper bound for CSS page width at zoom=1 (e.g. A4 landscape width on wide desktops). */
  maxPageWidthPx?: number;
  /** Prefix for data-testid attributes (defaults to hygiene-cert-pdf for backwards compatibility). */
  testIdPrefix?: string;
  /** Optional extra CSS class on the viewer container. */
  className?: string;
  /** Optional custom error message. */
  errorMessage?: string;
  /** Called once all pages have been rendered (or rendering failed) */
  onReady?: () => void;
  title?: string;
}

/** Oversampling factor for crisp text when the user pinch-zooms. */
const OVERSAMPLE = 2;
/** Upper bound for the canvas pixel width (memory safety on phones). */
const MAX_CANVAS_PX_WIDTH = 4096;

/**
 * Renders all pages of a PDF as stacked canvases (no inner scrolling),
 * so the surrounding container can track how far the user has scrolled.
 */
export const PdfPagesViewer: React.FC<PdfPagesViewerProps> = ({
  url,
  data,
  token,
  zoom = 1,
  maxPageWidthPx,
  testIdPrefix = 'hygiene-cert-pdf',
  className,
  errorMessage,
  onReady,
  title,
}) => {
  const viewerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [containerWidth, setContainerWidth] = useState<number>(0);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  // Re-render pages when the viewer container resizes (e.g. phone rotation or window resize)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const measure = () => {
      const nextWidth = Math.round(viewer.clientWidth);
      setContainerWidth((prev) => (Math.abs(prev - nextWidth) > 1 ? nextWidth : prev));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(viewer);
    return () => ro.disconnect();
  }, []);

  // Load the document once per data/url/token
  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    setStatus('loading');
    setDoc(null);

    if (!data && !url) {
      return;
    }

    const load = async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (!pdfjs.GlobalWorkerOptions.workerPort) {
          // Let Vite bundle the worker as a regular .js chunk (avoids .mjs MIME type issues)
          pdfjs.GlobalWorkerOptions.workerPort = new Worker(
            new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
            { type: 'module' },
          );
        }

        let pdfBytes: Uint8Array;
        if (data) {
          // Clone because PDF.js transfers/detaches the underlying ArrayBuffer to its Web Worker
          pdfBytes = data.slice();
        } else {
          const headers: Record<string, string> = {};
          if (token) headers['Authorization'] = `Bearer ${token}`;
          const res = await fetch(url!, { headers });
          if (!res.ok) throw new Error(`PDF fetch failed (${res.status})`);
          pdfBytes = new Uint8Array(await res.arrayBuffer());
        }
        if (cancelled) return;

        const task = pdfjs.getDocument({ data: pdfBytes });
        loadingTask = task;
        const loadedDoc = await task.promise;
        if (!cancelled) {
          setDoc(loadedDoc);
        } else {
          void task.destroy();
        }
      } catch (err) {
        console.error('Error loading PDF:', err);
        if (!cancelled) {
          setStatus('error');
          onReadyRef.current?.();
        }
      }
    };
    void load();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [url, data, token]);

  // (Re-)render all pages whenever the document, zoom level, or container width changes
  useEffect(() => {
    if (!doc) return;
    const viewer = viewerRef.current;
    const list = listRef.current;
    if (!viewer || !list) return;
    let cancelled = false;

    const render = async () => {
      try {
        const cs = getComputedStyle(viewer);
        const innerWidth = viewer.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const boundedWidth = maxPageWidthPx ? Math.min(innerWidth, maxPageWidthPx) : innerWidth;
        const cssWidth = Math.max(240, boundedWidth) * zoom;
        const dpr = window.devicePixelRatio || 1;
        const pixelRatio = Math.min(dpr * OVERSAMPLE, MAX_CANVAS_PX_WIDTH / cssWidth);

        const canvases: HTMLCanvasElement[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          if (cancelled) return;
          const page = await doc.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const cssScale = cssWidth / base.width;
          const viewport = page.getViewport({ scale: cssScale * pixelRatio });

          const canvas = document.createElement('canvas');
          canvas.className = 'pdf-pages-canvas';
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${cssWidth}px`;
          canvas.style.height = `${viewport.height / pixelRatio}px`;
          canvas.setAttribute('data-testid', `${testIdPrefix}-page-${i}`);

          const ctx = canvas.getContext('2d');
          if (ctx) await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          canvases.push(canvas);
        }
        if (cancelled) return;
        // Swap in atomically so zooming does not flash an empty list
        list.replaceChildren(...canvases);
        setStatus('ready');
      } catch (err) {
        console.error('Error rendering PDF pages:', err);
        if (!cancelled) setStatus('error');
      } finally {
        if (!cancelled) onReadyRef.current?.();
      }
    };
    void render();

    return () => {
      cancelled = true;
    };
  }, [doc, zoom, containerWidth, maxPageWidthPx, testIdPrefix]);

  return (
    <div
      className={className ? `pdf-pages-viewer ${className}` : 'pdf-pages-viewer'}
      ref={viewerRef}
      data-testid={`${testIdPrefix}-viewer`}
      aria-label={title}
    >
      {status === 'loading' && (
        <div className="pdf-pages-status pdf-pages-loading" data-testid={`${testIdPrefix}-loading`} role="status">
          <RefreshCw size={28} className="spin" />
          <span>Dokument wird geladen…</span>
        </div>
      )}
      {status === 'error' && (
        <div className="pdf-pages-status pdf-pages-error" data-testid={`${testIdPrefix}-error`}>
          {errorMessage ||
            'Das Dokument konnte nicht angezeigt werden. Bitte öffne es über den Link oben in einem neuen Tab.'}
        </div>
      )}
      <div ref={listRef} className="pdf-pages-list" />
    </div>
  );
};
