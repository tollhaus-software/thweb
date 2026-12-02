import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Download, X, ArrowLeft, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { t } from '../../utils/i18n';
import { downloadPdfBlob, printPdfBlob } from '../../utils/pdfPrint';
import { PdfPagesViewer } from '../Hygiene/PdfPagesViewer';
import './GroupOverviewPrint.css';

export interface GroupOverviewPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function extractFilenameFromHeader(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback;
  const match = contentDisposition.match(/filename="?([^";\n]+)"?/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  return fallback;
}

export const GroupOverviewPrintModal: React.FC<GroupOverviewPrintModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { token } = useAuth();

  // Step: 'options' or 'preview'
  const [step, setStep] = useState<'options' | 'preview'>('options');

  // Groups: 1 = Kleine Gruppe, 2 = Grosse Gruppe, 3 = Hort
  const [selectedGroups, setSelectedGroups] = useState<{ [key: number]: boolean }>({
    1: true,
    2: true,
    3: true,
  });

  // Phone types: 'mobile' = Mobile, 'landline' = Festnetz, 'work' = Job
  const [selectedPhoneTypes, setSelectedPhoneTypes] = useState<{ [key: string]: boolean }>({
    mobile: true,
    landline: false,
    work: false,
  });

  // Fetched PDF state for preview + print/share/download
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('Gruppenuebersicht.pdf');
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [printing, setPrinting] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const selectedGroupIdsParam = [1, 2, 3].filter((id) => selectedGroups[id]).join(',');
  const selectedPhoneTypesParam = (['mobile', 'landline', 'work'] as const)
    .filter((key) => selectedPhoneTypes[key])
    .join(',');

  // Reset to options step and default selections when opening
  useEffect(() => {
    if (isOpen) {
      setStep('options');
      setSelectedPhoneTypes({
        mobile: true,
        landline: false,
        work: false,
      });
      setPdfBytes(null);
      setPdfBlob(null);
      setPdfError(null);
      setPdfLoading(false);
    }
  }, [isOpen]);

  // Fetch the generated PDF from the backend when entering preview step
  useEffect(() => {
    if (!isOpen || step !== 'preview') return;
    if (!selectedGroupIdsParam || !selectedPhoneTypesParam) return;

    const controller = new AbortController();
    let cancelled = false;

    const loadPdf = async () => {
      setPdfLoading(true);
      setPdfError(null);
      setPdfBytes(null);
      setPdfBlob(null);

      try {
        const params = new URLSearchParams({
          groups: selectedGroupIdsParam,
          phone_types: selectedPhoneTypesParam,
        });
        const headers: Record<string, string> = {};
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }

        const res = await fetch(`/api/contacts/group-overview.pdf?${params.toString()}`, {
          headers,
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`PDF konnte nicht erstellt werden (${res.status})`);
        }

        const buffer = await res.arrayBuffer();
        if (cancelled) return;

        const bytes = new Uint8Array(buffer);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const todayStr = new Date().toISOString().slice(0, 10);
        const filename = extractFilenameFromHeader(
          res.headers.get('content-disposition'),
          `Gruppenuebersicht_${todayStr}.pdf`
        );

        setPdfBytes(bytes);
        setPdfBlob(blob);
        setPdfFilename(filename);
      } catch (err: unknown) {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        console.error('Error fetching group overview PDF:', err);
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
  }, [isOpen, step, selectedGroupIdsParam, selectedPhoneTypesParam, token, reloadNonce]);

  // Handle ESC key to close or go back
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (step === 'preview') {
          setStep('options');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, step, onClose]);

  const handlePrint = useCallback(() => {
    if (!pdfBlob || printing) return;
    const docTitle = t('groupOverview') || 'Gruppenübersicht';
    setPrinting(true);
    void printPdfBlob(pdfBlob, pdfFilename, docTitle).finally(() => {
      setPrinting(false);
    });
  }, [pdfBlob, pdfFilename, printing]);

  const handleDownload = useCallback(() => {
    if (!pdfBlob) return;
    const docTitle = t('groupOverview') || 'Gruppenübersicht';
    void downloadPdfBlob(pdfBlob, pdfFilename, docTitle);
  }, [pdfBlob, pdfFilename]);

  if (!isOpen) return null;

  const toggleGroup = (groupId: number) => {
    setSelectedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const togglePhoneType = (typeKey: string) => {
    setSelectedPhoneTypes((prev) => ({ ...prev, [typeKey]: !prev[typeKey] }));
  };

  const hasSelectedGroup = Object.values(selectedGroups).some(Boolean);
  const hasSelectedPhoneType = Object.values(selectedPhoneTypes).some(Boolean);
  const canContinue = hasSelectedGroup && hasSelectedPhoneType;

  // Group definitions
  const groupDefinitions = [
    { id: 1, label: t('overviewGroup1') || 'Kleine Gruppe' },
    { id: 2, label: 'Grosse Gruppe' },
    { id: 3, label: t('overviewGroup3') || 'Hort' },
  ];

  // Phone type definitions
  const phoneTypeDefinitions = [
    { key: 'mobile', label: 'Mobile' },
    { key: 'landline', label: 'Festnetz' },
    { key: 'work', label: 'Job' },
  ];

  // Render Options Dialog Step
  if (step === 'options') {
    return createPortal(
      <div className="group-print-dialog-overlay" onClick={onClose}>
        <div
          className="group-print-dialog-container"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-print-dialog-title"
        >
          <div className="group-print-dialog-header">
            <h2 id="group-print-dialog-title">
              <Printer size={20} />
              <span>{t('printGroupOverview') || 'Gruppenübersicht drucken'}</span>
            </h2>
            <button
              type="button"
              className="easy-edit-button"
              onClick={onClose}
              aria-label={t('close') || 'Schließen'}
              style={{
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-muted, #64748b)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '4px',
                borderRadius: '4px',
              }}
            >
              <X size={18} />
            </button>
          </div>

          <div className="group-print-dialog-body">
            {/* Group Selection */}
            <div>
              <div className="group-print-section-title">
                {t('groupSelection') || 'Gruppenauswahl'}
              </div>
              <div className="group-print-checklist">
                {groupDefinitions.map((g) => (
                  <label key={g.id} className="group-print-checkbox-label">
                    <input
                      type="checkbox"
                      data-testid={`group-checkbox-${g.id}`}
                      checked={Boolean(selectedGroups[g.id])}
                      onChange={() => toggleGroup(g.id)}
                    />
                    <span>{g.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Phone Number Types */}
            <div>
              <div className="group-print-section-title">
                {t('phoneTypes') || 'Telefontypen'}
              </div>
              <div className="group-print-checklist">
                {phoneTypeDefinitions.map((p) => (
                  <label key={p.key} className="group-print-checkbox-label">
                    <input
                      type="checkbox"
                      data-testid={`phone-type-checkbox-${p.key}`}
                      checked={Boolean(selectedPhoneTypes[p.key])}
                      onChange={() => togglePhoneType(p.key)}
                    />
                    <span>{p.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="group-print-dialog-footer">
            <button
              type="button"
              className="secondary-button"
              data-testid="print-options-cancel"
              onClick={onClose}
            >
              {t('cancel') || 'Abbrechen'}
            </button>
            <button
              type="button"
              className="primary-button"
              data-testid="print-options-continue"
              disabled={!canContinue}
              onClick={() => setStep('preview')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                opacity: canContinue ? 1 : 0.5,
                cursor: canContinue ? 'pointer' : 'not-allowed',
              }}
            >
              <span>{t('continue') || 'Weiter'}</span>
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  const pdfReady = Boolean(pdfBlob && !pdfLoading && !pdfError);

  // Render PDF Preview Step
  return createPortal(
    <div className="print-portal-root">
      <div className="print-preview-modal-overlay">
        {/* Preview Toolbar */}
        <div className="print-preview-toolbar">
          <div className="print-preview-toolbar-left">
            <button
              type="button"
              className="secondary-button print-preview-toolbar-btn"
              data-testid="print-preview-back-button"
              onClick={() => setStep('options')}
            >
              <ArrowLeft size={16} />
              <span>{t('back') || 'Zurück'}</span>
            </button>
            <span className="print-preview-toolbar-title">
              {t('printPreview') || 'Druckvorschau'}: {t('groupOverview') || 'Gruppenübersicht'}
            </span>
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
          {pdfLoading && (
            <div
              className="print-preview-status"
              data-testid="group-overview-pdf-fetching"
              role="status"
            >
              <RefreshCw size={28} className="spin" />
              <span>PDF wird erstellt…</span>
            </div>
          )}

          {pdfError && !pdfLoading && (
            <div className="print-preview-status print-preview-error" data-testid="group-overview-pdf-fetch-error">
              <p>{pdfError}</p>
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

          {pdfBytes && !pdfLoading && !pdfError && (
            <PdfPagesViewer
              data={pdfBytes}
              maxPageWidthPx={1122}
              testIdPrefix="group-overview-pdf"
              className="group-overview-pdf-viewer"
              title={t('groupOverview') || 'Gruppenübersicht'}
              errorMessage="Die PDF-Vorschau konnte nicht angezeigt werden. Nutze „Drucken“ oder „PDF“, um die Datei direkt zu öffnen."
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
