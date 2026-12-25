import { useCallback, useEffect, useState } from 'react';

const MEDIA_DB_NAME = 'mastodon_media_blobs_v1';
const MEDIA_STORE_NAME = 'blobs';
const MAX_MEMORY_ENTRIES = 120;
const MAX_DB_ENTRIES = 80;

interface StoredMediaBlobRecord {
  url: string;
  dataUrl: string;
  savedAt: number;
}

const memoryMediaCache = new Map<string, string>();
const mediaUpdateListeners = new Set<(url: string, dataUrl: string) => void>();

function normalizeUploadKey(rawUrl: string | undefined | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/uploads/')) return '';
  const qIdx = trimmed.indexOf('?');
  return qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
}

function setMemoryEntry(cleanUrl: string, dataUrl: string): void {
  if (!cleanUrl || !dataUrl.startsWith('data:')) return;
  if (memoryMediaCache.has(cleanUrl)) {
    memoryMediaCache.delete(cleanUrl);
  }
  memoryMediaCache.set(cleanUrl, dataUrl);
  while (memoryMediaCache.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryMediaCache.keys().next().value;
    if (!oldestKey) break;
    memoryMediaCache.delete(oldestKey);
  }
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
          db.createObjectStore(MEDIA_STORE_NAME, { keyPath: 'url' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheUploadedMediaDataUrl(
  rawUrl: string,
  dataUrl: string
): Promise<void> {
  const cleanUrl = normalizeUploadKey(rawUrl);
  if (!cleanUrl || !dataUrl || !dataUrl.startsWith('data:')) return;

  setMemoryEntry(cleanUrl, dataUrl);
  for (const listener of mediaUpdateListeners) {
    try {
      listener(cleanUrl, dataUrl);
    } catch {
      // Ignore subscriber error
    }
  }

  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE_NAME);
      const record: StoredMediaBlobRecord = {
        url: cleanUrl,
        dataUrl,
        savedAt: Date.now(),
      };
      store.put(record);

      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const items = (getAllReq.result as StoredMediaBlobRecord[]) || [];
        if (items.length > MAX_DB_ENTRIES) {
          items.sort((a, b) => a.savedAt - b.savedAt);
          const toDelete = items.slice(0, items.length - MAX_DB_ENTRIES);
          for (const old of toDelete) {
            store.delete(old.url);
          }
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export function getCachedMediaDataUrlSync(rawUrl: string | undefined | null): string | null {
  const cleanUrl = normalizeUploadKey(rawUrl);
  if (!cleanUrl) return null;
  return memoryMediaCache.get(cleanUrl) || null;
}

export async function loadCachedMediaDataUrl(
  rawUrl: string | undefined | null
): Promise<string | null> {
  const cleanUrl = normalizeUploadKey(rawUrl);
  if (!cleanUrl) return null;
  const fromMem = memoryMediaCache.get(cleanUrl);
  if (fromMem) return fromMem;

  const db = await openMediaDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
      const store = tx.objectStore(MEDIA_STORE_NAME);
      const req = store.get(cleanUrl);
      req.onsuccess = () => {
        const rec = req.result as StoredMediaBlobRecord | undefined;
        db.close();
        if (rec?.dataUrl && rec.dataUrl.startsWith('data:')) {
          setMemoryEntry(cleanUrl, rec.dataUrl);
          resolve(rec.dataUrl);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Resilient media URL hook for user avatars, profile banners, and custom tag emojis:
 * - Resolves locally cached `data:` blobs from IndexedDB/memory immediately for `/uploads/...` URLs
 *   so avatars never flicker or 404 when a backend container recycles while the user is logged in.
 * - Automatically triggers container vault hydration (`mastodon:request-vault-sync`) if any `/uploads/...`
 *   image returns a transient 404, and retries cleanly as soon as `mastodon:vault-hydrated` completes.
 */
export function useResilientMediaUrl(rawUrl: string | undefined | null): {
  src: string;
  failed: boolean;
  onError: () => void;
} {
  const trimmed = (rawUrl || '').trim();
  const cleanUploadKey = normalizeUploadKey(trimmed);

  const [cachedDataUrl, setCachedDataUrl] = useState<string | null>(() =>
    cleanUploadKey ? getCachedMediaDataUrlSync(cleanUploadKey) : null
  );
  const [failed, setFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    setFailed(false);
    setRetryToken(0);

    if (!cleanUploadKey) {
      setCachedDataUrl(null);
      return;
    }

    const syncHit = getCachedMediaDataUrlSync(cleanUploadKey);
    if (syncHit) {
      setCachedDataUrl(syncHit);
      return;
    }

    let cancelled = false;
    setCachedDataUrl(null);
    void loadCachedMediaDataUrl(cleanUploadKey).then((loaded) => {
      if (!cancelled && loaded) {
        setCachedDataUrl(loaded);
        setFailed(false);
      }
    });

    const onMediaCached = (url: string, dataUrl: string) => {
      if (!cancelled && url === cleanUploadKey) {
        setCachedDataUrl(dataUrl);
        setFailed(false);
      }
    };
    mediaUpdateListeners.add(onMediaCached);

    return () => {
      cancelled = true;
      mediaUpdateListeners.delete(onMediaCached);
    };
  }, [trimmed, cleanUploadKey]);

  useEffect(() => {
    if (!cleanUploadKey || typeof window === 'undefined') return;
    const onVaultHydrated = () => {
      setFailed(false);
      setRetryToken((n) => n + 1);
    };
    window.addEventListener('mastodon:vault-hydrated', onVaultHydrated);
    return () => {
      window.removeEventListener('mastodon:vault-hydrated', onVaultHydrated);
    };
  }, [cleanUploadKey]);

  const onError = useCallback(() => {
    if (cachedDataUrl) {
      // Cached data URL failed; fall back to raw network URL once
      setCachedDataUrl(null);
      return;
    }
    setFailed(true);
    if (cleanUploadKey && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mastodon:request-vault-sync'));
    }
  }, [cachedDataUrl, cleanUploadKey]);

  if (!trimmed) {
    return { src: '', failed: false, onError };
  }

  if (cachedDataUrl) {
    return { src: cachedDataUrl, failed: false, onError };
  }

  const resolvedSrc =
    cleanUploadKey && retryToken > 0
      ? `${trimmed}${trimmed.includes('?') ? '&' : '?'}v=${retryToken}`
      : trimmed;

  return { src: resolvedSrc, failed, onError };
}
