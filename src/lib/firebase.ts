import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  deserializeGradientStopsSpec,
  isValidGradientDirection,
  serializeGradientStopsSpec,
} from '../utils/profileGradients';
import { normalizeNameColor } from '../utils/profileStyles';
import type {
  ChannelCategoryItem,
  ChannelItem,
  CommunityRole,
  CommunitySpace,
  CommunityTagItem,
  UserProfileData,
  UserTagEmojiItem,
} from '../types/mastodon';

import {
  clearAuthDiagnosticsEntries,
  getAuthDiagnosticsEntries,
  logAuthDiagnostic,
  type AuthDiagnosticEntry,
} from './authDiagnostics';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export type AuthDiagnosticEvent = AuthDiagnosticEntry;

export function recordAuthDiagnostic(
  event:
    | 'PERSISTENCE_CONFIGURED'
    | 'PERSISTENCE_FALLBACK'
    | 'AUTH_STATE_CHANGED'
    | 'ID_TOKEN_REFRESHED'
    | 'ID_TOKEN_REFRESH_ERROR'
    | 'SESSION_RECOVERY_ATTEMPT'
    | 'SESSION_RECOVERY_RESULT'
    | 'FIRESTORE_ERROR',
  opts?: { uid?: string | null; detail?: string; transient?: boolean }
): void {
  const mappedEvent =
    event === 'ID_TOKEN_REFRESHED'
      ? 'ID_TOKEN_REFRESH_SUCCESS'
      : event === 'ID_TOKEN_REFRESH_ERROR'
      ? 'ID_TOKEN_REFRESH_FAILURE'
      : event;
  logAuthDiagnostic(mappedEvent, {
    uid: opts?.uid ?? auth.currentUser?.uid ?? null,
    firebaseUid: auth.currentUser?.uid ?? null,
    detail: opts?.detail,
    transient: opts?.transient,
  });
}

export function getAuthDiagnosticsLog(): AuthDiagnosticEntry[] {
  return getAuthDiagnosticsEntries();
}

export function clearAuthDiagnosticsLog(): void {
  clearAuthDiagnosticsEntries();
}

// Ensure Firebase Authentication sessions persist across browser restarts & long multi-hour sessions
const persistenceReadyPromise = setPersistence(auth, browserLocalPersistence)
  .then(() => {
    logAuthDiagnostic('PERSISTENCE_CONFIGURED', { detail: 'browserLocalPersistence' });
  })
  .catch((err: unknown) => {
    logAuthDiagnostic('PERSISTENCE_FALLBACK', {
      detail: err instanceof Error ? err.message : String(err),
      transient: true,
    });
  });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  // Log for diagnosis without throwing unhandled exceptions or terminating user auth state
  logAuthDiagnostic('FIRESTORE_ERROR', {
    uid: auth.currentUser?.uid,
    firebaseUid: auth.currentUser?.uid,
    detail: `${operationType} ${path || ''}: ${errInfo.error}`,
    actionTaken: 'preserved_session',
    transient: true,
  });
  console.warn('Firestore sync warning (session preserved):', JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export function subscribeFirebaseAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(
    auth,
    (user) => {
      logAuthDiagnostic('AUTH_STATE_CHANGED', {
        uid: user?.uid ?? null,
        firebaseUid: user?.uid ?? null,
        detail: user ? 'firebase_authenticated' : 'firebase_null_user',
      });
      callback(user);
    },
    (err) => {
      // Never sign out on observer error; log for diagnosis
      logAuthDiagnostic('ID_TOKEN_REFRESH_FAILURE', {
        detail: `onAuthStateChanged observer error: ${err.message}`,
        actionTaken: 'preserved_session',
        transient: true,
      });
      console.warn('Firebase onAuthStateChanged observer error (session preserved):', err);
    }
  );
}

// ONLY genuine account deletion/disablement in Firebase is permanent.
// `auth/user-token-expired` and `auth/invalid-user-token` are recoverable via `getIdToken(true)`!
const PERMANENT_FIREBASE_AUTH_ERROR_CODES = new Set([
  'auth/user-disabled',
  'auth/user-not-found',
]);

function extractFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const match = /\((auth\/[a-z0-9-]+)\)/i.exec(msg);
  return match ? match[1].toLowerCase() : '';
}

/**
 * Monitors automatic Firebase ID token refreshes (~every 55 minutes and on reconnect)
 * via onIdTokenChanged. If a cached 1-hour ID token reports `auth/user-token-expired`,
 * automatically performs `getIdToken(true)` using the refresh token instead of logging out.
 */
export function subscribeFirebaseIdToken(
  callback: (payload: { user: User | null; idToken: string | null; permanentlyRevoked: boolean }) => void
): () => void {
  return onIdTokenChanged(
    auth,
    async (user) => {
      if (!user) {
        callback({ user: null, idToken: null, permanentlyRevoked: false });
        return;
      }
      try {
        const idToken = await user.getIdToken(false);
        logAuthDiagnostic('ID_TOKEN_REFRESH_SUCCESS', {
          uid: user.uid,
          firebaseUid: user.uid,
          detail: 'Firebase ID token verified/refreshed automatically',
        });
        callback({ user, idToken, permanentlyRevoked: false });
      } catch (firstErr: unknown) {
        const firstCode = extractFirebaseErrorCode(firstErr);
        // When the 1-hour JWT expires, force a refresh using the persistent refresh token!
        if (firstCode === 'auth/user-token-expired' || firstCode === 'auth/invalid-user-token') {
          try {
            const refreshedToken = await user.getIdToken(true);
            logAuthDiagnostic('ID_TOKEN_REFRESH_SUCCESS', {
              uid: user.uid,
              firebaseUid: user.uid,
              detail: `Recovered expired ID token (${firstCode}) via getIdToken(true)`,
            });
            callback({ user, idToken: refreshedToken, permanentlyRevoked: false });
            return;
          } catch (retryErr: unknown) {
            const retryCode = extractFirebaseErrorCode(retryErr);
            const permanentlyRevoked = PERMANENT_FIREBASE_AUTH_ERROR_CODES.has(retryCode);
            logAuthDiagnostic('ID_TOKEN_REFRESH_FAILURE', {
              uid: user.uid,
              firebaseUid: user.uid,
              code: retryCode || 'refresh_failed',
              detail: retryErr instanceof Error ? retryErr.message : String(retryErr),
              actionTaken: permanentlyRevoked ? 'marked_revoked' : 'preserved_session',
              transient: !permanentlyRevoked,
            });
            callback({ user, idToken: null, permanentlyRevoked });
            return;
          }
        }

        const permanentlyRevoked = PERMANENT_FIREBASE_AUTH_ERROR_CODES.has(firstCode);
        logAuthDiagnostic('ID_TOKEN_REFRESH_FAILURE', {
          uid: user.uid,
          firebaseUid: user.uid,
          code: firstCode || 'unknown',
          detail: firstErr instanceof Error ? firstErr.message : String(firstErr),
          actionTaken: permanentlyRevoked ? 'marked_revoked' : 'preserved_session',
          transient: !permanentlyRevoked,
        });
        console.warn('Firebase ID token refresh warning:', firstCode || firstErr);
        callback({ user, idToken: null, permanentlyRevoked });
      }
    },
    (err) => {
      logAuthDiagnostic('ID_TOKEN_REFRESH_FAILURE', {
        detail: `onIdTokenChanged observer error: ${err.message}`,
        actionTaken: 'preserved_session',
        transient: true,
      });
      console.warn('Firebase onIdTokenChanged observer error (session preserved):', err);
    }
  );
}

/**
 * Forces a controlled Firebase ID token refresh during HTTP 401 recovery.
 * Distinguishes transient network failures from genuinely disabled/deleted accounts.
 */
export async function forceRefreshFirebaseToken(): Promise<{
  user: User | null;
  idToken: string | null;
  permanentlyRevoked: boolean;
  transientError: boolean;
  errorCode?: string;
}> {
  await persistenceReadyPromise;
  const user = auth.currentUser || (await waitForFirebaseAuthReady(2500));
  if (!user) {
    return { user: null, idToken: null, permanentlyRevoked: false, transientError: false };
  }
  try {
    const idToken = await user.getIdToken(true);
    logAuthDiagnostic('ID_TOKEN_REFRESH_SUCCESS', {
      uid: user.uid,
      firebaseUid: user.uid,
      detail: 'Forced ID token refresh succeeded during 401 recovery',
    });
    return { user, idToken, permanentlyRevoked: false, transientError: false };
  } catch (err: unknown) {
    const code = extractFirebaseErrorCode(err);
    const permanentlyRevoked = PERMANENT_FIREBASE_AUTH_ERROR_CODES.has(code);
    logAuthDiagnostic('ID_TOKEN_REFRESH_FAILURE', {
      uid: user.uid,
      firebaseUid: user.uid,
      code: code || 'network',
      detail: `Forced refresh failed: ${err instanceof Error ? err.message : String(err)}`,
      actionTaken: permanentlyRevoked ? 'marked_revoked' : 'preserved_session',
      transient: !permanentlyRevoked,
    });
    console.warn('Firebase forced token refresh failed:', code || err);
    return {
      user,
      idToken: null,
      permanentlyRevoked,
      transientError: !permanentlyRevoked,
      errorCode: code || undefined,
    };
  }
}

let cachedAuthStateReadyPromise: Promise<void> | null = null;

/**
 * Waits for Firebase Auth to finish restoring any persisted session from browserLocalPersistence
 * using `auth.authStateReady()` on the singleton Auth instance (never spawning duplicate listeners).
 */
export async function waitForFirebaseAuthReady(timeoutMs: number = 8000): Promise<User | null> {
  await persistenceReadyPromise;
  if (!cachedAuthStateReadyPromise) {
    if (typeof auth.authStateReady === 'function') {
      cachedAuthStateReadyPromise = auth.authStateReady().catch(() => {});
    } else {
      cachedAuthStateReadyPromise = new Promise<void>((resolve) => {
        const unsub = onAuthStateChanged(
          auth,
          () => {
            unsub();
            resolve();
          },
          () => {
            unsub();
            resolve();
          }
        );
      });
    }
  }

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<void>((resolve) => {
    timeoutHandle = setTimeout(resolve, timeoutMs);
  });

  await Promise.race([cachedAuthStateReadyPromise, timeoutPromise]);
  if (timeoutHandle) {
    clearTimeout(timeoutHandle);
  }
  return auth.currentUser;
}

export async function signInWithGooglePopup(): Promise<User> {
  await persistenceReadyPromise;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function tryFirebaseEmailSignup(
  email: string,
  password: string,
  displayName: string
): Promise<{ user: User | null; providerEnabled: boolean }> {
  await persistenceReadyPromise;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName });
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Verification mail best-effort
    }
    return { user: cred.user, providerEnabled: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('auth/operation-not-allowed') || msg.includes('CONFIGURATION_NOT_FOUND')) {
      return { user: null, providerEnabled: false };
    }
    throw err;
  }
}

export async function tryFirebaseEmailLogin(
  email: string,
  password: string
): Promise<{ user: User | null; providerEnabled: boolean }> {
  await persistenceReadyPromise;
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    return { user: cred.user, providerEnabled: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('auth/operation-not-allowed') || msg.includes('CONFIGURATION_NOT_FOUND')) {
      return { user: null, providerEnabled: false };
    }
    throw err;
  }
}

export async function sendFirebasePasswordReset(email: string): Promise<boolean> {
  try {
    await sendPasswordResetEmail(auth, email);
    return true;
  } catch {
    return false;
  }
}

export async function signOutFirebase(
  caller: string = 'unknown',
  reason: string = 'explicit_sign_out'
): Promise<void> {
  try {
    if (auth.currentUser) {
      logAuthDiagnostic('SIGN_OUT_CALLED', {
        uid: auth.currentUser.uid,
        firebaseUid: auth.currentUser.uid,
        caller,
        reason,
        explicitUserAction: caller.includes('handleLogout') || caller.includes('AuthScreen'),
      });
      await signOut(auth);
    }
  } catch {
    // Ignore sign-out errors if no active Firebase session
  }
}

async function ensureFirestoreUserAccountDoc(fbUser: User, fallbackUsername?: string, fallbackDisplayName?: string): Promise<void> {
  const userPath = `users/${fbUser.uid}`;
  const userRef = doc(db, 'users', fbUser.uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const cleanUname = (fallbackUsername || fbUser.email?.split('@')[0] || 'mastodon_user')
        .toLowerCase()
        .replace(/[^a-z0-9_.]/g, '_')
        .slice(0, 32);
      const validUname = cleanUname.length >= 3 ? cleanUname : `user_${cleanUname}`;
      await setDoc(userRef, {
        uid: fbUser.uid,
        username: validUname,
        displayName: (fallbackDisplayName || fbUser.displayName || validUname).slice(0, 64),
        emailVerified: true,
        status: 'online',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

interface QueuedFirestoreProfileSync {
  latestProfile: UserProfileData;
  activePromise: Promise<{ synced: boolean; skipped?: boolean; error?: string }> | null;
}

const firestoreProfileQueues = new Map<string, QueuedFirestoreProfileSync>();

async function performSingleFirestoreProfileWrite(
  fbUser: User,
  profile: UserProfileData
): Promise<{ synced: boolean; skipped?: boolean; error?: string }> {
  const cleanUsername = (profile.username || fbUser.email?.split('@')[0] || 'mastodon_user')
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '_')
    .slice(0, 32);
  const validUsername = cleanUsername.length >= 3 ? cleanUsername : `user_${cleanUsername}`;
  const validDisplayName = (profile.displayName || validUsername).slice(0, 64);

  const userPath = `users/${fbUser.uid}`;
  const userRef = doc(db, 'users', fbUser.uid);
  try {
    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid: fbUser.uid,
        username: validUsername,
        displayName: validDisplayName,
        emailVerified: true,
        status: profile.status || 'online',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: validDisplayName,
        status: profile.status || 'online',
        emailVerified: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
    return {
      synced: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const incomingRevision =
    typeof profile.profileRevision === 'number' && Number.isFinite(profile.profileRevision)
      ? Math.max(0, Math.floor(profile.profileRevision))
      : 0;
  const parsedUpdatedMs = profile.profileUpdatedAt ? Date.parse(profile.profileUpdatedAt) : Date.now();
  const safeUpdatedAtMs = Number.isFinite(parsedUpdatedMs) && parsedUpdatedAtMsValid(parsedUpdatedMs)
    ? Math.floor(parsedUpdatedMs)
    : Date.now();

  const profilePath = `user_profiles/${fbUser.uid}`;
  const profileRef = doc(db, 'user_profiles', fbUser.uid);
  const profileFields = {
    username: validUsername,
    displayName: validDisplayName,
    bio: (profile.bio ?? '').slice(0, 500),
    customActivity: (profile.customActivity ?? '').slice(0, 80),
    avatarUrl: (profile.avatarUrl ?? '').slice(0, 2048),
    bannerUrl: (profile.bannerUrl ?? '').slice(0, 2048),
    displayFont: (profile.displayFont || 'GG SANS').slice(0, 32),
    nameEffect: (profile.nameEffect || 'Solid').slice(0, 32),
    nameColor: normalizeNameColor(profile.nameColor),
    accentColor: (profile.accentColor || '#FCCD31').slice(0, 32),
    profileGradient: (profile.profileGradient || '').slice(0, 512),
    gradientPresetId: (profile.gradientPresetId || '').slice(0, 48),
    gradientDirection: isValidGradientDirection(profile.gradientDirection)
      ? profile.gradientDirection
      : '135deg',
    gradientIsCustom: Boolean(profile.gradientIsCustom),
    gradientStopsSpec:
      profile.gradientStops && profile.gradientStops.length >= 2
        ? serializeGradientStopsSpec(profile.gradientStops)
        : '',
    profileTheme: (profile.profileTheme || 'light').slice(0, 32),
    namePlate: (profile.namePlate || 'None').slice(0, 32),
    avatarDecoration: (profile.avatarDecoration || 'None').slice(0, 64),
    bannerDecoration: (profile.bannerDecoration || 'None').slice(0, 32),
    communityTagText: (profile.communityTagText ?? '').slice(0, 24),
    communityTagColor: (profile.communityTagColor || '#FCCD31').slice(0, 32),
    communityTagEmojiId: (profile.communityTagEmojiId || '').slice(0, 128),
    communityTagEmojiUrl: (profile.communityTagEmojiUrl || '').slice(0, 2048),
    communityTagEmojiName: (profile.communityTagEmojiName || '').slice(0, 32),
    communityTagEmojiAnimated: Boolean(profile.communityTagEmojiAnimated),
    profileRevision: incomingRevision,
    profileUpdatedAtMs: safeUpdatedAtMs,
    visibility: profile.privacy?.profileVisibility || 'public',
    updatedAt: serverTimestamp(),
  };

  try {
    const existingProfileSnap = await getDoc(profileRef);
    if (!existingProfileSnap.exists()) {
      await setDoc(profileRef, {
        uid: fbUser.uid,
        ...profileFields,
        createdAt: serverTimestamp(),
      });
    } else {
      const existingData = existingProfileSnap.data() || {};
      const existingRev =
        typeof existingData.profileRevision === 'number' ? existingData.profileRevision : 0;
      const existingMs =
        typeof existingData.profileUpdatedAtMs === 'number' ? existingData.profileUpdatedAtMs : 0;
      // CRITICAL: Never allow an uncustomized default bootstrap/login profile (incomingRevision === 0)
      // or an older revision/timestamp to overwrite an existing Firestore user_profiles/{uid} document!
      if (
        incomingRevision === 0 ||
        existingRev > incomingRevision ||
        (existingRev === incomingRevision && existingMs > safeUpdatedAtMs)
      ) {
        return { synced: true, skipped: true };
      }
      await updateDoc(profileRef, profileFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
    return {
      synced: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  // Also persist split private account & privacy settings to users/{uid}/private/info
  const privateRef = doc(db, 'users', fbUser.uid, 'private', 'info');
  const cleanEmail = (profile.email || fbUser.email || '').trim().slice(0, 254);
  if (cleanEmail.length >= 3) {
    const privateMutable = {
      recoveryEmail: (profile.recoveryEmail || '').trim().slice(0, 254),
      twoFactorEnabled: Boolean(profile.twoFactorEnabled),
      privacyMsgPerm: profile.privacy?.messagePermission || 'everyone',
      privacyFriendPerm: profile.privacy?.friendRequestPermission || 'everyone',
      updatedAt: serverTimestamp(),
    };
    try {
      const existingPrivSnap = await getDoc(privateRef);
      if (!existingPrivSnap.exists()) {
        await setDoc(privateRef, {
          uid: fbUser.uid,
          email: cleanEmail,
          ...privateMutable,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privateRef, privateMutable);
      }
    } catch {
      // Non-fatal if private subdocument write is deferred
    }
  }

  return { synced: true };
}

function parsedUpdatedAtMsValid(ms: number): boolean {
  return ms >= 0 && ms <= 9_999_999_999_999;
}

export async function syncProfileCustomizationToFirestore(
  profile: UserProfileData
): Promise<{ synced: boolean; skipped?: boolean; error?: string }> {
  if (profile.needsVaultHydration) {
    return { synced: false, skipped: true };
  }
  const fbUser = auth.currentUser;
  const matchesFirebaseUser =
    Boolean(fbUser) &&
    (fbUser!.uid === profile.uid || (Boolean(profile.firebaseUid) && fbUser!.uid === profile.firebaseUid));
  if (!fbUser || !fbUser.emailVerified || !matchesFirebaseUser) {
    return { synced: false, skipped: true };
  }

  const queueKey = fbUser.uid;
  let entry = firestoreProfileQueues.get(queueKey);
  if (!entry) {
    entry = { latestProfile: profile, activePromise: null };
    firestoreProfileQueues.set(queueKey, entry);
  } else {
    entry.latestProfile = profile;
  }

  if (entry.activePromise) {
    return entry.activePromise;
  }

  entry.activePromise = (async () => {
    let lastResult: { synced: boolean; skipped?: boolean; error?: string } = {
      synced: false,
      skipped: true,
    };
    try {
      while (true) {
        const snapshotToWrite = entry!.latestProfile;
        lastResult = await performSingleFirestoreProfileWrite(fbUser, snapshotToWrite);
        // If no newer profile mutation arrived while awaiting Firestore I/O, we are caught up!
        if (entry!.latestProfile === snapshotToWrite) {
          break;
        }
      }
      return lastResult;
    } finally {
      entry!.activePromise = null;
    }
  })();

  return entry.activePromise;
}

export async function syncVerifiedProfileToFirestore(profile: UserProfileData): Promise<void> {
  await syncProfileCustomizationToFirestore(profile);
}

export async function syncTagEmojiToFirestore(emoji: UserTagEmojiItem): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || fbUser.uid !== emoji.uid) {
    return;
  }

  await ensureFirestoreUserAccountDoc(fbUser);
  const emojiPath = `user_tag_emojis/${emoji.id}`;
  const emojiRef = doc(db, 'user_tag_emojis', emoji.id);
  const mutableFields = {
    name: emoji.name.slice(0, 32),
    imageUrl: emoji.imageUrl.slice(0, 2048),
    storagePath: (emoji.storagePath || '').slice(0, 512),
    mimeType: emoji.mimeType.slice(0, 64),
    animated: Boolean(emoji.animated),
    sizeBytes: Math.min(4194304, Math.max(1, Math.round(emoji.sizeBytes || 1))),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(emojiRef);
    if (!snap.exists()) {
      await setDoc(emojiRef, {
        uid: fbUser.uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(emojiRef, mutableFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, emojiPath);
  }
}

export async function deleteTagEmojiFromFirestore(emojiId: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || !emojiId) {
    return;
  }
  const emojiPath = `user_tag_emojis/${emojiId}`;
  try {
    const refDoc = doc(db, 'user_tag_emojis', emojiId);
    const snap = await getDoc(refDoc);
    if (snap.exists()) {
      await deleteDoc(refDoc);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, emojiPath);
  }
}

export async function syncCommunityToFirestore(community: CommunitySpace): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    return;
  }
  // Allow sync if current Firebase user is owner, or if ownerFirebaseUid matches
  const isOwner = fbUser.uid === community.ownerId || fbUser.uid === community.ownerFirebaseUid;
  if (!isOwner && !fbUser.emailVerified) {
    return;
  }

  await ensureFirestoreUserAccountDoc(fbUser);
  const commPath = `communities/${community.id}`;
  const commRef = doc(db, 'communities', community.id);
  const mutableFields = {
    slug: community.slug.slice(0, 40),
    name: community.name.slice(0, 80),
    description: (community.description || '').slice(0, 500),
    category: (community.category || 'Community').slice(0, 40),
    visibility: community.visibility === 'private' ? 'private' : 'public',
    tagText: (community.tagText || '').slice(0, 16),
    tagColor: (community.tagColor || '#FCCD31').slice(0, 32),
    tagEmojiId: (community.tagEmojiId || '').slice(0, 128),
    tagEmojiUrl: (community.tagEmojiUrl || '').slice(0, 2048),
    tagEmojiName: (community.tagEmojiName || '').slice(0, 32),
    language: (community.language || 'English').slice(0, 16),
    iconUrl: (community.iconUrl || '').slice(0, 2048),
    bannerUrl: (community.bannerUrl || '').slice(0, 2048),
    welcomeMessage: (community.welcomeMessage || '').slice(0, 500),
    rulesText: Array.isArray(community.rules) ? community.rules.join('\n').slice(0, 2000) : '',
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(commRef);
    if (!existing.exists()) {
      const batch = writeBatch(db);
      batch.set(commRef, {
        ownerId: fbUser.uid,
        appOwnerUid: community.ownerId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
      const memberRef = doc(db, 'communities', community.id, 'community_members', fbUser.uid);
      batch.set(memberRef, {
        communityId: community.id,
        uid: fbUser.uid,
        baseRole: 'owner',
        joinedAt: serverTimestamp(),
      });
      await batch.commit();
    } else {
      await updateDoc(commRef, mutableFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, commPath);
  }
}

export async function syncAdminCommunityFlagsToFirestore(
  communityId: string,
  patch: { isVerified?: boolean; autoJoinNewUsers?: boolean; autoJoinedCount?: number }
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || !communityId) {
    return;
  }
  const commPath = `communities/${communityId}`;
  try {
    const commRef = doc(db, 'communities', communityId);
    const snap = await getDoc(commRef);
    if (!snap.exists()) return;
    const fields: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (typeof patch.isVerified === 'boolean') fields.isVerified = patch.isVerified;
    if (typeof patch.autoJoinNewUsers === 'boolean') fields.autoJoinNewUsers = patch.autoJoinNewUsers;
    if (typeof patch.autoJoinedCount === 'number') {
      fields.autoJoinedCount = Math.max(0, Math.round(patch.autoJoinedCount));
    }
    await updateDoc(commRef, fields);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, commPath);
  }
}

export async function syncRoleToFirestore(role: CommunityRole, communityOwnerId: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || fbUser.uid !== communityOwnerId) {
    return;
  }

  const rolePath = `communities/${role.communityId}/roles/${role.id}`;
  const roleRef = doc(db, 'communities', role.communityId, 'roles', role.id);
  const mutableFields = {
    name: role.name.slice(0, 48),
    color: role.color.slice(0, 32),
    icon: (role.icon || 'shield').slice(0, 32),
    iconUrl: (role.iconUrl || '').slice(0, 2048),
    iconMimeType: (role.iconMimeType || '').slice(0, 64),
    iconAnimated: Boolean(role.iconAnimated),
    showRoleIcon: Boolean(role.showRoleIcon),
    iconPriority: Math.min(1000, Math.max(0, Math.round(role.iconPriority ?? role.position ?? 0))),
    description: (role.description || '').slice(0, 200),
    position: Math.min(1000, Math.max(0, Math.round(role.position || 0))),
    hoist: Boolean(role.hoist),
    updatedAt: serverTimestamp(),
  };

  try {
    const commSnap = await getDoc(doc(db, 'communities', role.communityId));
    if (!commSnap.exists()) return;
    const snap = await getDoc(roleRef);
    if (!snap.exists()) {
      await setDoc(roleRef, {
        communityId: role.communityId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(roleRef, mutableFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rolePath);
  }
}

export async function syncCategoryToFirestore(
  category: ChannelCategoryItem,
  communityOwnerId: string
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || fbUser.uid !== communityOwnerId) return;
  try {
    const commSnap = await getDoc(doc(db, 'communities', category.communityId));
    if (!commSnap.exists()) return;
    const catRef = doc(db, 'communities', category.communityId, 'channel_categories', category.id);
    const snap = await getDoc(catRef);
    if (!snap.exists()) {
      await setDoc(catRef, {
        communityId: category.communityId,
        name: category.name.slice(0, 48),
        position: Math.min(500, Math.max(0, Math.round(category.position || 0))),
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Best-effort sync
  }
}

export async function syncChannelToFirestore(
  channel: ChannelItem,
  communityOwnerId: string
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || fbUser.uid !== communityOwnerId) return;
  try {
    const commSnap = await getDoc(doc(db, 'communities', channel.communityId));
    if (!commSnap.exists()) return;
    const chRef = doc(db, 'communities', channel.communityId, 'channels', channel.id);
    const snap = await getDoc(chRef);
    const mutable = {
      name: channel.name.slice(0, 48),
      description: (channel.description || '').slice(0, 300),
      icon: (channel.icon || 'hash').slice(0, 32),
      position: Math.min(500, Math.max(0, Math.round(channel.position || 0))),
      slowModeSeconds: Math.min(21600, Math.max(0, Math.round(channel.slowModeSeconds || 0))),
      ...(channel.categoryId ? { categoryId: channel.categoryId.slice(0, 128) } : {}),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(chRef, {
        communityId: channel.communityId,
        type: channel.type,
        ...mutable,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(chRef, mutable);
    }
  } catch {
    // Best-effort sync
  }
}

export async function syncCommunityTagToFirestore(
  tag: CommunityTagItem,
  communityOwnerId: string
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || fbUser.uid !== communityOwnerId) return;
  if (!tag.label || !tag.label.trim()) return;
  try {
    const commSnap = await getDoc(doc(db, 'communities', tag.communityId));
    if (!commSnap.exists()) return;
    const tagRef = doc(db, 'communities', tag.communityId, 'community_tags', tag.id);
    const snap = await getDoc(tagRef);
    const mutable = {
      label: tag.label.trim().slice(0, 20),
      color: (tag.color || '#FCCD31').slice(0, 32),
      emojiId: (tag.emojiId || '').slice(0, 128),
      emojiUrl: (tag.emojiUrl || '').slice(0, 2048),
      emojiName: (tag.emojiName || '').slice(0, 32),
      visiblePublicly: tag.visiblePublicly !== false,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(tagRef, {
        communityId: tag.communityId,
        creatorId: fbUser.uid,
        ...mutable,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(tagRef, mutable);
    }
  } catch {
    // Best-effort sync
  }
}

export async function deleteCommunityFromFirestore(communityId: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || !communityId) return;
  try {
    const commRef = doc(db, 'communities', communityId);
    const snap = await getDoc(commRef);
    if (snap.exists() && snap.data().ownerId === fbUser.uid) {
      await deleteDoc(commRef);
    }
  } catch {
    // Best-effort cleanup
  }
}

export interface CloudAccountSnapshot {
  profile?: Partial<UserProfileData>;
  tagEmojis?: UserTagEmojiItem[];
  communities?: Array<Partial<CommunitySpace> & { id: string }>;
  roles?: CommunityRole[];
  categories?: ChannelCategoryItem[];
  channels?: ChannelItem[];
  communityTags?: CommunityTagItem[];
}

/**
 * Fetches the user's cloud-persisted profile, personal tag emojis, and owned servers from Firestore
 * so that even after a backend cold-start, signing in or restoring a session preserves all user data.
 */
export async function fetchCloudAccountSnapshot(fbUser: User): Promise<CloudAccountSnapshot | null> {
  if (!fbUser) return null;
  const result: CloudAccountSnapshot = {};

  try {
    const [userSnap, profileSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'users', fbUser.uid)).catch(() => null),
      getDoc(doc(db, 'user_profiles', fbUser.uid)).catch(() => null),
      getDoc(doc(db, 'users', fbUser.uid, 'private', 'info')).catch(() => null),
    ]);

    if (profileSnap?.exists() || userSnap?.exists()) {
      const d = profileSnap?.exists() ? profileSnap.data() : {};
      const u = userSnap?.exists() ? userSnap.data() : {};
      const p = privSnap?.exists() ? privSnap.data() : {};
      const profileVisibility =
        d.visibility === 'friends' || d.visibility === 'private' ? d.visibility : 'public';
      const msgPerm =
        p.privacyMsgPerm === 'friends' || p.privacyMsgPerm === 'none' ? p.privacyMsgPerm : 'everyone';
      const friendPerm =
        p.privacyFriendPerm === 'mutuals' || p.privacyFriendPerm === 'none' ? p.privacyFriendPerm : 'everyone';

      const updatedAtMs =
        typeof d.profileUpdatedAtMs === 'number' && Number.isFinite(d.profileUpdatedAtMs)
          ? d.profileUpdatedAtMs
          : d.updatedAt && typeof d.updatedAt.toMillis === 'function'
          ? d.updatedAt.toMillis()
          : undefined;

      result.profile = {
        uid: fbUser.uid,
        username:
          typeof d.username === 'string'
            ? d.username
            : typeof u.username === 'string'
            ? u.username
            : undefined,
        displayName:
          typeof d.displayName === 'string'
            ? d.displayName
            : typeof u.displayName === 'string'
            ? u.displayName
            : undefined,
        recoveryEmail: typeof p.recoveryEmail === 'string' ? p.recoveryEmail : undefined,
        twoFactorEnabled: typeof p.twoFactorEnabled === 'boolean' ? p.twoFactorEnabled : undefined,
        status:
          u.status === 'idle' || u.status === 'dnd' || u.status === 'offline' ? u.status : 'online',
        customActivity: typeof d.customActivity === 'string' ? d.customActivity : undefined,
        bio: typeof d.bio === 'string' ? d.bio : undefined,
        avatarUrl: typeof d.avatarUrl === 'string' ? d.avatarUrl : undefined,
        bannerUrl: typeof d.bannerUrl === 'string' ? d.bannerUrl : undefined,
        displayFont: typeof d.displayFont === 'string' ? (d.displayFont as UserProfileData['displayFont']) : undefined,
        nameEffect: typeof d.nameEffect === 'string' ? (d.nameEffect as UserProfileData['nameEffect']) : undefined,
        nameColor: typeof d.nameColor === 'string' ? normalizeNameColor(d.nameColor) : undefined,
        accentColor: typeof d.accentColor === 'string' ? d.accentColor : undefined,
        profileGradient: typeof d.profileGradient === 'string' ? d.profileGradient : undefined,
        gradientPresetId:
          typeof d.gradientPresetId === 'string' && d.gradientPresetId
            ? d.gradientPresetId
            : undefined,
        gradientDirection: isValidGradientDirection(d.gradientDirection)
          ? d.gradientDirection
          : undefined,
        gradientIsCustom:
          typeof d.gradientIsCustom === 'boolean' ? d.gradientIsCustom : undefined,
        gradientStops:
          typeof d.gradientStopsSpec === 'string'
            ? deserializeGradientStopsSpec(d.gradientStopsSpec) || undefined
            : undefined,
        profileTheme: typeof d.profileTheme === 'string' ? (d.profileTheme as UserProfileData['profileTheme']) : undefined,
        namePlate: typeof d.namePlate === 'string' ? (d.namePlate as UserProfileData['namePlate']) : undefined,
        avatarDecoration: typeof d.avatarDecoration === 'string' ? (d.avatarDecoration as UserProfileData['avatarDecoration']) : undefined,
        bannerDecoration: typeof d.bannerDecoration === 'string' ? (d.bannerDecoration as UserProfileData['bannerDecoration']) : undefined,
        communityTagText: typeof d.communityTagText === 'string' ? d.communityTagText : undefined,
        communityTagColor: typeof d.communityTagColor === 'string' ? d.communityTagColor : undefined,
        communityTagEmojiId: typeof d.communityTagEmojiId === 'string' ? d.communityTagEmojiId : undefined,
        communityTagEmojiUrl: typeof d.communityTagEmojiUrl === 'string' ? d.communityTagEmojiUrl : undefined,
        communityTagEmojiName: typeof d.communityTagEmojiName === 'string' ? d.communityTagEmojiName : undefined,
        communityTagEmojiAnimated:
          typeof d.communityTagEmojiAnimated === 'boolean' ? d.communityTagEmojiAnimated : undefined,
        profileRevision:
          typeof d.profileRevision === 'number' && Number.isFinite(d.profileRevision)
            ? d.profileRevision
            : undefined,
        profileUpdatedAt:
          typeof updatedAtMs === 'number' ? new Date(updatedAtMs).toISOString() : undefined,
        privacy: {
          profileVisibility,
          showOnlineStatus: true,
          messagePermission: msgPerm,
          friendRequestPermission: friendPerm,
        },
      };
    }
  } catch {
    // Non-fatal if user_profiles doc does not exist yet
  }

  try {
    const emojiQuery = query(collection(db, 'user_tag_emojis'), where('uid', '==', fbUser.uid));
    const emojiDocs = await getDocs(emojiQuery);
    const items: UserTagEmojiItem[] = [];
    emojiDocs.forEach((docSnap) => {
      const d = docSnap.data();
      if (typeof d.name === 'string' && typeof d.imageUrl === 'string') {
        items.push({
          id: docSnap.id,
          uid: fbUser.uid,
          name: d.name,
          imageUrl: d.imageUrl,
          storagePath: typeof d.storagePath === 'string' ? d.storagePath : undefined,
          mimeType: typeof d.mimeType === 'string' ? d.mimeType : 'image/png',
          animated: Boolean(d.animated),
          sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : 1024,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    });
    if (items.length > 0) result.tagEmojis = items;
  } catch {
    // Non-fatal
  }

  try {
    const commQuery = query(collection(db, 'communities'), where('ownerId', '==', fbUser.uid));
    const commDocs = await getDocs(commQuery);
    const comms: Array<Partial<CommunitySpace> & { id: string }> = [];
    const rolesOut: CommunityRole[] = [];
    const catsOut: ChannelCategoryItem[] = [];
    const channelsOut: ChannelItem[] = [];
    const tagsOut: CommunityTagItem[] = [];

    for (const docSnap of commDocs.docs) {
      const d = docSnap.data();
      if (docSnap.id !== 'comm_liquid_lab' && typeof d.name === 'string') {
        comms.push({
          id: docSnap.id,
          ownerId: fbUser.uid,
          slug: typeof d.slug === 'string' ? d.slug : docSnap.id,
          name: d.name,
          description: typeof d.description === 'string' ? d.description : '',
          category: (typeof d.category === 'string' ? d.category : 'Community') as CommunitySpace['category'],
          visibility: d.visibility === 'private' ? 'private' : 'public',
          language: typeof d.language === 'string' ? d.language : 'English',
          tagText: typeof d.tagText === 'string' ? d.tagText : '',
          tagColor: typeof d.tagColor === 'string' ? d.tagColor : '#FCCD31',
          tagEmojiId: typeof d.tagEmojiId === 'string' ? d.tagEmojiId : undefined,
          tagEmojiUrl: typeof d.tagEmojiUrl === 'string' ? d.tagEmojiUrl : undefined,
          tagEmojiName: typeof d.tagEmojiName === 'string' ? d.tagEmojiName : undefined,
          isVerified: typeof d.isVerified === 'boolean' ? d.isVerified : undefined,
          autoJoinNewUsers: Boolean(d.autoJoinNewUsers),
          autoJoinedCount: typeof d.autoJoinedCount === 'number' ? d.autoJoinedCount : 0,
          iconUrl: typeof d.iconUrl === 'string' ? d.iconUrl : '',
          bannerUrl: typeof d.bannerUrl === 'string' ? d.bannerUrl : '',
          welcomeMessage: typeof d.welcomeMessage === 'string' ? d.welcomeMessage : '',
          rules:
            typeof d.rulesText === 'string' && d.rulesText.trim()
              ? d.rulesText.split('\n')
              : ['Be respectful and constructive.'],
        });

        // Best-effort fetch hoisted roles, categories, non-private channels, and public tags for each owned server
        const [roleDocs, catDocs, chDocs, tagDocs] = await Promise.all([
          getDocs(query(collection(db, 'communities', docSnap.id, 'roles'), where('hoist', '==', true))).catch(() => null),
          getDocs(
            query(
              collection(db, 'communities', docSnap.id, 'channel_categories'),
              where('communityId', '==', docSnap.id),
              where('position', '>=', 0)
            )
          ).catch(() => null),
          getDocs(
            query(collection(db, 'communities', docSnap.id, 'channels'), where('type', '!=', 'private'))
          ).catch(() => null),
          getDocs(
            query(collection(db, 'communities', docSnap.id, 'community_tags'), where('visiblePublicly', '==', true))
          ).catch(() => null),
        ]);

        roleDocs?.forEach((rSnap) => {
          const rd = rSnap.data();
          if (typeof rd.name === 'string') {
            rolesOut.push({
              id: rSnap.id,
              communityId: docSnap.id,
              name: rd.name,
              color: typeof rd.color === 'string' ? rd.color : '#FCCD31',
              icon: typeof rd.icon === 'string' ? rd.icon : 'shield',
              iconUrl: typeof rd.iconUrl === 'string' && rd.iconUrl ? rd.iconUrl : undefined,
              iconMimeType: typeof rd.iconMimeType === 'string' && rd.iconMimeType ? rd.iconMimeType : undefined,
              iconAnimated: Boolean(rd.iconAnimated),
              showRoleIcon: typeof rd.showRoleIcon === 'boolean' ? rd.showRoleIcon : true,
              iconPriority: typeof rd.iconPriority === 'number' ? rd.iconPriority : undefined,
              description: typeof rd.description === 'string' ? rd.description : '',
              position: typeof rd.position === 'number' ? rd.position : 10,
              hoist: Boolean(rd.hoist),
              mentionable: true,
              isDefault: false,
              permissions: {} as CommunityRole['permissions'],
            });
          }
        });

        catDocs?.forEach((catSnap) => {
          const cd = catSnap.data();
          if (typeof cd.name === 'string') {
            catsOut.push({
              id: catSnap.id,
              communityId: docSnap.id,
              name: cd.name,
              position: typeof cd.position === 'number' ? cd.position : 0,
              overrides: [],
            });
          }
        });

        chDocs?.forEach((chSnap) => {
          const chd = chSnap.data();
          if (typeof chd.name === 'string' && typeof chd.type === 'string') {
            channelsOut.push({
              id: chSnap.id,
              communityId: docSnap.id,
              categoryId: typeof chd.categoryId === 'string' ? chd.categoryId : '',
              name: chd.name,
              type: chd.type as ChannelItem['type'],
              description: typeof chd.description === 'string' ? chd.description : '',
              icon: typeof chd.icon === 'string' ? chd.icon : 'hash',
              position: typeof chd.position === 'number' ? chd.position : 0,
              slowModeSeconds: typeof chd.slowModeSeconds === 'number' ? chd.slowModeSeconds : 0,
              restrictedRoleIds: [],
              overrides: [],
            });
          }
        });

        tagDocs?.forEach((tSnap) => {
          const td = tSnap.data();
          if (typeof td.label === 'string') {
            tagsOut.push({
              id: tSnap.id,
              communityId: docSnap.id,
              creatorId: fbUser.uid,
              label: td.label,
              color: typeof td.color === 'string' ? td.color : '#FCCD31',
              emojiId: typeof td.emojiId === 'string' && td.emojiId ? td.emojiId : undefined,
              emojiUrl: typeof td.emojiUrl === 'string' && td.emojiUrl ? td.emojiUrl : undefined,
              emojiName: typeof td.emojiName === 'string' && td.emojiName ? td.emojiName : undefined,
              visiblePublicly: true,
            });
          }
        });
      }
    }
    if (comms.length > 0) result.communities = comms;
    if (rolesOut.length > 0) result.roles = rolesOut;
    if (catsOut.length > 0) result.categories = catsOut;
    if (channelsOut.length > 0) result.channels = channelsOut;
    if (tagsOut.length > 0) result.communityTags = tagsOut;
  } catch {
    // Non-fatal
  }

  if (!result.profile && !result.tagEmojis && !result.communities) {
    return null;
  }
  return result;
}

export async function tryUploadToFirebaseStorage(
  file: File | Blob,
  folder: string = 'uploads'
): Promise<string | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !firebaseConfig.storageBucket) {
    return null;
  }

  // Fast timeout to ensure client never hangs if bucket is unconfigured or blocked
  const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200));

  const uploadPromise = (async (): Promise<string | null> => {
    try {
      const { getDownloadURL, getStorage, ref, uploadBytes } = await import('firebase/storage');
      const storage = getStorage(app);
      const rawName = file instanceof File && file.name ? file.name : 'upload.bin';
      const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
      const cleanFolder = folder.replace(/^\/+|\/+$/g, '') || 'uploads';
      const objectRef = ref(storage, `${cleanFolder}/${fbUser.uid}/${Date.now()}_${safeName}`);
      const snapshot = await uploadBytes(objectRef, file, {
        contentType: file.type || 'application/octet-stream',
      });
      return await getDownloadURL(snapshot.ref);
    } catch {
      return null;
    }
  })();

  return Promise.race([uploadPromise, timeoutPromise]);
}

export function subscribeFirestoreUserProfile(
  targetUid: string,
  onRemoteProfile: (remotePatch: Partial<UserProfileData>) => void
): () => void {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== targetUid) {
    return () => {};
  }
  const profilePath = `user_profiles/${fbUser.uid}`;
  const profileRef = doc(db, 'user_profiles', fbUser.uid);

  const unsubscribe = onSnapshot(
    profileRef,
    (snap) => {
      if (!snap.exists()) return;
      // Ignore local pending-write echoes while client autosave is already managing optimistic state
      if (snap.metadata.hasPendingWrites) return;
      const d = snap.data() || {};
      const updatedAtIso = (() => {
        if (typeof d.profileUpdatedAtMs === 'number' && Number.isFinite(d.profileUpdatedAtMs) && d.profileUpdatedAtMs > 0) {
          return new Date(d.profileUpdatedAtMs).toISOString();
        }
        const tsCandidate = d.updatedAt as { toMillis?: () => number } | undefined;
        if (tsCandidate && typeof tsCandidate.toMillis === 'function') {
          return new Date(tsCandidate.toMillis()).toISOString();
        }
        return undefined;
      })();

      const rawPatch: Partial<UserProfileData> = {
        uid: fbUser.uid,
        username: typeof d.username === 'string' && d.username ? d.username : undefined,
        displayName: typeof d.displayName === 'string' && d.displayName ? d.displayName : undefined,
        bio: typeof d.bio === 'string' ? d.bio : undefined,
        customActivity: typeof d.customActivity === 'string' ? d.customActivity : undefined,
        avatarUrl: typeof d.avatarUrl === 'string' ? d.avatarUrl : undefined,
        bannerUrl: typeof d.bannerUrl === 'string' ? d.bannerUrl : undefined,
        displayFont: typeof d.displayFont === 'string' ? (d.displayFont as UserProfileData['displayFont']) : undefined,
        nameEffect: typeof d.nameEffect === 'string' ? (d.nameEffect as UserProfileData['nameEffect']) : undefined,
        nameColor: typeof d.nameColor === 'string' ? normalizeNameColor(d.nameColor) : undefined,
        accentColor: typeof d.accentColor === 'string' ? d.accentColor : undefined,
        profileGradient: typeof d.profileGradient === 'string' ? d.profileGradient : undefined,
        gradientPresetId: typeof d.gradientPresetId === 'string' ? d.gradientPresetId || undefined : undefined,
        gradientDirection: isValidGradientDirection(d.gradientDirection) ? d.gradientDirection : undefined,
        gradientIsCustom: typeof d.gradientIsCustom === 'boolean' ? d.gradientIsCustom : undefined,
        gradientStops:
          typeof d.gradientStopsSpec === 'string'
            ? deserializeGradientStopsSpec(d.gradientStopsSpec) || undefined
            : undefined,
        profileTheme: typeof d.profileTheme === 'string' ? (d.profileTheme as UserProfileData['profileTheme']) : undefined,
        namePlate: typeof d.namePlate === 'string' ? (d.namePlate as UserProfileData['namePlate']) : undefined,
        avatarDecoration:
          typeof d.avatarDecoration === 'string'
            ? (d.avatarDecoration as UserProfileData['avatarDecoration'])
            : undefined,
        bannerDecoration:
          typeof d.bannerDecoration === 'string'
            ? (d.bannerDecoration as UserProfileData['bannerDecoration'])
            : undefined,
        communityTagText: typeof d.communityTagText === 'string' ? d.communityTagText : undefined,
        communityTagColor: typeof d.communityTagColor === 'string' ? d.communityTagColor : undefined,
        communityTagEmojiId: typeof d.communityTagEmojiId === 'string' ? d.communityTagEmojiId : undefined,
        communityTagEmojiUrl: typeof d.communityTagEmojiUrl === 'string' ? d.communityTagEmojiUrl : undefined,
        communityTagEmojiName: typeof d.communityTagEmojiName === 'string' ? d.communityTagEmojiName : undefined,
        communityTagEmojiAnimated:
          typeof d.communityTagEmojiAnimated === 'boolean' ? d.communityTagEmojiAnimated : undefined,
        profileRevision:
          typeof d.profileRevision === 'number' && Number.isFinite(d.profileRevision)
            ? d.profileRevision
            : undefined,
        profileUpdatedAt: updatedAtIso,
      };
      const cleanPatch: Partial<UserProfileData> = {};
      for (const [k, v] of Object.entries(rawPatch)) {
        if (v !== undefined) {
          (cleanPatch as Record<string, unknown>)[k] = v;
        }
      }
      onRemoteProfile(cleanPatch);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, profilePath);
    }
  );

  return unsubscribe;
}

export { firebaseConfig };
