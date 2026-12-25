import { logAuthDiagnostic } from './authDiagnostics';

const VAULT_DB_NAME = 'mastodon_permanent_vault_v1';
const VAULT_DB_VERSION = 1;
const RECOVERY_STORE = 'recovery_bundles';
const WORKSPACE_STORE = 'workspace_cache';

const ACTIVE_UID_KEY = 'mastodon_active_uid';
const LEAN_RECOVERY_MAP_KEY = 'mastodon_lean_recovery_map_v1';
const LEGACY_RECOVERY_KEY = 'mastodon_recovery_snapshot';

export interface StoredRecoveryBundle {
  uid: string;
  email: string;
  username: string;
  leanRecoveryToken?: string;
  fullRecoveryToken?: string;
  updatedAt: string;
}

export interface DecodedRecoveryMeta {
  uid: string;
  email: string;
  username: string;
  issuedAt: string;
  hasMediaBlobs: boolean;
  profileRevision: number;
  profileUpdatedAt: string;
  needsVaultHydration: boolean;
}

export interface FreshnessComparable {
  profileRevision?: number;
  profileUpdatedAt?: string;
  issuedAt?: string;
}

/**
 * Returns > 0 if `a` is strictly newer than `b`, < 0 if `a` is older than `b`, or 0 if equal.
 */
export function compareRecoveryFreshness(
  a?: FreshnessComparable | null,
  b?: FreshnessComparable | null
): number {
  if (!a && !b) return 0;
  if (a && !b) return 1;
  if (!a && b) return -1;

  const revA = typeof a!.profileRevision === 'number' && Number.isFinite(a!.profileRevision) ? a!.profileRevision : 0;
  const revB = typeof b!.profileRevision === 'number' && Number.isFinite(b!.profileRevision) ? b!.profileRevision : 0;
  if (revA !== revB) {
    return revA - revB;
  }

  const puA = a!.profileUpdatedAt ? Date.parse(a!.profileUpdatedAt) : 0;
  const puB = b!.profileUpdatedAt ? Date.parse(b!.profileUpdatedAt) : 0;
  if (Number.isFinite(puA) && Number.isFinite(puB) && puA !== puB && (puA > 0 || puB > 0)) {
    return puA - puB;
  }

  const iaA = a!.issuedAt ? Date.parse(a!.issuedAt) : 0;
  const iaB = b!.issuedAt ? Date.parse(b!.issuedAt) : 0;
  if (Number.isFinite(iaA) && Number.isFinite(iaB) && iaA !== iaB) {
    return iaA - iaB;
  }
  return 0;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function inspectRecoveryToken(rawToken?: string | null): DecodedRecoveryMeta | null {
  if (!rawToken || typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const [encoded] = rawToken.split('.');
  if (!encoded) return null;
  const payload = decodeBase64UrlJson(encoded);
  if (!payload || typeof payload.uid !== 'string') return null;
  const userObj =
    payload.user && typeof payload.user === 'object'
      ? (payload.user as Record<string, unknown>)
      : {};
  const secObj =
    payload.secret && typeof payload.secret === 'object'
      ? (payload.secret as Record<string, unknown>)
      : {};
  const email = String(userObj.email || secObj.email || '').trim().toLowerCase();
  const username = String(userObj.username || '').trim().toLowerCase();
  const issuedAt = typeof payload.issuedAt === 'string' ? payload.issuedAt : new Date().toISOString();
  const hasInlineDataMedia =
    (typeof userObj.avatarUrl === 'string' && userObj.avatarUrl.startsWith('data:')) ||
    (typeof userObj.bannerUrl === 'string' && userObj.bannerUrl.startsWith('data:'));
  const hasMediaBlobs =
    Boolean(payload.mediaBlobs && typeof payload.mediaBlobs === 'object') || hasInlineDataMedia;
  const profileRevision =
    typeof userObj.profileRevision === 'number' && Number.isFinite(userObj.profileRevision)
      ? userObj.profileRevision
      : 0;
  const profileUpdatedAt = typeof userObj.profileUpdatedAt === 'string' ? userObj.profileUpdatedAt : '';
  const needsVaultHydration = Boolean(userObj.needsVaultHydration || payload.needsVaultHydration);
  return {
    uid: payload.uid,
    email,
    username,
    issuedAt,
    hasMediaBlobs,
    profileRevision,
    profileUpdatedAt,
    needsVaultHydration,
  };
}

const memoryRecoveryCache = new Map<string, StoredRecoveryBundle>();
let memoryActiveVaultUid: string | null = null;

function openVaultDb(timeoutMs: number = 1500): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        if (db) {
          try {
            db.close();
          } catch {
            // Ignore close error
          }
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };

    const timer = setTimeout(() => {
      logAuthDiagnostic('STORAGE_WARNING', {
        detail: `IndexedDB openVaultDb timed out after ${timeoutMs}ms; falling back to memory/localStorage`,
        transient: true,
      });
      finish(null);
    }, timeoutMs);

    try {
      const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RECOVERY_STORE)) {
          db.createObjectStore(RECOVERY_STORE, { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains(WORKSPACE_STORE)) {
          db.createObjectStore(WORKSPACE_STORE, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function readLeanMapFromLocalStorage(): Record<string, StoredRecoveryBundle> {
  const result: Record<string, StoredRecoveryBundle> = {};
  for (const [uid, cached] of memoryRecoveryCache.entries()) {
    result[uid] = { ...cached };
  }
  try {
    const raw = localStorage.getItem(LEAN_RECOVERY_MAP_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [uid, entry] of Object.entries(parsed as Record<string, StoredRecoveryBundle>)) {
        if (uid && entry) {
          result[uid] = { ...entry, ...(result[uid] || {}) };
        }
      }
    }
    return result;
  } catch {
    return result;
  }
}

function writeLeanMapToLocalStorage(map: Record<string, StoredRecoveryBundle>): void {
  const sanitized: Record<string, StoredRecoveryBundle> = {};
  for (const [uid, entry] of Object.entries(map)) {
    if (!entry || !uid) continue;
    // Cap per-account lean localStorage entry to 250KB so localStorage NEVER approaches the 5MB browser quota
    const safeLean =
      entry.leanRecoveryToken && entry.leanRecoveryToken.length <= 250_000
        ? entry.leanRecoveryToken
        : undefined;
    sanitized[uid] = {
      uid,
      email: entry.email || '',
      username: entry.username || '',
      leanRecoveryToken: safeLean,
      updatedAt: entry.updatedAt || new Date().toISOString(),
    };
  }
  try {
    // Reclaim legacy duplicate key so localStorage always has headroom for session tokens
    localStorage.removeItem(LEGACY_RECOVERY_KEY);
    localStorage.setItem(LEAN_RECOVERY_MAP_KEY, JSON.stringify(sanitized));
  } catch (err: unknown) {
    logAuthDiagnostic('STORAGE_WARNING', {
      detail: `localStorage lean map write quota/restriction (${err instanceof Error ? err.name : 'storage'}); using memory + IndexedDB`,
      transient: true,
    });
    try {
      localStorage.removeItem(LEGACY_RECOVERY_KEY);
      localStorage.removeItem(LEAN_RECOVERY_MAP_KEY);
    } catch {
      // IndexedDB and memoryRecoveryCache remain authoritative
    }
  }
}

export function getActiveVaultUid(): string | null {
  if (memoryActiveVaultUid) return memoryActiveVaultUid;
  try {
    const fromStorage = localStorage.getItem(ACTIVE_UID_KEY) || sessionStorage.getItem(ACTIVE_UID_KEY) || null;
    if (fromStorage) memoryActiveVaultUid = fromStorage;
    return fromStorage;
  } catch {
    return memoryActiveVaultUid;
  }
}

export function setActiveVaultUid(uid: string | null): void {
  memoryActiveVaultUid = uid;
  try {
    if (uid) {
      localStorage.setItem(ACTIVE_UID_KEY, uid);
    } else {
      localStorage.removeItem(ACTIVE_UID_KEY);
      sessionStorage.removeItem(ACTIVE_UID_KEY);
    }
  } catch {
    try {
      if (uid) sessionStorage.setItem(ACTIVE_UID_KEY, uid);
    } catch {
      // memoryActiveVaultUid preserves active UID in memory
    }
  }
}

function pickFreshestToken(
  candidateToken?: string | null,
  existingToken?: string | null
): string | undefined {
  if (!candidateToken && !existingToken) return undefined;
  const candMeta = inspectRecoveryToken(candidateToken);
  if (!candMeta || candMeta.needsVaultHydration) {
    return existingToken || undefined;
  }
  const exMeta = inspectRecoveryToken(existingToken);
  if (!exMeta || exMeta.needsVaultHydration) {
    return candidateToken || undefined;
  }
  // Never overwrite a newer profile revision/timestamp with a stale recovery token
  if (
    (exMeta.profileRevision > 0 || candMeta.profileRevision > 0 || exMeta.profileUpdatedAt || candMeta.profileUpdatedAt) &&
    compareRecoveryFreshness(candMeta, exMeta) < 0
  ) {
    return existingToken || undefined;
  }
  return candidateToken || undefined;
}

export async function saveRecoveryBundleToVault(params: {
  fullRecoveryToken?: string | null;
  leanRecoveryToken?: string | null;
  markActive?: boolean;
}): Promise<void> {
  const candidateToken = params.fullRecoveryToken || params.leanRecoveryToken;
  const meta = inspectRecoveryToken(candidateToken);
  if (!meta || meta.needsVaultHydration) return;

  const leanCandidate =
    params.leanRecoveryToken ||
    (!meta.hasMediaBlobs && params.fullRecoveryToken ? params.fullRecoveryToken : undefined);
  const explicitFullCandidate = params.fullRecoveryToken || undefined;

  if (params.markActive !== false) {
    setActiveVaultUid(meta.uid);
  }

  // 0. Always update in-memory cache first so recovery works even if browser storage is full/restricted
  const existingMem = memoryRecoveryCache.get(meta.uid);
  const nextMemLean = pickFreshestToken(
    leanCandidate || (explicitFullCandidate && explicitFullCandidate.length <= 250_000 ? explicitFullCandidate : undefined),
    existingMem?.leanRecoveryToken
  );
  const nextMemFull = explicitFullCandidate
    ? pickFreshestToken(explicitFullCandidate, existingMem?.fullRecoveryToken)
    : existingMem?.fullRecoveryToken || nextMemLean;

  memoryRecoveryCache.set(meta.uid, {
    uid: meta.uid,
    email: meta.email || existingMem?.email || '',
    username: meta.username || existingMem?.username || '',
    leanRecoveryToken: nextMemLean,
    fullRecoveryToken: nextMemFull,
    updatedAt:
      existingMem?.updatedAt && existingMem.updatedAt > meta.issuedAt
        ? existingMem.updatedAt
        : meta.issuedAt,
  });

  // 1. Update quota-safe lean map in localStorage synchronously (single copy, never duplicated)
  const leanMap = readLeanMapFromLocalStorage();
  const prevLean = leanMap[meta.uid];
  const nextLocalLean = pickFreshestToken(nextMemLean, prevLean?.leanRecoveryToken);
  leanMap[meta.uid] = {
    uid: meta.uid,
    email: meta.email || prevLean?.email || '',
    username: meta.username || prevLean?.username || '',
    leanRecoveryToken: nextLocalLean,
    updatedAt:
      prevLean?.updatedAt && prevLean.updatedAt > meta.issuedAt ? prevLean.updatedAt : meta.issuedAt,
  };
  writeLeanMapToLocalStorage(leanMap);

  // 2. Persist full recovery bundle (including media blobs) in IndexedDB without 5MB cap
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(RECOVERY_STORE, 'readwrite');
      const store = tx.objectStore(RECOVERY_STORE);
      const getReq = store.get(meta.uid);
      getReq.onsuccess = () => {
        const existing = (getReq.result as StoredRecoveryBundle | undefined) || undefined;
        const resolvedIdbLean = pickFreshestToken(nextLocalLean, existing?.leanRecoveryToken);
        const resolvedIdbFull = explicitFullCandidate
          ? pickFreshestToken(explicitFullCandidate, existing?.fullRecoveryToken)
          : existing?.fullRecoveryToken || resolvedIdbLean;
        const record: StoredRecoveryBundle = {
          uid: meta.uid,
          email: meta.email || existing?.email || '',
          username: meta.username || existing?.username || '',
          leanRecoveryToken: resolvedIdbLean,
          fullRecoveryToken: resolvedIdbFull,
          updatedAt:
            existing?.updatedAt && existing.updatedAt > meta.issuedAt
              ? existing.updatedAt
              : meta.issuedAt,
        };
        store.put(record);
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

export async function getAllVaultRecoveryBundles(): Promise<StoredRecoveryBundle[]> {
  const byUid = new Map<string, StoredRecoveryBundle>();

  // Seed with in-memory cache first (preserves full media recovery tokens even in restricted iframes / private browsing / non-IDB runtimes)
  for (const [uid, memItem] of memoryRecoveryCache.entries()) {
    if (uid && memItem) {
      byUid.set(uid, { ...memItem });
    }
  }

  // Merge localStorage lean entries
  const leanMap = readLeanMapFromLocalStorage();
  for (const [uid, item] of Object.entries(leanMap)) {
    if (uid && item) {
      const prev = byUid.get(uid);
      if (!prev) {
        byUid.set(uid, item);
      } else {
        byUid.set(uid, {
          uid,
          email: item.email || prev.email || '',
          username: item.username || prev.username || '',
          leanRecoveryToken: pickFreshestToken(item.leanRecoveryToken, prev.leanRecoveryToken),
          fullRecoveryToken: prev.fullRecoveryToken || pickFreshestToken(item.leanRecoveryToken, prev.leanRecoveryToken),
          updatedAt: prev.updatedAt && prev.updatedAt > item.updatedAt ? prev.updatedAt : item.updatedAt,
        });
      }
    }
  }

  // Also check legacy single snapshot key if present
  try {
    const legacy = localStorage.getItem(LEGACY_RECOVERY_KEY);
    const meta = inspectRecoveryToken(legacy);
    if (legacy && meta && !byUid.has(meta.uid)) {
      byUid.set(meta.uid, {
        uid: meta.uid,
        email: meta.email,
        username: meta.username,
        leanRecoveryToken: legacy.length < 400_000 ? legacy : undefined,
        fullRecoveryToken: legacy,
        updatedAt: meta.issuedAt,
      });
    }
  } catch {
    // Ignore
  }

  // Merge richer IndexedDB full recovery bundles
  const db = await openVaultDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(RECOVERY_STORE, 'readonly');
        const store = tx.objectStore(RECOVERY_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? (req.result as StoredRecoveryBundle[]) : [];
          for (const row of rows) {
            if (!row?.uid) continue;
            const prev = byUid.get(row.uid);
            byUid.set(row.uid, {
              uid: row.uid,
              email: row.email || prev?.email || '',
              username: row.username || prev?.username || '',
              leanRecoveryToken: pickFreshestToken(row.leanRecoveryToken, prev?.leanRecoveryToken),
              fullRecoveryToken:
                pickFreshestToken(row.fullRecoveryToken, prev?.fullRecoveryToken) ||
                pickFreshestToken(row.leanRecoveryToken, prev?.leanRecoveryToken),
              updatedAt:
                prev?.updatedAt && prev.updatedAt > row.updatedAt ? prev.updatedAt : row.updatedAt,
            });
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

  return Array.from(byUid.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function selectFreshestPairFromBundle(bundle?: StoredRecoveryBundle | null): {
  primaryToken: string | null;
  mediaFallbackToken?: string | null;
} {
  if (!bundle) return { primaryToken: null };
  const fullToken = bundle.fullRecoveryToken || null;
  const leanToken = bundle.leanRecoveryToken || null;
  if (fullToken && !leanToken) return { primaryToken: fullToken };
  if (!fullToken && leanToken) return { primaryToken: leanToken };
  if (!fullToken && !leanToken) return { primaryToken: null };

  const fullMeta = inspectRecoveryToken(fullToken);
  const leanMeta = inspectRecoveryToken(leanToken);
  if (leanMeta && fullMeta && compareRecoveryFreshness(leanMeta, fullMeta) > 0) {
    // Lean recovery token has a strictly newer avatar/profile customization than IndexedDB's full bundle!
    // Return leanToken as primary so newer customizations win, and fullToken as mediaFallbackToken so uploaded blobs also rehydrate!
    return {
      primaryToken: leanToken,
      mediaFallbackToken: fullToken !== leanToken ? fullToken : undefined,
    };
  }
  return { primaryToken: fullToken };
}

export async function lookupBestRecoveryBundle(opts?: {
  uid?: string | null;
  identifier?: string | null;
}): Promise<{ primaryToken: string | null; mediaFallbackToken?: string | null }> {
  const bundles = await getAllVaultRecoveryBundles();
  if (bundles.length === 0) return { primaryToken: null };

  const targetUid = opts?.uid?.trim();
  if (targetUid) {
    const exactUid = bundles.find((b) => b.uid === targetUid);
    if (exactUid) {
      return selectFreshestPairFromBundle(exactUid);
    }
  }

  const rawId = opts?.identifier?.trim().toLowerCase();
  if (rawId) {
    const cleanHandle = rawId.replace(/^@+/, '');
    const matched = bundles.find(
      (b) =>
        (b.email && b.email.toLowerCase() === rawId) ||
        (b.username && (b.username.toLowerCase() === rawId || b.username.toLowerCase() === cleanHandle))
    );
    if (matched) {
      return selectFreshestPairFromBundle(matched);
    }
  }

  const activeUid = getActiveVaultUid();
  if (activeUid) {
    const activeMatch = bundles.find((b) => b.uid === activeUid);
    if (activeMatch) {
      return selectFreshestPairFromBundle(activeMatch);
    }
  }

  if (!rawId) {
    return selectFreshestPairFromBundle(bundles[0]);
  }

  return { primaryToken: null };
}

export async function lookupBestRecoveryToken(opts?: {
  uid?: string | null;
  identifier?: string | null;
}): Promise<string | null> {
  const pair = await lookupBestRecoveryBundle(opts);
  return pair.primaryToken;
}

export async function removeVaultAccountBundle(uid: string): Promise<void> {
  if (!uid) return;
  memoryRecoveryCache.delete(uid);
  const leanMap = readLeanMapFromLocalStorage();
  delete leanMap[uid];
  writeLeanMapToLocalStorage(leanMap);
  if (getActiveVaultUid() === uid) {
    setActiveVaultUid(null);
  }
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([RECOVERY_STORE, WORKSPACE_STORE], 'readwrite');
      tx.objectStore(RECOVERY_STORE).delete(uid);
      tx.objectStore(WORKSPACE_STORE).delete(uid);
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

export async function saveCachedWorkspaceSnapshot<T extends { currentUser: { uid: string } }>(
  snapshot: T
): Promise<void> {
  const uid = snapshot?.currentUser?.uid;
  if (!uid) return;
  setActiveVaultUid(uid);
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(WORKSPACE_STORE, 'readwrite');
      tx.objectStore(WORKSPACE_STORE).put({
        uid,
        snapshot,
        cachedAt: new Date().toISOString(),
      });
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

export async function loadCachedWorkspaceSnapshot<T>(uid?: string | null): Promise<T | null> {
  const targetUid = uid || getActiveVaultUid();
  if (!targetUid) return null;
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(WORKSPACE_STORE, 'readonly');
      const req = tx.objectStore(WORKSPACE_STORE).get(targetUid);
      let found: T | null = null;
      req.onsuccess = () => {
        const res = req.result as { uid: string; snapshot: T } | undefined;
        found = res?.snapshot || null;
      };
      tx.oncomplete = () => {
        db.close();
        resolve(found);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}
