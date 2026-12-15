import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Camera, ImagePlus, Crop, Trash2, Pencil, Plus } from 'lucide-react';
import { getFamilyPhotoUrl, useAuthenticatedImageSrc } from '../../utils/familyPhoto';
import {
  getFamilyPhotoDraft,
  type FamilyPhotoCropState,
  type FamilyPhotoDraftRecord,
} from '../../utils/familyPhotoDraftCache';
import { useIsMobile } from '../../hooks/useIsMobile';
import { t } from '../../utils/i18n';
import './FamilyPhoto.css';

export interface FamilyPhotoLightboxTarget {
  familyId: string;
  familyName: string;
  photoUpdatedAt: string | null;
  canEdit?: boolean;
  editMode?: 'admin' | 'self-service';
}

export interface FamilyPhotoLightboxModalProps {
  target: FamilyPhotoLightboxTarget | null;
  suspended?: boolean;
  busy?: boolean;
  onClose: () => void;
  onSelectUploadFile?: (file: File) => void;
  onAdjustCrop?: (draft: { blob: Blob; cropState: FamilyPhotoCropState }) => void;
  onDelete?: () => Promise<void> | void;
}

export const FamilyPhotoLightboxModal: React.FC<FamilyPhotoLightboxModalProps> = ({
  target,
  suspended = false,
  busy = false,
  onClose,
  onSelectUploadFile,
  onAdjustCrop,
  onDelete,
}) => {
  const hasPhoto = Boolean(target?.photoUpdatedAt);
  const canEdit = Boolean(target?.canEdit && onSelectUploadFile);

  const fullUrl =
    target && target.photoUpdatedAt
      ? getFamilyPhotoUrl(target.familyId, 'full', target.photoUpdatedAt)
      : null;
  const thumbUrl =
    target && target.photoUpdatedAt
      ? getFamilyPhotoUrl(target.familyId, 'thumb', target.photoUpdatedAt)
      : null;

  const { src: fullSrc } = useAuthenticatedImageSrc(fullUrl);
  const { src: thumbSrc } = useAuthenticatedImageSrc(thumbUrl);
  const [fullLoaded, setFullLoaded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [cachedDraft, setCachedDraft] = useState<FamilyPhotoDraftRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();

  const targetId = target?.familyId ?? null;
  const targetUpdatedAt = target?.photoUpdatedAt ?? null;
  const targetOpen = Boolean(target);

  useEffect(() => {
    setFullLoaded(false);
  }, [fullUrl]);

  // Check whether a valid 24h local uncropped draft exists in IndexedDB for this exact photo version
  useEffect(() => {
    if (!targetOpen || suspended || !canEdit || !targetId || !targetUpdatedAt || !onAdjustCrop) {
      setCachedDraft(null);
      return;
    }
    let cancelled = false;
    void getFamilyPhotoDraft(targetId, targetUpdatedAt).then((draft) => {
      if (!cancelled) {
        setCachedDraft(draft);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [targetOpen, suspended, canEdit, targetId, targetUpdatedAt, onAdjustCrop]);

  // Reset edit mode whenever a new target is opened (empty circles open directly in the edit dialog)
  useEffect(() => {
    if (!targetOpen) {
      setIsEditing(false);
    } else {
      setIsEditing(!hasPhoto && canEdit);
    }
    // Intentionally reset only when opening/closing or switching families
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetOpen, targetId]);

  useEffect(() => {
    if (!target || suspended) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [target, suspended, busy, onClose]);

  if (!target || suspended) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] || null;
    e.target.value = '';
    if (selected && onSelectUploadFile) {
      onSelectUploadFile(selected);
    }
  };

  const showEditDialog = canEdit && isEditing;

  const modal = (
    <div
      className={`family-photo-lightbox-overlay${showEditDialog ? ' family-photo-lightbox-overlay--editing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${t('familyPhoto')}: ${target.familyName}`}
      data-testid={showEditDialog ? 'family-photo-edit-dialog' : 'family-photo-lightbox'}
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      {!showEditDialog && (
        <button
          type="button"
          className="family-photo-lightbox-close"
          onClick={(e) => {
            e.stopPropagation();
            if (!busy) onClose();
          }}
          disabled={busy}
          aria-label={t('dismiss')}
          data-testid="family-photo-lightbox-close"
        >
          <X size={20} />
        </button>
      )}

      <div
        className={`family-photo-viewer-card${showEditDialog ? ' family-photo-viewer-card--editing' : ''}`}
        onClick={showEditDialog ? (e) => e.stopPropagation() : undefined}
      >
        <div
          className={`family-photo-viewer-top${!showEditDialog ? ' family-photo-viewer-top--spacer' : ''}`}
          aria-hidden={!showEditDialog ? 'true' : undefined}
        >
          {showEditDialog && (
            <>
              <h3 className="family-photo-viewer-title">
                {target.familyName
                  ? `${t('familyPhoto')} — ${target.familyName}`
                  : t('familyPhoto')}
              </h3>
              <button
                type="button"
                className="btn-icon family-photo-viewer-header-close"
                onClick={() => {
                  if (!busy) onClose();
                }}
                disabled={busy}
                aria-label={t('dismiss')}
                data-testid="family-photo-lightbox-close"
              >
                <X size={20} />
              </button>
            </>
          )}
        </div>

        <div className="family-photo-lightbox-circle-shell">
          {hasPhoto ? (
            <>
              <div
                className={`family-photo-lightbox-image-wrap${showEditDialog ? ' family-photo-lightbox-image-wrap--editing' : ''}`}
                data-testid="family-photo-lightbox-circle"
              >
                {!fullLoaded && thumbSrc && (
                  <img
                    src={thumbSrc}
                    alt={target.familyName}
                    className="family-photo-lightbox-img family-photo-lightbox-img--placeholder"
                  />
                )}
                {fullSrc && (
                  <img
                    src={fullSrc}
                    alt={target.familyName}
                    className="family-photo-lightbox-img"
                    data-testid="family-photo-lightbox-image"
                    onLoad={() => setFullLoaded(true)}
                    style={!fullLoaded && thumbSrc ? { position: 'absolute', opacity: 0 } : undefined}
                  />
                )}
              </div>
              {canEdit && !showEditDialog && (
                <button
                  type="button"
                  className="family-photo-lightbox-edit-badge"
                  data-testid="family-photo-lightbox-edit-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsEditing(true);
                  }}
                  title={t('familyPhotoManage')}
                  aria-label={`${t('familyPhotoManage')}: ${target.familyName}`}
                >
                  <Pencil size={17} aria-hidden="true" />
                </button>
              )}
            </>
          ) : (
            <div className="family-photo-edit-empty-wrap">
              <div
                className="family-photo-edit-preview-circle family-photo-edit-preview-circle--empty"
                data-testid="family-photo-lightbox-circle"
                onClick={() => {
                  if (!busy) fileInputRef.current?.click();
                }}
              >
                <div
                  className="family-photo-edit-empty-state"
                  data-testid="family-photo-lightbox-empty"
                >
                  <Camera size={38} aria-hidden="true" />
                </div>
                {canEdit && (
                  <span
                    className="family-photo-empty-add-badge family-photo-empty-add-badge--dialog"
                    data-testid="family-photo-add-badge"
                    aria-hidden="true"
                  >
                    <Plus size={22} strokeWidth={2.75} aria-hidden="true" />
                  </span>
                )}
              </div>
              <div className="family-photo-edit-empty-caption">{t('familyPhotoEmpty')}</div>
            </div>
          )}
        </div>

        {canEdit && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              data-testid="family-photo-lightbox-file-input"
              style={{ display: 'none' }}
            />
            {isMobile && (
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                data-testid="family-photo-lightbox-camera-input"
                style={{ display: 'none' }}
              />
            )}
          </>
        )}

        <div
          className={`family-photo-viewer-bottom${showEditDialog ? ' family-photo-viewer-bottom--editing' : ''}`}
        >
          {showEditDialog ? (
            <>
              {hasPhoto && onDelete ? (
                <button
                  type="button"
                  className="family-photo-crop-tool-btn family-photo-crop-tool-btn--danger"
                  data-testid="family-photo-lightbox-delete-btn"
                  disabled={busy}
                  onClick={() => onDelete()}
                >
                  <Trash2 size={14} />
                  <span>{t('familyPhotoDeletePicture')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="family-photo-crop-tool-btn"
                  data-testid="family-photo-edit-cancel"
                  disabled={busy}
                  onClick={onClose}
                >
                  {t('close')}
                </button>
              )}
              <div className="family-photo-viewer-bottom-actions">
                {hasPhoto && cachedDraft && onAdjustCrop && (
                  <button
                    type="button"
                    className="family-photo-crop-tool-btn"
                    data-testid="family-photo-lightbox-adjust-crop-btn"
                    disabled={busy}
                    onClick={() =>
                      onAdjustCrop({
                        blob: cachedDraft.blob,
                        cropState: cachedDraft.cropState,
                      })
                    }
                  >
                    <Crop size={14} />
                    <span>{t('familyPhotoAdjustCrop')}</span>
                  </button>
                )}
                {isMobile && (
                  <button
                    type="button"
                    className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
                    data-testid="family-photo-lightbox-camera-btn"
                    disabled={busy}
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera size={14} />
                    <span>{t('familyPhotoTakePhoto')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className={`family-photo-crop-tool-btn${isMobile ? '' : ' family-photo-crop-tool-btn--primary'}`}
                  data-testid="family-photo-lightbox-upload-btn"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {isMobile ? <ImagePlus size={14} /> : <Camera size={14} />}
                  <span>{t('familyPhotoUploadNew')}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="family-photo-lightbox-caption">
              <div>{target.familyName}</div>
              <div className="family-photo-lightbox-hint">{t('familyPhotoClickToClose')}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
};
