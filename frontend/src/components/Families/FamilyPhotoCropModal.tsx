import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn, ZoomOut, RotateCw, RotateCcw, Upload, AlertCircle } from 'lucide-react';
import {
  clampCropOffsets,
  computeCoverBaseScale,
  cropImageToJpegBlob,
} from '../../utils/familyPhoto';
import type { FamilyPhotoCropState } from '../../utils/familyPhotoDraftCache';
import { t } from '../../utils/i18n';
import './FamilyPhoto.css';

export interface FamilyPhotoCropModalProps {
  isOpen: boolean;
  file: Blob | null;
  familyName?: string;
  initialCropState?: FamilyPhotoCropState | null;
  onCancel: () => void;
  onConfirm: (croppedBlob: Blob, cropState: FamilyPhotoCropState) => Promise<void> | void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

export const FamilyPhotoCropModal: React.FC<FamilyPhotoCropModalProps> = ({
  isOpen,
  file,
  familyName,
  initialCropState,
  onCancel,
  onConfirm,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 320,
    height: 320,
  });
  const [zoom, setZoom] = useState<number>(1);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [rotation, setRotation] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pendingInitialOffsetRatioRef = useRef<{ x: number; y: number } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    pinchDist: number | null;
    pinchZoom: number;
  } | null>(null);

  // Create/revoke object URL for selected file and apply any restored crop state
  useEffect(() => {
    if (!isOpen || !file) {
      setObjectUrl(null);
      setNaturalSize(null);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setRotation(0);
      pendingInitialOffsetRatioRef.current = null;
      setError(null);
      setSubmitting(false);
      return;
    }

    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    setNaturalSize(null);
    const restoredZoom =
      initialCropState && Number.isFinite(initialCropState.zoom)
        ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, initialCropState.zoom))
        : 1;
    const restoredRotation =
      initialCropState && Number.isFinite(initialCropState.rotation)
        ? ((Math.round(initialCropState.rotation / 90) * 90) % 360 + 360) % 360
        : 0;
    setZoom(restoredZoom);
    setOffsetX(0);
    setOffsetY(0);
    setRotation(restoredRotation);
    pendingInitialOffsetRatioRef.current =
      initialCropState &&
      Number.isFinite(initialCropState.offsetXRatio) &&
      Number.isFinite(initialCropState.offsetYRatio)
        ? { x: initialCropState.offsetXRatio, y: initialCropState.offsetYRatio }
        : null;
    setError(null);
    setSubmitting(false);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isOpen, file, initialCropState]);

  // Track responsive viewport size via ResizeObserver
  useEffect(() => {
    if (!isOpen) return;
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen, objectUrl]);

  // Escape closes only this cropper modal (capture phase so parent modal stays open)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, submitting, onCancel]);

  // Restore ratio-based pan offsets once image natural dimensions and viewport size are known
  useEffect(() => {
    const pending = pendingInitialOffsetRatioRef.current;
    if (!pending || !naturalSize || viewportSize.width <= 0 || viewportSize.height <= 0) {
      return;
    }
    pendingInitialOffsetRatioRef.current = null;
    const clamped = clampCropOffsets(
      pending.x * viewportSize.width,
      pending.y * viewportSize.height,
      naturalSize.width,
      naturalSize.height,
      viewportSize.width,
      viewportSize.height,
      zoom,
      rotation
    );
    setOffsetX(clamped.offsetX);
    setOffsetY(clamped.offsetY);
  }, [naturalSize, viewportSize.width, viewportSize.height, zoom, rotation]);

  // Keep offsets clamped whenever zoom, rotation, or viewport changes
  useEffect(() => {
    if (!naturalSize) return;
    const clamped = clampCropOffsets(
      offsetX,
      offsetY,
      naturalSize.width,
      naturalSize.height,
      viewportSize.width,
      viewportSize.height,
      zoom,
      rotation
    );
    if (Math.abs(clamped.offsetX - offsetX) > 0.5 || Math.abs(clamped.offsetY - offsetY) > 0.5) {
      setOffsetX(clamped.offsetX);
      setOffsetY(clamped.offsetY);
    }
  }, [naturalSize, viewportSize.width, viewportSize.height, zoom, rotation, offsetX, offsetY]);

  const applyZoom = useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoomRaw));
      setZoom(nextZoom);
      if (naturalSize) {
        setOffsetX((prevX) => {
          const clamped = clampCropOffsets(
            prevX,
            offsetY,
            naturalSize.width,
            naturalSize.height,
            viewportSize.width,
            viewportSize.height,
            nextZoom,
            rotation
          );
          return clamped.offsetX;
        });
        setOffsetY((prevY) => {
          const clamped = clampCropOffsets(
            offsetX,
            prevY,
            naturalSize.width,
            naturalSize.height,
            viewportSize.width,
            viewportSize.height,
            nextZoom,
            rotation
          );
          return clamped.offsetY;
        });
      }
    },
    [naturalSize, offsetX, offsetY, viewportSize.width, viewportSize.height, rotation]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      setIsDragging(true);
      dragStartRef.current = {
        x: pts[0].x,
        y: pts[0].y,
        offsetX,
        offsetY,
        pinchDist: null,
        pinchZoom: zoom,
      };
    } else if (pts.length >= 2) {
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      dragStartRef.current = {
        x: (pts[0].x + pts[1].x) / 2,
        y: (pts[0].y + pts[1].y) / 2,
        offsetX,
        offsetY,
        pinchDist: Math.hypot(dx, dy) || 1,
        pinchZoom: zoom,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize || !pointersRef.current.has(e.pointerId) || !dragStartRef.current) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = Array.from(pointersRef.current.values());

    if (pts.length >= 2 && dragStartRef.current.pinchDist) {
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      const dist = Math.hypot(dx, dy);
      const nextZoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, dragStartRef.current.pinchZoom * (dist / dragStartRef.current.pinchDist))
      );
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const rawX = dragStartRef.current.offsetX + (midX - dragStartRef.current.x);
      const rawY = dragStartRef.current.offsetY + (midY - dragStartRef.current.y);
      const clamped = clampCropOffsets(
        rawX,
        rawY,
        naturalSize.width,
        naturalSize.height,
        viewportSize.width,
        viewportSize.height,
        nextZoom,
        rotation
      );
      setZoom(nextZoom);
      setOffsetX(clamped.offsetX);
      setOffsetY(clamped.offsetY);
      return;
    }

    if (pts.length === 1) {
      const rawX = dragStartRef.current.offsetX + (pts[0].x - dragStartRef.current.x);
      const rawY = dragStartRef.current.offsetY + (pts[0].y - dragStartRef.current.y);
      const clamped = clampCropOffsets(
        rawX,
        rawY,
        naturalSize.width,
        naturalSize.height,
        viewportSize.width,
        viewportSize.height,
        zoom,
        rotation
      );
      setOffsetX(clamped.offsetX);
      setOffsetY(clamped.offsetY);
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 0) {
      setIsDragging(false);
      dragStartRef.current = null;
    } else if (pts.length === 1) {
      dragStartRef.current = {
        x: pts[0].x,
        y: pts[0].y,
        offsetX,
        offsetY,
        pinchDist: null,
        pinchZoom: zoom,
      };
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!naturalSize) return;
    e.preventDefault();
    const delta = -e.deltaY * 0.002;
    applyZoom(zoom + delta);
  };

  const handleRotate = () => {
    const nextRot = (rotation + 90) % 360;
    setRotation(nextRot);
    setOffsetX(0);
    setOffsetY(0);
  };

  const handleReset = () => {
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
    setRotation(0);
  };

  const handleConfirm = async () => {
    const img = imageRef.current;
    if (!img || !naturalSize) return;
    setSubmitting(true);
    setError(null);
    try {
      const blob = await cropImageToJpegBlob({
        image: img,
        viewportWidth: viewportSize.width,
        viewportHeight: viewportSize.height,
        zoom,
        offsetX,
        offsetY,
        rotation,
      });
      const cropState: FamilyPhotoCropState = {
        zoom,
        offsetXRatio: viewportSize.width > 0 ? offsetX / viewportSize.width : 0,
        offsetYRatio: viewportSize.height > 0 ? offsetY / viewportSize.height : 0,
        rotation,
      };
      await onConfirm(blob, cropState);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('familyPhotoUploadError');
      setError(msg);
      setSubmitting(false);
    }
  };

  if (!isOpen || !file) return null;

  const baseScale = naturalSize
    ? computeCoverBaseScale(
        naturalSize.width,
        naturalSize.height,
        viewportSize.width,
        viewportSize.height,
        rotation
      )
    : 1;
  const totalScale = baseScale * zoom;

  const modal = (
    <div
      className="family-photo-crop-overlay"
      role="dialog"
      aria-modal="true"
      data-testid="family-photo-crop-modal"
      onClick={() => {
        if (!submitting) onCancel();
      }}
    >
      <div className="family-photo-crop-modal" onClick={(e) => e.stopPropagation()}>
        <div className="family-photo-crop-header">
          <div>
            <h3>
              {familyName
                ? `${t('familyPhotoCropTitle')} — ${familyName}`
                : t('familyPhotoCropTitle')}
            </h3>
            <p className="family-photo-crop-subtitle">{t('familyPhotoCropHint')}</p>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onCancel}
            disabled={submitting}
            aria-label={t('dismiss')}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-secondary)',
              cursor: submitting ? 'not-allowed' : 'pointer',
              padding: '0.25rem',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {error && (
          <div
            data-testid="family-photo-crop-error"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.65rem 0.75rem',
              borderRadius: '6px',
              backgroundColor: 'var(--danger-bg, #fee2e2)',
              color: 'var(--danger, #dc2626)',
              fontSize: '0.88rem',
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        <div className="family-photo-crop-stage-outer">
          <div
            ref={viewportRef}
            className={`family-photo-crop-viewport ${isDragging ? 'is-dragging' : ''}`}
            data-testid="family-photo-crop-viewport"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onWheel={handleWheel}
          >
            {objectUrl && (
              <img
                ref={imageRef}
                src={objectUrl}
                alt={t('familyPhoto')}
                className="family-photo-crop-image"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                    setError(null);
                  }
                }}
                onError={() => {
                  setError(t('familyPhotoInvalidFile'));
                }}
                style={{
                  width: naturalSize ? `${naturalSize.width}px` : undefined,
                  height: naturalSize ? `${naturalSize.height}px` : undefined,
                  opacity: naturalSize ? 1 : 0,
                  transform: `translate(-50%, -50%) translate(${offsetX}px, ${offsetY}px) rotate(${rotation}deg) scale(${totalScale})`,
                }}
              />
            )}
            <div
              className="family-photo-crop-circle-mask"
              data-testid="family-photo-crop-circle-mask"
              aria-hidden="true"
            >
              <div className="family-photo-crop-grid" />
            </div>
          </div>
        </div>

        <div className="family-photo-crop-controls">
          <div className="family-photo-crop-zoom-row">
            <button
              type="button"
              className="family-photo-crop-zoom-btn"
              onClick={() => applyZoom(Math.round((zoom - ZOOM_STEP) * 100) / 100)}
              disabled={!naturalSize || submitting || zoom <= MIN_ZOOM}
              data-testid="family-photo-crop-zoom-out"
              aria-label={t('familyPhotoZoomOut')}
              title={t('familyPhotoZoomOut')}
            >
              <ZoomOut size={16} />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.05}
              value={zoom}
              onChange={(e) => applyZoom(parseFloat(e.target.value))}
              className="family-photo-crop-zoom-slider"
              data-testid="family-photo-crop-zoom"
              aria-label={t('familyPhotoZoom')}
              disabled={!naturalSize || submitting}
            />
            <button
              type="button"
              className="family-photo-crop-zoom-btn"
              onClick={() => applyZoom(Math.round((zoom + ZOOM_STEP) * 100) / 100)}
              disabled={!naturalSize || submitting || zoom >= MAX_ZOOM}
              data-testid="family-photo-crop-zoom-in"
              aria-label={t('familyPhotoZoomIn')}
              title={t('familyPhotoZoomIn')}
            >
              <ZoomIn size={16} />
            </button>
          </div>

          <div className="family-photo-crop-toolbar">
            <button
              type="button"
              className="family-photo-crop-tool-btn"
              onClick={handleRotate}
              disabled={!naturalSize || submitting}
              data-testid="family-photo-crop-rotate"
            >
              <RotateCw size={14} />
              <span>{t('familyPhotoRotate')}</span>
            </button>
            <button
              type="button"
              className="family-photo-crop-tool-btn"
              onClick={handleReset}
              disabled={!naturalSize || submitting || (zoom === 1 && offsetX === 0 && offsetY === 0 && rotation === 0)}
              data-testid="family-photo-crop-reset"
            >
              <RotateCcw size={14} />
              <span>{t('familyPhotoReset')}</span>
            </button>
          </div>
        </div>

        <div className="family-photo-crop-actions">
          <button
            type="button"
            className="family-photo-crop-tool-btn"
            onClick={onCancel}
            disabled={submitting}
            data-testid="family-photo-crop-cancel"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            className="family-photo-crop-tool-btn family-photo-crop-tool-btn--primary"
            onClick={handleConfirm}
            disabled={!naturalSize || submitting}
            data-testid="family-photo-crop-save"
          >
            <Upload size={14} />
            <span>{submitting ? t('familyPhotoUploading') : t('familyPhotoSave')}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
};
