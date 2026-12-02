import { checkIsStandalone, getBrowserPwaPlatformInfo } from './pwaInstall';

export type PdfPrintOutcome = 'shared' | 'printed' | 'opened' | 'downloaded';

export function extractPdfFilenameFromHeader(
  contentDisposition: string | null,
  fallback: string
): string {
  if (!contentDisposition) return fallback;
  const match = contentDisposition.match(/filename="?([^";\n]+)"?/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  return fallback;
}

const PT_TO_MM = 25.4 / 72;
/** Render scale for window.print() pages (~216 DPI: crisp text, fast rendering, low mobile RAM). */
const PRINT_RENDER_SCALE = 3;

let activePrintCleanup: (() => void) | null = null;

function canSharePdfFile(blob: Blob, filename: string): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof File === 'undefined') {
    return false;
  }
  try {
    const file = new File([blob], filename, { type: 'application/pdf' });
    if (typeof navigator.canShare === 'function') {
      return navigator.canShare({ files: [file] });
    }
    return false;
  } catch {
    return false;
  }
}

function triggerBlobDownload(blobUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

interface RenderedPrintPage {
  imgUrl: string;
  widthMm: number;
  heightMm: number;
}

async function renderPdfPagesForPrint(blob: Blob): Promise<RenderedPrintPage[]> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerPort) {
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(
      new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url),
      { type: 'module' },
    );
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument({ data: bytes });
  try {
    const doc = await task.promise;
    const pages: RenderedPrintPage[] = [];

    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PRINT_RENDER_SCALE });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not obtain 2D canvas context for PDF printing');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      const imgBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => {
          if (b) resolve(b);
          else reject(new Error('Failed to encode rendered PDF page'));
        }, 'image/png');
      });

      // Release canvas backing store immediately before rendering the next page
      canvas.width = 0;
      canvas.height = 0;

      pages.push({
        imgUrl: URL.createObjectURL(imgBlob),
        widthMm: baseViewport.width * PT_TO_MM,
        heightMm: baseViewport.height * PT_TO_MM,
      });
    }

    return pages;
  } finally {
    void task.destroy();
  }
}

/**
 * Prints a PDF via top-level `window.print()` by temporarily mounting its PDF.js-rendered
 * pages into a print-only host on `document.body` and hiding other body children under `@media print`.
 *
 * Works reliably on Desktop (Chrome, Firefox, Safari, Edge) AND Android (Chrome & Android PWA),
 * opening the native system print dialog immediately in 1 click/tap without triggering file
 * downloads, iframe focus quirks, or cross-origin PDF plugin errors.
 */
async function printPdfViaWindowPrint(blob: Blob, title?: string): Promise<PdfPrintOutcome> {
  // Clean up any leftover print host from a previous unfinished print session
  if (activePrintCleanup) {
    activePrintCleanup();
  }

  const pages = await renderPdfPagesForPrint(blob);
  if (pages.length === 0) {
    throw new Error('PDF contains no pages to print');
  }

  const first = pages[0];
  const pageWidthMm = first.widthMm.toFixed(2);
  const pageHeightMm = first.heightMm.toFixed(2);
  // Slightly inset height (0.5mm) prevents subpixel rounding from emitting a trailing blank page.
  const imgMaxHeightMm = Math.max(10, first.heightMm - 0.5).toFixed(2);

  const styleEl = document.createElement('style');
  styleEl.setAttribute('data-pdf-print-style', 'true');
  styleEl.textContent = `
    @page {
      size: ${pageWidthMm}mm ${pageHeightMm}mm;
      margin: 0;
    }
    @media screen {
      .pdf-print-host {
        position: fixed;
        left: -99999px;
        top: 0;
        width: 1px;
        height: 1px;
        overflow: hidden;
        opacity: 0;
        pointer-events: none;
      }
    }
    @media print {
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        width: auto !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        background: #ffffff !important;
      }
      body > *:not(.pdf-print-host) {
        display: none !important;
      }
      .pdf-print-host {
        display: block !important;
        position: static !important;
        width: auto !important;
        height: auto !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible !important;
        opacity: 1 !important;
      }
      .pdf-print-page {
        width: ${pageWidthMm}mm !important;
        height: ${imgMaxHeightMm}mm !important;
        margin: 0 !important;
        padding: 0 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        overflow: hidden !important;
        break-after: page !important;
        page-break-after: always !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      .pdf-print-page:last-child {
        break-after: avoid !important;
        page-break-after: avoid !important;
      }
      .pdf-print-page img {
        display: block !important;
        width: 100% !important;
        height: 100% !important;
        object-fit: contain !important;
      }
    }
  `;

  const hostEl = document.createElement('div');
  hostEl.className = 'pdf-print-host';
  hostEl.setAttribute('aria-hidden', 'true');
  hostEl.setAttribute('data-testid', 'pdf-print-host');

  const imgs: HTMLImageElement[] = [];
  for (const p of pages) {
    const pageEl = document.createElement('div');
    pageEl.className = 'pdf-print-page';
    const img = document.createElement('img');
    img.src = p.imgUrl;
    img.alt = '';
    pageEl.appendChild(img);
    hostEl.appendChild(pageEl);
    imgs.push(img);
  }

  const prevTitle = document.title;
  let cleanedUp = false;
  let fallbackTimer = 0;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (activePrintCleanup === cleanup) {
      activePrintCleanup = null;
    }
    window.clearTimeout(fallbackTimer);
    window.removeEventListener('afterprint', cleanup);
    if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
    if (hostEl.parentNode) hostEl.parentNode.removeChild(hostEl);
    document.title = prevTitle;
    pages.forEach((p) => URL.revokeObjectURL(p.imgUrl));
  };

  activePrintCleanup = cleanup;
  document.head.appendChild(styleEl);
  document.body.appendChild(hostEl);

  await Promise.all(
    imgs.map((img) => {
      if (img.complete && img.naturalWidth > 0) {
        return typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve();
      }
      return new Promise<void>((res) => {
        img.onload = () => res();
        img.onerror = () => res();
      });
    })
  );

  if (title) {
    document.title = title;
  }

  fallbackTimer = window.setTimeout(cleanup, 120_000);
  window.addEventListener('afterprint', cleanup, { once: true });
  window.print();
  return 'printed';
}

/**
 * Prints a pre-fetched PDF Blob across desktop, Android, and iOS:
 * - On iOS (standalone Home Screen PWA, Chrome/WebViews, and Safari): invokes the native iOS
 *   Share Sheet with the PDF File (`navigator.share`) synchronously inside the tap gesture,
 *   giving direct access to AirPrint even where `window.print()` is silently ignored by WebKit.
 * - On Desktop and Android (browser & PWA): prints the rendered PDF pages directly via top-level
 *   `window.print()`, opening the native system print dialog immediately in 1 click/tap.
 */
export async function printPdfBlob(
  blob: Blob,
  filename: string,
  title?: string
): Promise<PdfPrintOutcome> {
  const info = getBrowserPwaPlatformInfo();

  if (info.isIos) {
    if (canSharePdfFile(blob, filename)) {
      const file = new File([blob], filename, { type: 'application/pdf' });
      try {
        await navigator.share({
          files: [file],
          title: title || filename,
        });
        return 'shared';
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return 'shared';
        }
      }
    }

    // Fallback for iOS contexts without Web Share file support (e.g. plain HTTP)
    const blobUrl = URL.createObjectURL(blob);
    const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      triggerBlobDownload(blobUrl, filename);
      return 'downloaded';
    }
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    return 'opened';
  }

  try {
    return await printPdfViaWindowPrint(blob, title);
  } catch (err) {
    console.error('PDF window.print() failed, opening PDF in new tab:', err);
    const blobUrl = URL.createObjectURL(blob);
    const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      triggerBlobDownload(blobUrl, filename);
      return 'downloaded';
    }
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    return 'opened';
  }
}

/**
 * Downloads (or shares in iOS standalone PWA) a pre-fetched PDF Blob.
 */
export async function downloadPdfBlob(
  blob: Blob,
  filename: string,
  title?: string
): Promise<PdfPrintOutcome> {
  const info = getBrowserPwaPlatformInfo();
  const isStandalone = checkIsStandalone();

  if (info.isIos && isStandalone && canSharePdfFile(blob, filename)) {
    const file = new File([blob], filename, { type: 'application/pdf' });
    try {
      await navigator.share({
        files: [file],
        title: title || filename,
      });
      return 'shared';
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  triggerBlobDownload(blobUrl, filename);
  return 'downloaded';
}
