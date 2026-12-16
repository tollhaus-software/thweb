import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';

export const FAMILY_PHOTO_ASPECT = 1;
export const FAMILY_PHOTO_MAX_EXPORT_WIDTH = 1200;
export const FAMILY_PHOTO_MAX_EXPORT_HEIGHT = 1200;

export type FamilyPhotoSlot = 1 | 2;

export function getFamilyPhotoUrl(
  familyId: string,
  size: 'thumb' | 'full',
  version?: string | null,
  slot: FamilyPhotoSlot = 1
): string {
  const params = new URLSearchParams({ size });
  if (slot === 2) {
    params.set('slot', '2');
  }
  if (version) {
    params.set('v', version);
  }
  return `/api/families/${encodeURIComponent(familyId)}/photo?${params.toString()}`;
}

// In-memory blob URL cache used only when Bearer token auth is active (mock/dev/E2E mode).
// In production behind oauth2-proxy (cookie auth), <img> loads URLs natively without blob fetching.
const authBlobCache = new Map<string, string>();
const authBlobInflight = new Map<string, Promise<string>>();

async function fetchAuthenticatedBlobUrl(url: string, token: string): Promise<string> {
  const cacheKey = `${token}::${url}`;
  const cached = authBlobCache.get(cacheKey);
  if (cached) return cached;

  const existing = authBlobInflight.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    authBlobCache.set(cacheKey, objectUrl);
    return objectUrl;
  })();

  authBlobInflight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    authBlobInflight.delete(cacheKey);
  }
}

export function useAuthenticatedImageSrc(url: string | null | undefined): {
  src: string | null;
  loading: boolean;
  error: boolean;
} {
  const { token } = useAuth();
  const useBearerFetch = Boolean(token && token !== 'null' && token !== 'undefined');
  const cacheKey = url && useBearerFetch ? `${token}::${url}` : null;
  const cachedSync = cacheKey ? authBlobCache.get(cacheKey) || null : null;

  const [blobSrc, setBlobSrc] = useState<string | null>(cachedSync);
  const [loading, setLoading] = useState<boolean>(Boolean(url && useBearerFetch && !cachedSync));
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    if (!url || !useBearerFetch || !token) {
      setBlobSrc(null);
      setLoading(false);
      setError(false);
      return;
    }

    const key = `${token}::${url}`;
    const existing = authBlobCache.get(key);
    if (existing) {
      setBlobSrc(existing);
      setLoading(false);
      setError(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(false);
    setBlobSrc(null);

    fetchAuthenticatedBlobUrl(url, token)
      .then((objectUrl) => {
        if (!cancelled) {
          setBlobSrc(objectUrl);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [url, useBearerFetch, token]);

  if (!url) {
    return { src: null, loading: false, error: false };
  }
  if (!useBearerFetch) {
    return { src: url, loading: false, error: false };
  }
  return { src: blobSrc, loading, error };
}

export interface CropParams {
  /** Image element to crop from */
  image: HTMLImageElement;
  /** Viewport width in CSS pixels */
  viewportWidth: number;
  /** Viewport height in CSS pixels */
  viewportHeight: number;
  /** Zoom factor (>= 1 relative to cover-fit base scale) */
  zoom: number;
  /** Pan offset X in viewport CSS pixels (relative to center) */
  offsetX: number;
  /** Pan offset Y in viewport CSS pixels (relative to center) */
  offsetY: number;
  /** Rotation in degrees (0, 90, 180, 270) */
  rotation: number;
}

/**
 * Computes the base scale (viewport px per natural image px) so that the rotated
 * image completely covers the viewport rectangle with no empty gaps.
 */
export function computeCoverBaseScale(
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  rotation: number
): number {
  const swapped = ((rotation % 180) + 180) % 180 === 90;
  const effW = swapped ? naturalHeight : naturalWidth;
  const effH = swapped ? naturalWidth : naturalHeight;
  if (effW <= 0 || effH <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return 1;
  }
  return Math.max(viewportWidth / effW, viewportHeight / effH);
}

/**
 * Clamps pan offsets so the scaled rotated image always fully covers the crop viewport.
 */
export function clampCropOffsets(
  offsetX: number,
  offsetY: number,
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  zoom: number,
  rotation: number
): { offsetX: number; offsetY: number } {
  const swapped = ((rotation % 180) + 180) % 180 === 90;
  const effW = swapped ? naturalHeight : naturalWidth;
  const effH = swapped ? naturalWidth : naturalHeight;
  const scale = computeCoverBaseScale(naturalWidth, naturalHeight, viewportWidth, viewportHeight, rotation) * zoom;
  const renderedW = effW * scale;
  const renderedH = effH * scale;
  const maxX = Math.max(0, (renderedW - viewportWidth) / 2);
  const maxY = Math.max(0, (renderedH - viewportHeight) / 2);
  return {
    offsetX: Math.max(-maxX, Math.min(maxX, offsetX)),
    offsetY: Math.max(-maxY, Math.min(maxY, offsetY)),
  };
}

/**
 * Renders the selected crop viewport to an offscreen canvas and encodes it as a JPEG Blob.
 */
export async function cropImageToJpegBlob(params: CropParams): Promise<Blob> {
  const { image, viewportWidth, viewportHeight, zoom, offsetX, offsetY, rotation } = params;
  const natW = image.naturalWidth;
  const natH = image.naturalHeight;
  const scale = computeCoverBaseScale(natW, natH, viewportWidth, viewportHeight, rotation) * zoom;

  // Source region size in natural image pixels visible inside the viewport
  const srcRegionW = viewportWidth / scale;
  const srcRegionH = viewportHeight / scale;

  // Preserve crisp source resolution up to max export bounds without upscaling
  const fitRatio = Math.min(
    1,
    FAMILY_PHOTO_MAX_EXPORT_WIDTH / srcRegionW,
    FAMILY_PHOTO_MAX_EXPORT_HEIGHT / srcRegionH
  );
  const outW = Math.max(16, Math.round(srcRegionW * fitRatio));
  const outH = Math.max(16, Math.round(srcRegionH * fitRatio));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  // White background for transparent PNG/WebP inputs
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  // Map viewport coordinates to output canvas coordinates
  const vpToOutX = outW / viewportWidth;
  const vpToOutY = outH / viewportHeight;
  const outScale = scale * vpToOutX;

  ctx.save();
  ctx.translate(outW / 2 + offsetX * vpToOutX, outH / 2 + offsetY * vpToOutY);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(outScale, outScale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, -natW / 2, -natH / 2, natW, natH);
  ctx.restore();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to export cropped image'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      0.88
    );
  });
}
