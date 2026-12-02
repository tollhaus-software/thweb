import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  type DayMealData,
  getDefaultMealPlanMonday,
  getISOWeekNumber,
  formatWeekRange,
  formatDateKey,
  getWeekDays,
  getWeekAnnotation,
  loadMealPlanOverrides,
} from '../../utils/mealPlan';
import { MealPlanSheet } from './MealPlanSheet';
import { PdfPrintPreviewModal } from '../Print/PdfPrintPreviewModal';
import { CURRENT_LOCALE, t } from '../../utils/i18n';
import { extractPdfFilenameFromHeader } from '../../utils/pdfPrint';
import { ChevronLeft, ChevronRight, Printer } from 'lucide-react';
import { fetchWithSWR, getCachedData, hasCachedData } from '../../utils/dataCache';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import './MealPlan.css';

export const MealPlanTab: React.FC = () => {
  const { token } = useAuth();
  const [selectedMonday, setSelectedMonday] = useState<Date>(() => getDefaultMealPlanMonday());
  const weekCacheKey = `mealplan:week:${formatDateKey(selectedMonday)}`;
  const [daysData, setDaysData] = useState<DayMealData[]>(
    () => getCachedData<DayMealData[]>(weekCacheKey) || []
  );
  const [loading, setLoading] = useState<boolean>(() => !hasCachedData(weekCacheKey));
  const [error, setError] = useState<string | null>(null);
  const showDelayedLoading = useDelayedLoading(loading && daysData.length === 0, { delayMs: 140 });

  // PDF print preview modal state
  const [printModalOpen, setPrintModalOpen] = useState<boolean>(false);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('Speiseplan.pdf');
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfReloadNonce, setPdfReloadNonce] = useState<number>(0);

  const { week: weekNo } = getISOWeekNumber(selectedMonday);
  const weekRangeStr = formatWeekRange(selectedMonday);
  const annotation = getWeekAnnotation(selectedMonday);
  const mondayDateKey = formatDateKey(selectedMonday);

  const handlePrevWeek = useCallback(() => {
    setSelectedMonday((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth(), prev.getDate());
      next.setDate(next.getDate() - 7);
      return next;
    });
  }, []);

  const handleNextWeek = useCallback(() => {
    setSelectedMonday((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth(), prev.getDate());
      next.setDate(next.getDate() + 7);
      return next;
    });
  }, []);

  const handleOpenPrintPreview = useCallback(() => {
    setPrintModalOpen(true);
  }, []);

  // Fetch server-generated PDF (including any local session overrides) when preview modal opens
  useEffect(() => {
    if (!printModalOpen) return;

    const controller = new AbortController();
    let cancelled = false;

    const loadPdf = async () => {
      setPdfLoading(true);
      setPdfError(null);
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
        setPdfError(
          err instanceof Error ? err.message : 'PDF konnte nicht geladen werden.'
        );
      } finally {
        if (!cancelled) {
          setPdfLoading(false);
        }
      }
    };

    void loadPdf();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [printModalOpen, mondayDateKey, weekNo, token, pdfReloadNonce]);

  useEffect(() => {
    let ignore = false;
    const cached = getCachedData<DayMealData[]>(weekCacheKey);
    if (cached) {
      setDaysData(cached);
      setLoading(false);
    } else {
      setDaysData([]);
      setLoading(true);
    }

    const fetchWeekMeals = async () => {
      setError(null);
      try {
        const days = getWeekDays(selectedMonday);
        const headers: Record<string, string> = {};
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }

        const results = await fetchWithSWR<DayMealData[]>(
          weekCacheKey,
          async () =>
            Promise.all(
              days.map(async (dayDate) => {
                const dateStr = formatDateKey(dayDate);
                const res = await fetch(`/api/mealplan?date=${encodeURIComponent(dateStr)}`, { headers });
                if (!res.ok) {
                  throw new Error(`Failed to fetch meal plan (${res.status} ${res.statusText})`);
                }
                const data = await res.json();
                return {
                  date: dateStr,
                  who_is_cooking: data.who_is_cooking || '',
                  meal_components: data.meal_components || [],
                };
              })
            ),
          { forceRefresh: true }
        );

        if (!ignore) {
          setDaysData(results);
          setLoading(false);
        }
      } catch (err: unknown) {
        if (!ignore) {
          console.error('Error fetching weekly meal plan:', err);
          setError(err instanceof Error ? err.message : 'Error loading meal plan');
          setLoading(false);
        }
      }
    };

    void fetchWeekMeals();

    return () => {
      ignore = true;
    };
  }, [selectedMonday, token, weekCacheKey]);

  return (
    <div className="meal-plan-container" data-testid="meal-plan-tab">
      {/* Controls Bar */}
      <div className="meal-plan-controls no-print">
        <div className="meal-plan-week-selector">
          <button
            type="button"
            className="meal-plan-nav-arrow"
            onClick={handlePrevWeek}
            aria-label={t('previousWeek')}
            title={t('previousWeek')}
          >
            <ChevronLeft size={18} />
          </button>

          <div className="meal-plan-week-label">
            <span>
              {t('calendarWeek')} {weekNo} ({weekRangeStr})
            </span>
            {annotation && (
              <span className="meal-plan-annotation" data-testid="week-annotation">
                {annotation}
              </span>
            )}
          </div>

          <button
            type="button"
            className="meal-plan-nav-arrow"
            onClick={handleNextWeek}
            aria-label={t('nextWeek')}
            title={t('nextWeek')}
          >
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="meal-plan-actions">
          <button
            type="button"
            onClick={handleOpenPrintPreview}
            className="primary-button meal-plan-print-action-btn"
            data-testid="meal-plan-print-button"
            title={t('next')}
          >
            <Printer size={16} />
            <span>{t('next')}</span>
          </button>
        </div>
      </div>

      {/* Sheet Preview */}
      <MealPlanSheet
        mondayDate={selectedMonday}
        daysData={daysData}
        loading={showDelayedLoading}
        error={error}
      />

      {/* Shared PDF Print Preview Modal */}
      <PdfPrintPreviewModal
        isOpen={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        toolbarTitle={`${t('mealPlanTitle')} – ${t('calendarWeek')} ${weekNo} (${weekRangeStr})`}
        docTitle={`${t('mealPlanTitle')} ${t('calendarWeek')} ${weekNo}`}
        pdfBytes={pdfBytes}
        pdfBlob={pdfBlob}
        pdfFilename={pdfFilename}
        loading={pdfLoading}
        error={pdfError}
        onRetry={() => setPdfReloadNonce((n) => n + 1)}
        testIdPrefix="meal-plan-pdf"
      />
    </div>
  );
};
