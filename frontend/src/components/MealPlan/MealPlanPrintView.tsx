import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  getDefaultMealPlanMonday,
  getISOWeekNumber,
  formatWeekRange,
  formatDateKey,
  parseDateKey,
  loadMealPlanOverrides,
} from '../../utils/mealPlan';
import { CURRENT_LOCALE, t } from '../../utils/i18n';
import {
  downloadPdfBlob,
  extractPdfFilenameFromHeader,
  printPdfBlob,
} from '../../utils/pdfPrint';
import { PdfPagesViewer } from '../Hygiene/PdfPagesViewer';
import { Printer, Download, X, RefreshCw } from 'lucide-react';
import '../Print/GroupOverviewPrint.css';
import './MealPlan.css';

export const MealPlanPrintView: React.FC = () => {
  const { token } = useAuth();

  const [mondayDate] = useState<Date>(() => {
    const hash = window.location.hash;
    const match = hash.match(/week=([0-9]{4}-[0-9]{2}-[0-9]{2})/);
    if (match && match[1]) {
      return parseDateKey(match[1]);
    }
    return getDefaultMealPlanMonday();
  });

  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('Speiseplan.pdf');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const { week: weekNo } = getISOWeekNumber(mondayDate);
  const weekRangeStr = formatWeekRange(mondayDate);
  const mondayDateKey = formatDateKey(mondayDate);
  const docTitle = `${t('mealPlanTitle')} ${t('calendarWeek')} ${weekNo}`;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const loadPdf = async () => {
      setLoading(true);
      setError(null);
      setPdfBytes(null);
      setPdfBlob(null);

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }

        const res = await fetch('/api/mealplan/weekly.pdf', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            week: mondayDateKey,
            overrides: loadMealPlanOverrides(),
            locale: CURRENT_LOCALE,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`PDF konnte nicht erstellt werden (${res.status})`);
        }

        const buffer = await res.arrayBuffer();
        if (cancelled) return;

        const bytes = new Uint8Array(buffer);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const fallbackName = `Speiseplan_KW${String(weekNo).padStart(2, '0')}_${mondayDateKey}.pdf`;
        const filename = extractPdfFilenameFromHeader(
          res.headers.get('content-disposition'),
          fallbackName
        );

        setPdfBytes(bytes);
        setPdfBlob(blob);
        setPdfFilename(filename);
      } catch (err: unknown) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        console.error('Error fetching weekly meal plan PDF:', err);
        setError(err instanceof Error ? err.message : 'PDF konnte nicht geladen werden.');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadPdf();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [mondayDateKey, weekNo, token, reloadNonce]);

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

  const handleClose = () => {
    window.close();
  };

  const pdfReady = Boolean(pdfBlob && !loading && !error);

  return (
    <div className="print-preview-modal-overlay" data-testid="meal-plan-print-view">
      {/* Top Action Bar */}
      <div className="print-preview-toolbar meal-plan-print-toolbar">
        <div className="print-preview-toolbar-left">
          <span className="print-preview-toolbar-title">
            {t('mealPlanTitle')} – {t('calendarWeek')} {weekNo} ({weekRangeStr})
          </span>
        </div>

        <div className="print-preview-toolbar-right">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!pdfReady}
            className="secondary-button print-preview-toolbar-btn print-preview-download-btn"
            data-testid="print-preview-download-button"
            title="PDF herunterladen"
            aria-label="PDF herunterladen"
          >
            <Download size={16} />
            <span className="print-preview-download-label">PDF</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            disabled={!pdfReady || printing}
            className="primary-button print-preview-print-btn"
            data-testid="print-preview-print-button"
            title={t('print')}
            aria-label="Print"
          >
            <Printer size={16} />
            <span>{t('print')}</span>
          </button>

          <button
            type="button"
            onClick={handleClose}
            className="secondary-button print-preview-close-btn"
            title={t('close')}
            aria-label={t('close')}
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* Rendered PDF Sheet */}
      <div className="print-preview-canvas">
        {loading && (
          <div className="print-preview-status" data-testid="meal-plan-pdf-fetching" role="status">
            <RefreshCw size={28} className="spin" />
            <span>PDF wird erstellt…</span>
          </div>
        )}

        {error && !loading && (
          <div className="print-preview-status print-preview-error" data-testid="meal-plan-pdf-fetch-error">
            <p>{error}</p>
            <button
              type="button"
              className="secondary-button print-preview-toolbar-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              <RefreshCw size={15} />
              <span>Erneut versuchen</span>
            </button>
          </div>
        )}

        {pdfBytes && !loading && !error && (
          <PdfPagesViewer
            data={pdfBytes}
            maxPageWidthPx={1122}
            testIdPrefix="meal-plan-pdf"
            className="group-overview-pdf-viewer"
            title={docTitle}
          />
        )}
      </div>
    </div>
  );
};
