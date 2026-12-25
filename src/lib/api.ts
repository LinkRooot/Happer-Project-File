import {
  getActiveVaultUid,
  lookupBestRecoveryBundle,
  lookupBestRecoveryToken,
  saveRecoveryBundleToVault,
  setActiveVaultUid,
} from './accountVault';
import { logAuthDiagnostic, type AuthLoginMethod } from './authDiagnostics';
import {
  fetchCloudAccountSnapshot,
  forceRefreshFirebaseToken,
} from './firebase';
import { cacheUploadedMediaDataUrl } from './mediaVault';

const TOKEN_STORAGE_KEY = 'mastodon_session_token';
const AUTH_METHOD_KEY = 'mastodon_auth_method';
const EXPLICIT_LOGOUT_KEY = 'mastodon_explicit_logged_out';
const HAS_ACCOUNT_KEY = 'mastodon_has_account';
const RECOVERY_STORAGE_KEY = 'mastodon_recovery_snapshot';

// Authoritative in-memory session state so browser storage quota or iframe restrictions NEVER drop an active token
let memorySessionToken: string | null = null;
let memoryExplicitLogout: boolean | null = null;
let memoryActiveAuthMethod: AuthLoginMethod | null = null;

export class ApiError extends Error {
  status: number;
  fieldErrors?: Record<string, string>;
  code?: string;
  countryCode?: string;
  countryName?: string;
  allowedCountries?: string[];

  constructor(
    message: string,
    status: number,
    fieldErrors?: Record<string, string>,
    extra?: { code?: string; countryCode?: string; countryName?: string; allowedCountries?: string[] }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.code = extra?.code;
    this.countryCode = extra?.countryCode;
    this.countryName = extra?.countryName;
    this.allowedCountries = extra?.allowedCountries;
  }
}

export function getActiveAuthMethod(): AuthLoginMethod | null {
  if (memoryActiveAuthMethod) return memoryActiveAuthMethod;
  try {
    const raw = (localStorage.getItem(AUTH_METHOD_KEY) || sessionStorage.getItem(AUTH_METHOD_KEY)) as AuthLoginMethod | null;
    if (raw) memoryActiveAuthMethod = raw;
    return raw || null;
  } catch {
    return memoryActiveAuthMethod;
  }
}

export function setActiveAuthMethod(method: AuthLoginMethod | null): void {
  memoryActiveAuthMethod = method;
  try {
    if (method) {
      localStorage.setItem(AUTH_METHOD_KEY, method);
      sessionStorage.setItem(AUTH_METHOD_KEY, method);
    } else {
      localStorage.removeItem(AUTH_METHOD_KEY);
      sessionStorage.removeItem(AUTH_METHOD_KEY);
    }
  } catch {
    try {
      if (method) sessionStorage.setItem(AUTH_METHOD_KEY, method);
    } catch {
      // memoryActiveAuthMethod remains authoritative
    }
  }
}

export function getStoredToken(): string | null {
  if (memorySessionToken) return memorySessionToken;
  try {
    const stored = localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) {
      memorySessionToken = stored;
    }
    return stored;
  } catch {
    return memorySessionToken;
  }
}

export function getStoredRecoveryToken(): string | null {
  try {
    return localStorage.getItem(RECOVERY_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function getBestRecoveryToken(opts?: {
  uid?: string | null;
  identifier?: string | null;
}): Promise<string | null> {
  const fromVault = await lookupBestRecoveryToken(opts);
  if (fromVault) return fromVault;
  return getStoredRecoveryToken();
}

export async function getBestRecoveryBundle(opts?: {
  uid?: string | null;
  identifier?: string | null;
}): Promise<{ primaryToken: string | null; mediaFallbackToken?: string | null }> {
  const fromVault = await lookupBestRecoveryBundle(opts);
  if (fromVault.primaryToken) return fromVault;
  return { primaryToken: getStoredRecoveryToken() };
}

export function setStoredRecoveryToken(
  token: string | null | undefined,
  leanToken?: string | null
): void {
  if (!token && !leanToken) {
    try {
      localStorage.removeItem(RECOVERY_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
    return;
  }
  void saveRecoveryBundleToVault({
    fullRecoveryToken: token || null,
    leanRecoveryToken: leanToken || (token && token.length <= 250_000 ? token : undefined),
    markActive: true,
  });
}

export function wasExplicitlyLoggedOut(): boolean {
  if (memoryExplicitLogout !== null) return memoryExplicitLogout;
  try {
    const val = sessionStorage.getItem(EXPLICIT_LOGOUT_KEY) === '1' || localStorage.getItem(EXPLICIT_LOGOUT_KEY) === '1';
    memoryExplicitLogout = val;
    return val;
  } catch {
    return false;
  }
}

export function hasRegisteredAccountHint(): boolean {
  try {
    return localStorage.getItem(HAS_ACCOUNT_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Non-destructive multi-tier session token persistence:
 * 1. Never calls `removeItem(TOKEN_STORAGE_KEY)` before writing a non-null token!
 * 2. Always stores `memorySessionToken` first so even a 5MB QuotaExceededError or sandboxed iframe
 *    never drops an authenticated user's live session token.
 * 3. Evicts legacy snapshot keys on QuotaExceededError and falls back to sessionStorage cleanly.
 */
export function setStoredToken(
  token: string | null,
  remember: boolean = true,
  explicitLogout: boolean = false,
  meta?: { caller?: string; reason?: string; method?: AuthLoginMethod; uid?: string | null }
): void {
  if (token) {
    memorySessionToken = token;
    memoryExplicitLogout = false;
    if (meta?.method) {
      setActiveAuthMethod(meta.method);
    }

    try {
      sessionStorage.removeItem(EXPLICIT_LOGOUT_KEY);
      localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
    } catch {
      // Ignore storage restriction
    }

    try {
      localStorage.setItem(HAS_ACCOUNT_KEY, '1');
    } catch {
      // Ignore quota on hint flag
    }

    if (remember) {
      try {
        localStorage.setItem(TOKEN_STORAGE_KEY, token);
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      } catch (err: unknown) {
        logAuthDiagnostic('STORAGE_WARNING', {
          uid: meta?.uid ?? getActiveVaultUid(),
          caller: meta?.caller || 'setStoredToken',
          detail: `localStorage.setItem quota/restriction (${err instanceof Error ? err.name : 'storage'}); evicting legacy snapshot & preserving token`,
          transient: true,
        });
        try {
          localStorage.removeItem(RECOVERY_STORAGE_KEY);
          localStorage.setItem(TOKEN_STORAGE_KEY, token);
        } catch {
          try {
            sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
          } catch {
            // memorySessionToken + HttpOnly cookie preserve active session seamlessly
          }
        }
      }
    } else {
      try {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      } catch {
        // memorySessionToken + HttpOnly cookie preserve active session seamlessly
      }
    }
    return;
  }

  // Clearing session token (`token === null`) — record exact caller & reason for Phase 2 diagnostics
  const prevUid = meta?.uid ?? getActiveVaultUid();
  memorySessionToken = null;
  if (explicitLogout) {
    memoryExplicitLogout = true;
    setActiveAuthMethod(null);
  }

  logAuthDiagnostic(explicitLogout ? 'SIGN_OUT_CALLED' : 'SESSION_CLEARED', {
    uid: prevUid,
    caller: meta?.caller || 'setStoredToken(null)',
    reason: meta?.reason || (explicitLogout ? 'user_clicked_logout' : 'session_invalidated'),
    explicitUserAction: explicitLogout,
  });

  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    if (explicitLogout) {
      sessionStorage.setItem(EXPLICIT_LOGOUT_KEY, '1');
      localStorage.setItem(EXPLICIT_LOGOUT_KEY, '1');
      setActiveVaultUid(null);
    }
  } catch {
    // Ignore storage restrictions
  }
}

let vaultRefreshTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleFullRecoveryVaultRefresh(): void {
  if (vaultRefreshTimer) {
    clearTimeout(vaultRefreshTimer);
  }
  vaultRefreshTimer = setTimeout(async () => {
    vaultRefreshTimer = null;
    const token = getStoredToken();
    if (!token) return;
    try {
      const res = await fetch('/api/auth/recovery-bundle', {
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const body = (await res.json()) as {
        recoveryToken?: string;
        leanRecoveryToken?: string;
      };
      if (body.recoveryToken || body.leanRecoveryToken) {
        await saveRecoveryBundleToVault({
          fullRecoveryToken: body.recoveryToken,
          leanRecoveryToken: body.leanRecoveryToken,
          markActive: true,
        });
      }
    } catch {
      // Non-fatal if temporarily offline
    }
  }, 550);
}

let inflightVaultPush: Promise<void> | null = null;

/**
 * When a recycled/sibling Cloud Run container reconstructs the user statelessly from `masto_st_v2`,
 * it sets `X-Mastodon-Needs-Vault-Sync: 1`. This background helper pushes the client's HMAC
 * recovery vault once so owned communities, roles, channels, and custom emojis are hydrated too.
 */
function triggerBackgroundContainerVaultSync(): void {
  if (inflightVaultPush || wasExplicitlyLoggedOut()) return;
  inflightVaultPush = (async () => {
    try {
      const activeUid = getActiveVaultUid();
      const bundle = await getBestRecoveryBundle({ uid: activeUid || undefined });
      if (!bundle.primaryToken) return;
      const token = getStoredToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/auth/session-rehydrate', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          recoveryToken: bundle.primaryToken,
          mediaFallbackToken: bundle.mediaFallbackToken || undefined,
          preserveCurrentSession: true,
        }),
      });
      if (res.ok) {
        const rehydBody = await res.json().catch(() => ({}));
        if (typeof rehydBody?.token === 'string' && rehydBody.token.startsWith('masto_st_v2.')) {
          setStoredToken(rehydBody.token, true, false, {
            caller: 'triggerBackgroundContainerVaultSync',
            uid: rehydBody?.user?.uid || activeUid,
          });
        }
        if (rehydBody?.recoveryToken || rehydBody?.leanRecoveryToken) {
          await saveRecoveryBundleToVault({
            fullRecoveryToken: rehydBody.recoveryToken,
            leanRecoveryToken: rehydBody.leanRecoveryToken,
            markActive: true,
          });
        }
        logAuthDiagnostic('BACKEND_VAULT_SYNC', {
          uid: activeUid,
          detail: 'Hydrated full account, avatar customization & community vault onto recycled backend instance',
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('mastodon:vault-hydrated', {
              detail: { user: rehydBody?.user || null },
            })
          );
        }
      }
    } catch {
      // Non-fatal; user session is already active via stateless masto_st_v2 claims
    } finally {
      inflightVaultPush = null;
    }
  })();
}

export function requestContainerVaultSync(): void {
  triggerBackgroundContainerVaultSync();
}

if (typeof window !== 'undefined') {
  window.addEventListener('mastodon:request-vault-sync', () => {
    triggerBackgroundContainerVaultSync();
  });
}

export type SessionRecoveryOutcome = 'recovered' | 'revoked' | 'transient_error' | 'unrecoverable';

let inflightSessionRecovery: Promise<SessionRecoveryOutcome> | null = null;

const NON_RETRY_AUTH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/signup',
  '/api/auth/firebase-sync',
  '/api/auth/session-rehydrate',
  '/api/auth/logout',
  '/api/auth/account',
  '/api/geo-access',
  '/api/waitlist',
]);

function isNonRetryAuthPath(path: string): boolean {
  const clean = path.split('?')[0];
  return NON_RETRY_AUTH_PATHS.has(clean);
}

/**
 * Single-flight controlled authentication recovery for HTTP 401 / WebSocket 4001.
 * Refreshes Firebase ID token (when active session matches Firebase user) or rehydrates from
 * persistent HMAC vault without ever signing out on temporary network loss or HTTP 403 permission errors.
 */
export function recoverSessionSingleFlight(serverCode?: string): Promise<SessionRecoveryOutcome> {
  if (wasExplicitlyLoggedOut() || serverCode === 'SESSION_REVOKED' || serverCode === 'ACCOUNT_BANNED') {
    logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
      uid: getActiveVaultUid(),
      code: serverCode || 'explicit_logout',
      actionTaken: 'revoked',
      detail: `Skipped recovery (${serverCode || 'explicit_logout'})`,
      transient: false,
    });
    return Promise.resolve('revoked');
  }
  if (inflightSessionRecovery) {
    return inflightSessionRecovery;
  }

  inflightSessionRecovery = (async (): Promise<SessionRecoveryOutcome> => {
    const activeVaultUid = getActiveVaultUid();
    const activeMethod = getActiveAuthMethod();

    logAuthDiagnostic('SESSION_RECOVERY_ATTEMPT', {
      uid: activeVaultUid,
      method: activeMethod,
      code: serverCode || 'TOKEN_REFRESH_REQUIRED',
      detail: `Starting controlled single-flight session recovery`,
    });

    const fbRefresh = await forceRefreshFirebaseToken();
    const fbMatchesActiveSession =
      !activeVaultUid ||
      (fbRefresh.user && fbRefresh.user.uid === activeVaultUid) ||
      activeMethod === 'google';

    if (fbRefresh.permanentlyRevoked && fbMatchesActiveSession) {
      logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
        uid: fbRefresh.user?.uid ?? activeVaultUid,
        firebaseUid: fbRefresh.user?.uid ?? null,
        code: fbRefresh.errorCode || 'revoked',
        actionTaken: 'revoked',
        detail: `Firebase credential permanently disabled/deleted (${fbRefresh.errorCode || 'revoked'})`,
        transient: false,
      });
      return 'revoked';
    }
    if (fbRefresh.transientError && fbMatchesActiveSession) {
      logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
        uid: fbRefresh.user?.uid ?? activeVaultUid,
        firebaseUid: fbRefresh.user?.uid ?? null,
        actionTaken: 'preserved_session',
        detail: 'Temporary network error refreshing Firebase ID token; preserving session',
        transient: true,
      });
      return 'transient_error';
    }

    const recoveryBundle = await getBestRecoveryBundle({
      uid: activeVaultUid || (fbMatchesActiveSession ? fbRefresh.user?.uid : undefined) || undefined,
      identifier: fbMatchesActiveSession ? fbRefresh.user?.email || undefined : undefined,
    });
    const recoveryToken = recoveryBundle.primaryToken;

    if (fbRefresh.user && fbRefresh.idToken && fbMatchesActiveSession) {
      try {
        const cloudSnapshot = await fetchCloudAccountSnapshot(fbRefresh.user).catch(() => null);
        const syncRes = await fetch('/api/auth/firebase-sync', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idToken: fbRefresh.idToken,
            uid: fbRefresh.user.uid,
            firebaseUid: fbRefresh.user.uid,
            email: fbRefresh.user.email || '',
            displayName: fbRefresh.user.displayName || '',
            avatarUrl: fbRefresh.user.photoURL || '',
            photoURL: fbRefresh.user.photoURL || '',
            emailVerified: fbRefresh.user.emailVerified,
            recoveryToken: recoveryToken || undefined,
            mediaFallbackToken: recoveryBundle.mediaFallbackToken || undefined,
            cloudSnapshot: cloudSnapshot || undefined,
          }),
        });
        const syncData = await syncRes.json().catch(() => ({}));
        if (syncRes.ok && typeof syncData?.token === 'string') {
          setStoredToken(syncData.token, true, false, {
            caller: 'recoverSessionSingleFlight:firebase-sync',
            method: 'google',
            uid: syncData?.user?.uid || fbRefresh.user.uid,
          });
          if (syncData.recoveryToken || syncData.leanRecoveryToken) {
            setStoredRecoveryToken(syncData.recoveryToken, syncData.leanRecoveryToken);
          }
          logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
            uid: syncData?.user?.uid || fbRefresh.user.uid,
            firebaseUid: fbRefresh.user.uid,
            method: 'google',
            actionTaken: 'recovered',
            detail: 'Recovered session via refreshed Firebase ID token + cloudSnapshot',
            transient: false,
          });
          return 'recovered';
        }
        if (syncRes.status >= 500 || syncRes.status === 429) {
          return 'transient_error';
        }
        if (syncRes.status === 403 && syncData?.code !== 'REGIONAL_WAITLIST') {
          return 'revoked';
        }
      } catch {
        logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
          uid: fbRefresh.user.uid,
          firebaseUid: fbRefresh.user.uid,
          actionTaken: 'preserved_session',
          detail: 'Network error during /api/auth/firebase-sync; preserving session',
          transient: true,
        });
        return 'transient_error';
      }
    }

    if (recoveryToken) {
      try {
        const rehydRes = await fetch('/api/auth/session-rehydrate', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recoveryToken,
            mediaFallbackToken: recoveryBundle.mediaFallbackToken || undefined,
          }),
        });
        const rehydData = await rehydRes.json().catch(() => ({}));
        if (rehydRes.ok && typeof rehydData?.token === 'string') {
          setStoredToken(rehydData.token, true, false, {
            caller: 'recoverSessionSingleFlight:session-rehydrate',
            method: activeMethod || 'rehydrate',
            uid: rehydData?.user?.uid || activeVaultUid,
          });
          if (rehydData.recoveryToken || rehydData.leanRecoveryToken) {
            setStoredRecoveryToken(rehydData.recoveryToken, rehydData.leanRecoveryToken);
          }
          logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
            uid: rehydData?.user?.uid || activeVaultUid,
            method: activeMethod || 'rehydrate',
            actionTaken: 'recovered',
            detail: 'Recovered session via persistent HMAC recovery bundle',
            transient: false,
          });
          return 'recovered';
        }
        if (rehydRes.status >= 500 || rehydRes.status === 429) {
          return 'transient_error';
        }
        if (rehydRes.status === 403 && rehydData?.code !== 'REGIONAL_WAITLIST') {
          return 'revoked';
        }
      } catch {
        logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
          uid: activeVaultUid,
          actionTaken: 'preserved_session',
          detail: 'Network error during /api/auth/session-rehydrate; preserving session',
          transient: true,
        });
        return 'transient_error';
      }
    }

    // Last resort: check if HttpOnly `mastodon_sid` cookie is still accepted by `/api/auth/me`
    try {
      const cookieProbe = await fetch('/api/auth/me', { credentials: 'include' });
      if (cookieProbe.ok) {
        const meData = await cookieProbe.json().catch(() => ({}));
        if (typeof meData?.sessionToken === 'string') {
          setStoredToken(meData.sessionToken, true, false, {
            caller: 'recoverSessionSingleFlight:cookie-probe',
            uid: meData?.user?.uid || activeVaultUid,
          });
        }
        logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
          uid: meData?.user?.uid || activeVaultUid,
          actionTaken: 'recovered',
          detail: 'Recovered session via HttpOnly fallback cookie',
          transient: false,
        });
        return 'recovered';
      }
      if (cookieProbe.status >= 500 || cookieProbe.status === 429) {
        return 'transient_error';
      }
    } catch {
      return 'transient_error';
    }

    logAuthDiagnostic('SESSION_RECOVERY_RESULT', {
      uid: activeVaultUid,
      actionTaken: 'unrecoverable',
      detail: 'No valid session recovery credentials available',
      transient: false,
    });
    return 'unrecoverable';
  })().finally(() => {
    inflightSessionRecovery = null;
  });

  return inflightSessionRecovery;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const executeFetch = async (): Promise<Response> => {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return fetch(path, {
      credentials: 'include',
      ...options,
      headers,
    });
  };

  let res = await executeFetch();
  let headerLeanToken = res.headers.get('x-mastodon-lean-recovery');
  let headerUpdatedSession = res.headers.get('x-mastodon-updated-session');
  let needsVaultSync = res.headers.get('x-mastodon-needs-vault-sync') === '1';
  let data = await res.json().catch(() => ({}));

  if (res.status === 401 || res.status === 403) {
    logAuthDiagnostic('HTTP_AUTH_RESPONSE', {
      uid: getActiveVaultUid(),
      httpStatus: res.status,
      path: path.split('?')[0],
      code: data?.code,
      actionTaken:
        res.status === 403
          ? 'permission_or_geo_error_session_preserved'
          : isNonRetryAuthPath(path)
          ? 'auth_endpoint_rejected'
          : 'triggering_single_flight_recovery',
    });
  }

  if (res.status === 401 && !isNonRetryAuthPath(path)) {
    const outcome = await recoverSessionSingleFlight(data?.code);
    if (outcome === 'recovered') {
      res = await executeFetch();
      headerLeanToken = res.headers.get('x-mastodon-lean-recovery');
      headerUpdatedSession = res.headers.get('x-mastodon-updated-session');
      needsVaultSync = res.headers.get('x-mastodon-needs-vault-sync') === '1';
      data = await res.json().catch(() => ({}));
    } else if (outcome === 'transient_error') {
      throw new ApiError(
        'Temporary network interruption while refreshing session. Your session remains active.',
        503,
        undefined,
        { code: 'TRANSIENT_AUTH_NETWORK' }
      );
    } else {
      throw new ApiError(
        data?.error || 'Your session is no longer valid. Please sign in again.',
        401,
        data?.fieldErrors,
        {
          code:
            data?.code === 'SESSION_REVOKED' || data?.code === 'ACCOUNT_BANNED'
              ? data.code
              : 'AUTH_SESSION_INVALID',
        }
      );
    }
  }

  if (!res.ok) {
    // Note: HTTP 403 Forbidden (permission denied or regional waitlist) NEVER clears stored tokens
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.fieldErrors, {
      code: data?.code,
      countryCode: data?.countryCode,
      countryName: data?.countryName,
      allowedCountries: Array.isArray(data?.allowedCountries) ? data.allowedCountries : undefined,
    });
  }

  if (headerUpdatedSession && headerUpdatedSession.startsWith('masto_st_v2.') && !wasExplicitlyLoggedOut()) {
    setStoredToken(headerUpdatedSession, true, false, {
      caller: 'apiRequest:updated-session-snap',
      uid: getActiveVaultUid(),
    });
  }

  if (needsVaultSync) {
    triggerBackgroundContainerVaultSync();
  } else {
    const bodyFullToken =
      data && typeof data === 'object' && typeof (data as Record<string, unknown>).recoveryToken === 'string'
        ? ((data as Record<string, unknown>).recoveryToken as string)
        : undefined;
    const bodyLeanToken =
      data && typeof data === 'object' && typeof (data as Record<string, unknown>).leanRecoveryToken === 'string'
        ? ((data as Record<string, unknown>).leanRecoveryToken as string)
        : headerLeanToken || undefined;

    if (bodyFullToken || bodyLeanToken) {
      void saveRecoveryBundleToVault({
        fullRecoveryToken: bodyFullToken,
        leanRecoveryToken: bodyLeanToken,
        markActive: true,
      });
    }

    const method = (options.method || 'GET').toUpperCase();
    if (
      method !== 'GET' &&
      !bodyFullToken &&
      !path.startsWith('/api/auth/logout') &&
      !path.startsWith('/api/auth/account')
    ) {
      scheduleFullRecoveryVaultRefresh();
    }
  }

  return data as T;
}

export function fileToDataUrl(file: Blob, fileName?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${fileName || 'selected file'}.`));
    reader.readAsDataURL(file);
  });
}

export type MediaUploadPurpose =
  | 'profile'
  | 'server'
  | 'emoji'
  | 'sticker'
  | 'tag_emoji'
  | 'role_icon'
  | 'attachment';

export async function uploadMediaDataUrl(
  params: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
    purpose: MediaUploadPurpose;
    communityId?: string;
    scope?: 'global' | 'server';
  },
  onProgress?: (percent: number) => void
): Promise<{ url: string; sizeBytes: number; mimeType: string; animated: boolean }> {
  const payload = JSON.stringify(params);

  if (typeof XMLHttpRequest !== 'undefined' && onProgress) {
    const runXhrAttempt = (): Promise<{
      status: number;
      needsVaultSync: boolean;
      updatedSession: string | null;
      parsed: { url: string; sizeBytes: number; mimeType: string; animated: boolean; error?: string; code?: string };
    }> =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/upload', true);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Content-Type', 'application/json');
        const token = getStoredToken();
        if (token) {
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        }
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress(Math.min(98, Math.round((ev.loaded / ev.total) * 100)));
          }
        };
        xhr.onload = () => {
          const needsVaultSync = xhr.getResponseHeader('x-mastodon-needs-vault-sync') === '1';
          const updatedSession = xhr.getResponseHeader('x-mastodon-updated-session');
          try {
            const parsed = JSON.parse(xhr.responseText || '{}');
            resolve({ status: xhr.status, needsVaultSync, updatedSession, parsed });
          } catch {
            resolve({ status: xhr.status, needsVaultSync, updatedSession, parsed: {} as never });
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading media.'));
        xhr.send(payload);
      });

    let attempt = await runXhrAttempt();
    if (attempt.status === 401) {
      logAuthDiagnostic('HTTP_AUTH_RESPONSE', {
        uid: getActiveVaultUid(),
        httpStatus: 401,
        path: '/api/upload',
        code: attempt.parsed?.code,
        actionTaken: 'triggering_single_flight_recovery',
      });
      const outcome = await recoverSessionSingleFlight(attempt.parsed?.code);
      if (outcome === 'recovered') {
        attempt = await runXhrAttempt();
      }
    }
    if (attempt.status >= 200 && attempt.status < 300) {
      if (attempt.updatedSession && attempt.updatedSession.startsWith('masto_st_v2.') && !wasExplicitlyLoggedOut()) {
        setStoredToken(attempt.updatedSession, true, false, {
          caller: 'uploadMediaDataUrl:updated-session-snap',
          uid: getActiveVaultUid(),
        });
      }
      if (
        attempt.parsed?.url &&
        params.dataUrl &&
        (params.purpose === 'profile' ||
          params.purpose === 'tag_emoji' ||
          params.purpose === 'server' ||
          params.purpose === 'role_icon')
      ) {
        void cacheUploadedMediaDataUrl(attempt.parsed.url, params.dataUrl);
      }
      onProgress(100);
      if (attempt.needsVaultSync) {
        triggerBackgroundContainerVaultSync();
      } else {
        scheduleFullRecoveryVaultRefresh();
      }
      return attempt.parsed;
    }
    throw new Error(attempt.parsed?.error || `Upload failed (${attempt.status})`);
  }

  onProgress?.(35);
  const result = await apiRequest<{ url: string; sizeBytes: number; mimeType: string; animated: boolean }>('/api/upload', {
    method: 'POST',
    body: payload,
  });
  if (
    result?.url &&
    params.dataUrl &&
    (params.purpose === 'profile' ||
      params.purpose === 'tag_emoji' ||
      params.purpose === 'server' ||
      params.purpose === 'role_icon')
  ) {
    void cacheUploadedMediaDataUrl(result.url, params.dataUrl);
  }
  onProgress?.(100);
  return result;
}

export async function uploadMediaFile(
  file: File,
  purpose: MediaUploadPurpose,
  onProgress?: (percent: number) => void,
  opts?: { communityId?: string; scope?: 'global' | 'server' }
): Promise<{ url: string; sizeBytes: number; mimeType: string; animated: boolean }> {
  onProgress?.(10);
  const dataUrl = await fileToDataUrl(file, file.name);
  return uploadMediaDataUrl(
    {
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      dataUrl,
      purpose,
      communityId: opts?.communityId,
      scope: opts?.scope,
    },
    onProgress
  );
}
