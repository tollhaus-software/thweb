import React from 'react';
import { Camera, Pencil, Plus } from 'lucide-react';
import { getFamilyPhotoUrl, useAuthenticatedImageSrc, type FamilyPhotoSlot } from '../../utils/familyPhoto';
import { t } from '../../utils/i18n';
import './FamilyPhoto.css';

export type FamilyPhotoSizeVariant = 'header' | 'table' | 'preview';

export interface FamilyPhotoOpenInfo {
  familyId: string;
  familyName: string;
  photoUpdatedAt: string;
  photo2UpdatedAt?: string | null;
}

export interface FamilyPhotoThumbnailProps {
  familyId: string;
  familyName: string;
  photoUpdatedAt?: string | null;
  photo2UpdatedAt?: string | null;
  sizeVariant?: FamilyPhotoSizeVariant;
  canEdit?: boolean;
  onOpen: (info: FamilyPhotoOpenInfo) => void;
  testId?: string;
  title?: string;
  ariaLabel?: string;
}

interface SingleThumbButtonProps {
  familyId: string;
  familyName: string;
  slot: FamilyPhotoSlot;
  version: string;
  sizeVariant: FamilyPhotoSizeVariant;
  testId: string;
  label: string;
  canEdit: boolean;
  canAddSecond: boolean;
  onOpenView: () => void;
}

const SingleThumbButton: React.FC<SingleThumbButtonProps> = ({
  familyId,
  familyName,
  slot,
  version,
  sizeVariant,
  testId,
  label,
  canEdit,
  canAddSecond,
  onOpenView,
}) => {
  const thumbUrl = getFamilyPhotoUrl(familyId, 'thumb', version, slot);
  const { src, error } = useAuthenticatedImageSrc(thumbUrl);

  if (error) {
    return null;
  }

  const badgeIconSize = sizeVariant === 'preview' ? 13 : 10;
  const plusIconSize = sizeVariant === 'preview' ? 14 : 11;
  const slotSuffix = slot === 2 ? '-2' : '';

  const buttonEl = (
    <button
      type="button"
      className={`family-photo-thumb-btn family-photo-thumb-btn--${sizeVariant}`}
      data-testid={testId}
      onClick={(e) => {
        e.stopPropagation();
        onOpenView();
      }}
      title={label}
      aria-label={label}
    >
      {src ? (
        <img
          src={src}
          alt={familyName}
          className="family-photo-thumb-img"
          loading="lazy"
          decoding="async"
        />
      ) : null}
    </button>
  );

  if (!canEdit) {
    return buttonEl;
  }

  return (
    <span
      className={`family-photo-thumb-wrap family-photo-thumb-wrap--${sizeVariant}${canAddSecond ? ' family-photo-thumb-wrap--with-pair' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpenView();
      }}
    >
      {buttonEl}
      <span
        className={`family-photo-thumb-badges family-photo-thumb-badges--${sizeVariant}${canAddSecond ? ' family-photo-thumb-badges--pair' : ''}`}
        aria-hidden="true"
      >
        <span
          className={`family-photo-thumb-badge family-photo-thumb-badge--${sizeVariant} family-photo-thumb-badge--edit`}
          data-testid={`family-photo-thumb-edit-badge-${familyId}${slotSuffix}`}
        >
          <Pencil size={badgeIconSize} strokeWidth={2.5} aria-hidden="true" />
        </span>
        {canAddSecond && (
          <span
            className={`family-photo-thumb-badge family-photo-thumb-badge--${sizeVariant} family-photo-thumb-badge--add`}
            data-testid={`family-photo-thumb-add-badge-${familyId}`}
          >
            <Plus size={plusIconSize} strokeWidth={3} aria-hidden="true" />
          </span>
        )}
      </span>
    </span>
  );
};

export const FamilyPhotoThumbnail: React.FC<FamilyPhotoThumbnailProps> = ({
  familyId,
  familyName,
  photoUpdatedAt,
  photo2UpdatedAt,
  sizeVariant = 'header',
  canEdit = false,
  onOpen,
  testId,
  title,
  ariaLabel,
}) => {
  if (!photoUpdatedAt) {
    return null;
  }

  const label = ariaLabel || title || `${t('familyPhotoView')}: ${familyName}`;
  const baseTestId = testId || `family-photo-thumb-${familyId}`;
  const handleOpen = () =>
    onOpen({
      familyId,
      familyName,
      photoUpdatedAt,
      photo2UpdatedAt: photo2UpdatedAt || null,
    });

  if (!photo2UpdatedAt) {
    return (
      <SingleThumbButton
        familyId={familyId}
        familyName={familyName}
        slot={1}
        version={photoUpdatedAt}
        sizeVariant={sizeVariant}
        testId={baseTestId}
        label={label}
        canEdit={canEdit}
        canAddSecond={canEdit}
        onOpenView={handleOpen}
      />
    );
  }

  return (
    <span className={`family-photo-thumb-group family-photo-thumb-group--${sizeVariant}`}>
      <SingleThumbButton
        familyId={familyId}
        familyName={familyName}
        slot={1}
        version={photoUpdatedAt}
        sizeVariant={sizeVariant}
        testId={baseTestId}
        label={label}
        canEdit={canEdit}
        canAddSecond={false}
        onOpenView={handleOpen}
      />
      <SingleThumbButton
        familyId={familyId}
        familyName={familyName}
        slot={2}
        version={photo2UpdatedAt}
        sizeVariant={sizeVariant}
        testId={`${baseTestId}-2`}
        label={label}
        canEdit={canEdit}
        canAddSecond={false}
        onOpenView={handleOpen}
      />
    </span>
  );
};

export interface FamilyPhotoEmptyCircleProps {
  familyId: string;
  familyName: string;
  sizeVariant?: FamilyPhotoSizeVariant;
  onClick?: () => void;
  testId?: string;
  title?: string;
  ariaLabel?: string;
  showCameraIcon?: boolean;
}

export const FamilyPhotoEmptyCircle: React.FC<FamilyPhotoEmptyCircleProps> = ({
  familyId,
  familyName,
  sizeVariant = 'header',
  onClick,
  testId,
  title,
  ariaLabel,
  showCameraIcon = true,
}) => {
  const iconSize = sizeVariant === 'preview' ? 24 : 16;
  const plusIconSize = sizeVariant === 'preview' ? 16 : 12;

  if (onClick) {
    const label = ariaLabel || title || `${t('familyPhotoUpload')}: ${familyName}`;
    return (
      <button
        type="button"
        className={`family-photo-empty-circle family-photo-empty-circle--${sizeVariant} family-photo-empty-circle--interactive`}
        data-testid={testId || `family-photo-empty-${familyId}`}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        title={title || label}
        aria-label={label}
      >
        {showCameraIcon ? <Camera size={iconSize} aria-hidden="true" /> : null}
        <span
          className={`family-photo-empty-add-badge family-photo-empty-add-badge--${sizeVariant}`}
          data-testid="family-photo-add-badge"
          aria-hidden="true"
        >
          <Plus size={plusIconSize} strokeWidth={3} aria-hidden="true" />
        </span>
      </button>
    );
  }

  return (
    <span
      className={`family-photo-empty-circle family-photo-empty-circle--${sizeVariant}`}
      data-testid={testId || `family-photo-empty-${familyId}`}
      aria-hidden="true"
    />
  );
};
