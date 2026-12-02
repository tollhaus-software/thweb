import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { t } from '../../utils/i18n';
import { extractPdfFilenameFromHeader } from '../../utils/pdfPrint';
import { PdfPrintPreviewModal } from './PdfPrintPreviewModal';
import './GroupOverviewPrint.css';

export interface GroupOverviewPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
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
        const filename = extractPdfFilenameFromHeader(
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

  // Handle ESC key on options step (PdfPrintPreviewModal handles ESC on preview step)
  useEffect(() => {
    if (!isOpen || step !== 'options') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, step, onClose]);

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

  const groupDefinitions = [
    { id: 1, label: t('overviewGroup1') || 'Kleine Gruppe' },
    { id: 2, label: 'Grosse Gruppe' },
    { id: 3, label: t('overviewGroup3') || 'Hort' },
  ];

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

  const docTitle = t('groupOverview') || 'Gruppenübersicht';
  return (
    <PdfPrintPreviewModal
      isOpen={isOpen}
      onClose={onClose}
      onBack={() => setStep('options')}
      toolbarTitle={`${t('printPreview') || 'Druckvorschau'}: ${docTitle}`}
      docTitle={docTitle}
      pdfBytes={pdfBytes}
      pdfBlob={pdfBlob}
      pdfFilename={pdfFilename}
      loading={pdfLoading}
      error={pdfError}
      onRetry={() => setReloadNonce((n) => n + 1)}
      testIdPrefix="group-overview-pdf"
    />
  );
};
