import { apiRequest, getStoredToken, setStoredRecoveryToken, setStoredToken, wasExplicitlyLoggedOut } from './api';
import { compareRecoveryFreshness, saveRecoveryBundleToVault } from './accountVault';
import { syncProfileCustomizationToFirestore } from './firebase';
import { normalizeNameColor } from '../utils/profileStyles';
import type { GradientColorStop, GradientDirection } from '../utils/profileGradients';
import type {
  AvatarDecorationStyle,
  BannerDecorationStyle,
  DisplayFontName,
  NameEffectName,
  NamePlateStyle,
  UserProfileData,
  UserStatus,
} from '../types/mastodon';

export type AvatarSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface ProfileCustomizationPatch {
  displayName?: string;
  username?: string;
  bio?: string;
  status?: UserStatus;
  customActivity?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  displayFont?: DisplayFontName;
  nameEffect?: NameEffectName;
  nameColor?: string;
  namePlate?: NamePlateStyle;
  accentColor?: string;
  profileGradient?: string;
  gradientPresetId?: string;
  gradientDirection?: GradientDirection;
  gradientIsCustom?: boolean;
  gradientStops?: GradientColorStop[];
  profileTheme?: UserProfileData['profileTheme'];
  avatarDecoration?: AvatarDecorationStyle;
  bannerDecoration?: BannerDecorationStyle;
  communityTagText?: string;
  communityTagColor?: string;
  communityTagEmojiId?: string;
  communityTagEmojiUrl?: string;
  communityTagEmojiName?: string;
  communityTagEmojiAnimated?: boolean;
}

export interface AvatarSaveSnapshot {
  uid: string;
  status: AvatarSaveStatus;
  hasPendingChanges: boolean;
  lastSavedAt: string | null;
  errorMessage: string | null;
  lastSavedProfile: UserProfileData | null;
}

interface PendingStoredPatchEnvelope {
  uid: string;
  patch: ProfileCustomizationPatch;
  queuedAt: string;
  needsFirestoreRetry?: boolean;
}

interface PerUserSyncEntry {
  uid: string;
  status: AvatarSaveStatus;
  lastSavedAt: string | null;
  errorMessage: string | null;
  lastSavedProfile: UserProfileData | null;
  pendingPatch: ProfileCustomizationPatch;
  inFlightPatch: ProfileCustomizationPatch | null;
  needsFirestoreRetry: boolean;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  activeFlight: Promise<UserProfileData | null> | null;
  mutationSeq: number;
  highestConfirmedRevision: number;
}

const PENDING_PATCH_KEY_PREFIX = 'mastodon_pending_profile_patch_v1_';
const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 320;

const syncEntriesByUid = new Map<string, PerUserSyncEntry>();
const stateListeners = new Set<(snapshot: AvatarSaveSnapshot) => void>();
const confirmedProfileListeners = new Set<(user: UserProfileData) => void>();

function pendingStorageKey(uid: string): string {
  return `${PENDING_PATCH_KEY_PREFIX}${uid}`;
}

function readDurablePendingPatch(uid: string): PendingStoredPatchEnvelope | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(pendingStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingStoredPatchEnvelope;
    if (!parsed || parsed.uid !== uid || !parsed.patch || typeof parsed.patch !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeDurablePendingPatch(
  uid: string,
  patch: ProfileCustomizationPatch,
  needsFirestoreRetry: boolean
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const hasKeys = Object.keys(patch).length > 0;
    if (!hasKeys && !needsFirestoreRetry) {
      localStorage.removeItem(pendingStorageKey(uid));
      return;
    }
    const envelope: PendingStoredPatchEnvelope = {
      uid,
      patch,
      queuedAt: new Date().toISOString(),
      needsFirestoreRetry,
    };
    localStorage.setItem(pendingStorageKey(uid), JSON.stringify(envelope));
  } catch {
    // In-memory entry remains authoritative even if storage quota is restricted
  }
}

function getOrCreateSyncEntry(uid: string): PerUserSyncEntry {
  let entry = syncEntriesByUid.get(uid);
  if (!entry) {
    const durable = readDurablePendingPatch(uid);
    entry = {
      uid,
      status: durable && Object.keys(durable.patch).length > 0 ? 'saving' : 'idle',
      lastSavedAt: null,
      errorMessage: null,
      lastSavedProfile: null,
      pendingPatch: durable?.patch ? { ...durable.patch } : {},
      inFlightPatch: null,
      needsFirestoreRetry: Boolean(durable?.needsFirestoreRetry),
      debounceTimer: null,
      activeFlight: null,
      mutationSeq: 0,
      highestConfirmedRevision: 0,
    };
    syncEntriesByUid.set(uid, entry);
  }
  return entry;
}

function buildSnapshot(entry: PerUserSyncEntry): AvatarSaveSnapshot {
  const hasPendingChanges =
    Object.keys(entry.pendingPatch).length > 0 ||
    entry.inFlightPatch !== null ||
    entry.needsFirestoreRetry;
  return {
    uid: entry.uid,
    status: entry.status,
    hasPendingChanges,
    lastSavedAt: entry.lastSavedAt,
    errorMessage: entry.errorMessage,
    lastSavedProfile: entry.lastSavedProfile,
  };
}

function emitSyncState(entry: PerUserSyncEntry): void {
  const snap = buildSnapshot(entry);
  for (const listener of stateListeners) {
    try {
      listener(snap);
    } catch {
      // Ignore subscriber error
    }
  }
}

function emitConfirmedProfile(user: UserProfileData): void {
  for (const listener of confirmedProfileListeners) {
    try {
      listener(user);
    } catch {
      // Ignore subscriber error
    }
  }
}

export function applyPatchToUserProfile(
  base: UserProfileData,
  patch: Partial<ProfileCustomizationPatch>
): UserProfileData {
  if (!patch || Object.keys(patch).length === 0) return base;
  const next: UserProfileData = { ...base };

  if (patch.displayName !== undefined && patch.displayName.trim().length > 0) {
    next.displayName = patch.displayName;
  }
  if (patch.username !== undefined && patch.username.trim().length >= 3) {
    next.username = patch.username;
  }
  if (patch.bio !== undefined) next.bio = patch.bio;
  if (patch.status !== undefined) next.status = patch.status;
  if (patch.customActivity !== undefined) next.customActivity = patch.customActivity;
  if (patch.avatarUrl !== undefined) next.avatarUrl = patch.avatarUrl;
  if (patch.bannerUrl !== undefined) next.bannerUrl = patch.bannerUrl;
  if (patch.displayFont !== undefined) next.displayFont = patch.displayFont;
  if (patch.nameEffect !== undefined) next.nameEffect = patch.nameEffect;
  if (patch.nameColor !== undefined) next.nameColor = normalizeNameColor(patch.nameColor);
  if (patch.namePlate !== undefined) next.namePlate = patch.namePlate;
  if (patch.accentColor !== undefined) next.accentColor = patch.accentColor;
  if (patch.profileGradient !== undefined) next.profileGradient = patch.profileGradient;
  if (patch.gradientPresetId !== undefined) {
    next.gradientPresetId = patch.gradientPresetId || undefined;
  }
  if (patch.gradientDirection !== undefined) next.gradientDirection = patch.gradientDirection;
  if (patch.gradientIsCustom !== undefined) next.gradientIsCustom = patch.gradientIsCustom;
  if (patch.gradientStops !== undefined) next.gradientStops = patch.gradientStops;
  if (patch.profileTheme !== undefined) next.profileTheme = patch.profileTheme;
  if (patch.avatarDecoration !== undefined) next.avatarDecoration = patch.avatarDecoration;
  if (patch.bannerDecoration !== undefined) next.bannerDecoration = patch.bannerDecoration;
  if (patch.communityTagText !== undefined) next.communityTagText = patch.communityTagText;
  if (patch.communityTagColor !== undefined) next.communityTagColor = patch.communityTagColor;
  if (patch.communityTagEmojiId !== undefined) {
    next.communityTagEmojiId = patch.communityTagEmojiId || undefined;
  }
  if (patch.communityTagEmojiUrl !== undefined) {
    next.communityTagEmojiUrl = patch.communityTagEmojiUrl || undefined;
  }
  if (patch.communityTagEmojiName !== undefined) {
    next.communityTagEmojiName = patch.communityTagEmojiName || undefined;
  }
  if (patch.communityTagEmojiAnimated !== undefined) {
    next.communityTagEmojiAnimated = patch.communityTagEmojiUrl
      ? Boolean(patch.communityTagEmojiAnimated)
      : undefined;
  }
  return next;
}

const AVATAR_CUSTOMIZATION_FIELDS: Array<keyof UserProfileData> = [
  'displayName',
  'bio',
  'customActivity',
  'avatarUrl',
  'bannerUrl',
  'displayFont',
  'nameEffect',
  'nameColor',
  'namePlate',
  'accentColor',
  'profileGradient',
  'gradientPresetId',
  'gradientDirection',
  'gradientIsCustom',
  'gradientStops',
  'profileTheme',
  'avatarDecoration',
  'bannerDecoration',
  'communityTagText',
  'communityTagColor',
  'communityTagEmojiId',
  'communityTagEmojiUrl',
  'communityTagEmojiName',
  'communityTagEmojiAnimated',
  'profileRevision',
  'profileUpdatedAt',
];

export function hasNonDefaultAvatarCustomization(u: Partial<UserProfileData> | null | undefined): boolean {
  if (!u) return false;
  if ((u.profileRevision || 0) > 0) return true;
  if (u.avatarDecoration && u.avatarDecoration !== 'None') return true;
  if (u.bannerDecoration && u.bannerDecoration !== 'None') return true;
  if (u.displayFont && u.displayFont !== 'GG SANS') return true;
  if (u.nameEffect && u.nameEffect !== 'Solid' && u.nameEffect !== 'Gradient') return true;
  if (u.nameColor && normalizeNameColor(u.nameColor) !== '') return true;
  if (u.namePlate && u.namePlate !== 'None' && u.namePlate !== 'Liquid Sunset') return true;
  if (u.profileTheme && u.profileTheme !== 'light') return true;
  if (u.bannerUrl) return true;
  if (u.gradientIsCustom || (u.gradientStops && u.gradientStops.length >= 2)) return true;
  if (u.communityTagText || u.communityTagEmojiId || u.communityTagEmojiUrl) return true;
  if (u.avatarUrl && (u.avatarUrl.startsWith('/uploads/') || u.avatarUrl.startsWith('data:') || u.avatarUrl.includes('firebasestorage.googleapis.com'))) {
    return true;
  }
  return false;
}

/**
 * Protects avatar & profile customizations during background refreshes (`loadBootstrap`, WebSocket `user:updated`,
 * cold container stateless reconstruction, or cross-tab sync):
 * 1. Never allows an unhydrated cold-container placeholder (`incoming.needsVaultHydration`), an uncustomized
 *    default profile (`profileRevision === 0`), or an older `profileRevision` / `profileUpdatedAt` to overwrite
 *    a newer customized profile!
 * 2. Preserves any in-flight or queued local customization edits on top so the avatar never flickers or reverts.
 */
export function mergeFreshestUserProfile(
  current: UserProfileData | null | undefined,
  incoming: UserProfileData
): UserProfileData {
  if (!current || current.uid !== incoming.uid) {
    const entry = syncEntriesByUid.get(incoming.uid);
    const activePatch = { ...(entry?.inFlightPatch || {}), ...(entry?.pendingPatch || {}) };
    return applyPatchToUserProfile(incoming, activePatch);
  }

  let resolvedBase: UserProfileData;

  const incomingIsPlaceholder = Boolean(incoming.needsVaultHydration);
  const currentIsPlaceholder = Boolean(current.needsVaultHydration);
  const incomingIsDefaultUnversioned =
    (incoming.profileRevision || 0) === 0 && !hasNonDefaultAvatarCustomization(incoming);
  const currentHasCustomization =
    (current.profileRevision || 0) > 0 ||
    Boolean(current.profileUpdatedAt) ||
    hasNonDefaultAvatarCustomization(current);

  if (incomingIsPlaceholder && !currentIsPlaceholder) {
    // Incoming payload came from a recycled container before vault hydration finished — keep current customized avatar!
    resolvedBase = { ...incoming };
    for (const key of AVATAR_CUSTOMIZATION_FIELDS) {
      (resolvedBase as unknown as Record<string, unknown>)[key] = current[key];
    }
    resolvedBase.needsVaultHydration = false;
  } else if (incomingIsDefaultUnversioned && currentHasCustomization) {
    // Never let an uncustomized rev-0 default profile overwrite a customized user profile!
    resolvedBase = { ...incoming };
    for (const key of AVATAR_CUSTOMIZATION_FIELDS) {
      (resolvedBase as unknown as Record<string, unknown>)[key] = current[key];
    }
    resolvedBase.needsVaultHydration = current.needsVaultHydration;
  } else if (!incomingIsPlaceholder && currentIsPlaceholder) {
    resolvedBase = { ...current, ...incoming, needsVaultHydration: false };
    // Preserve full data-URI avatar/banner if incoming still lacked them
    if (!incoming.avatarUrl && current.avatarUrl?.startsWith('data:')) {
      resolvedBase.avatarUrl = current.avatarUrl;
    }
    if (!incoming.bannerUrl && current.bannerUrl?.startsWith('data:')) {
      resolvedBase.bannerUrl = current.bannerUrl;
    }
  } else {
    const freshness = compareRecoveryFreshness(incoming, current);
    if (freshness < 0 && currentHasCustomization) {
      // Current client state has a strictly newer confirmed customization than this stale response/WS event!
      resolvedBase = { ...incoming };
      for (const key of AVATAR_CUSTOMIZATION_FIELDS) {
        (resolvedBase as unknown as Record<string, unknown>)[key] = current[key];
      }
    } else {
      resolvedBase = { ...current, ...incoming };
    }
  }

  const entry = syncEntriesByUid.get(incoming.uid);
  if (entry) {
    if (
      typeof resolvedBase.profileRevision === 'number' &&
      resolvedBase.profileRevision > entry.highestConfirmedRevision
    ) {
      entry.highestConfirmedRevision = resolvedBase.profileRevision;
    }
    const localOverlay: ProfileCustomizationPatch = {
      ...(entry.inFlightPatch || {}),
      ...entry.pendingPatch,
    };
    if (Object.keys(localOverlay).length > 0) {
      resolvedBase = applyPatchToUserProfile(resolvedBase, localOverlay);
    }
  }

  return resolvedBase;
}

async function runSerializedSyncLoop(entry: PerUserSyncEntry): Promise<UserProfileData | null> {
  if (entry.activeFlight) {
    return entry.activeFlight;
  }

  entry.activeFlight = (async (): Promise<UserProfileData | null> => {
    let latestSaved: UserProfileData | null = entry.lastSavedProfile;
    try {
      while (true) {
        const hasPatchKeys = Object.keys(entry.pendingPatch).length > 0;
        if (!hasPatchKeys && !entry.needsFirestoreRetry) {
          break;
        }
        if (wasExplicitlyLoggedOut() || !getStoredToken()) {
          break;
        }

        if (hasPatchKeys) {
          const batchPatch: ProfileCustomizationPatch = { ...entry.pendingPatch };
          // If the user has an existing data-URI avatar/banner (omitted from stateless masto_st_v2 claims),
          // include it alongside incremental patches so a recycled container never has a blank avatarUrl!
          if (batchPatch.avatarUrl === undefined && entry.lastSavedProfile?.avatarUrl?.startsWith('data:')) {
            batchPatch.avatarUrl = entry.lastSavedProfile.avatarUrl;
          }
          if (batchPatch.bannerUrl === undefined && entry.lastSavedProfile?.bannerUrl?.startsWith('data:')) {
            batchPatch.bannerUrl = entry.lastSavedProfile.bannerUrl;
          }
          entry.pendingPatch = {};
          entry.inFlightPatch = batchPatch;
          entry.status = 'saving';
          entry.errorMessage = null;
          emitSyncState(entry);

          const clientNextRevision = entry.highestConfirmedRevision + 1;
          try {
            const res = await apiRequest<{
              user: UserProfileData;
              recoveryToken?: string;
              leanRecoveryToken?: string;
              sessionToken?: string;
            }>('/api/profile', {
              method: 'PATCH',
              body: JSON.stringify({
                ...batchPatch,
                clientRevision: clientNextRevision,
              }),
            });

            if (res.sessionToken && res.sessionToken.startsWith('masto_st_v2.')) {
              setStoredToken(res.sessionToken, true, false, {
                caller: 'avatarCustomizationSync:PATCH/api/profile',
                uid: res.user.uid,
              });
            }
            if (res.recoveryToken || res.leanRecoveryToken) {
              setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
              await saveRecoveryBundleToVault({
                fullRecoveryToken: res.recoveryToken,
                leanRecoveryToken: res.leanRecoveryToken,
                markActive: true,
              });
            }

            if (
              typeof res.user.profileRevision === 'number' &&
              res.user.profileRevision > entry.highestConfirmedRevision
            ) {
              entry.highestConfirmedRevision = res.user.profileRevision;
            }
            entry.lastSavedProfile = res.user;
            latestSaved = res.user;
            entry.inFlightPatch = null;

            // Also persist complete avatar configuration permanently in Firestore (when Firebase Auth is active)
            const fsRes = await syncProfileCustomizationToFirestore(res.user);
            if (!fsRes.synced && !fsRes.skipped) {
              entry.needsFirestoreRetry = true;
              writeDurablePendingPatch(entry.uid, entry.pendingPatch, true);
              entry.status = 'error';
              entry.errorMessage = 'Saved to session; cloud profile sync will retry.';
              emitConfirmedProfile(mergeFreshestUserProfile(res.user, res.user));
              emitSyncState(entry);
              break;
            }

            entry.needsFirestoreRetry = false;
            writeDurablePendingPatch(entry.uid, entry.pendingPatch, false);

            // Only emit confirmed profile if no newer pending key overrides it; mergeFreshestUserProfile overlays any newer pending keys
            emitConfirmedProfile(mergeFreshestUserProfile(res.user, res.user));

            if (Object.keys(entry.pendingPatch).length === 0) {
              entry.status = 'saved';
              entry.lastSavedAt = new Date().toISOString();
              entry.errorMessage = null;
              emitSyncState(entry);
              break;
            }
          } catch (err: unknown) {
            // Restore failed batch underneath any newer edits made while the request was in flight!
            entry.pendingPatch = {
              ...batchPatch,
              ...entry.pendingPatch,
            };
            entry.inFlightPatch = null;
            writeDurablePendingPatch(entry.uid, entry.pendingPatch, entry.needsFirestoreRetry);
            entry.status = 'error';
            entry.errorMessage =
              typeof navigator !== 'undefined' && navigator.onLine === false
                ? 'Offline — changes queued and will save automatically when reconnected.'
                : err instanceof Error
                ? err.message
                : 'Failed to save avatar customization.';
            emitSyncState(entry);
            break;
          }
        } else if (entry.needsFirestoreRetry && entry.lastSavedProfile) {
          entry.status = 'saving';
          entry.errorMessage = null;
          emitSyncState(entry);
          const fsRes = await syncProfileCustomizationToFirestore(entry.lastSavedProfile);
          if (fsRes.synced || fsRes.skipped) {
            entry.needsFirestoreRetry = false;
            writeDurablePendingPatch(entry.uid, entry.pendingPatch, false);
            entry.status = 'saved';
            entry.lastSavedAt = new Date().toISOString();
            entry.errorMessage = null;
            emitSyncState(entry);
          } else {
            entry.status = 'error';
            entry.errorMessage = fsRes.error || 'Cloud profile sync failed. Click Retry.';
            emitSyncState(entry);
          }
          break;
        }
      }
      return latestSaved;
    } finally {
      entry.activeFlight = null;
    }
  })();

  return entry.activeFlight;
}

export function queueAvatarCustomizationPatch(
  uid: string,
  baseUser: UserProfileData,
  patch: ProfileCustomizationPatch,
  opts?: { immediate?: boolean; debounceMs?: number }
): void {
  if (!uid || Object.keys(patch).length === 0) return;
  const entry = getOrCreateSyncEntry(uid);
  if (typeof baseUser.profileRevision === 'number' && baseUser.profileRevision > entry.highestConfirmedRevision) {
    entry.highestConfirmedRevision = baseUser.profileRevision;
  }
  if (!entry.lastSavedProfile) {
    entry.lastSavedProfile = baseUser;
  }

  entry.mutationSeq += 1;
  entry.pendingPatch = {
    ...entry.pendingPatch,
    ...patch,
  };
  entry.status = 'saving';
  entry.errorMessage = null;
  writeDurablePendingPatch(uid, entry.pendingPatch, entry.needsFirestoreRetry);

  // Immediately update live app-wide currentUser avatar/decorations so sidebar, chat & header reflect the user's choice with zero lag
  const optimistic = applyPatchToUserProfile(baseUser, {
    ...(entry.inFlightPatch || {}),
    ...entry.pendingPatch,
  });
  emitConfirmedProfile(optimistic);
  emitSyncState(entry);

  if (entry.debounceTimer) {
    clearTimeout(entry.debounceTimer);
    entry.debounceTimer = null;
  }

  if (opts?.immediate) {
    void runSerializedSyncLoop(entry);
    return;
  }

  const delay = opts?.debounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS;
  entry.debounceTimer = setTimeout(() => {
    entry.debounceTimer = null;
    void runSerializedSyncLoop(entry);
  }, delay);
}

/**
 * Flushes any pending debounced customization save immediately WITHOUT cancelling it.
 * Safe to call on ProfileView unmount / page navigation, tab hide, or explicit Save button click.
 */
export function flushAvatarCustomizationSave(uid?: string | null): Promise<UserProfileData | null> {
  if (uid) {
    const entry = getOrCreateSyncEntry(uid);
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = null;
    }
    return runSerializedSyncLoop(entry);
  }

  const promises: Array<Promise<UserProfileData | null>> = [];
  for (const entry of syncEntriesByUid.values()) {
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = null;
    }
    if (Object.keys(entry.pendingPatch).length > 0 || entry.needsFirestoreRetry || entry.activeFlight) {
      promises.push(runSerializedSyncLoop(entry));
    }
  }
  return promises.length > 0 ? promises[0] : Promise.resolve(null);
}

export function retryFailedAvatarCustomizationSave(
  uid: string,
  fallbackUser?: UserProfileData
): Promise<UserProfileData | null> {
  const entry = getOrCreateSyncEntry(uid);
  if (fallbackUser && !entry.lastSavedProfile) {
    entry.lastSavedProfile = fallbackUser;
  }
  if (entry.debounceTimer) {
    clearTimeout(entry.debounceTimer);
    entry.debounceTimer = null;
  }
  return runSerializedSyncLoop(entry);
}

export function discardPendingAvatarCustomization(uid: string): UserProfileData | null {
  const entry = getOrCreateSyncEntry(uid);
  if (entry.debounceTimer) {
    clearTimeout(entry.debounceTimer);
    entry.debounceTimer = null;
  }
  entry.pendingPatch = {};
  entry.needsFirestoreRetry = false;
  entry.errorMessage = null;
  entry.status = entry.lastSavedAt ? 'saved' : 'idle';
  writeDurablePendingPatch(uid, {}, false);
  emitSyncState(entry);
  if (entry.lastSavedProfile) {
    emitConfirmedProfile(entry.lastSavedProfile);
  }
  return entry.lastSavedProfile;
}

export function resumeDurableAvatarSyncForUser(user: UserProfileData): void {
  if (!user?.uid) return;
  const entry = getOrCreateSyncEntry(user.uid);
  if (typeof user.profileRevision === 'number' && user.profileRevision > entry.highestConfirmedRevision) {
    entry.highestConfirmedRevision = user.profileRevision;
  }
  if (!entry.lastSavedProfile) {
    entry.lastSavedProfile = user;
  }
  if (Object.keys(entry.pendingPatch).length > 0 || entry.needsFirestoreRetry) {
    void runSerializedSyncLoop(entry);
  }
}

export function reconcileRemoteConfirmedProfile(user: UserProfileData): void {
  if (!user?.uid) return;
  const entry = getOrCreateSyncEntry(user.uid);
  const incomingRev = typeof user.profileRevision === 'number' ? user.profileRevision : 0;
  if (incomingRev >= entry.highestConfirmedRevision) {
    entry.highestConfirmedRevision = incomingRev;
    if (Object.keys(entry.pendingPatch).length === 0 && !entry.inFlightPatch) {
      entry.lastSavedProfile = user;
    }
  }
}

export function getAvatarSaveSnapshot(uid: string): AvatarSaveSnapshot {
  return buildSnapshot(getOrCreateSyncEntry(uid));
}

export function subscribeAvatarSaveState(
  uid: string,
  listener: (snapshot: AvatarSaveSnapshot) => void
): () => void {
  const wrapped = (snap: AvatarSaveSnapshot) => {
    if (snap.uid === uid) {
      listener(snap);
    }
  };
  stateListeners.add(wrapped);
  listener(getAvatarSaveSnapshot(uid));
  return () => {
    stateListeners.delete(wrapped);
  };
}

export function subscribeAvatarProfileUpdates(
  listener: (user: UserProfileData) => void
): () => void {
  confirmedProfileListeners.add(listener);
  return () => {
    confirmedProfileListeners.delete(listener);
  };
}

// Automatically flush pending saves when tab hides or network reconnects
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void flushAvatarCustomizationSave();
  });
  window.addEventListener('pagehide', () => {
    void flushAvatarCustomizationSave();
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void flushAvatarCustomizationSave();
      }
    });
  }
}
