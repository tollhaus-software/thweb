import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Camera, Upload, Crop, Trash2, Pencil, Plus, RefreshCw } from 'lucide-react';
import {
  getFamilyPhotoUrl,
  useAuthenticatedImageSrc,
  type FamilyPhotoSlot,
} from '../../utils/familyPhoto';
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
  photo2UpdatedAt?: string | null;
  canEdit?: boolean;
  editMode?: 'admin' | 'self-service';
}

export interface FamilyPhotoLightboxModalProps {
  target: FamilyPhotoLightboxTarget | null;
  suspended?: boolean;
  busy?: boolean;
  onClose: () => void;
  onSelectUploadFile?: (file: File, slot: FamilyPhotoSlot) => void;
  onAdjustCrop?: (draft: {
    blob: Blob;
    cropState: FamilyPhotoCropState;
    slot: FamilyPhotoSlot;
  }) => void;
  onDelete?: (slot: FamilyPhotoSlot) => Promise<void> | void;
}

interface PhotoCircleImageProps {
  familyId: string;
  familyName: string;
  slot: FamilyPhotoSlot;
  version: string;
  isEditing: boolean;
  dual?: boolean;
}

const PhotoCircleImage: React.FC<PhotoCircleImageProps> = ({
  familyId,
  familyName,
  slot,
  version,
  isEditing,
  dual = false,
}) => {
  const fullUrl = getFamilyPhotoUrl(familyId, 'full', version, slot);
  const thumbUrl = getFamilyPhotoUrl(familyId, 'thumb', version, slot);
  const { src: fullSrc } = useAuthenticatedImageSrc(fullUrl);
  const { src: thumbSrc } = useAuthenticatedImageSrc(thumbUrl);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const fullImgRef = useRef<HTMLImageElement>(null);

  const fullLoaded = Boolean(fullSrc && loadedSrc === fullSrc);

  useEffect(() => {
    const img = fullImgRef.current;
    if (fullSrc && img && img.complete && img.naturalWidth > 0) {
      setLoadedSrc(fullSrc);
    }
  }, [fullSrc]);

  const circleTestId = dual ? `family-photo-lightbox-circle-${slot}` : 'family-photo-lightbox-circle';
  const imgTestId = dual ? `family-photo-lightbox-image-${slot}` : 'family-photo-lightbox-image';

  return (
    <div
      className={`family-photo-lightbox-image-wrap${isEditing ? ' family-photo-lightbox-image-wrap--editing' : ''}${dual ? ' family-photo-lightbox-image-wrap--dual' : ''}`}
      data-testid={circleTestId}
    >
      {!fullLoaded && thumbSrc && (
        <img
          src={thumbSrc}
          alt={familyName}
          className="family-photo-lightbox-img family-photo-lightbox-img--placeholder"
        />
      )}
      {fullSrc && (
        <img
          ref={fullImgRef}
          src={fullSrc}
          alt={familyName}
          className="family-photo-lightbox-img"
          data-testid={imgTestId}
          onLoad={() => setLoadedSrc(fullSrc)}
          style={!fullLoaded && thumbSrc ? { position: 'absolute', opacity: 0 } : undefined}
        />
      )}
    </div>
  );
};

export const FamilyPhotoLightboxModal: React.FC<FamilyPhotoLightboxModalProps> = ({
  target,
  suspended = false,
  busy = false,
  onClose,
  onSelectUploadFile,
  onAdjustCrop,
  onDelete,
}) => {
  const hasPhoto1 = Boolean(target?.photoUpdatedAt);
  const hasPhoto2 = Boolean(target?.photoUpdatedAt && target?.photo2UpdatedAt);
  const hasDualPhotos = hasPhoto1 && hasPhoto2;
  const canEdit = Boolean(target?.canEdit && onSelectUploadFile);

  const [isEditing, setIsEditing] = useState(false);
  const [addingSecond, setAddingSecond] = useState(false);
  const [replacingSlot, setReplacingSlot] = useState<FamilyPhotoSlot | null>(null);
  const [cachedDraft1, setCachedDraft1] = useState<FamilyPhotoDraftRecord | null>(null);
  const [cachedDraft2, setCachedDraft2] = useState<FamilyPhotoDraftRecord | null>(null);
  const fileInput1Ref = useRef<HTMLInputElement>(null);
  const fileInput2Ref = useRef<HTMLInputElement>(null);
  const cameraInput1Ref = useRef<HTMLInputElement>(null);
  const cameraInput2Ref = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();

  const targetId = target?.familyId ?? null;
  const targetUpdatedAt1 = target?.photoUpdatedAt ?? null;
  const targetUpdatedAt2 = target?.photo2UpdatedAt ?? null;
  const targetOpen = Boolean(target);

  // Check whether valid 24h local uncropped drafts exist in IndexedDB for slot 1 and slot 2
  useEffect(() => {
    if (!targetOpen || suspended || !canEdit || !targetId || !onAdjustCrop) {
      setCachedDraft1(null);
      setCachedDraft2(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      targetUpdatedAt1 ? getFamilyPhotoDraft(targetId, targetUpdatedAt1, 1) : Promise.resolve(null),
      targetUpdatedAt2 ? getFamilyPhotoDraft(targetId, targetUpdatedAt2, 2) : Promise.resolve(null),
    ]).then(([d1, d2]) => {
      if (!cancelled) {
        setCachedDraft1(d1);
        setCachedDraft2(d2);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [targetOpen, suspended, canEdit, targetId, targetUpdatedAt1, targetUpdatedAt2, onAdjustCrop]);

  // Reset edit mode whenever a new target is opened (empty circles open directly in the edit dialog)
  useEffect(() => {
    setAddingSecond(false);
    setReplacingSlot(null);
    if (!targetOpen) {
      setIsEditing(false);
    } else {
      setIsEditing(!hasPhoto1 && canEdit);
    }
    // Intentionally reset only when opening/closing or switching families
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetOpen, targetId]);

  useEffect(() => {
    if (hasPhoto2) {
      setAddingSecond(false);
    }
    setReplacingSlot(null);
  }, [hasPhoto2, targetUpdatedAt1, targetUpdatedAt2]);

  useEffect(() => {
    if (!target || suspended) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (replacingSlot !== null) {
          setReplacingSlot(null);
        } else if (addingSecond) {
          setAddingSecond(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [target, suspended, busy, replacingSlot, addingSecond, onClose]);

  if (!target || suspended) return null;

  const makeFileChangeHandler = (slot: FamilyPhotoSlot) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] || null;
    e.target.value = '';
    if (selected && onSelectUploadFile) {
      setReplacingSlot(null);
      onSelectUploadFile(selected, slot);
    }
  };

  const handleClickReplace = (slot: FamilyPhotoSlot) => {
    if (isMobile) {
      setReplacingSlot(slot);
    } else {
      (slot === 1 ? fileInput1Ref : fileInput2Ref).current?.click();
    }
  };

  const showEditDialog = canEdit && isEditing;
  const canAddSecondInSingleMode = canEdit && hasPhoto1 && !hasPhoto2 && !addingSecond;

  const renderSlotActionControls = (
    slot: FamilyPhotoSlot,
    draft: FamilyPhotoDraftRecord | null,
    isDual: boolean
  ) => {
    const suffix = isDual ? `-${slot}` : '';
    const isReplacingThisSlot = replacingSlot === slot;

    if (isReplacingThisSlot) {
      return (
        <div
          className="family-photo-slot-action-grid family-photo-slot-action-grid--replace-choice"
          data-testid={`family-photo-replace-choice${suffix}`}
        >
          <button
            type="button"
            className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
            data-testid={`family-photo-lightbox-camera-btn${suffix}`}
            disabled={busy}
            onClick={() => (slot === 1 ? cameraInput1Ref : cameraInput2Ref).current?.click()}
          >
            <Camera size={14} />
            <span>{t('familyPhotoTakePhoto')}</span>
          </button>
          <button
            type="button"
            className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
            data-testid={`family-photo-lightbox-upload-btn${suffix}`}
            disabled={busy}
            onClick={() => (slot === 1 ? fileInput1Ref : fileInput2Ref).current?.click()}
          >
            <Upload size={14} />
            <span>{t('familyPhotoUploadNew')}</span>
          </button>
          <button
            type="button"
            className="family-photo-crop-tool-btn family-photo-slot-action-full"
            data-testid={`family-photo-replace-cancel${suffix}`}
            disabled={busy}
            onClick={() => setReplacingSlot(null)}
          >
            {t('cancel')}
          </button>
        </div>
      );
    }

    const hasRecrop = Boolean(draft && onAdjustCrop);

    return (
      <div
        className={`family-photo-slot-action-grid${isDual ? ' family-photo-slot-action-grid--dual' : ' family-photo-slot-action-grid--single'}${hasRecrop ? ' has-recrop' : ''}`}
      >
        {hasRecrop && draft && onAdjustCrop && (
          <button
            type="button"
            className="family-photo-crop-tool-btn"
            data-testid={`family-photo-lightbox-adjust-crop-btn${suffix}`}
            disabled={busy}
            onClick={() =>
              onAdjustCrop({
                blob: draft.blob,
                cropState: draft.cropState,
                slot,
              })
            }
          >
            <Crop size={14} />
            <span>{t('familyPhotoAdjustCrop')}</span>
          </button>
        )}
        <button
          type="button"
          className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
          data-testid={`family-photo-lightbox-replace-btn${suffix}`}
          disabled={busy}
          onClick={() => handleClickReplace(slot)}
        >
          <RefreshCw size={14} />
          <span>{t('familyPhotoReplace')}</span>
        </button>
        {onDelete && (
          <button
            type="button"
            className={`family-photo-crop-tool-btn family-photo-crop-tool-btn--danger${hasRecrop && isDual ? ' family-photo-slot-action-full' : ''}`}
            data-testid={`family-photo-lightbox-delete-btn${suffix}`}
            disabled={busy}
            onClick={() => onDelete(slot)}
          >
            <Trash2 size={14} />
            <span>{t('familyPhotoDeletePicture')}</span>
          </button>
        )}
      </div>
    );
  };

  const renderDualSlotEditCard = (
    slot: FamilyPhotoSlot,
    version: string,
    draft: FamilyPhotoDraftRecord | null
  ) => (
    <div className="family-photo-dual-slot-card" data-testid={`family-photo-edit-slot-${slot}`}>
      <div className="family-photo-dual-slot-label">
        {slot === 1 ? t('familyPhotoSlot1') : t('familyPhotoSlot2')}
      </div>
      <PhotoCircleImage
        familyId={target.familyId}
        familyName={target.familyName}
        slot={slot}
        version={version}
        isEditing={true}
        dual={true}
      />
      <div className="family-photo-dual-slot-actions">
        {renderSlotActionControls(slot, draft, true)}
      </div>
    </div>
  );

  const modal = (
    <div
      className={`family-photo-lightbox-overlay${showEditDialog ? ' family-photo-lightbox-overlay--editing' : ''}${hasDualPhotos ? ' family-photo-lightbox-overlay--dual' : ''}`}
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
        className={`family-photo-viewer-card${showEditDialog ? ' family-photo-viewer-card--editing' : ''}${hasDualPhotos ? ' family-photo-viewer-card--dual' : ''}`}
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

        <div className={`family-photo-lightbox-circle-shell${hasDualPhotos ? ' family-photo-lightbox-circle-shell--dual' : ''}`}>
          {hasDualPhotos && targetUpdatedAt1 && targetUpdatedAt2 ? (
            showEditDialog ? (
              <div className="family-photo-dual-grid family-photo-dual-grid--editing">
                {renderDualSlotEditCard(1, targetUpdatedAt1, cachedDraft1)}
                {renderDualSlotEditCard(2, targetUpdatedAt2, cachedDraft2)}
              </div>
            ) : (
              <div className="family-photo-dual-viewer-wrap">
                <div className="family-photo-dual-grid">
                  <PhotoCircleImage
                    familyId={target.familyId}
                    familyName={target.familyName}
                    slot={1}
                    version={targetUpdatedAt1}
                    isEditing={false}
                    dual={true}
                  />
                  <PhotoCircleImage
                    familyId={target.familyId}
                    familyName={target.familyName}
                    slot={2}
                    version={targetUpdatedAt2}
                    isEditing={false}
                    dual={true}
                  />
                </div>
                {canEdit && (
                  <button
                    type="button"
                    className="family-photo-lightbox-edit-badge family-photo-lightbox-edit-badge--dual"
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
              </div>
            )
          ) : hasPhoto1 && targetUpdatedAt1 && !addingSecond ? (
            <>
              <PhotoCircleImage
                familyId={target.familyId}
                familyName={target.familyName}
                slot={1}
                version={targetUpdatedAt1}
                isEditing={showEditDialog}
                dual={false}
              />
              {canEdit && !showEditDialog && (
                <button
                  type="button"
                  className="family-photo-lightbox-edit-badge family-photo-lightbox-edit-badge--with-plus"
                  data-testid="family-photo-lightbox-edit-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsEditing(true);
                  }}
                  title={`${t('familyPhotoManage')} / ${t('familyPhotoAddSecond')}`}
                  aria-label={`${t('familyPhotoManage')} / ${t('familyPhotoAddSecond')}: ${target.familyName}`}
                >
                  <Pencil size={16} aria-hidden="true" />
                  <span className="family-photo-lightbox-edit-sep" aria-hidden="true">/</span>
                  <Plus size={17} strokeWidth={2.5} aria-hidden="true" />
                </button>
              )}
            </>
          ) : (
            <div className="family-photo-edit-empty-wrap">
              <div
                className="family-photo-edit-preview-circle family-photo-edit-preview-circle--empty"
                data-testid="family-photo-lightbox-circle"
                onClick={() => {
                  if (!busy) {
                    (addingSecond ? fileInput2Ref : fileInput1Ref).current?.click();
                  }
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
              <div className="family-photo-edit-empty-caption">
                {addingSecond ? t('familyPhotoAddSecond') : t('familyPhotoEmpty')}
              </div>
            </div>
          )}
        </div>

        {canEdit && (
          <>
            <input
              ref={fileInput1Ref}
              type="file"
              accept="image/*"
              onChange={makeFileChangeHandler(1)}
              data-testid="family-photo-lightbox-file-input"
              style={{ display: 'none' }}
            />
            <input
              ref={fileInput2Ref}
              type="file"
              accept="image/*"
              onChange={makeFileChangeHandler(2)}
              data-testid="family-photo-lightbox-file-input-2"
              style={{ display: 'none' }}
            />
            {isMobile && (
              <>
                <input
                  ref={cameraInput1Ref}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={makeFileChangeHandler(1)}
                  data-testid="family-photo-lightbox-camera-input"
                  style={{ display: 'none' }}
                />
                <input
                  ref={cameraInput2Ref}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={makeFileChangeHandler(2)}
                  data-testid="family-photo-lightbox-camera-input-2"
                  style={{ display: 'none' }}
                />
              </>
            )}
          </>
        )}

        {!(hasDualPhotos && showEditDialog) && (
          <div
            className={`family-photo-viewer-bottom${showEditDialog ? ' family-photo-viewer-bottom--editing' : ''}${canAddSecondInSingleMode ? ' family-photo-viewer-bottom--can-add-second' : ''}`}
          >
            {showEditDialog ? (
              !hasPhoto1 ? (
                <div className="family-photo-empty-actions">
                  {isMobile && (
                    <button
                      type="button"
                      className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
                      data-testid="family-photo-lightbox-camera-btn"
                      disabled={busy}
                      onClick={() => cameraInput1Ref.current?.click()}
                    >
                      <Camera size={14} />
                      <span>{t('familyPhotoTakePhoto')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
                    data-testid="family-photo-lightbox-upload-btn"
                    disabled={busy}
                    onClick={() => fileInput1Ref.current?.click()}
                  >
                    <Upload size={14} />
                    <span>{t('familyPhotoUploadNew')}</span>
                  </button>
                </div>
              ) : addingSecond ? (
                <div className="family-photo-empty-actions family-photo-empty-actions--with-back">
                  {isMobile && (
                    <button
                      type="button"
                      className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
                      data-testid="family-photo-lightbox-camera-btn-2"
                      disabled={busy}
                      onClick={() => cameraInput2Ref.current?.click()}
                    >
                      <Camera size={14} />
                      <span>{t('familyPhotoTakePhoto')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
                    data-testid="family-photo-lightbox-upload-btn-2"
                    disabled={busy}
                    onClick={() => fileInput2Ref.current?.click()}
                  >
                    <Upload size={14} />
                    <span>{t('familyPhotoUploadNew')}</span>
                  </button>
                  <button
                    type="button"
                    className="family-photo-crop-tool-btn"
                    data-testid="family-photo-add-second-cancel"
                    disabled={busy}
                    onClick={() => setAddingSecond(false)}
                  >
                    {t('cancel')}
                  </button>
                </div>
              ) : (
                <>
                  {renderSlotActionControls(1, cachedDraft1, false)}
                  {hasPhoto1 && !hasPhoto2 && (
                    <div className="family-photo-viewer-bottom-secondary">
                      <button
                        type="button"
                        className="family-photo-crop-tool-btn family-photo-add-second-btn"
                        data-testid="family-photo-lightbox-add-second-btn"
                        disabled={busy}
                        onClick={() => {
                          if (isMobile) {
                            setAddingSecond(true);
                          } else {
                            fileInput2Ref.current?.click();
                          }
                        }}
                      >
                        <Plus size={14} />
                        <span>{t('familyPhotoAddSecond')}</span>
                      </button>
                    </div>
                  )}
                </>
              )
            ) : (
              <div className="family-photo-lightbox-caption">
                <div>{target.familyName}</div>
                <div className="family-photo-lightbox-hint">{t('familyPhotoClickToClose')}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
};
