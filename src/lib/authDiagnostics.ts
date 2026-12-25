/**
 * Development-only Authentication Lifecycle Diagnostics (Phase 2)
 *
 * SECURITY RULE:
 * Never log or store passwords, access tokens, ID tokens, refresh tokens,
 * recovery tokens, cookies, HMAC secrets, or raw credentials.
 */

export type AuthLoginMethod = 'google' | 'password' | 'signup' | 'demo' | 'rehydrate';

export type AuthDiagnosticEventType =
  | 'LOGIN_SUCCESS'
  | 'AUTH_STATE_CHANGED'
  | 'PERSISTENCE_CONFIGURED'
  | 'PERSISTENCE_FALLBACK'
  | 'ID_TOKEN_REFRESH_SUCCESS'
  | 'ID_TOKEN_REFRESH_FAILURE'
  | 'SIGN_OUT_CALLED'
  | 'SESSION_CLEARED'
  | 'HTTP_AUTH_RESPONSE'
  | 'SESSION_RECOVERY_ATTEMPT'
  | 'SESSION_RECOVERY_RESULT'
  | 'BACKEND_VAULT_SYNC'
  | 'STORAGE_WARNING'
  | 'FIRESTORE_ERROR';

export interface AuthDiagnosticEntry {
  seq: number;
  timestamp: string;
  event: AuthDiagnosticEventType;
  method?: AuthLoginMethod | null;
  uid?: string | null;
  firebaseUid?: string | null;
  caller?: string;
  reason?: string;
  explicitUserAction?: boolean;
  httpStatus?: number;
  path?: string;
  code?: string;
  actionTaken?: string;
  transient?: boolean;
  detail?: string;
}

const MAX_DIAGNOSTIC_ENTRIES = 300;
let seqCounter = 0;
const diagnosticsBuffer: AuthDiagnosticEntry[] = [];

function isDevEnvironment(): boolean {
  try {
    const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean; MODE?: string } }).env;
    if (metaEnv && (metaEnv.DEV === true || metaEnv.MODE === 'development' || metaEnv.MODE === 'test')) {
      return true;
    }
  } catch {
    // Ignore in Node test runtime
  }
  try {
    if (typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production') {
      return true;
    }
  } catch {
    // Ignore in browser runtime
  }
  return false;
}

const SENSITIVE_PATTERNS: RegExp[] = [
  /masto_st_v[0-9]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /(password|secret|refreshToken|idToken|recoveryToken|accessToken)\s*[:=]\s*["']?[^\s"',}]+/gi,
];

export function redactSensitiveDiagnosticText(raw?: string): string | undefined {
  if (!raw) return undefined;
  let safe = String(raw);
  for (const rx of SENSITIVE_PATTERNS) {
    safe = safe.replace(rx, '[REDACTED]');
  }
  return safe.slice(0, 260);
}

export function logAuthDiagnostic(
  event: AuthDiagnosticEventType,
  fields?: Omit<AuthDiagnosticEntry, 'seq' | 'timestamp' | 'event'>
): void {
  if (!isDevEnvironment()) {
    return;
  }

  const entry: AuthDiagnosticEntry = {
    seq: ++seqCounter,
    timestamp: new Date().toISOString(),
    event,
    method: fields?.method ?? undefined,
    uid: fields?.uid ?? undefined,
    firebaseUid: fields?.firebaseUid ?? undefined,
    caller: redactSensitiveDiagnosticText(fields?.caller),
    reason: redactSensitiveDiagnosticText(fields?.reason),
    explicitUserAction: fields?.explicitUserAction,
    httpStatus: fields?.httpStatus,
    path: redactSensitiveDiagnosticText(fields?.path),
    code: redactSensitiveDiagnosticText(fields?.code),
    actionTaken: redactSensitiveDiagnosticText(fields?.actionTaken),
    transient: fields?.transient,
    detail: redactSensitiveDiagnosticText(fields?.detail),
  };

  diagnosticsBuffer.push(entry);
  if (diagnosticsBuffer.length > MAX_DIAGNOSTIC_ENTRIES) {
    diagnosticsBuffer.shift();
  }

  if (typeof window !== 'undefined') {
    const win = window as unknown as {
      __MASTODON_AUTH_DIAGNOSTICS__?: {
        getEntries: () => AuthDiagnosticEntry[];
        clear: () => void;
      };
    };
    if (!win.__MASTODON_AUTH_DIAGNOSTICS__) {
      win.__MASTODON_AUTH_DIAGNOSTICS__ = {
        getEntries: () => [...diagnosticsBuffer],
        clear: () => {
          diagnosticsBuffer.length = 0;
        },
      };
    }
    console.debug(`[HapperAuthDiag #${entry.seq}] ${entry.event}`, {
      uid: entry.uid ?? null,
      firebaseUid: entry.firebaseUid ?? null,
      method: entry.method ?? null,
      caller: entry.caller,
      reason: entry.reason,
      httpStatus: entry.httpStatus,
      code: entry.code,
      actionTaken: entry.actionTaken,
      transient: entry.transient,
      detail: entry.detail,
    });
  }
}

export function getAuthDiagnosticsEntries(): AuthDiagnosticEntry[] {
  return [...diagnosticsBuffer];
}

export function clearAuthDiagnosticsEntries(): void {
  diagnosticsBuffer.length = 0;
}
