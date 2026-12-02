import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Download, X, ArrowLeft, RefreshCw } from 'lucide-react';
import { t } from '../../utils/i18n';
import { downloadPdfBlob, printPdfBlob } from '../../utils/pdfPrint';
import { PdfPagesViewer } from '../Hygiene/PdfPagesViewer';
import './GroupOverviewPrint.css';

export interface PdfPrintPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Optional back handler (e.g. returning to an options step). */
  onBack?: () => void;
  /** Header title shown in the preview toolbar. */
  toolbarTitle: string;
  /** Document title used for print dialog / Web Share metadata. */
  docTitle: string;
  pdfBytes: Uint8Array | null;
  pdfBlob: Blob | null;
  pdfFilename: string;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  /** Prefix for PDF viewer data-testid attributes. */
  testIdPrefix: string;
}

/**
 * Shared full-screen PDF print preview modal used across printable documents
 * (Contacts Group Overview, Weekly Meal Plan, etc.).
 */
export const PdfPrintPreviewModal: React.FC<PdfPrintPreviewModalProps> = ({
  isOpen,
  onClose,
  onBack,
  toolbarTitle,
  docTitle,
  pdfBytes,
  pdfBlob,
  pdfFilename,
  loading,
  error,
  onRetry,
  testIdPrefix,
}) => {
  const [printing, setPrinting] = useState<boolean>(false);

  // Handle ESC key to go back (if available) or close
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (onBack) {
          onBack();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onBack, onClose]);

  const handlePrint = useCallback(() => {
    if (!pdfBlob || printing) return;
    setPrinting(true);
    void printPdfBlob(pdfBlob, pdfFilename, docTitle).finally(() => {
      setPrinting(false);
    });
  }, [pdfBlob, pdfFilename, docTitle, printing]);

  const handleDownload = useCallback(() => {
    if (!pdfBlob) return;
    void downloadPdfBlob(pdfBlob, pdfFilename, docTitle);
  }, [pdfBlob, pdfFilename, docTitle]);

  if (!isOpen) return null;

  const pdfReady = Boolean(pdfBlob && !loading && !error);

  return createPortal(
    <div className="print-portal-root">
      <div className="print-preview-modal-overlay">
        {/* Preview Toolbar */}
        <div className="print-preview-toolbar">
          <div className="print-preview-toolbar-left">
            {onBack && (
              <button
                type="button"
                className="secondary-button print-preview-toolbar-btn"
                data-testid="print-preview-back-button"
                onClick={onBack}
              >
                <ArrowLeft size={16} />
                <span>{t('back') || 'Zurück'}</span>
              </button>
            )}
            <span className="print-preview-toolbar-title">{toolbarTitle}</span>
          </div>

          <div className="print-preview-toolbar-right">
            <button
              type="button"
              className="secondary-button print-preview-toolbar-btn print-preview-download-btn"
              data-testid="print-preview-download-button"
              disabled={!pdfReady}
              onClick={handleDownload}
              aria-label="PDF herunterladen"
              title="PDF herunterladen"
            >
              <Download size={16} />
              <span className="print-preview-download-label">PDF</span>
            </button>
            <button
              type="button"
              className="primary-button print-preview-print-btn"
              data-testid="print-preview-print-button"
              disabled={!pdfReady || printing}
              onClick={handlePrint}
            >
              <Printer size={16} />
              <span>{t('print') || 'Drucken'}</span>
            </button>
            <button
              type="button"
              className="secondary-button print-preview-close-btn"
              data-testid="print-preview-close-button"
              onClick={onClose}
              aria-label={t('close') || 'Schließen'}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Rendered PDF Preview Canvas */}
        <div className="print-preview-canvas">
          {loading && (
            <div
              className="print-preview-status"
              data-testid={`${testIdPrefix}-fetching`}
              role="status"
            >
              <RefreshCw size={28} className="spin" />
              <span>PDF wird erstellt…</span>
            </div>
          )}

          {error && !loading && (
            <div
              className="print-preview-status print-preview-error"
              data-testid={`${testIdPrefix}-fetch-error`}
            >
              <p>{error}</p>
              {onRetry && (
                <button
                  type="button"
                  className="secondary-button print-preview-toolbar-btn"
                  onClick={onRetry}
                >
                  <RefreshCw size={15} />
                  <span>Erneut versuchen</span>
                </button>
              )}
            </div>
          )}

          {pdfBytes && !loading && !error && (
            <PdfPagesViewer
              data={pdfBytes}
              maxPageWidthPx={1122}
              testIdPrefix={testIdPrefix}
              className="group-overview-pdf-viewer"
              title={docTitle}
              errorMessage="Die PDF-Vorschau konnte nicht angezeigt werden. Nutze „Drucken“ oder „PDF“, um die Datei direkt zu öffnen."
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
