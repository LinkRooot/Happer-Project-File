import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  Calendar,
  Compass,
  Hash,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  MessageCircle,
  MessageSquare,
  Moon,
  PhoneCall,
  PhoneOff,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sliders,
  Sun,
  UserCheck,
  Users,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { RegionalWaitlistScreen, type GeoAccessStatus } from './components/RegionalWaitlistScreen';
import { BrandMark, StyledDisplayName, UserAvatar, VerifiedServerBadge } from './components/BrandMark';
import { ChatStage, type BannedCommunitySummary } from './components/ChatStage';
import { CommunityManagerModal } from './components/CommunityManagerModal';
import { ProfileView } from './components/ProfileView';
import {
  CreateCommunityModal,
  DiscoverView,
  EventsView,
  ForumChannelView,
  FriendsView,
  HomeView,
  NewConversationModal,
  NotificationsView,
  SavedMessagesView,
  UserInspectorModal,
} from './components/SecondaryViews';
import { AdminPanelView, SettingsView } from './components/SettingsAndAdminViews';
import { VoiceVideoRoom } from './components/VoiceVideoRoom';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { PublicPages } from './components/PublicPages';
import { HappingWorkspace } from './components/HappingWorkspace';
import { MessagesContextMenu, type RecentTargetEntry } from './components/MessagesContextMenu';
import { TwoFactorReminderModal } from './components/TwoFactorReminderModal';
import {
  buildAppUrl,
  getSafeNextPath,
  navigateTo,
  parseRoute,
  shouldShowTwoFactorReminderClient,
  syncBrowserUrl,
  type AdminRouteTab,
  type ParsedRoute,
} from './lib/router';
import {
  clearNotificationUnreadCount,
  incrementNotificationUnreadCount,
  initNotificationFocusListener,
  playNotificationSound,
} from './lib/notificationAudio';
import {
  ApiError,
  apiRequest,
  getActiveAuthMethod,
  getBestRecoveryBundle,
  getBestRecoveryToken,
  getStoredToken,
  recoverSessionSingleFlight,
  setStoredRecoveryToken,
  setStoredToken,
  wasExplicitlyLoggedOut,
} from './lib/api';
import {
  getActiveVaultUid,
  loadCachedWorkspaceSnapshot,
  saveCachedWorkspaceSnapshot,
} from './lib/accountVault';
import {
  flushAvatarCustomizationSave,
  mergeFreshestUserProfile,
  reconcileRemoteConfirmedProfile,
  resumeDurableAvatarSyncForUser,
  subscribeAvatarProfileUpdates,
} from './lib/avatarCustomizationSync';
import { logAuthDiagnostic } from './lib/authDiagnostics';
import {
  fetchCloudAccountSnapshot,
  signOutFirebase,
  subscribeFirebaseAuth,
  subscribeFirebaseIdToken,
  subscribeFirestoreUserProfile,
  waitForFirebaseAuthReady,
} from './lib/firebase';
import {
  canAccessChannel,
  canAccessServerSettings,
  isPlatformAdminEmail,
  resolveMemberRoleIcon,
} from './utils/permissions';
import type {
  AuditLogRecord,
  BotAccountItem,
  ChannelCategoryItem,
  ChannelItem,
  ChatMessage,
  CommunityEventItem,
  CommunityInviteItem,
  CommunityMemberRecord,
  CommunityPollItem,
  CommunityRole,
  CommunitySpace,
  CommunityTagItem,
  CustomEmojiItem,
  CustomStickerItem,
  DirectConversation,
  ForumPostItem,
  FriendRequestRecord,
  MessageThreadItem,
  ModerationAppealRecord,
  ModerationLogEntry,
  ModerationWarningRecord,
  NavigationSection,
  NotificationItem,
  SavedMessageRecord,
  StickerPackItem,
  UserProfileData,
  UserTagEmojiItem,
  VoiceParticipant,
  WebhookItem,
} from './types/mastodon';

interface BootstrapPayload {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  friendIds: string[];
  friendRequests: FriendRequestRecord[];
  blockedIds: string[];
  conversations: DirectConversation[];
  messages: ChatMessage[];
  threads: MessageThreadItem[];
  communities: CommunitySpace[];
  bannedCommunities?: BannedCommunitySummary[];
  communityMembers: CommunityMemberRecord[];
  communityTags: CommunityTagItem[];
  roles: CommunityRole[];
  categories: ChannelCategoryItem[];
  channels: ChannelItem[];
  invites: CommunityInviteItem[];
  events: CommunityEventItem[];
  polls: CommunityPollItem[];
  forumPosts: ForumPostItem[];
  webhooks: WebhookItem[];
  bots: BotAccountItem[];
  moderationLogs: ModerationLogEntry[];
  warnings?: ModerationWarningRecord[];
  appeals?: ModerationAppealRecord[];
  auditLogs?: AuditLogRecord[];
  notifications: NotificationItem[];
  savedMessages: SavedMessageRecord[];
  platformAnnouncements: { id: string; title: string; body: string; createdAt: string; authorId: string }[];
  voiceParticipants: VoiceParticipant[];
  globalEmojis?: CustomEmojiItem[];
  userTagEmojis?: UserTagEmojiItem[];
  stickerPacks?: StickerPackItem[];
  globalStickers?: CustomStickerItem[];
  recoveryToken?: string;
  leanRecoveryToken?: string;
}

interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'error' | 'success';
}

interface IncomingCallNotice {
  fromUid: string;
  fromName: string;
  roomId: string;
  withVideo: boolean;
}

const CommunityRailAvatar: React.FC<{
  comm: CommunitySpace;
  isSelected: boolean;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}> = ({ comm, isSelected, onClick, onContextMenu }) => {
  const [imgBroken, setImgBroken] = useState(false);

  useEffect(() => {
    setImgBroken(false);
  }, [comm.iconUrl]);

  return (
    <button
      type="button"
      data-testid={`server-rail-icon-${comm.id}`}
      title={comm.isVerified ? `${comm.name} · Verified Official` : comm.name}
      aria-label={`Community ${comm.name}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={`w-11 h-11 rounded-2xl font-bold text-xs text-white flex items-center justify-center transition-all shrink-0 overflow-hidden cursor-pointer ${
        isSelected
          ? 'ring-2 ring-[#FCCD31] ring-offset-2 ring-offset-white dark:ring-offset-neutral-900 scale-105'
          : 'opacity-90 hover:opacity-100'
      }`}
      style={{ backgroundColor: comm.accentColor || '#FCCD31' }}
    >
      {comm.iconUrl && !imgBroken ? (
        <img
          src={comm.iconUrl}
          alt={comm.name}
          referrerPolicy="no-referrer"
          onError={() => setImgBroken(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{comm.name.slice(0, 2).toUpperCase()}</span>
      )}
    </button>
  );
};

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mastodon_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [bootstrapping, setBootstrapping] = useState<boolean>(true);
  const [geoWaitlist, setGeoWaitlist] = useState<GeoAccessStatus | null>(null);
  const [workspace, setWorkspace] = useState<BootstrapPayload | null>(null);
  const [startupOfflinePending, setStartupOfflinePending] = useState<boolean>(false);
  const [retryingStartup, setRetryingStartup] = useState<boolean>(false);
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline'>('connected');

  // Navigation & Active Selection
  const [activeNav, setActiveNav] = useState<NavigationSection>('communities');
  const [activeCommunityId, setActiveCommunityId] = useState<string>('');
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [activeConversationId, setActiveConversationId] = useState<string>('');
  const [dmSearch, setDmSearch] = useState<string>('');

  // Voice / Video Call Room State
  const [activeVoiceRoom, setActiveVoiceRoom] = useState<{
    roomId: string;
    title: string;
    isStage: boolean;
    withVideo: boolean;
  } | null>(null);
  const [viewingVoiceStage, setViewingVoiceStage] = useState<boolean>(false);
  const [lastWebRtcSignal, setLastWebRtcSignal] = useState<{
    type: string;
    payload: Record<string, unknown>;
  } | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallNotice | null>(null);

  // Real-time typing map: targetId -> displayNames[]
  const [typingByTarget, setTypingByTarget] = useState<Record<string, string[]>>({});
  const typingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const typingNamesRef = useRef<Map<string, string>>(new Map());

  // Official URL routing state
  const [parsedRoute, setParsedRoute] = useState<ParsedRoute>(() =>
    typeof window !== 'undefined' ? parseRoute(window.location.pathname) : parseRoute('/app')
  );
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'account' | 'security' | 'appearance' | 'privacy' | 'notifications' | 'infrastructure'
  >('account');
  const [adminRouteTab, setAdminRouteTab] = useState<AdminRouteTab>('dashboard');
  const routeHydratedRef = useRef<boolean>(false);

  // Messages right-click / long-press context menu
  const [messagesCtxMenu, setMessagesCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Recent opened channels/conversations history
  const [recentTargets, setRecentTargets] = useState<RecentTargetEntry[]>([]);

  // 2FA protection reminder modal (every 3 days until enabled)
  const [twoFaDismissedLocal, setTwoFaDismissedLocal] = useState<string | null>(null);
  const [twoFaModalSuppressed, setTwoFaModalSuppressed] = useState<boolean>(false);

  // Responsive Drawers & Modals
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [showMemberSidebar, setShowMemberSidebar] = useState<boolean>(true);
  const [showCreateCommunity, setShowCreateCommunity] = useState<boolean>(false);
  const [showCommunityManager, setShowCommunityManager] = useState<boolean>(false);
  const [showNewConversation, setShowNewConversation] = useState<boolean>(false);
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [serverContextMenu, setServerContextMenu] = useState<{
    comm: CommunitySpace;
    x: number;
    y: number;
  } | null>(null);
  const [leavingServerId, setLeavingServerId] = useState<string | null>(null);
  const [showPrivacyPolicy, setShowPrivacyPolicy] = useState<boolean>(false);

  // Toast feedback
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const lastSyncIsoRef = useRef<string>(new Date().toISOString());
  const workspaceRef = useRef<BootstrapPayload | null>(null);
  workspaceRef.current = workspace;

  const pushToast = useCallback((text: string, tone: 'info' | 'error' | 'success' = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Sync Dark Mode class onto <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('mastodon_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage restrictions
    }
  }, [darkMode]);

  // Bind Discord-style notification sound and "Happer (1)" document title listener
  useEffect(() => {
    const unbind = initNotificationFocusListener('Happer');
    return unbind;
  }, []);

  useEffect(() => {
    clearNotificationUnreadCount();
  }, [activeChannelId, activeConversationId]);

  const resetClientViewState = useCallback(() => {
    setActiveNav('communities');
    setActiveCommunityId('');
    setActiveChannelId('');
    setActiveConversationId('');
    setDmSearch('');
    setActiveVoiceRoom(null);
    setViewingVoiceStage(false);
    setLastWebRtcSignal(null);
    setIncomingCall(null);
    setTypingByTarget({});
    setMobileDrawerOpen(false);
    setShowCreateCommunity(false);
    setShowCommunityManager(false);
    setShowNewConversation(false);
    setInspectedUserId(null);
    setServerContextMenu(null);
  }, []);

  const applyWorkspaceSelection = useCallback((data: BootstrapPayload) => {
    const myCommIds = new Set(
      data.communityMembers.filter((m) => m.uid === data.currentUser.uid).map((m) => m.communityId)
    );
    let savedLastCommId = '';
    try {
      savedLastCommId = localStorage.getItem(`mastodon_last_comm_${data.currentUser.uid}`) || '';
    } catch {
      // Ignore storage error
    }
    const ownedOrRecent =
      data.communities.find((c) => c.id === savedLastCommId && myCommIds.has(c.id)) ||
      data.communities.find((c) => c.ownerId === data.currentUser.uid && myCommIds.has(c.id)) ||
      data.communities.find((c) => myCommIds.has(c.id));

    if (ownedOrRecent) {
      setActiveCommunityId((prev) => {
        const validPrev = data.communities.some((c) => c.id === prev && myCommIds.has(c.id));
        const chosenId = validPrev ? prev : ownedOrRecent.id;
        const commChannels = data.channels
          .filter((ch) => ch.communityId === chosenId && ch.type !== 'voice' && ch.type !== 'stage')
          .sort((a, b) => a.position - b.position);
        const preferredChannel = commChannels.find((ch) => ch.type === 'text') || commChannels[0];
        if (preferredChannel) {
          setActiveChannelId((prevCh) =>
            data.channels.some((ch) => ch.id === prevCh && ch.communityId === chosenId)
              ? prevCh
              : preferredChannel.id
          );
        } else {
          setActiveChannelId('');
        }
        return chosenId;
      });
    } else {
      setActiveCommunityId('');
      setActiveChannelId('');
    }
    if (data.conversations[0]) {
      setActiveConversationId((prev) =>
        data.conversations.some((c) => c.id === prev) ? prev : data.conversations[0].id
      );
    } else {
      setActiveConversationId('');
    }
  }, []);

  const loadBootstrap = useCallback(
    async (opts?: { skipFinalizeBootstrapping?: boolean }): Promise<BootstrapPayload | null> => {
      let token = getStoredToken();
      if (!token && !wasExplicitlyLoggedOut()) {
        // Never wipe an active workspace when browser storage temporarily missed a token!
        // Run single-flight recovery first (Firebase / HMAC vault / HttpOnly cookie).
        const recovery = await recoverSessionSingleFlight('BOOTSTRAP_MISSING_TOKEN');
        if (recovery === 'recovered') {
          token = getStoredToken();
        } else if (recovery === 'transient_error' && workspaceRef.current) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setWsStatus('offline');
          }
          if (!opts?.skipFinalizeBootstrapping) {
            setBootstrapping(false);
          }
          return workspaceRef.current;
        }
      }

      if (!token) {
        setWorkspace(null);
        if (!opts?.skipFinalizeBootstrapping) {
          setBootstrapping(false);
        }
        return null;
      }
      try {
        const data = await apiRequest<BootstrapPayload>('/api/bootstrap');
        if (data.recoveryToken || data.leanRecoveryToken) {
          setStoredRecoveryToken(data.recoveryToken, data.leanRecoveryToken);
        }

        // Cache restoration to avoid created community / server disappearing
        const cachedSnap = await loadCachedWorkspaceSnapshot<BootstrapPayload>();
        let mergedCommunities = data.communities;
        let mergedChannels = data.channels;
        let mergedCategories = data.categories;
        let mergedRoles = data.roles;
        let mergedTags = data.communityTags;
        let mergedMembers = data.communityMembers;

        if (cachedSnap && cachedSnap.currentUser?.uid === data.currentUser.uid) {
          const missingOwnedComms = (cachedSnap.communities || []).filter(
            (cc) => cc.ownerId === data.currentUser.uid && !data.communities.some((dc) => dc.id === cc.id)
          );
          if (missingOwnedComms.length > 0) {
            mergedCommunities = [...data.communities, ...missingOwnedComms];
            const ownedCommIds = new Set(missingOwnedComms.map((c) => c.id));
            const missingChannels = (cachedSnap.channels || []).filter(
              (ch) => ownedCommIds.has(ch.communityId) && !data.channels.some((dc) => dc.id === ch.id)
            );
            mergedChannels = [...data.channels, ...missingChannels];
            const missingCats = (cachedSnap.categories || []).filter(
              (cat) => ownedCommIds.has(cat.communityId) && !data.categories.some((dc) => dc.id === cat.id)
            );
            mergedCategories = [...data.categories, ...missingCats];
            const missingRoles = (cachedSnap.roles || []).filter(
              (r) => ownedCommIds.has(r.communityId) && !data.roles.some((dr) => dr.id === r.id)
            );
            mergedRoles = [...data.roles, ...missingRoles];
            const missingTags = (cachedSnap.communityTags || []).filter(
              (t) => ownedCommIds.has(t.communityId) && !data.communityTags.some((dt) => dt.id === t.id)
            );
            mergedTags = [...data.communityTags, ...missingTags];
            const missingMembers = (cachedSnap.communityMembers || []).filter(
              (m) =>
                ownedCommIds.has(m.communityId) &&
                !data.communityMembers.some((dm) => dm.communityId === m.communityId && dm.uid === m.uid)
            );
            mergedMembers = [...data.communityMembers, ...missingMembers];

            // Re-sync with backend immediately
            const bundle = await getBestRecoveryBundle({ uid: data.currentUser.uid });
            if (bundle?.primaryToken) {
              void apiRequest('/api/vault/sync', {
                method: 'POST',
                body: JSON.stringify({ recoveryToken: bundle.primaryToken }),
              }).catch(() => {});
            }
          }
        }

        const safeMergedBootstrapCurrentUser = mergeFreshestUserProfile(
          workspaceRef.current?.currentUser,
          data.currentUser
        );
        const normalizedBootstrap: BootstrapPayload = {
          ...data,
          communities: mergedCommunities,
          channels: mergedChannels,
          categories: mergedCategories,
          roles: mergedRoles,
          communityTags: mergedTags,
          communityMembers: mergedMembers,
          currentUser: safeMergedBootstrapCurrentUser,
          users: {
            ...data.users,
            [safeMergedBootstrapCurrentUser.uid]: safeMergedBootstrapCurrentUser,
          },
        };
        if (!safeMergedBootstrapCurrentUser.needsVaultHydration) {
          void saveCachedWorkspaceSnapshot(normalizedBootstrap);
        }
        setStartupOfflinePending(false);
        lastSyncIsoRef.current = new Date().toISOString();
        setWorkspace((prev) => {
          // Only carry over optimistic messages if refreshing the exact same user account
          const isSameUser = prev?.currentUser.uid === data.currentUser.uid;
          const mergedCurrentUser = mergeFreshestUserProfile(prev?.currentUser, data.currentUser);
          const inflight = isSameUser
            ? (prev?.messages || []).filter(
                (m) =>
                  (m.deliveryStatus === 'sending' || m.deliveryStatus === 'failed') &&
                  !data.messages.some(
                    (sm) => sm.id === m.id || (m.clientTempId && sm.clientTempId === m.clientTempId)
                  )
              )
            : [];
          return {
            ...data,
            currentUser: mergedCurrentUser,
            users: {
              ...data.users,
              [mergedCurrentUser.uid]: mergedCurrentUser,
            },
            messages: inflight.length > 0 ? [...data.messages, ...inflight] : data.messages,
          };
        });
        applyWorkspaceSelection(normalizedBootstrap);
        return normalizedBootstrap;
      } catch (err: unknown) {
        if (err instanceof ApiError && err.code === 'REGIONAL_WAITLIST') {
          setGeoWaitlist({
            allowed: false,
            waitlistActive: true,
            countryCode: err.countryCode || 'UNKNOWN',
            countryName: err.countryName || 'International Region',
            allowedCountries: err.allowedCountries || ['Worldwide (All countries except Israel)'],
          });
          setStartupOfflinePending(false);
          return null;
        }
        // CRITICAL: Only sign out when recovery confirmed genuine session invalidation/revocation.
        // Never wipe an active session on HTTP 403, 429, 5xx, or temporary network interruptions!
        const isConfirmedInvalidAuth =
          err instanceof ApiError &&
          err.status === 401 &&
          (err.code === 'AUTH_SESSION_INVALID' ||
            err.code === 'SESSION_REVOKED' ||
            err.code === 'ACCOUNT_BANNED');

        if (isConfirmedInvalidAuth) {
          setStoredToken(null, true, false, {
            caller: 'App:loadBootstrap',
            reason: err instanceof ApiError ? err.code || 'confirmed_invalid_auth' : 'confirmed_invalid_auth',
            uid: workspaceRef.current?.currentUser.uid ?? getActiveVaultUid(),
          });
          setWorkspace(null);
        } else if (!wasExplicitlyLoggedOut()) {
          if (workspaceRef.current) {
            // Active session already loaded in memory — keep user logged in without interruption
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              setWsStatus('offline');
            }
            return workspaceRef.current;
          }
          const cached = await loadCachedWorkspaceSnapshot<BootstrapPayload>();
          if (cached && cached.currentUser?.uid) {
            setWorkspace((prev) => prev || cached);
            applyWorkspaceSelection(cached);
            setWsStatus('offline');
            setStartupOfflinePending(false);
            return cached;
          }
          setStartupOfflinePending(true);
        }
        return null;
      } finally {
        if (!opts?.skipFinalizeBootstrapping) {
          setBootstrapping(false);
        }
      }
    },
    [applyWorkspaceSelection]
  );

  const attemptSeamlessRehydrate = useCallback(
    async (explicitFbUser?: Awaited<ReturnType<typeof waitForFirebaseAuthReady>>): Promise<boolean> => {
      if (wasExplicitlyLoggedOut()) return false;
      const fbUser = explicitFbUser !== undefined ? explicitFbUser : await waitForFirebaseAuthReady();
      const activeUid = getActiveVaultUid();
      const activeMethod = getActiveAuthMethod();
      const fbMatchesActive =
        !activeUid ||
        (fbUser && fbUser.uid === activeUid) ||
        activeMethod === 'google';

      const recoveryBundle = await getBestRecoveryBundle({
        uid: activeUid || (fbMatchesActive ? fbUser?.uid : undefined) || undefined,
        identifier: fbMatchesActive ? fbUser?.email || undefined : undefined,
      });
      const recoveryToken = recoveryBundle.primaryToken;

      if (fbUser && fbMatchesActive) {
        try {
          const idToken = await fbUser.getIdToken();
          const cloudSnapshot = await fetchCloudAccountSnapshot(fbUser).catch(() => null);
          const syncRes = await apiRequest<{
            token: string;
            user: UserProfileData;
            recoveryToken?: string;
            leanRecoveryToken?: string;
          }>('/api/auth/firebase-sync', {
            method: 'POST',
            body: JSON.stringify({
              idToken,
              uid: fbUser.uid,
              firebaseUid: fbUser.uid,
              email: fbUser.email || '',
              displayName: fbUser.displayName || '',
              avatarUrl: fbUser.photoURL || '',
              photoURL: fbUser.photoURL || '',
              emailVerified: fbUser.emailVerified,
              recoveryToken: recoveryToken || undefined,
              mediaFallbackToken: recoveryBundle.mediaFallbackToken || undefined,
              cloudSnapshot: cloudSnapshot || undefined,
            }),
          });
          setStoredToken(syncRes.token, true, false, {
            caller: 'App:attemptSeamlessRehydrate:firebase-sync',
            method: 'google',
            uid: syncRes.user.uid,
          });
          if (syncRes.recoveryToken || syncRes.leanRecoveryToken) {
            setStoredRecoveryToken(syncRes.recoveryToken, syncRes.leanRecoveryToken);
          }
          return true;
        } catch (err: unknown) {
          if (!(err instanceof ApiError)) {
            // Network/transient failure while Firebase user exists — preserve session!
            setStartupOfflinePending(true);
          }
        }
      }

      if (recoveryToken) {
        try {
          const rehydRes = await apiRequest<{
            token: string;
            user: UserProfileData;
            recoveryToken?: string;
            leanRecoveryToken?: string;
          }>('/api/auth/session-rehydrate', {
            method: 'POST',
            body: JSON.stringify({
              recoveryToken,
              mediaFallbackToken: recoveryBundle.mediaFallbackToken || undefined,
            }),
          });
          setStoredToken(rehydRes.token, true, false, {
            caller: 'App:attemptSeamlessRehydrate:session-rehydrate',
            method: activeMethod || 'rehydrate',
            uid: rehydRes.user.uid,
          });
          if (rehydRes.recoveryToken || rehydRes.leanRecoveryToken) {
            setStoredRecoveryToken(rehydRes.recoveryToken, rehydRes.leanRecoveryToken);
          }
          return true;
        } catch (err: unknown) {
          if (!(err instanceof ApiError)) {
            setStartupOfflinePending(true);
          }
        }
      }

      // Check HttpOnly fallback cookie on `/api/auth/me`
      try {
        const cookieRes = await fetch('/api/auth/me', { credentials: 'include' });
        if (cookieRes.ok) {
          const meBody = await cookieRes.json().catch(() => ({}));
          if (typeof meBody?.sessionToken === 'string') {
            setStoredToken(meBody.sessionToken, true, false, {
              caller: 'App:attemptSeamlessRehydrate:cookie',
              uid: meBody?.user?.uid || activeUid,
            });
            return true;
          }
        }
      } catch {
        // Offline
      }
      return false;
    },
    []
  );

  const verifyRegionalGeoAccess = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/geo-access', { cache: 'no-store' });
      if (!res.ok) return true;
      const data = (await res.json()) as GeoAccessStatus;
      if (data && data.allowed === false) {
        setGeoWaitlist(data);
        return false;
      }
      setGeoWaitlist(null);
      return true;
    } catch {
      return true;
    }
  }, []);

  // 7-Step Persistent Startup Sequence (+ Regional IP Gate Check):
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      const allowedByGeo = await verifyRegionalGeoAccess();
      if (!allowedByGeo) {
        if (!cancelled) {
          setBootstrapping(false);
        }
        return;
      }

      const fbUser = await waitForFirebaseAuthReady();

      if (!getStoredToken() && !wasExplicitlyLoggedOut()) {
        await attemptSeamlessRehydrate(fbUser);
      }

      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1' && !getStoredToken() && !wasExplicitlyLoggedOut()) {
        try {
          const demoRecovery = await getBestRecoveryToken({ identifier: 'demo@mastodon.app' });
          const res = await apiRequest<{
            token: string;
            user: UserProfileData;
            recoveryToken?: string;
            leanRecoveryToken?: string;
          }>('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({
              identifier: 'demo@mastodon.app',
              password: 'Mastodon!2026',
              recoveryToken: demoRecovery || undefined,
            }),
          });
          setStoredToken(res.token, true);
          if (res.recoveryToken || res.leanRecoveryToken) {
            setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
          }
        } catch {
          // Fall back to standard AuthScreen if demo login fails
        }
      }

      let boot = await loadBootstrap({ skipFinalizeBootstrapping: true });
      if (!boot && !wasExplicitlyLoggedOut()) {
        const rehydrated = await attemptSeamlessRehydrate(fbUser);
        if (rehydrated) {
          boot = await loadBootstrap({ skipFinalizeBootstrapping: true });
        }
      }

      // If still no live bootstrap due to offline/transient error, check IndexedDB cached workspace
      if (!boot && !wasExplicitlyLoggedOut() && (fbUser || getStoredToken() || getActiveVaultUid())) {
        const cached = await loadCachedWorkspaceSnapshot<BootstrapPayload>(
          fbUser?.uid || getActiveVaultUid() || undefined
        );
        if (cached && cached.currentUser?.uid) {
          if (!cancelled) {
            setWorkspace(cached);
            applyWorkspaceSelection(cached);
            setWsStatus('offline');
            setStartupOfflinePending(false);
          }
        } else if (!navigator.onLine) {
          if (!cancelled) {
            setStartupOfflinePending(true);
          }
        }
      }

      if (!cancelled) {
        setBootstrapping(false);
      }

      // Non-blocking startup Firestore profile reconciliation when Firebase Auth is active
      // (ensures cross-device customizations apply immediately even when booting from a cached masto_st_v2 token)
      if (
        !cancelled &&
        boot?.currentUser &&
        fbUser &&
        (fbUser.uid === boot.currentUser.uid || fbUser.uid === boot.currentUser.firebaseUid)
      ) {
        void fetchCloudAccountSnapshot(fbUser)
          .then((cloudSnap) => {
            if (cancelled || !cloudSnap?.profile) return;
            const current = workspaceRef.current?.currentUser;
            if (!current || (current.uid !== fbUser.uid && current.firebaseUid !== fbUser.uid)) return;
            const candidate: UserProfileData = {
              ...current,
              ...cloudSnap.profile,
              uid: current.uid,
              needsVaultHydration: false,
            };
            const merged = mergeFreshestUserProfile(current, candidate);
            reconcileRemoteConfirmedProfile(merged);
            handleSyncCurrentUser(merged);
          })
          .catch(() => {});
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [attemptSeamlessRehydrate, applyWorkspaceSelection, loadBootstrap, verifyRegionalGeoAccess]);

  // Listen for late Firebase Auth restoration, automatic 1-hour ID token refreshes & browser network reconnection
  useEffect(() => {
    const isWaitlisted = Boolean(geoWaitlist && !geoWaitlist.allowed);
    const unsubAuth = subscribeFirebaseAuth((fbUser) => {
      if (isWaitlisted || !fbUser || wasExplicitlyLoggedOut() || workspace || bootstrapping) return;
      void (async () => {
        const ok = await attemptSeamlessRehydrate(fbUser);
        if (ok) {
          await loadBootstrap();
        }
      })();
    });

    const unsubIdToken = subscribeFirebaseIdToken(({ user: fbUser, idToken, permanentlyRevoked }) => {
      if (isWaitlisted || wasExplicitlyLoggedOut()) return;
      const currentWsUser = workspaceRef.current?.currentUser;
      const activeMethod = getActiveAuthMethod();
      const belongsToCurrentSession =
        !currentWsUser ||
        (fbUser && (fbUser.uid === currentWsUser.uid || fbUser.uid === currentWsUser.firebaseUid));

      if (permanentlyRevoked && belongsToCurrentSession && activeMethod === 'google') {
        setStoredToken(null, true, false, {
          caller: 'App:subscribeFirebaseIdToken',
          reason: 'firebase_google_account_disabled_or_deleted',
          uid: currentWsUser?.uid ?? fbUser?.uid ?? null,
        });
        setWorkspace(null);
        return;
      }
      // When Firebase silently refreshes the 1-hour ID token, never interrupt active UI;
      // only re-establish backend token if missing AND this Firebase user matches our active session.
      if (fbUser && idToken && belongsToCurrentSession && !getStoredToken() && !bootstrapping) {
        void (async () => {
          const ok = await attemptSeamlessRehydrate(fbUser);
          if (ok && !workspaceRef.current) {
            await loadBootstrap();
          }
        })();
      }
    });

    const handleOnline = () => {
      if (isWaitlisted || wasExplicitlyLoggedOut()) return;
      if (!workspace || startupOfflinePending || wsStatus === 'offline') {
        void (async () => {
          const allowed = await verifyRegionalGeoAccess();
          if (!allowed) return;
          if (!getStoredToken()) {
            await attemptSeamlessRehydrate();
          }
          await loadBootstrap();
        })();
      }
    };

    window.addEventListener('online', handleOnline);
    return () => {
      unsubAuth();
      unsubIdToken();
      window.removeEventListener('online', handleOnline);
    };
  }, [attemptSeamlessRehydrate, bootstrapping, geoWaitlist, loadBootstrap, startupOfflinePending, verifyRegionalGeoAccess, workspace, wsStatus]);

  // Optimistic Message Handlers for Instant UI Delivery
  const handleOptimisticSend = useCallback((optimisticMsg: ChatMessage) => {
    setWorkspace((prev) => {
      if (!prev) return prev;
      const existingIdx = prev.messages.findIndex(
        (m) =>
          m.id === optimisticMsg.id ||
          (optimisticMsg.clientTempId && m.clientTempId === optimisticMsg.clientTempId)
      );
      if (existingIdx >= 0) {
        const next = [...prev.messages];
        next[existingIdx] = optimisticMsg;
        return { ...prev, messages: next };
      }
      return { ...prev, messages: [...prev.messages, optimisticMsg] };
    });
  }, []);

  const handleReconcileMessage = useCallback((clientTempId: string, serverMsg: ChatMessage | null) => {
    setWorkspace((prev) => {
      if (!prev) return prev;
      if (!serverMsg) {
        return {
          ...prev,
          messages: prev.messages.filter((m) => m.id !== clientTempId && m.clientTempId !== clientTempId),
        };
      }
      const normalized: ChatMessage = { ...serverMsg, deliveryStatus: 'sent' };
      const alreadyHasReal = prev.messages.some((m) => m.id === normalized.id);
      if (alreadyHasReal) {
        return {
          ...prev,
          messages: prev.messages
            .filter((m) => !(m.id === clientTempId && m.id !== normalized.id))
            .map((m) => (m.id === normalized.id ? normalized : m)),
        };
      }
      const hasTemp = prev.messages.some((m) => m.id === clientTempId || m.clientTempId === clientTempId);
      if (hasTemp) {
        return {
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === clientTempId || m.clientTempId === clientTempId ? normalized : m
          ),
        };
      }
      return { ...prev, messages: [...prev.messages, normalized] };
    });
  }, []);

  const handleFailMessage = useCallback((clientTempId: string) => {
    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        messages: prev.messages.map((m) =>
          m.id === clientTempId || m.clientTempId === clientTempId ? { ...m, deliveryStatus: 'failed' } : m
        ),
      };
    });
  }, []);

  // Resilient WebSocket Connection with Exponential Backoff, Heartbeat, Dynamic Token Lookup & Delta Catch-up Sync
  useEffect(() => {
    const uid = workspace?.currentUser.uid;
    if (!uid || !getStoredToken()) return;

    let disposed = false;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const syncMissedMessages = async () => {
      try {
        const res = await apiRequest<{ messages: ChatMessage[]; serverTime: string }>(
          `/api/messages/sync?since=${encodeURIComponent(lastSyncIsoRef.current)}`
        );
        if (res.serverTime) lastSyncIsoRef.current = res.serverTime;
        if (res.messages?.length) {
          setWorkspace((prev) => {
            if (!prev) return prev;
            const merged = [...prev.messages];
            for (const incoming of res.messages) {
              const idx = merged.findIndex(
                (m) =>
                  m.id === incoming.id ||
                  (incoming.clientTempId &&
                    (m.clientTempId === incoming.clientTempId || m.id === incoming.clientTempId))
              );
              if (idx >= 0) {
                merged[idx] = { ...incoming, deliveryStatus: 'sent' };
              } else {
                merged.push({ ...incoming, deliveryStatus: 'sent' });
              }
            }
            return { ...prev, messages: merged };
          });
        }
      } catch {
        // Ignore transient sync errors
      }
    };

    const scheduleReconnect = () => {
      if (disposed || wasExplicitlyLoggedOut()) return;
      const delayMs = Math.min(8000, 1000 * Math.pow(2, reconnectAttempt));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delayMs);
    };

    const connect = async () => {
      if (disposed || wasExplicitlyLoggedOut()) return;
      let liveToken = getStoredToken();
      if (!liveToken) {
        const outcome = await recoverSessionSingleFlight();
        if (disposed) return;
        if (outcome === 'recovered') {
          liveToken = getStoredToken();
        } else if (outcome === 'revoked' || outcome === 'unrecoverable') {
          setStoredToken(null, true, false, {
            caller: 'App:wsConnectMissingToken',
            reason: outcome,
            uid,
          });
          setWorkspace(null);
          return;
        } else {
          setWsStatus(navigator.onLine === false ? 'offline' : 'reconnecting');
          scheduleReconnect();
          return;
        }
      }
      if (!liveToken) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(liveToken)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        const wasReconnect = reconnectAttempt > 0;
        reconnectAttempt = 0;
        setWsStatus('connected');
        if (wasReconnect) {
          void syncMissedMessages();
          void loadBootstrap();
        }
      };

      ws.onclose = (ev) => {
        if (disposed) return;
        wsRef.current = null;
        if (ev.code === 4003 && ev.reason === 'Account suspended') {
          setStoredToken(null, true, false, {
            caller: 'App:wsOnClose:4003',
            reason: 'ACCOUNT_BANNED',
            uid,
          });
          setWorkspace(null);
          return;
        }
        if (ev.code === 4001) {
          logAuthDiagnostic('HTTP_AUTH_RESPONSE', {
            uid,
            httpStatus: 4001,
            path: '/ws',
            code: ev.reason || '4001',
            actionTaken:
              ev.reason === 'SESSION_REVOKED' ? 'session_revoked_closing_workspace' : 'triggering_single_flight_recovery',
          });
          if (ev.reason === 'SESSION_REVOKED' || wasExplicitlyLoggedOut()) {
            setStoredToken(null, true, false, {
              caller: 'App:wsOnClose:4001',
              reason: ev.reason || 'SESSION_REVOKED',
              uid,
            });
            setWorkspace(null);
            return;
          }
          setWsStatus(navigator.onLine === false ? 'offline' : 'reconnecting');
          void (async () => {
            const outcome = await recoverSessionSingleFlight(ev.reason || undefined);
            if (disposed) return;
            if (outcome === 'recovered') {
              reconnectAttempt = 0;
              void connect();
            } else if (outcome === 'revoked' || outcome === 'unrecoverable') {
              setStoredToken(null, true, false, {
                caller: 'App:wsOnClose:recoveryFailed',
                reason: outcome,
                uid,
              });
              setWorkspace(null);
            } else {
              scheduleReconnect();
            }
          })();
          return;
        }
        setWsStatus(navigator.onLine === false ? 'offline' : 'reconnecting');
        scheduleReconnect();
      };

      ws.onerror = () => {
        // Handled cleanly by onclose
      };

      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as { type: string; payload: Record<string, unknown> };
          const { type, payload } = parsed;

          if (type === 'ws:ping') {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ws:pong', payload: {} }));
            }
            return;
          }

          if (
            type === 'webrtc:new-peer' ||
            type === 'webrtc:offer' ||
            type === 'webrtc:answer' ||
            type === 'webrtc:ice' ||
            type === 'webrtc:peer-left'
          ) {
            setLastWebRtcSignal({ type, payload });
            return;
          }

          if (type === 'call:incoming') {
            setIncomingCall(payload as unknown as IncomingCallNotice);
            return;
          }

          if (type === 'typing:start' || type === 'typing:stop') {
            const targetId = String(payload.targetId || '');
            const senderUid = String(payload.uid || '');
            const name = String(payload.displayName || 'Someone');
            if (senderUid !== uid && targetId) {
              const key = `${targetId}:${senderUid}`;
              const existingTimer = typingTimersRef.current.get(key);
              if (existingTimer) {
                clearTimeout(existingTimer);
                typingTimersRef.current.delete(key);
              }
              if (type === 'typing:stop') {
                typingNamesRef.current.delete(key);
                setTypingByTarget((prev) => {
                  const nextNames: string[] = [];
                  typingNamesRef.current.forEach((n, k) => {
                    if (k.startsWith(`${targetId}:`) && !nextNames.includes(n)) nextNames.push(n);
                  });
                  return { ...prev, [targetId]: nextNames };
                });
              } else {
                typingNamesRef.current.set(key, name);
                setTypingByTarget((prev) => {
                  const nextNames: string[] = [];
                  typingNamesRef.current.forEach((n, k) => {
                    if (k.startsWith(`${targetId}:`) && !nextNames.includes(n)) nextNames.push(n);
                  });
                  return { ...prev, [targetId]: nextNames };
                });
                const timeout = setTimeout(() => {
                  typingTimersRef.current.delete(key);
                  typingNamesRef.current.delete(key);
                  setTypingByTarget((prev) => {
                    const nextNames: string[] = [];
                    typingNamesRef.current.forEach((n, k) => {
                      if (k.startsWith(`${targetId}:`) && !nextNames.includes(n)) nextNames.push(n);
                    });
                    return { ...prev, [targetId]: nextNames };
                  });
                }, 4000);
                typingTimersRef.current.set(key, timeout);
              }
            }
            return;
          }

          if (type === 'member:removed' && String(payload.uid || '') === uid) {
            void loadBootstrap();
            return;
          }

          setWorkspace((prev) => {
            if (!prev) return prev;

            if (type === 'message:created') {
              const msg: ChatMessage = { ...(payload as unknown as ChatMessage), deliveryStatus: 'sent' };
              lastSyncIsoRef.current = msg.createdAt || new Date().toISOString();

              // Discord-like notification sound and document title "Happer (N)" counter
              if (msg.authorId !== prev.currentUser.uid) {
                const isViewingActive =
                  typeof document !== 'undefined' &&
                  document.hasFocus() &&
                  ((msg.targetType === 'channel' && msg.targetId === activeChannelId) ||
                    (msg.targetType === 'conversation' && msg.targetId === activeConversationId));
                if (!isViewingActive) {
                  playNotificationSound();
                  incrementNotificationUnreadCount();
                }
              }

              const existingIdx = prev.messages.findIndex(
                (m) =>
                  m.id === msg.id ||
                  (msg.clientTempId && (m.clientTempId === msg.clientTempId || m.id === msg.clientTempId))
              );
              if (existingIdx >= 0) {
                const updated = [...prev.messages];
                updated[existingIdx] = msg;
                return { ...prev, messages: updated };
              }
              return { ...prev, messages: [...prev.messages, msg] };
            }

            if (type === 'message:updated') {
              const msg = payload as unknown as ChatMessage;
              return {
                ...prev,
                messages: prev.messages.map((m) => (m.id === msg.id ? { ...msg, deliveryStatus: 'sent' } : m)),
              };
            }

            if (type === 'message:deleted') {
              const deletedId = String(payload.id || '');
              return {
                ...prev,
                messages: prev.messages.filter((m) => m.id !== deletedId),
              };
            }

            if (type === 'conversation:created') {
              const conv = payload as unknown as DirectConversation;
              if (prev.conversations.some((c) => c.id === conv.id)) return prev;
              return { ...prev, conversations: [conv, ...prev.conversations] };
            }

            if (type === 'conversation:updated') {
              const conv = payload as unknown as DirectConversation;
              return {
                ...prev,
                conversations: prev.conversations.map((c) => (c.id === conv.id ? conv : c)),
              };
            }

            if (type === 'notification:created') {
              const notif = payload as unknown as NotificationItem;
              if (prev.notifications.some((n) => n.id === notif.id)) return prev;
              return {
                ...prev,
                notifications: [notif, ...prev.notifications],
              };
            }

            if (type === 'user:presence') {
              const targetUid = String(payload.uid || '');
              const status = payload.status as UserProfileData['status'];
              if (!prev.users[targetUid]) return prev;
              return {
                ...prev,
                users: {
                  ...prev.users,
                  [targetUid]: { ...prev.users[targetUid], status },
                },
              };
            }

            if (type === 'user:updated') {
              const updatedUser = payload as unknown as UserProfileData;
              if (updatedUser.uid === prev.currentUser.uid) {
                const mergedSelf = mergeFreshestUserProfile(prev.currentUser, updatedUser);
                return {
                  ...prev,
                  currentUser: mergedSelf,
                  users: {
                    ...prev.users,
                    [updatedUser.uid]: mergedSelf,
                  },
                };
              }
              return {
                ...prev,
                users: {
                  ...prev.users,
                  [updatedUser.uid]: { ...(prev.users[updatedUser.uid] || updatedUser), ...updatedUser },
                },
              };
            }

            if (type === 'voice:participants') {
              return {
                ...prev,
                voiceParticipants: payload as unknown as VoiceParticipant[],
              };
            }

            if (type === 'poll:created') {
              const poll = payload as unknown as CommunityPollItem;
              if (prev.polls.some((p) => p.id === poll.id)) return prev;
              return { ...prev, polls: [poll, ...prev.polls] };
            }

            if (type === 'poll:updated') {
              const poll = payload as unknown as CommunityPollItem;
              return { ...prev, polls: prev.polls.map((p) => (p.id === poll.id ? poll : p)) };
            }

            if (type === 'poll:deleted') {
              const pollId = String(payload.id || '');
              return { ...prev, polls: prev.polls.filter((p) => p.id !== pollId) };
            }

            if (type === 'thread:created') {
              const th = payload as unknown as MessageThreadItem;
              if (prev.threads.some((t) => t.id === th.id)) return prev;
              return { ...prev, threads: [th, ...prev.threads] };
            }

            if (type === 'thread:updated') {
              const th = payload as unknown as MessageThreadItem;
              return { ...prev, threads: prev.threads.map((t) => (t.id === th.id ? th : t)) };
            }

            // Real-time Custom Emojis, Sticker Packs & Stickers
            if (type === 'emoji:created') {
              const emoji = payload as unknown as CustomEmojiItem;
              const cur = prev.globalEmojis || [];
              if (cur.some((e) => e.id === emoji.id)) return prev;
              return { ...prev, globalEmojis: [emoji, ...cur] };
            }
            if (type === 'emoji:updated') {
              const emoji = payload as unknown as CustomEmojiItem;
              const cur = prev.globalEmojis || [];
              return { ...prev, globalEmojis: cur.map((e) => (e.id === emoji.id ? emoji : e)) };
            }
            if (type === 'emoji:deleted') {
              const id = String(payload.id || '');
              return { ...prev, globalEmojis: (prev.globalEmojis || []).filter((e) => e.id !== id) };
            }
            if (type === 'stickerPack:created') {
              const pack = payload as unknown as StickerPackItem;
              const cur = prev.stickerPacks || [];
              if (cur.some((p) => p.id === pack.id)) return prev;
              return { ...prev, stickerPacks: [pack, ...cur] };
            }
            if (type === 'sticker:created') {
              const sticker = payload as unknown as CustomStickerItem;
              const cur = prev.globalStickers || [];
              if (cur.some((s) => s.id === sticker.id)) return prev;
              return { ...prev, globalStickers: [sticker, ...cur] };
            }
            if (type === 'sticker:updated') {
              const sticker = payload as unknown as CustomStickerItem;
              const cur = prev.globalStickers || [];
              return { ...prev, globalStickers: cur.map((s) => (s.id === sticker.id ? sticker : s)) };
            }
            if (type === 'sticker:deleted') {
              const id = String(payload.id || '');
              return { ...prev, globalStickers: (prev.globalStickers || []).filter((s) => s.id !== id) };
            }
            if (type === 'tagEmoji:created') {
              const emoji = payload as unknown as UserTagEmojiItem;
              if (emoji.uid !== prev.currentUser.uid) return prev;
              const cur = prev.userTagEmojis || [];
              if (cur.some((e) => e.id === emoji.id)) return prev;
              return { ...prev, userTagEmojis: [emoji, ...cur] };
            }
            if (type === 'tagEmoji:updated') {
              const emoji = payload as unknown as UserTagEmojiItem;
              const cur = prev.userTagEmojis || [];
              return {
                ...prev,
                userTagEmojis:
                  emoji.uid === prev.currentUser.uid
                    ? cur.map((e) => (e.id === emoji.id ? emoji : e))
                    : cur,
              };
            }
            if (type === 'tagEmoji:deleted') {
              const id = String(payload.id || '');
              return {
                ...prev,
                userTagEmojis: (prev.userTagEmojis || []).filter((e) => e.id !== id),
              };
            }
            if (type === 'tag:created') {
              const tag = payload as unknown as CommunityTagItem;
              if (prev.communityTags.some((t) => t.id === tag.id)) return prev;
              return { ...prev, communityTags: [...prev.communityTags, tag] };
            }
            if (type === 'tag:updated') {
              const tag = payload as unknown as CommunityTagItem;
              return {
                ...prev,
                communityTags: prev.communityTags.map((t) => (t.id === tag.id ? tag : t)),
              };
            }
            if (type === 'tag:deleted') {
              const id = String(payload.id || '');
              return {
                ...prev,
                communityTags: prev.communityTags.filter((t) => t.id !== id),
                communityMembers: prev.communityMembers.map((m) =>
                  m.tagId === id ? { ...m, tagId: undefined } : m
                ),
              };
            }

            // Real-time Community, Roles, Categories, Channels & Moderation
            if (type === 'community:created') {
              const rawPayload = payload as {
                community?: CommunitySpace;
                channels?: ChannelItem[];
                categories?: ChannelCategoryItem[];
                roles?: CommunityRole[];
                tag?: CommunityTagItem;
              };
              const comm = rawPayload.community || (payload as unknown as CommunitySpace);
              if (!comm?.id || prev.communities.some((c) => c.id === comm.id)) return prev;
              // Do not expose another user's private server unless we own it
              if (comm.visibility === 'private' && comm.ownerId !== prev.currentUser.uid) {
                return prev;
              }
              const newChs = Array.isArray(rawPayload.channels)
                ? rawPayload.channels.filter((ch) => !prev.channels.some((e) => e.id === ch.id))
                : [];
              const newCats = Array.isArray(rawPayload.categories)
                ? rawPayload.categories.filter((ct) => !prev.categories.some((e) => e.id === ct.id))
                : [];
              const newRoles = Array.isArray(rawPayload.roles)
                ? rawPayload.roles.filter((rl) => !prev.roles.some((e) => e.id === rl.id))
                : [];
              const newTag =
                rawPayload.tag && !prev.communityTags.some((t) => t.id === rawPayload.tag!.id)
                  ? [rawPayload.tag]
                  : [];
              const ownerMember: CommunityMemberRecord[] =
                comm.ownerId === prev.currentUser.uid &&
                !prev.communityMembers.some((m) => m.communityId === comm.id && m.uid === prev.currentUser.uid)
                  ? [
                      {
                        uid: prev.currentUser.uid,
                        communityId: comm.id,
                        baseRole: 'owner',
                        roleIds: [],
                        tagId: rawPayload.tag?.id,
                        joinedAt: comm.createdAt,
                      },
                    ]
                  : [];
              return {
                ...prev,
                communities: [...prev.communities, comm],
                channels: [...prev.channels, ...newChs],
                categories: [...prev.categories, ...newCats],
                roles: [...prev.roles, ...newRoles],
                communityTags: [...prev.communityTags, ...newTag],
                communityMembers: [...prev.communityMembers, ...ownerMember],
              };
            }
            if (type === 'community:updated') {
              const comm = payload as unknown as CommunitySpace;
              return {
                ...prev,
                communities: prev.communities.map((c) => (c.id === comm.id ? comm : c)),
              };
            }
            if (type === 'community:deleted') {
              const id = String(payload.id || '');
              return {
                ...prev,
                communities: prev.communities.filter((c) => c.id !== id),
                communityMembers: prev.communityMembers.filter((m) => m.communityId !== id),
                channels: prev.channels.filter((ch) => ch.communityId !== id),
                categories: prev.categories.filter((cat) => cat.communityId !== id),
                roles: prev.roles.filter((r) => r.communityId !== id),
                communityTags: prev.communityTags.filter((t) => t.communityId !== id),
                invites: prev.invites.filter((inv) => inv.communityId !== id),
                bots: prev.bots.filter((b) => b.communityId !== id),
                webhooks: prev.webhooks.filter((w) => w.communityId !== id),
              };
            }
            if (type === 'role:created') {
              const role = payload as unknown as CommunityRole;
              if (prev.roles.some((r) => r.id === role.id)) return prev;
              return { ...prev, roles: [...prev.roles, role] };
            }
            if (type === 'role:updated') {
              const role = payload as unknown as CommunityRole;
              return { ...prev, roles: prev.roles.map((r) => (r.id === role.id ? role : r)) };
            }
            if (type === 'role:deleted') {
              const id = String(payload.id || '');
              return { ...prev, roles: prev.roles.filter((r) => r.id !== id) };
            }
            if (type === 'roles:reordered') {
              const commId = String(payload.communityId || '');
              const updatedRoles = (payload.roles as CommunityRole[]) || [];
              if (!commId || updatedRoles.length === 0) return prev;
              return {
                ...prev,
                roles: [
                  ...prev.roles.filter((r) => r.communityId !== commId),
                  ...updatedRoles,
                ],
              };
            }
            if (type === 'category:created') {
              const cat = payload as unknown as ChannelCategoryItem;
              if (prev.categories.some((c) => c.id === cat.id)) return prev;
              return { ...prev, categories: [...prev.categories, cat] };
            }
            if (type === 'category:updated') {
              const cat = payload as unknown as ChannelCategoryItem;
              return { ...prev, categories: prev.categories.map((c) => (c.id === cat.id ? cat : c)) };
            }
            if (type === 'category:deleted') {
              const id = String(payload.id || '');
              return { ...prev, categories: prev.categories.filter((c) => c.id !== id) };
            }
            if (type === 'channel:created') {
              const ch = payload as unknown as ChannelItem;
              if (prev.channels.some((c) => c.id === ch.id)) return prev;
              return { ...prev, channels: [...prev.channels, ch] };
            }
            if (type === 'channel:updated') {
              const ch = payload as unknown as ChannelItem;
              return { ...prev, channels: prev.channels.map((c) => (c.id === ch.id ? ch : c)) };
            }
            if (type === 'channel:deleted') {
              const id = String(payload.id || '');
              return { ...prev, channels: prev.channels.filter((c) => c.id !== id) };
            }
            if (type === 'member:joined') {
              const mem = payload as unknown as CommunityMemberRecord;
              if (prev.communityMembers.some((m) => m.communityId === mem.communityId && m.uid === mem.uid)) {
                return prev;
              }
              return { ...prev, communityMembers: [...prev.communityMembers, mem] };
            }
            if (type === 'member:updated') {
              const mem = payload as unknown as CommunityMemberRecord;
              return {
                ...prev,
                communityMembers: prev.communityMembers.map((m) =>
                  m.communityId === mem.communityId && m.uid === mem.uid ? mem : m
                ),
              };
            }
            if (type === 'member:removed') {
              const commId = String(payload.communityId || '');
              const targetUid = String(payload.uid || '');
              return {
                ...prev,
                communityMembers: prev.communityMembers.filter(
                  (m) => !(m.communityId === commId && m.uid === targetUid)
                ),
              };
            }
            if (type === 'moderation:updated') {
              const log = payload.log as ModerationLogEntry | undefined;
              if (!log || prev.moderationLogs.some((l) => l.id === log.id)) return prev;
              return { ...prev, moderationLogs: [log, ...prev.moderationLogs] };
            }
            if (type === 'warning:updated') {
              const warn = payload as unknown as ModerationWarningRecord;
              const cur = prev.warnings || [];
              const exists = cur.some((w) => w.id === warn.id);
              return {
                ...prev,
                warnings: exists ? cur.map((w) => (w.id === warn.id ? warn : w)) : [warn, ...cur],
              };
            }
            if (type === 'appeal:created' || type === 'appeal:updated') {
              const appeal = payload as unknown as ModerationAppealRecord;
              const cur = prev.appeals || [];
              const exists = cur.some((a) => a.id === appeal.id);
              return {
                ...prev,
                appeals: exists ? cur.map((a) => (a.id === appeal.id ? appeal : a)) : [appeal, ...cur],
              };
            }

            return prev;
          });
        } catch {
          // Ignore malformed WS events
        }
      };
    };

    void connect();

    const onBrowserOffline = () => setWsStatus('offline');
    const onBrowserOnline = () => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        setWsStatus('reconnecting');
      }
    };
    window.addEventListener('offline', onBrowserOffline);
    window.addEventListener('online', onBrowserOnline);

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      window.removeEventListener('offline', onBrowserOffline);
      window.removeEventListener('online', onBrowserOnline);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [workspace?.currentUser.uid, loadBootstrap]);

  const sendWsEvent = useCallback((type: string, payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const handleNavigate = useCallback(
    (
      nav: NavigationSection,
      opts?: { communityId?: string; channelId?: string; conversationId?: string }
    ) => {
      setActiveNav(nav);
      setViewingVoiceStage(false);
      setMobileDrawerOpen(false);
      setInspectedUserId(null);
      if (nav !== 'communities' || (opts?.communityId && opts.communityId !== activeCommunityId)) {
        setShowCommunityManager(false);
      }
      if (opts?.communityId) {
        setActiveCommunityId(opts.communityId);
        if (workspace?.currentUser.uid) {
          try {
            localStorage.setItem(`mastodon_last_comm_${workspace.currentUser.uid}`, opts.communityId);
          } catch {
            // Ignore storage restriction
          }
        }
        if (opts.channelId) {
          setActiveChannelId(opts.channelId);
          if (workspace) {
            const comm = workspace.communities.find((c) => c.id === opts.communityId);
            const ch = workspace.channels.find((c) => c.id === opts.channelId);
            if (ch && comm) {
              setRecentTargets((prev) => {
                const next: RecentTargetEntry[] = [
                  {
                    targetType: 'channel' as const,
                    targetId: ch.id,
                    communityId: comm.id,
                    label: `#${ch.name}`,
                    subtitle: comm.name,
                    openedAt: Date.now(),
                  },
                  ...prev.filter((p) => !(p.targetType === 'channel' && p.targetId === ch.id)),
                ].slice(0, 12);
                try {
                  localStorage.setItem(`happer_recent_targets_${workspace.currentUser.uid}`, JSON.stringify(next));
                } catch {
                  // Ignore storage errors
                }
                return next;
              });
            }
          }
        } else if (workspace) {
          const chs = workspace.channels
            .filter((c) => c.communityId === opts.communityId && c.type !== 'voice' && c.type !== 'stage')
            .sort((a, b) => a.position - b.position);
          const preferred = chs.find((c) => c.type === 'text') || chs[0];
          if (preferred) setActiveChannelId(preferred.id);
        }
      }
      if (opts?.conversationId) {
        setActiveConversationId(opts.conversationId);
        void apiRequest(`/api/conversations/${opts.conversationId}`, {
          method: 'PATCH',
          body: JSON.stringify({ markRead: true }),
        }).catch(() => {});
      }
      if (nav === 'settings' && !settingsInitialTab) {
        setSettingsInitialTab('account');
      }
    },
    [workspace, settingsInitialTab, activeCommunityId]
  );

  // Sync URL route with popstate
  useEffect(() => {
    const syncRoute = () => {
      const next = parseRoute(window.location.pathname);
      if (next.kind === 'redirect' && next.redirectTo) {
        navigateTo(next.redirectTo, { replace: true });
        return;
      }
      setParsedRoute(next);
    };
    window.addEventListener('popstate', syncRoute);
    syncRoute();
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  // Load saved recent targets & 2FA dismissal cache per user
  useEffect(() => {
    const uid = workspace?.currentUser.uid;
    if (!uid) return;
    try {
      const savedRecent = localStorage.getItem(`happer_recent_targets_${uid}`);
      if (savedRecent) setRecentTargets(JSON.parse(savedRecent));
      const savedDismiss = localStorage.getItem(`happer_2fa_dismiss_${uid}`);
      setTwoFaDismissedLocal(savedDismiss);
    } catch {
      // Ignore storage errors
    }
  }, [workspace?.currentUser.uid]);

  // Redirect unauthenticated visitors on protected routes to /login?next=<path>
  useEffect(() => {
    if (bootstrapping || workspace) return;
    if (parsedRoute.requiresAuth) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      syncBrowserUrl(`/login?next=${next}`, { replace: true });
      setParsedRoute(parseRoute('/login'));
    }
  }, [bootstrapping, workspace, parsedRoute.requiresAuth]);

  // Apply parsed URL route to workspace state when authenticated
  useEffect(() => {
    if (!workspace) {
      routeHydratedRef.current = false;
      return;
    }
    if (parsedRoute.kind === 'logout') {
      void handleLogout().finally(() => navigateTo('/login', { replace: true }));
      return;
    }
    if (
      parsedRoute.kind === 'public' &&
      (parsedRoute.publicPage === 'login' || parsedRoute.publicPage === 'signup')
    ) {
      routeHydratedRef.current = true;
      navigateTo(getSafeNextPath(window.location.search), { replace: true });
      return;
    }
    if (parsedRoute.kind !== 'app') {
      routeHydratedRef.current = true;
      return;
    }
    const section = parsedRoute.appSection;
    if (section === 'happing') {
      setActiveNav('happing');
    } else if (section === 'friends') {
      setActiveNav('friends');
    } else if (section === 'discover') {
      setActiveNav('discover');
    } else if (section === 'messages') {
      setActiveNav('dms');
    } else if (section === 'notifications' || section === 'activity') {
      setActiveNav('notifications');
    } else if (section === 'admin') {
      if (parsedRoute.params.adminTab) setAdminRouteTab(parsedRoute.params.adminTab);
      setActiveNav('admin');
    } else if (section === 'user-me') {
      setActiveNav('profile');
    } else if (section === 'user-profile' && parsedRoute.params.userId) {
      setInspectedUserId(parsedRoute.params.userId);
    } else if (section === 'settings') {
      const t = parsedRoute.params.settingsTab;
      if (t === 'security') setSettingsInitialTab('security');
      else if (t === 'privacy') setSettingsInitialTab('privacy');
      else if (t === 'appearance') setSettingsInitialTab('appearance');
      else if (t === 'notifications') setSettingsInitialTab('notifications');
      else if (t === 'connections' || t === 'billing') setSettingsInitialTab('infrastructure');
      else setSettingsInitialTab('account');
      setActiveNav('settings');
    } else if (section === 'channel' || section === 'thread') {
      if (parsedRoute.params.serverId) setActiveCommunityId(parsedRoute.params.serverId);
      if (parsedRoute.params.channelId) setActiveChannelId(parsedRoute.params.channelId);
      if (parsedRoute.params.channelName && !parsedRoute.params.channelId) {
        const match = workspace.channels.find(
          (c) => c.name.toLowerCase() === parsedRoute.params.channelName?.toLowerCase()
        );
        if (match) {
          setActiveCommunityId(match.communityId);
          setActiveChannelId(match.id);
        }
      }
      setViewingVoiceStage(false);
      setActiveNav('communities');
    } else if (
      section === 'server' ||
      section === 'server-settings' ||
      section === 'server-members' ||
      section === 'server-invites' ||
      section === 'server-roles' ||
      section === 'server-boost'
    ) {
      if (parsedRoute.params.serverId) {
        setActiveCommunityId(parsedRoute.params.serverId);
        setViewingVoiceStage(false);
        setActiveNav('communities');
        if (section !== 'server') setShowCommunityManager(true);
      }
    } else if (section === 'dm' && parsedRoute.params.userId) {
      const existing = workspace.conversations.find(
        (d) =>
          d.id === parsedRoute.params.userId ||
          (d.type === 'dm' && d.memberIds.includes(parsedRoute.params.userId!))
      );
      if (existing) {
        setActiveConversationId(existing.id);
      }
      setViewingVoiceStage(false);
      setActiveNav('dms');
    } else if (section === 'group' && parsedRoute.params.groupId) {
      setActiveConversationId(parsedRoute.params.groupId);
      setViewingVoiceStage(false);
      setActiveNav('dms');
    } else if ((section === 'call' || section === 'stage') && (parsedRoute.params.callId || parsedRoute.params.stageId)) {
      const roomId = parsedRoute.params.callId || parsedRoute.params.stageId || '';
      const ch = workspace.channels.find((c) => c.id === roomId);
      setActiveVoiceRoom({
        roomId,
        title: ch?.name || (section === 'stage' ? 'Stage Room' : 'Voice Call'),
        isStage: section === 'stage' || ch?.type === 'stage',
        withVideo: false,
      });
      setViewingVoiceStage(true);
    } else if (section === 'home') {
      setViewingVoiceStage(false);
      setActiveNav('home');
    }
    routeHydratedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsedRoute, Boolean(workspace)]);

  // Single source-of-truth outbound URL slug sync whenever app view/entity changes
  useEffect(() => {
    if (!workspace || !routeHydratedRef.current) return;
    // Do not overwrite explicit public info/marketing pages while viewing them
    if (
      parsedRoute.kind === 'public' &&
      parsedRoute.publicPage &&
      parsedRoute.publicPage !== 'login' &&
      parsedRoute.publicPage !== 'signup' &&
      parsedRoute.publicPage !== 'landing'
    ) {
      return;
    }
    const activeConv = workspace.conversations.find((c) => c.id === activeConversationId);
    const otherUid =
      activeConv && activeConv.type === 'dm'
        ? activeConv.memberIds.find((id) => id !== workspace.currentUser.uid)
        : undefined;
    const nextUrl = buildAppUrl({
      nav: activeNav,
      communityId: activeCommunityId || undefined,
      channelId: activeChannelId || undefined,
      conversationId: activeConversationId || undefined,
      conversationType: activeConv?.type,
      otherUserId: otherUid,
      settingsTab: settingsInitialTab,
      adminTab: adminRouteTab,
      communityManagerOpen: showCommunityManager,
      voiceRoomId: activeVoiceRoom?.roomId,
      voiceIsStage: activeVoiceRoom?.isStage,
      viewingVoiceStage,
      inspectedUserId,
    });
    syncBrowserUrl(nextUrl, { replace: window.location.pathname === '/' });
  }, [
    workspace,
    parsedRoute.kind,
    parsedRoute.publicPage,
    activeNav,
    activeCommunityId,
    activeChannelId,
    activeConversationId,
    settingsInitialTab,
    adminRouteTab,
    showCommunityManager,
    activeVoiceRoom?.roomId,
    activeVoiceRoom?.isStage,
    viewingVoiceStage,
    inspectedUserId,
  ]);

  const handleStartDmWithUser = useCallback(
    async (targetUid: string) => {
      try {
        const res = await apiRequest<{ conversation: DirectConversation }>('/api/conversations', {
          method: 'POST',
          body: JSON.stringify({ type: 'dm', memberIds: [targetUid] }),
        });
        await loadBootstrap();
        handleNavigate('dms', { conversationId: res.conversation.id });
      } catch (err: unknown) {
        pushToast(err instanceof Error ? err.message : 'Unable to start conversation.', 'error');
      }
    },
    [loadBootstrap, handleNavigate, pushToast]
  );

  const handleStartCall = useCallback(
    (roomId: string, withVideo: boolean, inviteTargetUid?: string, customTitle?: string, isStage = false) => {
      setActiveVoiceRoom({
        roomId,
        title: customTitle || 'Live Call',
        isStage,
        withVideo,
      });
      setViewingVoiceStage(true);
      if (inviteTargetUid) {
        sendWsEvent('call:invite', { targetUid: inviteTargetUid, roomId, withVideo });
        pushToast('Ringing recipient via WebRTC signaling...', 'info');
      }
    },
    [sendWsEvent, pushToast]
  );

  const handleLogout = useCallback(async () => {
    // Flush any pending debounced avatar customization BEFORE snapshotting & ending session
    try {
      await flushAvatarCustomizationSave(workspaceRef.current?.currentUser.uid);
    } catch {
      // Ignore network errors while flushing
    }
    // Commit latest full account + media snapshot into the persistent IndexedDB vault BEFORE ending session
    try {
      const snap = await apiRequest<{ recoveryToken?: string; leanRecoveryToken?: string }>(
        '/api/auth/recovery-bundle'
      );
      if (snap.recoveryToken || snap.leanRecoveryToken) {
        setStoredRecoveryToken(snap.recoveryToken, snap.leanRecoveryToken);
      }
    } catch {
      // Ignore network errors while snapshotting before logout
    }
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors during logout
    }
    await signOutFirebase('App:handleLogout', 'user_clicked_logout');
    wsRef.current?.close();
    wsRef.current = null;
    setStoredToken(null, true, true, {
      caller: 'App:handleLogout',
      reason: 'user_clicked_logout',
      uid: workspaceRef.current?.currentUser.uid ?? getActiveVaultUid(),
    });
    setStartupOfflinePending(false);
    resetClientViewState();
    setWorkspace(null);
  }, [resetClientViewState]);

  const handleSyncCurrentUser = useCallback((updated: UserProfileData) => {
    setWorkspace((prev) => {
      if (!prev) return prev;
      const merged =
        updated.uid === prev.currentUser.uid
          ? mergeFreshestUserProfile(prev.currentUser, updated)
          : updated;
      const nextWorkspace: BootstrapPayload = {
        ...prev,
        currentUser: merged,
        users: { ...prev.users, [merged.uid]: merged },
      };
      void saveCachedWorkspaceSnapshot(nextWorkspace);
      return nextWorkspace;
    });
  }, []);

  // Subscribe to lifecycle-independent avatar autosave updates + cold-container vault hydration events
  useEffect(() => {
    const unsubAvatar = subscribeAvatarProfileUpdates((updated) => {
      handleSyncCurrentUser(updated);
    });
    const onVaultHydrated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ user?: UserProfileData }>).detail;
      if (detail?.user) {
        handleSyncCurrentUser(detail.user);
      }
      void loadBootstrap({ skipFinalizeBootstrapping: true });
    };
    window.addEventListener('mastodon:vault-hydrated', onVaultHydrated);
    return () => {
      unsubAvatar();
      window.removeEventListener('mastodon:vault-hydrated', onVaultHydrated);
    };
  }, [handleSyncCurrentUser, loadBootstrap]);

  // Resume any durable offline/queued avatar saves and listen for cross-device Firestore customization updates
  useEffect(() => {
    const currentUser = workspaceRef.current?.currentUser;
    if (!currentUser?.uid) return;
    resumeDurableAvatarSyncForUser(currentUser);
    const firestoreUid = currentUser.firebaseUid || currentUser.uid;
    const unsubFirestoreProfile = subscribeFirestoreUserProfile(firestoreUid, (remotePatch) => {
      setWorkspace((prev) => {
        if (!prev || !prev.currentUser) return prev;
        if (prev.currentUser.uid !== currentUser.uid) return prev;
        const candidate: UserProfileData = {
          ...prev.currentUser,
          ...remotePatch,
          uid: prev.currentUser.uid,
          needsVaultHydration: false,
        };
        const merged = mergeFreshestUserProfile(prev.currentUser, candidate);
        reconcileRemoteConfirmedProfile(merged);
        if (
          merged.profileRevision === prev.currentUser.profileRevision &&
          merged.profileUpdatedAt === prev.currentUser.profileUpdatedAt &&
          merged.avatarUrl === prev.currentUser.avatarUrl &&
          merged.avatarDecoration === prev.currentUser.avatarDecoration &&
          merged.bannerUrl === prev.currentUser.bannerUrl &&
          merged.displayFont === prev.currentUser.displayFont &&
          merged.nameEffect === prev.currentUser.nameEffect &&
          (merged.nameColor || '') === (prev.currentUser.nameColor || '') &&
          merged.namePlate === prev.currentUser.namePlate &&
          merged.profileGradient === prev.currentUser.profileGradient
        ) {
          return prev;
        }
        const nextWorkspace: BootstrapPayload = {
          ...prev,
          currentUser: merged,
          users: { ...prev.users, [merged.uid]: merged },
        };
        void saveCachedWorkspaceSnapshot(nextWorkspace);
        return nextWorkspace;
      });
    });
    return () => {
      unsubFirestoreProfile();
    };
  }, [workspace?.currentUser.uid, workspace?.currentUser.firebaseUid]);

  // Close server right-click context menu on Escape, outside click, scroll, or window resize
  useEffect(() => {
    if (!serverContextMenu) return;
    const closeMenu = () => setServerContextMenu(null);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') closeMenu();
    };
    window.addEventListener('pointerdown', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    return () => {
      window.removeEventListener('pointerdown', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [serverContextMenu]);

  // Derived Workspace Collections
  const joinedCommunities = useMemo(() => {
    if (!workspace) return [];
    const ids = new Set(
      workspace.communityMembers
        .filter((m) => m.uid === workspace.currentUser.uid)
        .map((m) => m.communityId)
    );
    return workspace.communities.filter((c) => ids.has(c.id));
  }, [workspace]);

  const activeCommunity = useMemo(
    () => joinedCommunities.find((c) => c.id === activeCommunityId) || joinedCommunities[0],
    [joinedCommunities, activeCommunityId]
  );

  const handleLeaveCommunity = useCallback(
    async (comm: CommunitySpace) => {
      if (!workspaceRef.current || leavingServerId) return;
      const myUid = workspaceRef.current.currentUser.uid;
      setServerContextMenu(null);
      setLeavingServerId(comm.id);
      try {
        const res = await apiRequest<{
          left: boolean;
          recoveryToken?: string;
          leanRecoveryToken?: string;
        }>(`/api/communities/${comm.id}/leave`, {
          method: 'POST',
        });
        if (res.recoveryToken || res.leanRecoveryToken) {
          setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
        }
        const remainingIds = new Set(
          workspaceRef.current.communityMembers
            .filter((m) => m.uid === myUid && m.communityId !== comm.id)
            .map((m) => m.communityId)
        );
        const remainingJoined = workspaceRef.current.communities.filter((c) => remainingIds.has(c.id));
        setWorkspace((prev) =>
          prev
            ? {
                ...prev,
                communityMembers: prev.communityMembers.filter(
                  (m) => !(m.communityId === comm.id && m.uid === myUid)
                ),
              }
            : prev
        );
        if (activeCommunityId === comm.id || activeCommunity?.id === comm.id) {
          if (remainingJoined.length > 0) {
            const nextComm = remainingJoined[0];
            setActiveCommunityId(nextComm.id);
            const nextChs = workspaceRef.current.channels
              .filter((c) => c.communityId === nextComm.id && c.type !== 'voice' && c.type !== 'stage')
              .sort((a, b) => a.position - b.position);
            const preferred = nextChs.find((c) => c.type === 'text') || nextChs[0];
            setActiveChannelId(preferred ? preferred.id : '');
          } else {
            setActiveCommunityId('');
            setActiveChannelId('');
            if (activeNav === 'communities') {
              setActiveNav('discover');
            }
          }
        }
        await loadBootstrap({ skipFinalizeBootstrapping: true });
        pushToast(`Left ${comm.name}.`, 'info');
      } catch (err: unknown) {
        pushToast(err instanceof Error ? err.message : 'Unable to leave server.', 'error');
      } finally {
        setLeavingServerId(null);
      }
    },
    [leavingServerId, activeCommunityId, activeCommunity?.id, activeNav, loadBootstrap, pushToast]
  );

  const activeCommunityMember = useMemo(
    () =>
      workspace?.communityMembers.find(
        (m) => m.communityId === activeCommunity?.id && m.uid === workspace.currentUser.uid
      ),
    [workspace, activeCommunity]
  );

  const activeCommunityRoles = useMemo(
    () =>
      (workspace?.roles.filter((r) => r.communityId === activeCommunity?.id) || []).sort(
        (a, b) => b.position - a.position
      ),
    [workspace, activeCommunity]
  );

  const canManageActiveServer = useMemo(
    () =>
      canAccessServerSettings(
        workspace?.currentUser.uid,
        activeCommunityMember,
        activeCommunity,
        activeCommunityRoles
      ),
    [workspace?.currentUser.uid, activeCommunityMember, activeCommunity, activeCommunityRoles]
  );

  useEffect(() => {
    if (showCommunityManager && !canManageActiveServer) {
      setShowCommunityManager(false);
    }
  }, [showCommunityManager, canManageActiveServer]);

  const activeCommunityCategories = useMemo(
    () =>
      (workspace?.categories.filter((cat) => cat.communityId === activeCommunity?.id) || []).sort(
        (a, b) => a.position - b.position
      ),
    [workspace, activeCommunity]
  );

  const accessibleChannels = useMemo(() => {
    if (!workspace || !activeCommunity) return [];
    return workspace.channels
      .filter((ch) => {
        if (ch.communityId !== activeCommunity.id) return false;
        const cat = activeCommunityCategories.find((c) => c.id === ch.categoryId);
        return canAccessChannel(activeCommunityMember, activeCommunity.ownerId, activeCommunityRoles, ch, cat);
      })
      .sort((a, b) => a.position - b.position);
  }, [workspace, activeCommunity, activeCommunityMember, activeCommunityRoles, activeCommunityCategories]);

  const activeChannel = useMemo(
    () => accessibleChannels.find((ch) => ch.id === activeChannelId) || accessibleChannels[0],
    [accessibleChannels, activeChannelId]
  );

  const activeChannelCategory = useMemo(
    () => activeCommunityCategories.find((cat) => cat.id === activeChannel?.categoryId),
    [activeCommunityCategories, activeChannel]
  );

  const activeConversation = useMemo(
    () =>
      workspace?.conversations.find((c) => c.id === activeConversationId) || workspace?.conversations[0],
    [workspace, activeConversationId]
  );

  const sortedConversations = useMemo(() => {
    if (!workspace) return [];
    const uid = workspace.currentUser.uid;
    const q = dmSearch.trim().toLowerCase();
    return workspace.conversations
      .filter((c) => {
        if (!q) return true;
        const otherId = c.memberIds.find((id) => id !== uid);
        const other = otherId ? workspace.users[otherId] : undefined;
        return (
          c.name.toLowerCase().includes(q) ||
          (other &&
            (other.displayName.toLowerCase().includes(q) || other.username.toLowerCase().includes(q)))
        );
      })
      .slice()
      .sort((a, b) => {
        const aPin = a.pinnedBy.includes(uid) ? 1 : 0;
        const bPin = b.pinnedBy.includes(uid) ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        return b.lastMessageAt.localeCompare(a.lastMessageAt);
      });
  }, [workspace, dmSearch]);

  const allForwardDestinations = useMemo(() => {
    if (!workspace) return [];
    const dmItems = workspace.conversations.map((c) => {
      const otherId = c.memberIds.find((id) => id !== workspace.currentUser.uid);
      const other = otherId ? workspace.users[otherId] : undefined;
      return {
        id: c.id,
        type: 'conversation' as const,
        label: c.type === 'group' ? `Group: ${c.name}` : `DM: ${other?.displayName || c.name}`,
      };
    });
    const chItems = workspace.channels
      .filter((ch) => ch.type === 'text' || ch.type === 'media')
      .map((ch) => {
        const comm = workspace.communities.find((c) => c.id === ch.communityId);
        return {
          id: ch.id,
          type: 'channel' as const,
          label: `${comm?.name || 'Community'} / #${ch.name}`,
        };
      });
    return [...dmItems, ...chItems];
  }, [workspace]);

  const unreadNotificationsCount = useMemo(
    () => workspace?.notifications.filter((n) => !n.read).length || 0,
    [workspace]
  );

  const totalUnreadDms = useMemo(() => {
    if (!workspace) return 0;
    const uid = workspace.currentUser.uid;
    return workspace.conversations.reduce((sum, c) => sum + (c.unreadCountBy[uid] || 0), 0);
  }, [workspace]);

  if (bootstrapping) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[#FFFDFB] dark:bg-neutral-950">
        <BrandMark size="lg" />
        <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
          Initializing Happer workspace...
        </p>
      </div>
    );
  }

  if (geoWaitlist && !geoWaitlist.allowed) {
    return (
      <RegionalWaitlistScreen
        geo={geoWaitlist}
        darkMode={darkMode}
        onToggleDarkMode={() => {
          setDarkMode((prev) => {
            const next = !prev;
            try {
              localStorage.setItem('mastodon_theme', next ? 'dark' : 'light');
            } catch {
              // Ignore storage restrictions
            }
            return next;
          });
        }}
        onRecheckAccess={async () => {
          const allowed = await verifyRegionalGeoAccess();
          if (allowed) {
            setBootstrapping(true);
            const fbUser = await waitForFirebaseAuthReady();
            if (!getStoredToken() && !wasExplicitlyLoggedOut()) {
              await attemptSeamlessRehydrate(fbUser);
            }
            await loadBootstrap();
          }
        }}
      />
    );
  }

  if (!workspace && startupOfflinePending && !wasExplicitlyLoggedOut()) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[#FFFDFB] dark:bg-neutral-950">
        <div className="w-full max-w-md rounded-3xl liquid-glass p-6 text-center space-y-4 border border-neutral-200/80 dark:border-white/10">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] flex items-center justify-center">
            <WifiOff className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
              Reconnecting to Happer
            </h1>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Your account session is safely preserved on this device. Waiting for network or server connection to restore your workspace without signing out.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={retryingStartup}
              onClick={async () => {
                setRetryingStartup(true);
                try {
                  if (!getStoredToken()) {
                    await attemptSeamlessRehydrate();
                  }
                  await loadBootstrap();
                } finally {
                  setRetryingStartup(false);
                }
              }}
              className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingStartup ? 'animate-spin' : ''}`} />
              <span>{retryingStartup ? 'Restoring...' : 'Retry Connection'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStartupOfflinePending(false);
                setStoredToken(null, true, true);
              }}
              className="h-10 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer"
            >
              Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!workspace) {
    // Public marketing, info, discover, invite, status, and error routes
    if (
      parsedRoute.kind === 'public' &&
      parsedRoute.publicPage &&
      parsedRoute.publicPage !== 'login' &&
      parsedRoute.publicPage !== 'signup'
    ) {
      return (
        <>
          <PublicPages
            page={parsedRoute.publicPage}
            inviteCode={parsedRoute.params.code}
            isAuthenticated={false}
            theme={darkMode ? 'dark' : 'light'}
            onToggleTheme={() => setDarkMode((prev) => !prev)}
            onOpenPrivacyModal={() => setShowPrivacyPolicy(true)}
          />
          <PrivacyPolicyModal isOpen={showPrivacyPolicy} onClose={() => setShowPrivacyPolicy(false)} />
        </>
      );
    }

    return (
      <AuthScreen
        initialMode={parsedRoute.publicPage === 'signup' ? 'signup' : 'signin'}
        onModeChange={(nextMode) => {
          syncBrowserUrl(nextMode === 'signup' ? '/signup' : '/login', { replace: true });
        }}
        onAuthenticated={async (_user, verificationHint) => {
          setBootstrapping(true);
          setStartupOfflinePending(false);
          resetClientViewState();
          await loadBootstrap();
          const dest = getSafeNextPath(window.location.search);
          navigateTo(dest, { replace: true });
          if (verificationHint) {
            pushToast(
              `Welcome to Happer! Verification code: ${verificationHint} (available in Settings → Account).`,
              'success'
            );
          } else {
            pushToast('Signed in to Happer!', 'success');
          }
        }}
      />
    );
  }

  // Authenticated users visiting public info/marketing routes (except /login & /signup which redirect)
  if (
    parsedRoute.kind === 'public' &&
    parsedRoute.publicPage &&
    parsedRoute.publicPage !== 'login' &&
    parsedRoute.publicPage !== 'signup' &&
    parsedRoute.publicPage !== 'landing'
  ) {
    return (
      <>
        <PublicPages
          page={parsedRoute.publicPage}
          inviteCode={parsedRoute.params.code}
          isAuthenticated
          theme={darkMode ? 'dark' : 'light'}
          onToggleTheme={() => setDarkMode((prev) => !prev)}
          onOpenPrivacyModal={() => setShowPrivacyPolicy(true)}
          onAcceptInvite={async (code) => {
            try {
              const res = await apiRequest<{ communityId?: string }>('/api/invites/accept', {
                method: 'POST',
                body: JSON.stringify({ code }),
              });
              await loadBootstrap();
              pushToast('Joined community!', 'success');
              navigateTo(res.communityId ? `/servers/${res.communityId}` : '/app');
            } catch (err: unknown) {
              pushToast(err instanceof Error ? err.message : 'Unable to accept invite.', 'error');
            }
          }}
        />
        <PrivacyPolicyModal isOpen={showPrivacyPolicy} onClose={() => setShowPrivacyPolicy(false)} />
      </>
    );
  }

  const { currentUser } = workspace;
  const isAdmin = Boolean(currentUser.isPlatformAdmin || isPlatformAdminEmail(currentUser.email));

  const renderChannelIcon = (type: ChannelItem['type']) => {
    switch (type) {
      case 'voice':
        return <Volume2 className="w-4 h-4 shrink-0 text-[#8F6300] dark:text-[#FCCD31]" />;
      case 'stage':
        return <Radio className="w-4 h-4 shrink-0 text-[#8F6300] dark:text-[#FCCD31]" />;
      case 'announcement':
        return <Megaphone className="w-4 h-4 shrink-0 text-[#8F6300] dark:text-[#FCCD31]" />;
      case 'forum':
        return <MessageSquare className="w-4 h-4 shrink-0 text-sky-500" />;
      case 'media':
        return <ImageIcon className="w-4 h-4 shrink-0 text-pink-500" />;
      case 'private':
        return <Lock className="w-4 h-4 shrink-0 text-emerald-500" />;
      default:
        return <Hash className="w-4 h-4 shrink-0 text-neutral-400" />;
    }
  };

  // Secondary Sidebar Renderer (Reused in Desktop & Mobile Drawer)
  const renderContextualSidebar = () => {
    if (activeNav === 'dms') {
      return (
        <div className="flex flex-col h-full">
          <div className="h-14 px-4 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between shrink-0">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Direct Messages</h2>
            <button
              type="button"
              aria-label="New conversation"
              onClick={() => setShowNewConversation(true)}
              className="h-8 w-8 rounded-xl bg-[#FCCD31]/10 hover:bg-[#FCCD31] text-[#8F6300] dark:text-[#FCCD31] hover:text-[#141413] inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={dmSearch}
                onChange={(e) => setDmSearch(e.target.value)}
                placeholder="Search conversations..."
                aria-label="Search direct messages"
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-neutral-200/80 dark:border-white/10 bg-white/80 dark:bg-neutral-950/70 text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
            {sortedConversations.map((conv) => {
              const otherId = conv.memberIds.find((id) => id !== currentUser.uid) || currentUser.uid;
              const other = workspace.users[otherId];
              const label = conv.type === 'group' ? conv.name : other?.displayName || conv.name;
              const unread = conv.unreadCountBy[currentUser.uid] || 0;
              const isPinned = conv.pinnedBy.includes(currentUser.uid);
              const selected = activeConversation?.id === conv.id && !viewingVoiceStage;

              return (
                <div
                  key={conv.id}
                  className={`group rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                    selected
                      ? 'bg-[#FCCD31]/15 text-neutral-900 dark:text-white'
                      : 'hover:bg-neutral-200/50 dark:hover:bg-white/5 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleNavigate('dms', { conversationId: conv.id })}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <UserAvatar user={other} size="sm" showStatus={conv.type === 'dm'} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">
                        {label}
                        {conv.isDemo ? ' · Demo' : ''}
                      </p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {conv.lastMessagePreview}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    {unread > 0 && (
                      <span className="text-[11px] font-bold text-[#8F6300] dark:text-[#FCCD31] tabular-nums">{unread}</span>
                    )}
                    <button
                      type="button"
                      aria-label={isPinned ? 'Unpin conversation' : 'Pin conversation'}
                      onClick={async () => {
                        await apiRequest(`/api/conversations/${conv.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ togglePin: true }),
                        });
                        void loadBootstrap();
                      }}
                      className={`p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer ${
                        isPinned ? 'text-[#8F6300] dark:text-[#FCCD31]' : 'opacity-0 group-hover:opacity-70 text-neutral-400'
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (!activeCommunity) {
      return (
        <div className="p-4 text-xs text-neutral-500">
          Join or create a community to view channels.
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full">
        {/* Community Header (with Server Banner if uploaded) */}
        {activeCommunity.bannerUrl ? (
          <div className="relative h-24 shrink-0 border-b border-neutral-200/80 dark:border-white/10 overflow-hidden">
            <img
              src={activeCommunity.bannerUrl}
              alt={`${activeCommunity.name} server banner`}
              referrerPolicy="no-referrer"
              onError={(ev) => {
                (ev.currentTarget as HTMLImageElement).style.display = 'none';
              }}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-4 py-2.5 flex items-end justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white flex items-center min-w-0">
                  <span className="truncate">{activeCommunity.name}</span>
                  {activeCommunity.isVerified && <VerifiedServerBadge />}
                </h2>
                <p className="text-[11px] text-white/80 truncate inline-flex items-center gap-1">
                  {activeCommunity.tagEmojiUrl && (
                    <img
                      src={activeCommunity.tagEmojiUrl}
                      alt={activeCommunity.tagEmojiName || ''}
                      referrerPolicy="no-referrer"
                      className="w-3.5 h-3.5 object-contain shrink-0"
                    />
                  )}
                  <span>
                    {activeCommunity.tagText}
                    {activeCommunity.isDemo ? ' · Demo Space' : ''}
                    {activeCommunity.ownershipReviewRequired ? ' · Ownership Review' : ''}
                  </span>
                </p>
              </div>
              {canManageActiveServer && (
                <button
                  type="button"
                  aria-label={`Manage ${activeCommunity.name}`}
                  onClick={() => setShowCommunityManager(true)}
                  className="h-8 w-8 rounded-xl bg-black/40 hover:bg-black/60 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <Sliders className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="h-14 px-4 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center min-w-0">
                <span className="truncate">{activeCommunity.name}</span>
                {activeCommunity.isVerified && <VerifiedServerBadge />}
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate inline-flex items-center gap-1">
                {activeCommunity.tagEmojiUrl && (
                  <img
                    src={activeCommunity.tagEmojiUrl}
                    alt={activeCommunity.tagEmojiName || ''}
                    referrerPolicy="no-referrer"
                    className="w-3.5 h-3.5 object-contain shrink-0"
                  />
                )}
                <span>
                  {activeCommunity.tagText}
                  {activeCommunity.isDemo ? ' · Demo Space' : ''}
                  {activeCommunity.ownershipReviewRequired ? ' · Ownership Review' : ''}
                </span>
              </p>
            </div>
            {canManageActiveServer && (
              <button
                type="button"
                aria-label={`Manage ${activeCommunity.name}`}
                onClick={() => setShowCommunityManager(true)}
                className="h-8 w-8 rounded-xl hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <Sliders className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* Categorized Channels */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {activeCommunityCategories.map((cat) => {
            const catChannels = accessibleChannels.filter((ch) => ch.categoryId === cat.id);
            if (catChannels.length === 0) return null;
            return (
              <div key={cat.id} className="space-y-0.5">
                <p className="px-2 pb-1 text-[11px] font-semibold text-neutral-400 dark:text-neutral-500">
                  {cat.name}
                </p>
                {catChannels.map((ch) => {
                  const isVoice = ch.type === 'voice' || ch.type === 'stage';
                  const roomPeers = workspace.voiceParticipants.filter((p) => p.roomId === ch.id);
                  const isSelected =
                    (isVoice && activeVoiceRoom?.roomId === ch.id && viewingVoiceStage) ||
                    (!isVoice && activeChannel?.id === ch.id && !viewingVoiceStage && activeNav === 'communities');

                  return (
                    <div key={ch.id} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNav('communities');
                          setMobileDrawerOpen(false);
                          if (isVoice) {
                            setActiveVoiceRoom({
                              roomId: ch.id,
                              title: ch.name,
                              isStage: ch.type === 'stage',
                              withVideo: false,
                            });
                            setViewingVoiceStage(true);
                          } else {
                            setActiveChannelId(ch.id);
                            setViewingVoiceStage(false);
                          }
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-xs font-medium cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                            : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/50 dark:hover:bg-white/5'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0 truncate">
                          {renderChannelIcon(ch.type)}
                          <span className="truncate">{ch.name}</span>
                        </span>
                        {roomPeers.length > 0 && (
                          <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {roomPeers.length} live
                          </span>
                        )}
                      </button>

                      {roomPeers.length > 0 && (
                        <div className="pl-7 pr-2 space-y-1 pb-1">
                          {roomPeers.map((vp) => {
                            const u = workspace.users[vp.uid];
                            return (
                              <div key={vp.uid} className="flex items-center gap-2 text-[11px] text-neutral-500">
                                <UserAvatar user={u} size="xs" showStatus={false} />
                                <span className="truncate">{u?.displayName || 'Participant'}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}

          {/* Uncategorized fallback */}
          {accessibleChannels
            .filter((ch) => !activeCommunityCategories.some((c) => c.id === ch.categoryId))
            .map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  setActiveNav('communities');
                  setActiveChannelId(ch.id);
                  setViewingVoiceStage(false);
                  setMobileDrawerOpen(false);
                }}
                className="w-full px-2.5 py-2 rounded-xl flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/50 dark:hover:bg-white/5 cursor-pointer"
              >
                {renderChannelIcon(ch.type)}
                <span className="truncate">{ch.name}</span>
              </button>
            ))}
        </div>
      </div>
    );
  };

  // Main Stage Content
  const renderMainStage = () => {
    if (activeVoiceRoom && viewingVoiceStage) {
      return (
        <VoiceVideoRoom
          roomId={activeVoiceRoom.roomId}
          roomTitle={activeVoiceRoom.title}
          isStage={activeVoiceRoom.isStage}
          initialWithVideo={activeVoiceRoom.withVideo}
          currentUser={currentUser}
          users={workspace.users}
          participants={workspace.voiceParticipants}
          lastSignal={lastWebRtcSignal}
          onSendWsEvent={sendWsEvent}
          onLeave={() => {
            setActiveVoiceRoom(null);
            setViewingVoiceStage(false);
          }}
          onToast={pushToast}
        />
      );
    }

    switch (activeNav) {
      case 'home':
        return (
          <HomeView
            currentUser={currentUser}
            users={workspace.users}
            friendIds={workspace.friendIds}
            conversations={workspace.conversations}
            communities={workspace.communities}
            communityMembers={workspace.communityMembers}
            events={workspace.events}
            announcements={workspace.platformAnnouncements}
            onNavigate={handleNavigate}
            onOpenCreateCommunity={() => setShowCreateCommunity(true)}
            onStartDmWithUser={handleStartDmWithUser}
            onOpenUserProfile={(uid) => setInspectedUserId(uid)}
          />
        );

      case 'friends':
        return (
          <FriendsView
            currentUser={currentUser}
            users={workspace.users}
            friendIds={workspace.friendIds}
            friendRequests={workspace.friendRequests}
            blockedIds={workspace.blockedIds}
            communities={workspace.communities}
            communityMembers={workspace.communityMembers}
            onStartDmWithUser={handleStartDmWithUser}
            onStartCallWithUser={(uid, withVideo) => {
              const other = workspace.users[uid];
              handleStartCall(
                `call_${[currentUser.uid, uid].sort().join('_')}`,
                withVideo,
                uid,
                `Call with ${other?.displayName || 'Friend'}`
              );
            }}
            onOpenUserProfile={(uid) => setInspectedUserId(uid)}
            onRefresh={loadBootstrap}
            onToast={pushToast}
          />
        );

      case 'discover':
        return (
          <DiscoverView
            currentUser={currentUser}
            communities={workspace.communities}
            bannedCommunities={workspace.bannedCommunities}
            communityMembers={workspace.communityMembers}
            events={workspace.events}
            onOpenCommunity={(communityId) => handleNavigate('communities', { communityId })}
            onOpenCreateCommunity={() => setShowCreateCommunity(true)}
            onRefresh={loadBootstrap}
            onToast={pushToast}
          />
        );

      case 'events':
        return (
          <EventsView
            currentUser={currentUser}
            communities={workspace.communities}
            communityMembers={workspace.communityMembers}
            events={workspace.events}
            onRefresh={loadBootstrap}
            onToast={pushToast}
          />
        );

      case 'notifications':
        return (
          <NotificationsView
            notifications={workspace.notifications}
            onNavigate={handleNavigate}
            onRefresh={loadBootstrap}
            onToast={pushToast}
          />
        );

      case 'saved':
        return (
          <SavedMessagesView
            savedMessages={workspace.savedMessages}
            onRefresh={loadBootstrap}
            onToast={pushToast}
          />
        );

      case 'profile':
        return (
          <ProfileView
            currentUser={currentUser}
            globalEmojis={workspace.globalEmojis}
            userTagEmojis={workspace.userTagEmojis || []}
            onTagEmojisChange={(updater) =>
              setWorkspace((prev) =>
                prev
                  ? {
                      ...prev,
                      userTagEmojis:
                        typeof updater === 'function' ? updater(prev.userTagEmojis || []) : updater,
                    }
                  : prev
              )
            }
            onUpdated={handleSyncCurrentUser}
            onToast={pushToast}
          />
        );

      case 'settings':
        return (
          <SettingsView
            currentUser={currentUser}
            users={workspace.users}
            blockedIds={workspace.blockedIds}
            darkMode={darkMode}
            onToggleDarkMode={setDarkMode}
            onUpdatedUser={handleSyncCurrentUser}
            onLoggedOut={handleLogout}
            onRefreshBootstrap={loadBootstrap}
            onToast={pushToast}
            onOpenPrivacyPolicy={() => setShowPrivacyPolicy(true)}
            initialTab={settingsInitialTab}
            onTabChange={(nextTab) => {
              setSettingsInitialTab(nextTab);
              const urlTab = nextTab === 'infrastructure' ? 'connections' : nextTab;
              syncBrowserUrl(`/users/@me/settings/${urlTab}`);
            }}
          />
        );

      case 'happing':
        return (
          <HappingWorkspace
            currentUser={currentUser}
            users={workspace.users}
            dms={workspace.conversations}
            communities={workspace.communities}
            channels={workspace.channels}
            messages={workspace.messages}
            typingByTarget={typingByTarget}
            onSendWsEvent={sendWsEvent}
            onMessageCreated={(msg) =>
              setWorkspace((prev) => {
                if (!prev) return prev;
                if (prev.messages.some((m) => m.id === msg.id)) return prev;
                return { ...prev, messages: [...prev.messages, msg] };
              })
            }
            onOpenFullTarget={(target) => {
              if (target.targetType === 'conversation') {
                handleNavigate('dms', { conversationId: target.targetId });
              } else if (target.communityId) {
                handleNavigate('communities', {
                  communityId: target.communityId,
                  channelId: target.targetId,
                });
              }
            }}
            onToast={pushToast}
          />
        );

      case 'admin':
        return <AdminPanelView onToast={pushToast} onRefreshBootstrap={loadBootstrap} />;

      case 'dms': {
        if (!activeConversation) {
          return (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
              <MessageCircle className="w-8 h-8 text-[#8F6300] dark:text-[#FCCD31]" />
              <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                Start a Direct or Group Conversation
              </h2>
              <button
                type="button"
                onClick={() => setShowNewConversation(true)}
                className="h-10 px-4 rounded-xl bg-[#FCCD31] text-[#141413] font-semibold text-xs font-semibold cursor-pointer"
              >
                New Conversation
              </button>
            </div>
          );
        }
        const otherUid = activeConversation.memberIds.find((id) => id !== currentUser.uid);
        const otherUser = otherUid ? workspace.users[otherUid] : undefined;
        const dmTitle =
          activeConversation.type === 'group'
            ? activeConversation.name
            : otherUser?.displayName || activeConversation.name;

        return (
          <ChatStage
            currentUser={currentUser}
            users={workspace.users}
            targetId={activeConversation.id}
            targetType="conversation"
            title={dmTitle}
            subtitle={
              activeConversation.type === 'group'
                ? `${activeConversation.memberIds.length} members · ${activeConversation.description}`
                : otherUser
                ? `@${otherUser.username} · ${otherUser.status}`
                : 'Direct Message'
            }
            conversation={activeConversation}
            messages={workspace.messages.filter(
              (m) => m.targetType === 'conversation' && m.targetId === activeConversation.id
            )}
            polls={[]}
            threads={[]}
            globalEmojis={workspace.globalEmojis}
            stickerPacks={workspace.stickerPacks}
            globalStickers={workspace.globalStickers}
            typingNames={typingByTarget[activeConversation.id] || []}
            allDestinations={allForwardDestinations}
            onOptimisticSend={handleOptimisticSend}
            onReconcileMessage={handleReconcileMessage}
            onFailMessage={handleFailMessage}
            onUpdateUserPrefs={handleSyncCurrentUser}
            onSendWsEvent={sendWsEvent}
            onStartCall={(roomId, withVideo, inviteUid) =>
              handleStartCall(roomId, withVideo, inviteUid || otherUid, `Call · ${dmTitle}`)
            }
            onOpenUserProfile={(uid) => setInspectedUserId(uid)}
            onToast={pushToast}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      }

      case 'communities':
      default: {
        if (!activeCommunity || !activeChannel) {
          return (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
              <Compass className="w-8 h-8 text-[#8F6300] dark:text-[#FCCD31]" />
              <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                Select or Create a Community
              </h2>
              <button
                type="button"
                onClick={() => setActiveNav('discover')}
                className="h-10 px-4 rounded-xl bg-[#FCCD31] text-[#141413] font-semibold text-xs font-semibold cursor-pointer"
              >
                Discover Public Communities
              </button>
            </div>
          );
        }

        if (activeChannel.type === 'forum') {
          return (
            <ForumChannelView
              channel={activeChannel}
              community={activeCommunity}
              currentUser={currentUser}
              users={workspace.users}
              posts={workspace.forumPosts}
              onOpenUserProfile={(uid) => setInspectedUserId(uid)}
              onRefresh={loadBootstrap}
              onToast={pushToast}
            />
          );
        }

        return (
          <ChatStage
            currentUser={currentUser}
            users={workspace.users}
            targetId={activeChannel.id}
            targetType="channel"
            title={activeChannel.name}
            subtitle={activeChannel.description}
            channelType={activeChannel.type}
            slowModeSeconds={activeChannel.slowModeSeconds}
            community={activeCommunity}
            bots={workspace.bots?.filter((b) => b.communityId === activeCommunity.id) || []}
            activeChannelObj={activeChannel}
            activeCategoryObj={activeChannelCategory}
            communityRoles={activeCommunityRoles}
            communityMembers={workspace.communityMembers.filter((m) => m.communityId === activeCommunity.id)}
            communityTags={workspace.communityTags.filter((t) => t.communityId === activeCommunity.id)}
            messages={workspace.messages.filter(
              (m) => m.targetType === 'channel' && m.targetId === activeChannel.id
            )}
            polls={workspace.polls.filter((p) => p.channelId === activeChannel.id)}
            threads={workspace.threads.filter((t) => t.channelId === activeChannel.id)}
            globalEmojis={workspace.globalEmojis}
            stickerPacks={workspace.stickerPacks}
            globalStickers={workspace.globalStickers}
            typingNames={typingByTarget[activeChannel.id] || []}
            allDestinations={allForwardDestinations}
            onOptimisticSend={handleOptimisticSend}
            onReconcileMessage={handleReconcileMessage}
            onFailMessage={handleFailMessage}
            onUpdateUserPrefs={handleSyncCurrentUser}
            onSendWsEvent={sendWsEvent}
            onStartCall={(roomId, withVideo) =>
              handleStartCall(roomId, withVideo, undefined, `${activeCommunity.name} · Live`)
            }
            onOpenUserProfile={(uid) => setInspectedUserId(uid)}
            onToast={pushToast}
            onRefreshBootstrap={loadBootstrap}
          />
        );
      }
    }
  };

  // Community Right Member Sidebar (Custom Role Hoisting + Multi-Role Indicators)
  const renderMemberSidebar = () => {
    if (activeNav !== 'communities' || !activeCommunity || !showMemberSidebar) return null;

    const commMembers = workspace.communityMembers.filter((m) => m.communityId === activeCommunity.id);
    const commTags = workspace.communityTags.filter((t) => t.communityId === activeCommunity.id);

    const hoistedCustomRoles = activeCommunityRoles.filter((r) => r.hoist && !r.isDefault);
    const assignedUids = new Set<string>();
    const groups: { key: string; label: string; color?: string; items: CommunityMemberRecord[] }[] = [];

    // 1. Server Owner & Admins
    const leadership = commMembers.filter((m) => m.baseRole === 'owner' || m.baseRole === 'admin');
    if (leadership.length > 0) {
      leadership.forEach((m) => assignedUids.add(m.uid));
      groups.push({ key: 'leadership', label: 'Leadership', items: leadership });
    }

    // 2. Hoisted Custom Roles sorted by position
    for (const role of hoistedCustomRoles) {
      const matching = commMembers.filter((m) => !assignedUids.has(m.uid) && m.roleIds.includes(role.id));
      if (matching.length > 0) {
        matching.forEach((m) => assignedUids.add(m.uid));
        groups.push({ key: `role_${role.id}`, label: role.name, color: role.color, items: matching });
      }
    }

    // 3. Moderators not already hoisted
    const mods = commMembers.filter((m) => !assignedUids.has(m.uid) && m.baseRole === 'moderator');
    if (mods.length > 0) {
      mods.forEach((m) => assignedUids.add(m.uid));
      groups.push({ key: 'moderators', label: 'Moderators', items: mods });
    }

    // 4. Remaining Members
    const remaining = commMembers.filter((m) => !assignedUids.has(m.uid));
    if (remaining.length > 0) {
      groups.push({ key: 'members', label: 'Members', items: remaining });
    }

    return (
      <aside
        aria-label="Community members"
        className="hidden xl:flex xl:w-60 shrink-0 flex-col border-l border-neutral-200/80 dark:border-white/10 liquid-glass-sidebar"
      >
        <div className="h-14 px-4 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between">
          <span className="text-xs font-bold text-neutral-700 dark:text-neutral-200 tabular-nums">
            Members · {commMembers.length}
          </span>
          <button
            type="button"
            aria-label="Hide member list"
            onClick={() => setShowMemberSidebar(false)}
            className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-5">
          {groups.map((grp) => (
            <div key={grp.key} className="space-y-1.5">
              <p
                className="px-1.5 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 tabular-nums"
                style={grp.color ? { color: grp.color } : undefined}
              >
                {grp.label} · {grp.items.length}
              </p>
              {grp.items.map((m) => {
                const u = workspace.users[m.uid];
                if (!u) return null;
                const tag = commTags.find((t) => t.id === m.tagId);
                const topRole = activeCommunityRoles.find((r) => m.roleIds.includes(r.id));
                const roleBadge = resolveMemberRoleIcon(
                  m,
                  activeCommunity.ownerId,
                  activeCommunityRoles,
                  activeCommunity
                );
                const tagEmojiUrl =
                  tag?.emojiUrl ||
                  (tag && tag.label === activeCommunity.tagText
                    ? activeCommunity.tagEmojiUrl
                    : undefined) ||
                  (!tag ? u.communityTagEmojiUrl : undefined);
                const tagEmojiName =
                  tag?.emojiName ||
                  (tag && tag.label === activeCommunity.tagText
                    ? activeCommunity.tagEmojiName
                    : undefined) ||
                  (!tag ? u.communityTagEmojiName : undefined);
                const isTimedOut = Boolean(m.timeoutUntil && new Date(m.timeoutUntil).getTime() > Date.now());

                return (
                  <button
                    key={m.uid}
                    type="button"
                    onClick={() => setInspectedUserId(u.uid)}
                    className="w-full p-2 rounded-xl hover:bg-neutral-200/50 dark:hover:bg-white/5 flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                  >
                    <UserAvatar user={u} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs truncate" style={topRole?.color ? { color: topRole.color } : undefined}>
                        <StyledDisplayName
                          name={u.displayName}
                          font={u.displayFont}
                          effect={u.nameEffect}
                          nameColor={u.nameColor}
                          roleBadge={roleBadge}
                          tagText={tag?.label || u.communityTagText}
                          tagColor={tag?.color || u.communityTagColor}
                          tagEmojiUrl={tagEmojiUrl}
                          tagEmojiName={tagEmojiName}
                        />
                      </div>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {m.baseRole === 'owner'
                          ? 'Owner · '
                          : m.baseRole === 'admin'
                          ? 'Admin · '
                          : m.baseRole === 'moderator'
                          ? 'Mod · '
                          : topRole
                          ? `${topRole.name} · `
                          : ''}
                        @{u.username}
                        {isTimedOut ? ' · Suspended' : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </aside>
    );
  };

  const showSecondaryColumn = activeNav === 'communities' || activeNav === 'dms';

  return (
    <div className="h-dvh w-full flex flex-col lg:flex-row overflow-hidden bg-[#FAF8F6] dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      <OfflineIndicator />
      <PWAInstallButton />
      {/* ====================================================================
          MOBILE STICKY TOP BAR (< lg, 48px height)
         ==================================================================== */}
      <header className="lg:hidden h-12 px-3.5 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between shrink-0 bg-white/85 dark:bg-neutral-900/85 backdrop-blur-md z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setMobileDrawerOpen(true)}
            className="h-8 w-8 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
          <BrandMark size="sm" showWordmark={false} />
          <span className="text-sm font-bold truncate">
            {activeNav === 'communities' && activeChannel
              ? `#${activeChannel.name}`
              : activeNav === 'dms' && activeConversation
              ? activeConversation.name
              : activeNav.charAt(0).toUpperCase() + activeNav.slice(1)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <PWAInstallButton variant="compact" />
          <button
            type="button"
            aria-label="Toggle theme"
            onClick={() => setDarkMode((d) => !d)}
            className="h-8 w-8 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            aria-label="Notifications"
            onClick={() => handleNavigate('notifications')}
            className="relative h-8 w-8 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#FCCD31] text-[#141413] text-[9px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* ====================================================================
          DESKTOP COMPACT PRIMARY NAVIGATION RAIL (lg+)
         ==================================================================== */}
      <nav
        aria-label="Primary navigation"
        className="hidden lg:flex lg:w-[74px] shrink-0 flex-col items-center py-3.5 gap-2 border-r border-neutral-200/80 dark:border-white/10 bg-white/80 dark:bg-neutral-900/80 backdrop-blur-xl z-20"
      >
        <button
          type="button"
          aria-label="Happer Home"
          onClick={() => handleNavigate('home')}
          className="mb-1 cursor-pointer hover:scale-105 transition-transform"
        >
          <BrandMark size="md" showWordmark={false} />
        </button>

        {(
          [
            { id: 'home', label: 'Home', icon: Home, badge: 0 },
            { id: 'dms', label: 'Direct Messages', icon: MessageCircle, badge: totalUnreadDms },
            { id: 'happing', label: 'Happing (Split Messaging)', icon: LayoutGrid, badge: 0 },
            { id: 'friends', label: 'Friends', icon: Users, badge: 0 },
            { id: 'discover', label: 'Discover', icon: Compass, badge: 0 },
            { id: 'events', label: 'Events', icon: Calendar, badge: 0 },
            { id: 'notifications', label: 'Notifications', icon: Bell, badge: unreadNotificationsCount },
            { id: 'saved', label: 'Saved Messages', icon: Bookmark, badge: 0 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          const isDms = item.id === 'dms';
          return (
            <button
              key={item.id}
              type="button"
              title={isDms ? 'Direct Messages (Right-click for quick menu)' : item.label}
              aria-label={item.label}
              onClick={() => handleNavigate(item.id)}
              onContextMenu={
                isDms
                  ? (e) => {
                      e.preventDefault();
                      setMessagesCtxMenu({ x: e.clientX, y: e.clientY });
                    }
                  : undefined
              }
              className={`relative w-11 h-11 rounded-2xl inline-flex items-center justify-center transition-all cursor-pointer ${
                active
                  ? 'bg-[#FCCD31] text-[#141413] font-semibold shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-300 hover:bg-[#FCCD31]/15 hover:text-[#8F6300] dark:hover:text-[#FCCD31]'
              }`}
            >
              <Icon className="w-5 h-5" />
              {item.badge > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FCCD31] text-[#141413] text-[10px] font-bold flex items-center justify-center border-2 border-white dark:border-neutral-900 tabular-nums shadow-xs">
                  {item.badge > 9 ? '9+' : item.badge}
                </span>
              )}
            </button>
          );
        })}

        <div className="w-8 h-px bg-neutral-200 dark:bg-white/10 my-1" />

        {/* Joined Communities Icons (Supports Custom Server Icons!) */}
        <div className="flex-1 w-full overflow-y-auto flex flex-col items-center gap-2 px-2">
          {joinedCommunities.map((comm) => (
            <CommunityRailAvatar
              key={comm.id}
              comm={comm}
              isSelected={activeNav === 'communities' && activeCommunity?.id === comm.id}
              onClick={() => handleNavigate('communities', { communityId: comm.id })}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setServerContextMenu({ comm, x: e.clientX, y: e.clientY });
              }}
            />
          ))}

          <button
            type="button"
            title="Create Community"
            aria-label="Create Community"
            onClick={() => setShowCreateCommunity(true)}
            className="w-11 h-11 rounded-2xl border border-dashed border-neutral-300 dark:border-white/20 text-neutral-500 hover:border-[#FCCD31] hover:text-[#8F6300] dark:hover:text-[#FCCD31] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>

        {/* Bottom System Controls */}
        <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-neutral-200/80 dark:border-white/10">
          {isAdmin && (
            <button
              type="button"
              title="Platform Admin Panel"
              aria-label="Platform Admin Panel"
              onClick={() => handleNavigate('admin')}
              className={`w-10 h-10 rounded-xl inline-flex items-center justify-center cursor-pointer ${
                activeNav === 'admin'
                  ? 'bg-[#FCCD31] text-[#141413] font-semibold'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-[#8F6300] dark:hover:text-[#FCCD31]'
              }`}
            >
              <Shield className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            onClick={() => setDarkMode((d) => !d)}
            className="w-10 h-10 rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-[#8F6300] dark:hover:text-[#FCCD31] inline-flex items-center justify-center cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" /> : <Moon className="w-4 h-4" />}
          </button>

          <PWAInstallButton variant="compact" />

          <button
            type="button"
            title="Settings"
            aria-label="Settings"
            onClick={() => handleNavigate('settings')}
            className={`w-10 h-10 rounded-xl inline-flex items-center justify-center cursor-pointer ${
              activeNav === 'settings'
                ? 'bg-[#FCCD31] text-[#141413] font-semibold'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-[#8F6300] dark:hover:text-[#FCCD31]'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            title="Profile Studio"
            aria-label="Profile Studio"
            onClick={() => handleNavigate('profile')}
            className="p-0.5 rounded-full cursor-pointer"
          >
            <UserAvatar user={currentUser} size="sm" />
          </button>

          <button
            type="button"
            title="Sign Out"
            aria-label="Sign Out"
            onClick={handleLogout}
            className="w-9 h-9 rounded-xl text-neutral-400 hover:text-rose-500 inline-flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </nav>

      {/* ====================================================================
          DESKTOP SECONDARY CONTEXTUAL SIDEBAR (Channels / DMs + User Dock)
         ==================================================================== */}
      {showSecondaryColumn && (
        <aside
          aria-label="Channels and conversations"
          className="hidden lg:flex lg:w-64 shrink-0 flex-col border-r border-neutral-200/80 dark:border-white/10 liquid-glass-sidebar"
        >
          <div className="flex-1 overflow-hidden">{renderContextualSidebar()}</div>

          {activeVoiceRoom && (
            <div className="px-3 py-2.5 border-t border-emerald-500/25 bg-emerald-500/10 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setViewingVoiceStage(true)}
                className="min-w-0 text-left cursor-pointer"
              >
                <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">WebRTC Connected</p>
                <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate">
                  {activeVoiceRoom.title}
                </p>
              </button>
              <button
                type="button"
                aria-label="Disconnect from voice room"
                onClick={() => {
                  sendWsEvent('voice:leave', { roomId: activeVoiceRoom.roomId });
                  setActiveVoiceRoom(null);
                  setViewingVoiceStage(false);
                }}
                className="h-8 w-8 rounded-lg bg-rose-500/15 text-rose-600 hover:bg-rose-600 hover:text-white inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Bottom User Identity Bar */}
          <div className="p-3 border-t border-neutral-200/80 dark:border-white/10 flex items-center justify-between gap-2 bg-white/50 dark:bg-neutral-950/40">
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
            >
              <UserAvatar user={currentUser} size="sm" />
              <div className="min-w-0">
                <div className="text-xs truncate">
                  <StyledDisplayName
                    name={currentUser.displayName}
                    font={currentUser.displayFont}
                    effect={currentUser.nameEffect}
                    nameColor={currentUser.nameColor}
                  />
                </div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  @{currentUser.username}
                </p>
              </div>
            </button>

            {activeNav === 'communities' && !showMemberSidebar && (
              <button
                type="button"
                aria-label="Show member list"
                onClick={() => setShowMemberSidebar(true)}
                className="h-8 w-8 rounded-lg text-neutral-500 hover:bg-neutral-200/50 dark:hover:bg-white/10 inline-flex items-center justify-center cursor-pointer"
              >
                <Users className="w-4 h-4" />
              </button>
            )}
          </div>
        </aside>
      )}

      {/* ====================================================================
          MAIN CONTENT STAGE + RIGHT MEMBER SIDEBAR
         ==================================================================== */}
      <main className="flex-1 min-w-0 overflow-hidden flex flex-col relative">
        {/* Subtle Connection Status Banner (Shown ONLY when disconnected/reconnecting) */}
        {wsStatus !== 'connected' && (
          <div className="px-4 py-1.5 bg-[#FCCD31]/15 border-b border-[#FCCD31]/35 text-[#6E4D00] dark:text-[#FCCD31] text-xs font-medium flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              {wsStatus === 'offline' ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
              )}
              <span>
                {wsStatus === 'offline'
                  ? 'You are offline — queued messages will send automatically once reconnected.'
                  : 'Reconnecting real-time sync...'}
              </span>
            </div>
          </div>
        )}

        {/* Incoming WebRTC Call Banner */}
        {incomingCall && (
          <div className="px-4 py-2.5 bg-[#FCCD31] text-[#141413] font-semibold flex items-center justify-between gap-3 z-30 shadow-md">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <PhoneCall className="w-4 h-4 animate-bounce" />
              <span>
                Incoming {incomingCall.withVideo ? 'video' : 'voice'} call from {incomingCall.fromName}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveVoiceRoom({
                    roomId: incomingCall.roomId,
                    title: `Call with ${incomingCall.fromName}`,
                    isStage: false,
                    withVideo: incomingCall.withVideo,
                  });
                  setViewingVoiceStage(true);
                  setIncomingCall(null);
                }}
                className="h-8 px-3 rounded-lg bg-[#141413] hover:bg-[#2A2A27] text-[#FCCD31] text-xs font-bold cursor-pointer transition-colors"
              >
                Join Call
              </button>
              <button
                type="button"
                onClick={() => setIncomingCall(null)}
                className="h-8 px-3 rounded-lg bg-[#141413]/15 hover:bg-[#141413]/25 text-[#141413] text-xs font-semibold cursor-pointer transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="flex-1 min-w-0 overflow-hidden">{renderMainStage()}</div>
          {renderMemberSidebar()}
        </div>
      </main>

      {/* ====================================================================
          MOBILE BOTTOM TAB NAVIGATION BAR (< lg, 56px height)
         ==================================================================== */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden h-14 px-2 border-t border-neutral-200/80 dark:border-white/10 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md grid grid-cols-5 items-center shrink-0 z-20"
      >
        {(
          [
            { id: 'home', label: 'Home', icon: Home },
            { id: 'dms', label: 'Messages', icon: MessageCircle },
            { id: 'communities', label: 'Spaces', icon: Hash },
            { id: 'friends', label: 'Friends', icon: Users },
            { id: 'profile', label: 'Profile', icon: UserCheck },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeNav === tab.id;
          const isMessages = tab.id === 'dms';
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleNavigate(tab.id)}
              onContextMenu={
                isMessages
                  ? (e) => {
                      e.preventDefault();
                      setMessagesCtxMenu({ x: e.clientX, y: e.clientY });
                    }
                  : undefined
              }
              onTouchStart={
                isMessages
                  ? (e) => {
                      const touch = e.touches[0];
                      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = setTimeout(() => {
                        setMessagesCtxMenu({ x: touch.clientX, y: touch.clientY });
                      }, 480);
                    }
                  : undefined
              }
              onTouchEnd={
                isMessages
                  ? () => {
                      if (longPressTimerRef.current) {
                        clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }
                  : undefined
              }
              onTouchCancel={
                isMessages
                  ? () => {
                      if (longPressTimerRef.current) {
                        clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }
                  : undefined
              }
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-semibold cursor-pointer select-none ${
                active ? 'text-[#8F6300] dark:text-[#FCCD31]' : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <Icon className="w-[18px] h-[18px]" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* ====================================================================
          MOBILE SLIDE-OVER NAVIGATION DRAWER (Clean, Full-Width Structure)
         ==================================================================== */}
      {mobileDrawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex animate-happer-fade">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside
            aria-label="Mobile navigation menu"
            className="relative w-[320px] max-w-[88vw] h-full bg-white dark:bg-[#131317] border-r border-black/[0.08] dark:border-white/[0.1] flex flex-col z-10 shadow-2xl overflow-hidden"
          >
            {/* Fixed Brand Header */}
            <div className="h-14 px-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0 bg-white dark:bg-[#131317]">
              <BrandMark size="sm" />
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setMobileDrawerOpen(false)}
                className="w-10 h-10 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-neutral-600 dark:text-neutral-300 inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Community Switcher Strip */}
            <div className="px-3 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center gap-2 overflow-x-auto shrink-0 bg-black/[0.015] dark:bg-white/[0.02]">
              {joinedCommunities.map((comm) => (
                <button
                  key={comm.id}
                  type="button"
                  onClick={() => {
                    setActiveNav('communities');
                    setActiveCommunityId(comm.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setServerContextMenu({ comm, x: e.clientX, y: e.clientY });
                  }}
                  className={`h-9 px-3 rounded-xl text-xs font-bold shrink-0 inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                    activeCommunity?.id === comm.id
                      ? 'ring-2 ring-[#FCCD31] ring-offset-1 ring-offset-white dark:ring-offset-[#131317] text-white'
                      : 'opacity-85 hover:opacity-100 text-white'
                  }`}
                  style={{ backgroundColor: comm.accentColor || '#141413' }}
                >
                  {comm.iconUrl && (
                    <img
                      src={comm.iconUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={(ev) => {
                        (ev.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                      className="w-4 h-4 rounded object-cover shrink-0"
                    />
                  )}
                  <span className="inline-flex items-center whitespace-nowrap">
                    <span className="truncate max-w-[110px]">{comm.name}</span>
                    {comm.isVerified && <VerifiedServerBadge />}
                  </span>
                </button>
              ))}
              <button
                type="button"
                aria-label="Create community"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  setShowCreateCommunity(true);
                }}
                className="h-9 w-9 rounded-xl border border-dashed border-neutral-300 dark:border-white/25 hover:border-[#FCCD31] text-neutral-600 dark:text-neutral-300 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Contextual Sidebar (DMs / Channels / Conversations) */}
            <div className="flex-1 min-h-0 overflow-y-auto smooth-scroll">
              {renderContextualSidebar()}
            </div>

            {/* Structured Bottom Navigation & Actions */}
            <div className="border-t border-black/[0.06] dark:border-white/[0.08] bg-[#FAFAFA] dark:bg-[#101014] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2.5 shrink-0">
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'happing', label: 'Happing', icon: LayoutGrid },
                    { id: 'discover', label: 'Discover', icon: Compass },
                    { id: 'events', label: 'Events', icon: Calendar },
                    { id: 'saved', label: 'Saved', icon: Bookmark },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`h-11 px-3 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#FCCD31] text-[#141413]'
                          : 'bg-white dark:bg-white/[0.05] border border-black/[0.07] dark:border-white/[0.08] text-neutral-700 dark:text-neutral-200 hover:border-[#FCCD31]/60'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => handleNavigate('settings')}
                className="w-full h-11 px-3 rounded-xl bg-white dark:bg-white/[0.05] border border-black/[0.07] dark:border-white/[0.08] text-neutral-800 dark:text-neutral-100 text-xs font-semibold flex items-center gap-2.5 hover:border-[#FCCD31]/60 transition-colors cursor-pointer"
              >
                <Settings className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                <span>Settings &amp; Security</span>
              </button>

              {/* Full-width Install Happer Card */}
              <div className="w-full">
                <PWAInstallButton variant="card" className="w-full" />
              </div>

              {/* Clean Footer: Admin + Sign Out */}
              <div className="flex items-center gap-2 pt-0.5">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => handleNavigate('admin')}
                    className="flex-1 h-11 px-3 rounded-xl bg-[#FCCD31]/15 border border-[#FCCD31]/40 text-[#8F6300] dark:text-[#FCCD31] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Shield className="w-4 h-4 shrink-0" />
                    <span>Admin</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex-1 h-11 px-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* ====================================================================
          MODALS & OVERLAYS
         ==================================================================== */}
      {showCreateCommunity && (
        <CreateCommunityModal
          userTagEmojis={workspace.userTagEmojis || []}
          onTagEmojisChange={(updater) =>
            setWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    userTagEmojis:
                      typeof updater === 'function' ? updater(prev.userTagEmojis || []) : updater,
                  }
                : prev
            )
          }
          onClose={() => setShowCreateCommunity(false)}
          onCreated={async (comm) => {
            setShowCreateCommunity(false);
            try {
              localStorage.setItem(`mastodon_last_comm_${currentUser.uid}`, comm.id);
            } catch {
              // Ignore storage restriction
            }
            const fresh = await loadBootstrap();
            setActiveNav('communities');
            setViewingVoiceStage(false);
            setActiveCommunityId(comm.id);
            const commChannels = (fresh?.channels || [])
              .filter((c) => c.communityId === comm.id && c.type !== 'voice' && c.type !== 'stage')
              .sort((a, b) => a.position - b.position);
            const preferred = commChannels.find((c) => c.type === 'text') || commChannels[0];
            if (preferred) {
              setActiveChannelId(preferred.id);
            }
          }}
          onToast={pushToast}
        />
      )}

      {showCommunityManager && activeCommunity && (
        <CommunityManagerModal
          community={activeCommunity}
          currentUser={currentUser}
          users={workspace.users}
          members={workspace.communityMembers.filter((m) => m.communityId === activeCommunity.id)}
          roles={activeCommunityRoles}
          channels={workspace.channels.filter((ch) => ch.communityId === activeCommunity.id)}
          categories={activeCommunityCategories}
          tags={workspace.communityTags.filter((t) => t.communityId === activeCommunity.id)}
          invites={workspace.invites.filter((inv) => inv.communityId === activeCommunity.id)}
          bots={workspace.bots.filter((b) => b.communityId === activeCommunity.id)}
          webhooks={workspace.webhooks.filter((w) => w.communityId === activeCommunity.id)}
          moderationLogs={workspace.moderationLogs.filter((l) => l.communityId === activeCommunity.id)}
          warnings={(workspace.warnings || []).filter((w) => w.communityId === activeCommunity.id)}
          appeals={(workspace.appeals || []).filter((a) => a.communityId === activeCommunity.id)}
          auditLogs={(workspace.auditLogs || []).filter((a) => a.scopeId === activeCommunity.id)}
          userTagEmojis={workspace.userTagEmojis || []}
          onTagEmojisChange={(updater) =>
            setWorkspace((prev) =>
              prev
                ? {
                    ...prev,
                    userTagEmojis:
                      typeof updater === 'function' ? updater(prev.userTagEmojis || []) : updater,
                  }
                : prev
            )
          }
          onClose={() => setShowCommunityManager(false)}
          onCommunityDeleted={async (deletedId) => {
            setShowCommunityManager(false);
            const remaining = joinedCommunities.filter((c) => c.id !== deletedId);
            if (remaining.length > 0) {
              setActiveCommunityId(remaining[0].id);
            } else {
              setActiveCommunityId('');
              setActiveNav('home');
            }
            await loadBootstrap();
          }}
          onRefresh={loadBootstrap}
          onToast={pushToast}
        />
      )}

      {showNewConversation && (
        <NewConversationModal
          currentUser={currentUser}
          users={workspace.users}
          onClose={() => setShowNewConversation(false)}
          onCreated={async (conv) => {
            setShowNewConversation(false);
            await loadBootstrap();
            handleNavigate('dms', { conversationId: conv.id });
          }}
          onToast={pushToast}
        />
      )}

      {inspectedUserId && workspace.users[inspectedUserId] && (() => {
        const myFriendIds = new Set<string>();
        const targetFriendIds = new Set<string>();
        for (const req of workspace.friendRequests) {
          if (req.status !== 'accepted') continue;
          if (req.fromUid === currentUser.uid) myFriendIds.add(req.toUid);
          if (req.toUid === currentUser.uid) myFriendIds.add(req.fromUid);
          if (req.fromUid === inspectedUserId) targetFriendIds.add(req.toUid);
          if (req.toUid === inspectedUserId) targetFriendIds.add(req.fromUid);
        }
        const mutualFriendUsers: UserProfileData[] = [];
        for (const fid of targetFriendIds) {
          if (myFriendIds.has(fid) && workspace.users[fid]) {
            mutualFriendUsers.push(workspace.users[fid]);
          }
        }
        const myCommIds = new Set(
          workspace.communityMembers
            .filter((m) => m.uid === currentUser.uid)
            .map((m) => m.communityId)
        );
        const mutualServersCount = workspace.communityMembers.filter(
          (m) => m.uid === inspectedUserId && myCommIds.has(m.communityId)
        ).length;

        return (
          <UserInspectorModal
            user={workspace.users[inspectedUserId]}
            currentUser={currentUser}
            globalEmojis={workspace.globalEmojis}
            community={activeNav === 'communities' ? activeCommunity : undefined}
            communityMember={
              activeNav === 'communities' && activeCommunity
                ? workspace.communityMembers.find(
                    (m) => m.communityId === activeCommunity.id && m.uid === inspectedUserId
                  )
                : undefined
            }
            communityRoles={activeNav === 'communities' ? activeCommunityRoles : undefined}
            communityTags={
              activeNav === 'communities' && activeCommunity
                ? workspace.communityTags.filter((t) => t.communityId === activeCommunity.id)
                : undefined
            }
            mutualFriendUsers={mutualFriendUsers}
            mutualFriendsCount={mutualFriendUsers.length}
            mutualServersCount={mutualServersCount}
            onEditProfile={() => {
              setInspectedUserId(null);
              handleNavigate('profile');
            }}
            onClose={() => setInspectedUserId(null)}
            onMessage={handleStartDmWithUser}
            onRefresh={loadBootstrap}
            onToast={pushToast}
          />
        );
      })()}

      <PrivacyPolicyModal
        isOpen={showPrivacyPolicy}
        onClose={() => setShowPrivacyPolicy(false)}
      />

      {/* Server Sidebar Right-Click Context Menu */}
      {serverContextMenu && (
        <div
          role="menu"
          aria-label={`Actions for ${serverContextMenu.comm.name}`}
          data-testid="server-context-menu"
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-50 min-w-[196px] rounded-xl border border-neutral-200/90 dark:border-white/15 bg-white/95 dark:bg-neutral-900/95 shadow-xl backdrop-blur-md p-1.5 select-none"
          style={{
            left: Math.max(
              8,
              Math.min(
                serverContextMenu.x,
                (typeof window !== 'undefined' ? window.innerWidth : 1280) - 212
              )
            ),
            top: Math.max(
              8,
              Math.min(
                serverContextMenu.y,
                (typeof window !== 'undefined' ? window.innerHeight : 800) - 100
              )
            ),
          }}
        >
          <div className="px-2.5 py-1.5 border-b border-neutral-200/70 dark:border-white/10 mb-1">
            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate max-w-[180px]">
              {serverContextMenu.comm.name}
            </p>
          </div>
          <button
            type="button"
            role="menuitem"
            data-testid="context-menu-leave-server"
            disabled={leavingServerId === serverContextMenu.comm.id}
            onClick={() => void handleLeaveCommunity(serverContextMenu.comm)}
            className="w-full px-2.5 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/12 flex items-center justify-between gap-3 cursor-pointer transition-colors disabled:opacity-50"
          >
            <span>Leave Server</span>
            <LogOut className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>
      )}

      {/* Messages Right-Click / Long-Press Quick Menu */}
      <MessagesContextMenu
        open={Boolean(messagesCtxMenu)}
        anchor={messagesCtxMenu}
        currentUser={currentUser}
        users={workspace.users}
        dms={workspace.conversations}
        channels={workspace.channels}
        communities={workspace.communities}
        unreadByTarget={workspace.conversations.reduce<Record<string, number>>((acc, d) => {
          acc[d.id] = d.unreadCountBy?.[currentUser.uid] || 0;
          return acc;
        }, {})}
        recentEntries={recentTargets}
        onClose={() => setMessagesCtxMenu(null)}
        onOpenDm={(dmId) => handleNavigate('dms', { conversationId: dmId })}
        onOpenChannel={(communityId, channelId) =>
          handleNavigate('communities', { communityId, channelId })
        }
        onOpenHapping={() => handleNavigate('happing')}
        onStartNewConversation={() => setShowNewConversation(true)}
      />

      {/* 2FA Account Protection Reminder (every 3 days until enabled) */}
      <TwoFactorReminderModal
        open={
          !twoFaModalSuppressed &&
          shouldShowTwoFactorReminderClient({
            twoFactorEnabled: Boolean(currentUser.twoFactorEnabled),
            dismissedAt: currentUser.twoFactorReminderDismissedAt || twoFaDismissedLocal,
          })
        }
        onEnableNow={() => {
          setTwoFaModalSuppressed(true);
          setInspectedUserId(null);
          setShowCommunityManager(false);
          setSettingsInitialTab('security');
          setActiveNav('settings');
          setViewingVoiceStage(false);
          syncBrowserUrl('/users/@me/settings/security');
        }}
        onRemindLater={() => {
          const nowIso = new Date().toISOString();
          setTwoFaDismissedLocal(nowIso);
          setTwoFaModalSuppressed(true);
          try {
            localStorage.setItem(`happer_2fa_dismiss_${currentUser.uid}`, nowIso);
          } catch {
            // Ignore storage errors
          }
          void apiRequest('/api/auth/2fa/dismiss-reminder', { method: 'POST' }).catch(() => {});
          pushToast('We will remind you to enable 2-FA again in 3 days.', 'info');
        }}
      />

      {/* Non-blocking Liquid Glass Toasts */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-16 lg:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto px-4 py-2.5 rounded-2xl shadow-lg border text-xs font-semibold backdrop-blur-md ${
                t.tone === 'error'
                  ? 'bg-rose-600/95 text-white border-rose-400/40'
                  : t.tone === 'success'
                  ? 'bg-neutral-900/95 dark:bg-white/95 text-white dark:text-neutral-900 border-[#FCCD31]/50'
                  : 'bg-white/95 dark:bg-neutral-900/95 text-neutral-900 dark:text-neutral-100 border-neutral-200 dark:border-white/15'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
