import React from 'react';
import { Camera, Plus } from 'lucide-react';
import { getFamilyPhotoUrl, useAuthenticatedImageSrc } from '../../utils/familyPhoto';
import { t } from '../../utils/i18n';
import './FamilyPhoto.css';

export type FamilyPhotoSizeVariant = 'header' | 'table' | 'preview';

export interface FamilyPhotoThumbnailProps {
  familyId: string;
  familyName: string;
  photoUpdatedAt?: string | null;
  sizeVariant?: FamilyPhotoSizeVariant;
  onOpen: (info: { familyId: string; familyName: string; photoUpdatedAt: string }) => void;
  testId?: string;
  title?: string;
  ariaLabel?: string;
}

export const FamilyPhotoThumbnail: React.FC<FamilyPhotoThumbnailProps> = ({
  familyId,
  familyName,
  photoUpdatedAt,
  sizeVariant = 'header',
  onOpen,
  testId,
  title,
  ariaLabel,
}) => {
  const thumbUrl = photoUpdatedAt ? getFamilyPhotoUrl(familyId, 'thumb', photoUpdatedAt) : null;
  const { src, error } = useAuthenticatedImageSrc(thumbUrl);

  if (!photoUpdatedAt || error) {
    return null;
  }

  const label = ariaLabel || title || `${t('familyPhotoView')}: ${familyName}`;

  return (
    <button
      type="button"
      className={`family-photo-thumb-btn family-photo-thumb-btn--${sizeVariant}`}
      data-testid={testId || `family-photo-thumb-${familyId}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen({ familyId, familyName, photoUpdatedAt });
      }}
      title={title || label}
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
