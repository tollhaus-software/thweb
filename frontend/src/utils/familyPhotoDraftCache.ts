import type { FamilyPhotoSlot } from './familyPhoto';

export const FAMILY_PHOTO_DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const FAMILY_PHOTO_DRAFT_DB_NAME = 'thweb_family_photo_drafts';
export const FAMILY_PHOTO_DRAFT_STORE_NAME = 'drafts';

function getDraftStorageKey(familyId: string, slot: FamilyPhotoSlot = 1): string {
  return slot === 2 ? `${familyId}:2` : familyId;
}

const DB_VERSION = 1;
const MAX_CACHED_ORIGINAL_DIM = 2400;
const MAX_PASSTHROUGH_BYTES = 2 * 1024 * 1024; // 2 MB

export interface FamilyPhotoCropState {
  zoom: number;
  /** Pan offset X as fraction of crop viewport width */
  offsetXRatio: number;
  /** Pan offset Y as fraction of crop viewport height */
  offsetYRatio: number;
  rotation: number;
}

export interface FamilyPhotoDraftRecord {
  familyId: string;
  photoUpdatedAt: string;
  blob: Blob;
  cropState: FamilyPhotoCropState;
  savedAt: number;
  expiresAt: number;
}

// Lightweight in-memory fallback for environments where IndexedDB is unavailable or blocked.
const memoryFallback = new Map<string, FamilyPhotoDraftRecord>();

function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDB()) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(FAMILY_PHOTO_DRAFT_DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FAMILY_PHOTO_DRAFT_STORE_NAME)) {
          db.createObjectStore(FAMILY_PHOTO_DRAFT_STORE_NAME, { keyPath: 'familyId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function closeQuietly(db: IDBDatabase | null): void {
  try {
    db?.close();
  } catch {
    // Ignore close errors
  }
}

/**
 * Downscales very large camera originals to keep local IndexedDB footprint small and fast
 * while retaining plenty of resolution for re-zooming (final export is capped at 1200x1200).
 */
async function prepareCacheableBlob(source: Blob): Promise<Blob> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Image === 'undefined') {
    return source;
  }
  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(source);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode source image'));
      el.src = objectUrl!;
    });

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const maxDim = Math.max(natW, natH);
    if (maxDim <= MAX_CACHED_ORIGINAL_DIM && source.size <= MAX_PASSTHROUGH_BYTES) {
      return source;
    }

    const scale = maxDim > MAX_CACHED_ORIGINAL_DIM ? MAX_CACHED_ORIGINAL_DIM / maxDim : 1;
    const outW = Math.max(16, Math.round(natW * scale));
    const outH = Math.max(16, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return source;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.9);
    });
    return compressed || source;
  } catch {
    return source;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export async function saveFamilyPhotoDraft(params: {
  familyId: string;
  slot?: FamilyPhotoSlot;
  photoUpdatedAt: string;
  sourceFile: Blob;
  cropState: FamilyPhotoCropState;
  ttlMs?: number;
}): Promise<void> {
  const { familyId, slot = 1, photoUpdatedAt, sourceFile, cropState, ttlMs = FAMILY_PHOTO_DRAFT_TTL_MS } = params;
  if (!familyId || !photoUpdatedAt) return;

  const storageKey = getDraftStorageKey(familyId, slot);
  const blob = await prepareCacheableBlob(sourceFile);
  const now = Date.now();
  const record: FamilyPhotoDraftRecord = {
    familyId: storageKey,
    photoUpdatedAt,
    blob,
    cropState: {
      zoom: cropState.zoom,
      offsetXRatio: cropState.offsetXRatio,
      offsetYRatio: cropState.offsetYRatio,
      rotation: cropState.rotation,
    },
    savedAt: now,
    expiresAt: now + ttlMs,
  };

  memoryFallback.set(storageKey, record);

  const db = await openDraftDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FAMILY_PHOTO_DRAFT_STORE_NAME, 'readwrite');
      tx.objectStore(FAMILY_PHOTO_DRAFT_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  closeQuietly(db);
}

export async function deleteFamilyPhotoDraft(familyId: string, slot: FamilyPhotoSlot = 1): Promise<void> {
  if (!familyId) return;
  const storageKey = getDraftStorageKey(familyId, slot);
  memoryFallback.delete(storageKey);

  const db = await openDraftDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FAMILY_PHOTO_DRAFT_STORE_NAME, 'readwrite');
      tx.objectStore(FAMILY_PHOTO_DRAFT_STORE_NAME).delete(storageKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  closeQuietly(db);
}

export async function promoteFamilyPhotoDraftSlot2ToSlot1(
  familyId: string,
  newPhoto1UpdatedAt: string
): Promise<void> {
  if (!familyId || !newPhoto1UpdatedAt) return;
  const key2 = getDraftStorageKey(familyId, 2);
  const key1 = getDraftStorageKey(familyId, 1);

  const db = await openDraftDb();
  let slot2Record: FamilyPhotoDraftRecord | null;
  if (db) {
    slot2Record = await new Promise<FamilyPhotoDraftRecord | null>((resolve) => {
      try {
        const tx = db.transaction(FAMILY_PHOTO_DRAFT_STORE_NAME, 'readonly');
        const req = tx.objectStore(FAMILY_PHOTO_DRAFT_STORE_NAME).get(key2);
        req.onsuccess = () => resolve((req.result as FamilyPhotoDraftRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    closeQuietly(db);
  } else {
    slot2Record = memoryFallback.get(key2) ?? null;
  }

  await deleteFamilyPhotoDraft(familyId, 1);
  await deleteFamilyPhotoDraft(familyId, 2);

  if (!slot2Record || !(slot2Record.blob instanceof Blob) || Date.now() >= slot2Record.expiresAt) {
    return;
  }

  const promotedRecord: FamilyPhotoDraftRecord = {
    ...slot2Record,
    familyId: key1,
    photoUpdatedAt: newPhoto1UpdatedAt,
  };
  memoryFallback.set(key1, promotedRecord);

  const writeDb = await openDraftDb();
  if (!writeDb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = writeDb.transaction(FAMILY_PHOTO_DRAFT_STORE_NAME, 'readwrite');
      tx.objectStore(FAMILY_PHOTO_DRAFT_STORE_NAME).put(promotedRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  closeQuietly(writeDb);
}

export async function clearAllFamilyPhotoDrafts(): Promise<void> {
  memoryFallback.clear();

  const db = await openDraftDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FAMILY_PHOTO_DRAFT_STORE_NAME, 'readwrite');
      tx.objectStore(FAMILY_PHOTO_DRAFT_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  closeQuietly(db);
}

function isRecordValid(
  record: FamilyPhotoDraftRecord | null | undefined,
  expectedPhotoUpdatedAt: string | null | undefined
): record is FamilyPhotoDraftRecord {
  if (!record || !expectedPhotoUpdatedAt) return false;
  if (!(record.blob instanceof Blob)) return false;
  if (Date.now() >= record.expiresAt) return false;
  if (record.photoUpdatedAt !== expectedPhotoUpdatedAt) return false;
  return true;
}

export async function getFamilyPhotoDraft(
  familyId: string,
  expectedPhotoUpdatedAt: string | null | undefined,
  slot: FamilyPhotoSlot = 1
): Promise<FamilyPhotoDraftRecord | null> {
  if (!familyId || !expectedPhotoUpdatedAt) return null;
  const storageKey = getDraftStorageKey(familyId, slot);

  const db = await openDraftDb();
  if (db) {
    const record = await new Promise<FamilyPhotoDraftRecord | null>((resolve) => {
      try {
        const tx = db.transaction(FAMILY_PHOTO_DRAFT_STORE_NAME, 'readonly');
        const req = tx.objectStore(FAMILY_PHOTO_DRAFT_STORE_NAME).get(storageKey);
        req.onsuccess = () => resolve((req.result as FamilyPhotoDraftRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    closeQuietly(db);

    if (!record) {
      memoryFallback.delete(storageKey);
      return null;
    }
    if (isRecordValid(record, expectedPhotoUpdatedAt)) {
      return record;
    }
    void deleteFamilyPhotoDraft(familyId, slot);
    return null;
  }

  const mem = memoryFallback.get(storageKey);
  if (mem) {
    if (isRecordValid(mem, expectedPhotoUpdatedAt)) {
      return mem;
    }
    memoryFallback.delete(storageKey);
  }
  return null;
}
