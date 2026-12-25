import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  Bot,
  Check,
  Copy,
  FolderPlus,
  Globe,
  Hash,
  Image as ImageIcon,
  Link,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Sliders,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { RoleBadgeIcon, StyledDisplayName, UserAvatar, VerifiedServerBadge } from './BrandMark';
import { ImageCropModal, type CroppedMediaResult } from './ImageCropModal';
import { TagEmojiPickerEditor, type SelectedTagEmojiValue } from './TagEmojiPickerEditor';
import { apiRequest, setStoredRecoveryToken, uploadMediaDataUrl, uploadMediaFile } from '../lib/api';
import { compressImageForUpload } from '../lib/imageOptimization';
import {
  deleteCommunityFromFirestore,
  syncCategoryToFirestore,
  syncChannelToFirestore,
  syncCommunityTagToFirestore,
  syncCommunityToFirestore,
  syncRoleToFirestore,
  tryUploadToFirebaseStorage,
} from '../lib/firebase';
import {
  BUILT_IN_ROLE_ICONS,
  PERMISSION_CATALOG,
  PERMISSION_GROUPS,
  canModerateTarget,
  getHighestRolePosition,
  hasPermission,
  isMemberTimedOut,
  isTrueServerOwner,
  resolveMemberRoleIcon,
} from '../utils/permissions';
import {
  detectAnimatedImageBytes,
  inferMimeFromFileName,
  validateProfileImageFile,
  validateRoleIconUpload,
} from '../utils/validation';
import type {
  AuditLogRecord,
  BotAccountItem,
  ChannelCategoryItem,
  ChannelItem,
  ChannelPermissionOverride,
  ChannelType,
  CommunityInviteItem,
  CommunityMemberRecord,
  CommunityRole,
  CommunitySpace,
  CommunityTagItem,
  ModerationAppealRecord,
  ModerationLogEntry,
  ModerationWarningRecord,
  PermissionKey,
  UserProfileData,
  UserTagEmojiItem,
  WebhookItem,
} from '../types/mastodon';

interface CommunityManagerModalProps {
  community: CommunitySpace;
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  members: CommunityMemberRecord[];
  roles: CommunityRole[];
  channels: ChannelItem[];
  categories: ChannelCategoryItem[];
  tags: CommunityTagItem[];
  invites: CommunityInviteItem[];
  bots: BotAccountItem[];
  webhooks: WebhookItem[];
  moderationLogs: ModerationLogEntry[];
  warnings?: ModerationWarningRecord[];
  appeals?: ModerationAppealRecord[];
  auditLogs?: AuditLogRecord[];
  userTagEmojis?: UserTagEmojiItem[];
  onTagEmojisChange?: React.Dispatch<React.SetStateAction<UserTagEmojiItem[]>>;
  onCommunityDeleted?: (communityId: string) => void;
  onClose: () => void;
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

type ManagerTab =
  | 'profile'
  | 'channels'
  | 'roles'
  | 'tags'
  | 'invites'
  | 'members'
  | 'moderation'
  | 'integrations';

const CHANNEL_OVERRIDE_PERMS: { key: PermissionKey; label: string }[] = [
  { key: 'view_channel', label: 'View Channel' },
  { key: 'send_messages', label: 'Send Messages' },
  { key: 'attach_files', label: 'Attach Files & Media' },
  { key: 'embed_links', label: 'Embed Links' },
  { key: 'add_reactions', label: 'Add Reactions' },
  { key: 'use_custom_emojis', label: 'Use Custom Emojis' },
  { key: 'use_stickers', label: 'Use Stickers' },
  { key: 'send_gifs', label: 'Send GIFs' },
  { key: 'manage_messages', label: 'Pin & Manage Messages' },
  { key: 'join_voice', label: 'Connect to Voice' },
  { key: 'speak_voice', label: 'Speak in Voice' },
];

export const CommunityManagerModal: React.FC<CommunityManagerModalProps> = ({
  community,
  currentUser,
  users,
  members,
  roles,
  channels,
  categories,
  tags,
  invites,
  bots,
  webhooks,
  moderationLogs,
  warnings = [],
  appeals = [],
  auditLogs = [],
  userTagEmojis = [],
  onTagEmojisChange,
  onCommunityDeleted,
  onClose,
  onRefresh,
  onToast,
}) => {
  const [tab, setTab] = useState<ManagerTab>('profile');

  const myMember = useMemo(
    () => members.find((m) => m.uid === currentUser.uid),
    [members, currentUser.uid]
  );

  const ownershipLocked = Boolean(community.ownershipReviewRequired);
  const isServerOwner = isTrueServerOwner(currentUser.uid, community);

  const checkPerm = (perm: PermissionKey): boolean =>
    hasPermission(myMember, community.ownerId, roles, perm, Date.now(), ownershipLocked);

  const canEditProfile =
    isServerOwner || checkPerm('edit_server_profile') || checkPerm('manage_community');

  const canChangeMedia =
    isServerOwner || checkPerm('change_server_icon_banner') || checkPerm('manage_community');

  const canManageRoles = isServerOwner || checkPerm('manage_roles');

  const canManageChannels =
    isServerOwner ||
    checkPerm('manage_channels') ||
    checkPerm('manage_categories') ||
    checkPerm('manage_community');

  const canManageTags =
    isServerOwner ||
    checkPerm('edit_server_profile') ||
    checkPerm('manage_community') ||
    checkPerm('use_custom_emojis');

  const canManageInvites =
    isServerOwner || checkPerm('create_invitations') || checkPerm('manage_community');

  const canManageMembers =
    isServerOwner ||
    checkPerm('manage_members') ||
    checkPerm('manage_roles') ||
    checkPerm('kick_members') ||
    checkPerm('ban_members');

  const canViewModeration =
    isServerOwner ||
    checkPerm('warn_members') ||
    checkPerm('timeout_members') ||
    checkPerm('kick_members') ||
    checkPerm('ban_members') ||
    checkPerm('manage_warnings') ||
    checkPerm('manage_moderation') ||
    checkPerm('view_audit_logs') ||
    checkPerm('manage_reports');

  const canManageIntegrations = isServerOwner || checkPerm('manage_community');

  const actorHighestRank = useMemo(
    () => getHighestRolePosition(myMember, community.ownerId, roles),
    [myMember, community.ownerId, roles]
  );

  // Owner-only Transfer Ownership & Delete Server states
  const [transferTargetUid, setTransferTargetUid] = useState('');
  const [transferConfirmText, setTransferConfirmText] = useState('');
  const [transferringOwnership, setTransferringOwnership] = useState(false);
  const [deleteServerConfirmText, setDeleteServerConfirmText] = useState('');
  const [deletingServer, setDeletingServer] = useState(false);

  // Server Profile states
  const [name, setName] = useState(community.name);
  const [slug, setSlug] = useState(community.slug);
  const [description, setDescription] = useState(community.description);
  const [category, setCategory] = useState(community.category || 'Technology');
  const [tagsText, setTagsText] = useState((community.tags || []).join(', '));
  const [visibility, setVisibility] = useState<'public' | 'private'>(community.visibility);
  const [language, setLanguage] = useState(community.language || 'English');
  const [iconUrl, setIconUrl] = useState(community.iconUrl || '');
  const [bannerUrl, setBannerUrl] = useState(community.bannerUrl || '');
  const [welcomeBannerUrl, setWelcomeBannerUrl] = useState(community.welcomeBannerUrl || '');
  const [accentColor, setAccentColor] = useState(community.accentColor || '#FCCD31');
  const [serverTheme, setServerTheme] = useState<NonNullable<CommunitySpace['serverTheme']>>(
    community.serverTheme || 'glass-orange'
  );
  const [serverBackground, setServerBackground] = useState<NonNullable<CommunitySpace['serverBackground']>>(
    community.serverBackground || 'clean'
  );
  const [serverTagText, setServerTagText] = useState(community.tagText ?? '');
  const [serverTagColor, setServerTagColor] = useState(community.tagColor || '#FCCD31');
  const [serverTagEmojiId, setServerTagEmojiId] = useState(community.tagEmojiId || '');
  const [serverTagEmojiUrl, setServerTagEmojiUrl] = useState(community.tagEmojiUrl || '');
  const [serverTagEmojiName, setServerTagEmojiName] = useState(community.tagEmojiName || '');
  const [serverTagEmojiAnimated, setServerTagEmojiAnimated] = useState<boolean>(
    Boolean(community.tagEmojiAnimated)
  );
  const [welcomeMessage, setWelcomeMessage] = useState(community.welcomeMessage || '');
  const [rulesText, setRulesText] = useState(community.rules.join('\n'));
  const [emojiCode, setEmojiCode] = useState('');
  const [emojiSym, setEmojiSym] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Sync editor state whenever switching to a different community
  useEffect(() => {
    setName(community.name);
    setSlug(community.slug);
    setDescription(community.description);
    setCategory(community.category || 'Technology');
    setTagsText((community.tags || []).join(', '));
    setVisibility(community.visibility);
    setLanguage(community.language || 'English');
    setIconUrl(community.iconUrl || '');
    setBannerUrl(community.bannerUrl || '');
    setWelcomeBannerUrl(community.welcomeBannerUrl || '');
    setAccentColor(community.accentColor || '#FCCD31');
    setServerTheme(community.serverTheme || 'glass-orange');
    setServerBackground(community.serverBackground || 'clean');
    setServerTagText(community.tagText ?? '');
    setServerTagColor(community.tagColor || '#FCCD31');
    setServerTagEmojiId(community.tagEmojiId || '');
    setServerTagEmojiUrl(community.tagEmojiUrl || '');
    setServerTagEmojiName(community.tagEmojiName || '');
    setServerTagEmojiAnimated(Boolean(community.tagEmojiAnimated));
    setWelcomeMessage(community.welcomeMessage || '');
    setRulesText(community.rules.join('\n'));
    setTransferTargetUid('');
    setTransferConfirmText('');
    setDeleteServerConfirmText('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [community.id]);

  // Server Media Crop & Upload states
  const [cropRequest, setCropRequest] = useState<{
    file: File;
    kind: 'icon' | 'banner' | 'welcomeBanner';
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const iconInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const welcomeBannerInputRef = useRef<HTMLInputElement | null>(null);
  const roleIconInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingRoleIcon, setUploadingRoleIcon] = useState(false);

  // Category & Channel states
  const [newCategoryName, setNewCategoryName] = useState('');
  const [renamingCategoryId, setRenamingCategoryId] = useState<string | null>(null);
  const [renameCategoryDraft, setRenameCategoryDraft] = useState('');
  const [chName, setChName] = useState('');
  const [chType, setChType] = useState<ChannelType>('text');
  const [chCategoryId, setChCategoryId] = useState<string>(categories[0]?.id || '');
  const [chSlow, setChSlow] = useState(0);
  const [chDesc, setChDesc] = useState('');
  const [expandedChannelId, setExpandedChannelId] = useState<string | null>(null);
  const [overrideTargetType, setOverrideTargetType] = useState<'role' | 'member'>('role');
  const [overrideTargetId, setOverrideTargetId] = useState<string>(roles[0]?.id || '');

  // Role states
  const [roleSearch, setRoleSearch] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleColor, setNewRoleColor] = useState('#FCCD31');
  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id || '');
  const [permSearch, setPermSearch] = useState('');
  const [confirmDeleteRoleId, setConfirmDeleteRoleId] = useState<string | null>(null);
  const [bulkMemberUids, setBulkMemberUids] = useState<string[]>([]);

  // Tag & Invite states
  const [tagLabel, setTagLabel] = useState('');
  const [tagColor, setTagColor] = useState('#FCCD31');
  const [newTagEmoji, setNewTagEmoji] = useState<SelectedTagEmojiValue>({});
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editTagLabel, setEditTagLabel] = useState('');
  const [editTagColor, setEditTagColor] = useState('#FCCD31');
  const [editTagEmoji, setEditTagEmoji] = useState<SelectedTagEmojiValue>({});
  const [customInviteCode, setCustomInviteCode] = useState('');
  const [inviteMaxUses, setInviteMaxUses] = useState(0);
  const [inviteExpiryHours, setInviteExpiryHours] = useState(0);

  // Members search
  const [memberSearch, setMemberSearch] = useState('');

  // Moderation & Warning Config states
  const [modTargetUid, setModTargetUid] = useState('');
  const [modAction, setModAction] = useState<'warn' | 'suspend' | 'kick' | 'temp_ban' | 'ban'>('warn');
  const [modDurationMin, setModDurationMin] = useState<number>(60);
  const [modPoints, setModPoints] = useState<number>(community.moderationConfig?.defaultWarningPoints || 1);
  const [modReason, setModReason] = useState('');
  const [confirmModModal, setConfirmModModal] = useState<{
    targetUid: string;
    actionType: 'warn' | 'suspend' | 'kick' | 'temp_ban' | 'ban';
    reason: string;
    durationMinutes: number;
    points: number;
  } | null>(null);

  const [defaultWarnPts, setDefaultWarnPts] = useState<number>(
    community.moderationConfig?.defaultWarningPoints ?? 1
  );
  const [autoSuspendPts, setAutoSuspendPts] = useState<number>(
    community.moderationConfig?.autoSuspendAtPoints ?? 3
  );
  const [autoSuspendMins, setAutoSuspendMins] = useState<number>(
    community.moderationConfig?.autoSuspendMinutes ?? 60
  );
  const [autoBanPts, setAutoBanPts] = useState<number>(
    community.moderationConfig?.autoBanAtPoints ?? 5
  );
  const [appealsEnabled, setAppealsEnabled] = useState<boolean>(
    community.moderationConfig?.appealsEnabled ?? true
  );

  const [blockedWordsStr, setBlockedWordsStr] = useState(community.autoMod.blockedWords.join(', '));
  const [spamDetection, setSpamDetection] = useState(community.autoMod.spamDetection);
  const [linkFiltering, setLinkFiltering] = useState(community.autoMod.linkFiltering);
  const [inviteProtection, setInviteProtection] = useState(community.autoMod.inviteProtection);

  const [modLogSearch, setModLogSearch] = useState('');
  const [modLogFilter, setModLogFilter] = useState<string>('all');
  const [warningFilterUid, setWarningFilterUid] = useState<string>('all');
  const [appealNoteById, setAppealNoteById] = useState<Record<string, string>>({});

  // Bot & Webhook states
  const [botName, setBotName] = useState('');
  const [botDesc, setBotDesc] = useState('');
  const [botPfp, setBotPfp] = useState('');
  const [botBanner, setBotBanner] = useState('');
  const [botAllowMembers, setBotAllowMembers] = useState(false);
  const [botUploadingPfp, setBotUploadingPfp] = useState(false);
  const [botUploadingBanner, setBotUploadingBanner] = useState(false);
  const [whName, setWhName] = useState('');
  const [whChannelId, setWhChannelId] = useState(channels[0]?.id || '');

  const sortedRoles = useMemo(
    () => roles.slice().sort((a, b) => b.position - a.position),
    [roles]
  );

  const filteredRoles = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    if (!q) return sortedRoles;
    return sortedRoles.filter((r) => r.name.toLowerCase().includes(q));
  }, [sortedRoles, roleSearch]);

  const selectedRole = sortedRoles.find((r) => r.id === selectedRoleId) || sortedRoles[0];

  const handleSelectMediaFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'icon' | 'banner' | 'welcomeBanner'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const mime = inferMimeFromFileName(file.name, file.type);
    const check = validateProfileImageFile(mime, file.size);
    if (!check.valid) {
      onToast(check.error || 'Unsupported image format.', 'error');
      return;
    }
    setCropRequest({ file, kind });
  };

  const persistServerMediaImmediately = async (
    kind: 'icon' | 'banner' | 'welcomeBanner',
    nextUrl: string
  ): Promise<void> => {
    const patchBody =
      kind === 'icon'
        ? { iconUrl: nextUrl }
        : kind === 'banner'
        ? { bannerUrl: nextUrl }
        : { welcomeBannerUrl: nextUrl };
    const res = await apiRequest<{ community: CommunitySpace; recoveryToken?: string }>(
      `/api/communities/${community.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patchBody),
      }
    );
    if (res.recoveryToken) {
      setStoredRecoveryToken(res.recoveryToken);
    }
    if (res.community) {
      void syncCommunityToFirestore(res.community).catch(() => {});
    }
    onRefresh();
  };

  const handleCropConfirmed = async (res: CroppedMediaResult) => {
    const targetKind = cropRequest?.kind;
    setCropRequest(null);
    if (!targetKind) return;
    setUploadProgress(15);
    try {
      const uploaded = await uploadMediaDataUrl(
        {
          fileName: res.fileName,
          mimeType: res.mimeType,
          dataUrl: res.dataUrl,
          purpose: 'server',
          communityId: community.id,
          scope: 'server',
        },
        (pct: number) => setUploadProgress(pct)
      );
      if (targetKind === 'icon') {
        setIconUrl(uploaded.url);
      } else if (targetKind === 'banner') {
        setBannerUrl(uploaded.url);
      } else {
        setWelcomeBannerUrl(uploaded.url);
      }
      await persistServerMediaImmediately(targetKind, uploaded.url);
      const label =
        targetKind === 'icon' ? 'Server icon' : targetKind === 'banner' ? 'Server banner' : 'Welcome banner';
      onToast(`${label} uploaded and saved permanently!`, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setTimeout(() => setUploadProgress(null), 350);
    }
  };

  const handleRemoveServerMedia = async (kind: 'icon' | 'banner' | 'welcomeBanner') => {
    if (kind === 'icon') setIconUrl('');
    else if (kind === 'banner') setBannerUrl('');
    else setWelcomeBannerUrl('');
    try {
      await persistServerMediaImmediately(kind, '');
      const label =
        kind === 'icon' ? 'Server icon' : kind === 'banner' ? 'Server banner' : 'Welcome banner';
      onToast(`${label} removed and saved.`, 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to remove server image.', 'error');
    }
  };

  const handleSaveServerProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiRequest<{ community: CommunitySpace; recoveryToken?: string }>(
        `/api/communities/${community.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            slug: slug.trim().toLowerCase(),
            description: description.trim(),
            category,
            tags: tagsText
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
              .slice(0, 8),
            visibility,
            language,
            iconUrl,
            bannerUrl,
            welcomeBannerUrl,
            accentColor,
            serverTheme,
            serverBackground,
            tagText: serverTagText.trim(),
            tagColor: serverTagColor,
            tagEmojiId: serverTagEmojiId,
            tagEmojiUrl: serverTagEmojiUrl,
            tagEmojiName: serverTagEmojiName,
            tagEmojiAnimated: serverTagEmojiAnimated,
            welcomeMessage: welcomeMessage.trim(),
            rules: rulesText
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean),
            newEmoji: emojiCode && emojiSym ? { shortcode: emojiCode, symbol: emojiSym } : undefined,
          }),
        }
      );
      if (res.recoveryToken) {
        setStoredRecoveryToken(res.recoveryToken);
      }
      if (res.community) {
        void syncCommunityToFirestore(res.community).catch(() => {});
      }
      setEmojiCode('');
      setEmojiSym('');
      onRefresh();
      onToast('Server profile & branding saved!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    try {
      const res = await apiRequest<{ category: ChannelCategoryItem }>(
        `/api/communities/${community.id}/categories`,
        {
          method: 'POST',
          body: JSON.stringify({ name: newCategoryName.trim() }),
        }
      );
      if (res.category) {
        void syncCategoryToFirestore(res.category, community.ownerId).catch(() => {});
      }
      setNewCategoryName('');
      if (!chCategoryId) setChCategoryId(res.category.id);
      onRefresh();
      onToast('Category created!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create category.', 'error');
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ channel: ChannelItem }>(
        `/api/communities/${community.id}/channels`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: chName,
            type: chType,
            categoryId: chCategoryId || categories[0]?.id,
            description: chDesc,
            slowModeSeconds: chSlow,
          }),
        }
      );
      if (res.channel) {
        void syncChannelToFirestore(res.channel, community.ownerId).catch(() => {});
      }
      setChName('');
      setChDesc('');
      onRefresh();
      onToast('Channel created!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create channel.', 'error');
    }
  };

  const handleUpdateChannelOverride = async (
    ch: ChannelItem,
    tType: 'role' | 'member',
    tId: string,
    perm: PermissionKey,
    mode: 'allow' | 'inherit' | 'deny'
  ) => {
    if (!tId) return;
    const existingOverrides: ChannelPermissionOverride[] = ch.overrides
      ? ch.overrides.map((o) => ({
          ...o,
          allow: [...o.allow],
          deny: [...o.deny],
        }))
      : [];

    let entry = existingOverrides.find((o) => o.targetType === tType && o.targetId === tId);
    if (!entry) {
      entry = { targetType: tType, targetId: tId, allow: [], deny: [] };
      existingOverrides.push(entry);
    }
    entry.allow = entry.allow.filter((p) => p !== perm);
    entry.deny = entry.deny.filter((p) => p !== perm);
    if (mode === 'allow') entry.allow.push(perm);
    if (mode === 'deny') entry.deny.push(perm);

    const cleaned = existingOverrides.filter((o) => o.allow.length > 0 || o.deny.length > 0);
    try {
      await apiRequest(`/api/communities/${community.id}/channels/${ch.id}/overrides`, {
        method: 'PUT',
        body: JSON.stringify({ overrides: cleaned, readOnly: Boolean(ch.readOnly) }),
      });
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Override update failed.', 'error');
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ role: CommunityRole }>(`/api/communities/${community.id}/roles`, {
        method: 'POST',
        body: JSON.stringify({
          name: newRoleName,
          color: newRoleColor,
          hoist: true,
          mentionable: true,
          showRoleIcon: false,
        }),
      });
      void syncRoleToFirestore(res.role, community.ownerId).catch(() => {});
      setNewRoleName('');
      setSelectedRoleId(res.role.id);
      onRefresh();
      onToast('Custom role created!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create role.', 'error');
    }
  };

  const handlePatchRole = async (roleId: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiRequest<{ role: CommunityRole }>(
        `/api/communities/${community.id}/roles/${roleId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      if (res.role) {
        void syncRoleToFirestore(res.role, community.ownerId).catch(() => {});
      }
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Role update failed.', 'error');
    }
  };

  const handleUploadRoleIconFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedRole) return;
    const mime = inferMimeFromFileName(file.name, file.type);
    const check = validateRoleIconUpload(mime, file.size);
    if (!check.valid) {
      onToast(check.error || 'Unsupported role icon format.', 'error');
      return;
    }
    setUploadingRoleIcon(true);
    try {
      const isAnim =
        mime === 'image/svg+xml'
          ? false
          : detectAnimatedImageBytes(new Uint8Array(await file.arrayBuffer()), mime);
      let iconUrl = '';
      if (mime !== 'image/svg+xml') {
        const cloud = await tryUploadToFirebaseStorage(file, 'role_icons');
        if (cloud) {
          iconUrl = cloud;
        }
      }
      if (!iconUrl) {
        const local = await uploadMediaFile(file, 'role_icon', undefined, {
          communityId: community.id,
          scope: 'server',
        });
        iconUrl = local.url;
      }
      await handlePatchRole(selectedRole.id, {
        iconUrl,
        iconMimeType: mime,
        iconAnimated: isAnim,
        showRoleIcon: true,
      });
      onToast(`Uploaded custom badge icon for ${selectedRole.name}!`, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Role icon upload failed.', 'error');
    } finally {
      setUploadingRoleIcon(false);
    }
  };

  const iconEnabledRolesOrdered = useMemo(() => {
    const withIcons = sortedRoles.filter(
      (r) => r.showRoleIcon !== false && Boolean(r.iconUrl || r.showRoleIcon)
    );
    const order = community.roleIconPriorityOrder || [];
    if (order.length === 0) return withIcons;
    const orderMap = new Map<string, number>();
    order.forEach((id, idx) => orderMap.set(id, idx));
    return withIcons.slice().sort((a, b) => {
      const ia = orderMap.get(a.id);
      const ib = orderMap.get(b.id);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return b.position - a.position;
    });
  }, [sortedRoles, community.roleIconPriorityOrder]);

  const handleReorderRoleIconPriority = async (roleId: string, dir: 'up' | 'down') => {
    const ids = iconEnabledRolesOrdered.map((r) => r.id);
    const idx = ids.indexOf(roleId);
    if (idx === -1) return;
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= ids.length) return;
    const next = [...ids];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    try {
      const res = await apiRequest<{ community: CommunitySpace; recoveryToken?: string }>(
        `/api/communities/${community.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ roleIconPriorityOrder: next }),
        }
      );
      if (res.recoveryToken) setStoredRecoveryToken(res.recoveryToken);
      onRefresh();
      onToast('Updated multi-role badge display priority!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to update role icon priority.', 'error');
    }
  };

  const handleMoveRole = async (roleId: string, dir: 'up' | 'down') => {
    const ordered = sortedRoles.map((r) => r.id);
    const idx = ordered.indexOf(roleId);
    if (idx === -1) return;
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= ordered.length) return;
    // Keep owner role at top
    if (sortedRoles[idx]?.baseType === 'owner' || sortedRoles[swapIdx]?.baseType === 'owner') return;
    const next = [...ordered];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    try {
      await apiRequest(`/api/communities/${community.id}/roles/reorder`, {
        method: 'PUT',
        body: JSON.stringify({ orderedRoleIds: next }),
      });
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Role reorder failed.', 'error');
    }
  };

  const handleBulkRoleAssign = async (mode: 'add' | 'remove') => {
    if (!selectedRole || bulkMemberUids.length === 0) return;
    try {
      await apiRequest(`/api/communities/${community.id}/roles/${selectedRole.id}/bulk-assign`, {
        method: 'POST',
        body: JSON.stringify({ memberUids: bulkMemberUids, mode }),
      });
      setBulkMemberUids([]);
      onRefresh();
      onToast(
        `${mode === 'add' ? 'Assigned' : 'Removed'} ${selectedRole.name} for ${bulkMemberUids.length} member(s).`,
        'success'
      );
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Bulk role operation failed.', 'error');
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagLabel.trim() && !newTagEmoji.emojiUrl) {
      onToast('Provide tag text or select a custom tag emoji.', 'error');
      return;
    }
    try {
      const res = await apiRequest<{ tag: CommunityTagItem }>(
        `/api/communities/${community.id}/tags`,
        {
          method: 'POST',
          body: JSON.stringify({
            label: tagLabel.trim(),
            color: tagColor,
            emojiId: newTagEmoji.emojiId,
            emojiUrl: newTagEmoji.emojiUrl,
            emojiName: newTagEmoji.emojiName,
            emojiAnimated: newTagEmoji.emojiAnimated,
            visiblePublicly: true,
          }),
        }
      );
      if (res.tag) {
        void syncCommunityTagToFirestore(res.tag, community.ownerId).catch(() => {});
      }
      setTagLabel('');
      setNewTagEmoji({});
      onRefresh();
      onToast('Community Tag created!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Tag creation failed.', 'error');
    }
  };

  const handleTransferOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isServerOwner) {
      onToast('Only the Server Owner can transfer server ownership.', 'error');
      return;
    }
    if (!transferTargetUid) {
      onToast('Select a server member to receive ownership.', 'error');
      return;
    }
    if (transferConfirmText.trim() !== community.name) {
      onToast(`Type "${community.name}" exactly to confirm ownership transfer.`, 'error');
      return;
    }
    setTransferringOwnership(true);
    try {
      const res = await apiRequest<{
        community: CommunitySpace;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      }>(`/api/communities/${community.id}/transfer-ownership`, {
        method: 'POST',
        body: JSON.stringify({ newOwnerUid: transferTargetUid }),
      });
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      if (res.community) {
        void syncCommunityToFirestore(res.community).catch(() => {});
      }
      setTransferTargetUid('');
      setTransferConfirmText('');
      onRefresh();
      onToast('Server ownership transferred permanently.', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Ownership transfer failed.', 'error');
    } finally {
      setTransferringOwnership(false);
    }
  };

  const handleDeleteServerPermanently = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isServerOwner) {
      onToast('Only the Server Owner can delete this server.', 'error');
      return;
    }
    if (deleteServerConfirmText.trim() !== community.name) {
      onToast(`Type "${community.name}" exactly to permanently delete this server.`, 'error');
      return;
    }
    setDeletingServer(true);
    try {
      const res = await apiRequest<{
        deletedCommunityId: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      }>(`/api/communities/${community.id}`, {
        method: 'DELETE',
      });
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      void deleteCommunityFromFirestore(community.id).catch(() => {});
      onToast(`Server "${community.name}" has been permanently deleted.`, 'info');
      if (onCommunityDeleted) {
        onCommunityDeleted(community.id);
      } else {
        onRefresh();
        onClose();
      }
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Server deletion failed.', 'error');
    } finally {
      setDeletingServer(false);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/communities/${community.id}/invites`, {
        method: 'POST',
        body: JSON.stringify({
          customCode: customInviteCode || undefined,
          maxUses: inviteMaxUses,
          expiresInHours: inviteExpiryHours,
        }),
      });
      setCustomInviteCode('');
      onRefresh();
      onToast('Invite code generated!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Invite creation failed.', 'error');
    }
  };

  const requestModerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!modTargetUid) {
      onToast('Select a member first.', 'error');
      return;
    }
    const payload = {
      targetUid: modTargetUid,
      actionType: modAction,
      reason: modReason.trim() || 'Community policy enforcement',
      durationMinutes: modDurationMin,
      points: modPoints,
    };
    if (modAction === 'ban' || modAction === 'temp_ban' || modAction === 'kick' || modAction === 'suspend') {
      setConfirmModModal(payload);
    } else {
      void executeModeration(payload);
    }
  };

  const executeModeration = async (payload: {
    targetUid: string;
    actionType: 'warn' | 'suspend' | 'kick' | 'temp_ban' | 'ban' | 'unban' | 'unsuspend';
    reason: string;
    durationMinutes?: number;
    points?: number;
  }) => {
    try {
      await apiRequest(`/api/communities/${community.id}/moderate`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setConfirmModModal(null);
      setModReason('');
      if (payload.actionType === 'ban' || payload.actionType === 'temp_ban' || payload.actionType === 'kick') {
        setModTargetUid('');
      }
      onRefresh();
      onToast(`Moderation action (${payload.actionType}) executed and logged.`, 'success');
    } catch (err: unknown) {
      setConfirmModModal(null);
      onToast(err instanceof Error ? err.message : 'Moderation action denied.', 'error');
    }
  };

  const handleSaveModConfigAndAutoMod = async () => {
    try {
      await apiRequest(`/api/communities/${community.id}/moderation-config`, {
        method: 'PATCH',
        body: JSON.stringify({
          defaultWarningPoints: defaultWarnPts,
          autoSuspendAtPoints: autoSuspendPts,
          autoSuspendMinutes: autoSuspendMins,
          autoBanAtPoints: autoBanPts,
          appealsEnabled,
        }),
      });
      await apiRequest(`/api/communities/${community.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          autoMod: {
            spamDetection,
            blockedWords: blockedWordsStr
              .split(',')
              .map((w) => w.trim())
              .filter(Boolean),
            linkFiltering,
            inviteProtection,
          },
        }),
      });
      onRefresh();
      onToast('Warning thresholds, appeals, and Auto-Mod filters saved!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to save moderation rules.', 'error');
    }
  };

  const activeSuspensions = useMemo(
    () => members.filter((m) => isMemberTimedOut(m)),
    [members]
  );

  const activeWarnings = useMemo(() => {
    const list = warnings.filter((w) => w.communityId === community.id && w.active);
    if (warningFilterUid === 'all') return list;
    return list.filter((w) => w.targetUid === warningFilterUid);
  }, [warnings, community.id, warningFilterUid]);

  const communityAppeals = useMemo(
    () => appeals.filter((a) => a.communityId === community.id),
    [appeals, community.id]
  );

  const filteredModLogs = useMemo(() => {
    const q = modLogSearch.trim().toLowerCase();
    return moderationLogs.filter((log) => {
      if (modLogFilter !== 'all' && log.actionType !== modLogFilter) return false;
      if (!q) return true;
      const targetName = users[log.targetUid]?.displayName?.toLowerCase() || '';
      const modName = users[log.moderatorId]?.displayName?.toLowerCase() || '';
      return (
        log.reason.toLowerCase().includes(q) ||
        targetName.includes(q) ||
        modName.includes(q) ||
        log.actionType.toLowerCase().includes(q)
      );
    });
  }, [moderationLogs, modLogFilter, modLogSearch, users]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => {
      const u = users[m.uid];
      return (
        u?.displayName.toLowerCase().includes(q) ||
        u?.username.toLowerCase().includes(q) ||
        m.baseRole.toLowerCase().includes(q)
      );
    });
  }, [members, users, memberSearch]);

  const allTabs: { id: ManagerTab; label: string; icon: React.ReactNode; allowed: boolean }[] = [
    {
      id: 'profile',
      label: 'Server Profile',
      icon: <ImageIcon className="w-3.5 h-3.5" />,
      allowed: canEditProfile || canChangeMedia || isServerOwner,
    },
    {
      id: 'channels',
      label: 'Channels',
      icon: <Hash className="w-3.5 h-3.5" />,
      allowed: canManageChannels,
    },
    {
      id: 'roles',
      label: 'Roles & RBAC',
      icon: <Shield className="w-3.5 h-3.5" />,
      allowed: canManageRoles,
    },
    {
      id: 'tags',
      label: 'Free Tags',
      icon: <Tag className="w-3.5 h-3.5" />,
      allowed: canManageTags,
    },
    {
      id: 'invites',
      label: 'Invitations',
      icon: <Link className="w-3.5 h-3.5" />,
      allowed: canManageInvites,
    },
    {
      id: 'members',
      label: 'Members',
      icon: <Users className="w-3.5 h-3.5" />,
      allowed: canManageMembers,
    },
    {
      id: 'moderation',
      label: 'Safety & Mod',
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
      allowed: canViewModeration,
    },
    {
      id: 'integrations',
      label: 'Bots & Hooks',
      icon: <Bot className="w-3.5 h-3.5" />,
      allowed: canManageIntegrations,
    },
  ];

  const tabs = allTabs.filter((t) => !ownershipLocked && t.allowed);

  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.id === tab)) {
      setTab(tabs[0].id);
    }
  }, [tabs, tab]);

  const canEditSelectedRole = Boolean(
    selectedRole &&
      (isServerOwner ||
        (canManageRoles &&
          selectedRole.baseType !== 'owner' &&
          selectedRole.position < actorHighestRank))
  );

  if (ownershipLocked || tabs.length === 0) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Server settings access denied"
        className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
      >
        <div className="w-full max-w-md rounded-3xl liquid-glass bg-white dark:bg-neutral-900 p-6 text-center space-y-4 border border-neutral-200/80 dark:border-white/10">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-500 flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
              {ownershipLocked ? 'Server Ownership Verification Required' : 'Access Denied'}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {ownershipLocked
                ? 'This server does not have a valid verified owner record and is locked from configuration changes.'
                : 'You do not have permission to edit or manage settings for this server.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-5 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Manage ${community.name}`}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
    >
      <div className="w-full max-w-6xl h-[90vh] rounded-3xl liquid-glass bg-white dark:bg-neutral-900 overflow-hidden flex flex-col md:flex-row border border-neutral-200/80 dark:border-white/10">
        {/* Sidebar Tabs */}
        <nav className="w-full md:w-56 border-b md:border-b-0 md:border-r border-neutral-200/80 dark:border-white/10 p-3.5 flex md:flex-col gap-1 overflow-x-auto shrink-0">
          <div className="hidden md:flex items-center gap-2.5 pb-3 mb-2 border-b border-neutral-200/70 dark:border-white/10">
            {iconUrl ? (
              <img
                src={iconUrl}
                alt={community.name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-xl object-cover shrink-0"
              />
            ) : (
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold text-xs shrink-0"
                style={{ backgroundColor: accentColor }}
              >
                {community.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-xs font-bold text-neutral-900 dark:text-neutral-100 flex items-center min-w-0">
                <span className="truncate">{community.name}</span>
                {community.isVerified && <VerifiedServerBadge />}
              </h2>
              <p className="text-[11px] text-neutral-500">Server Settings</p>
            </div>
          </div>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                tab === t.id
                  ? 'bg-[#FCCD31] text-[#141413]'
                  : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="h-13 px-6 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between shrink-0">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
              {tabs.find((t) => t.id === tab)?.label}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close server settings"
              className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
            {/* ==============================================================
                1. DEDICATED SERVER PROFILE & BANNER SETTINGS
               ============================================================== */}
            {tab === 'profile' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <form onSubmit={handleSaveServerProfile} className="lg:col-span-7 space-y-4">
                  {uploadProgress !== null && (
                    <div className="p-3 rounded-xl border border-[#FCCD31]/30 bg-amber-50/70 dark:bg-white/5 space-y-1">
                      <div className="flex justify-between text-xs font-semibold tabular-nums">
                        <span>Uploading server media...</span>
                        <span>{uploadProgress}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-white/10 overflow-hidden">
                        <div className="h-full bg-[#FCCD31]" style={{ width: `${uploadProgress}%` }} />
                      </div>
                    </div>
                  )}

                  {/* Server Icon & Banners Upload Controls */}
                  <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                        Server Icon, Banner &amp; Welcome Banner
                      </h4>
                      <span className="text-[11px] text-neutral-500">
                        PNG · JPG · WEBP · AVIF · Animated GIF (max 10 MB)
                      </span>
                    </div>

                    <input
                      ref={iconInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif,.avif,.gif"
                      onChange={(e) => handleSelectMediaFile(e, 'icon')}
                      className="hidden"
                    />
                    <input
                      ref={bannerInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif,.avif,.gif"
                      onChange={(e) => handleSelectMediaFile(e, 'banner')}
                      className="hidden"
                    />
                    <input
                      ref={welcomeBannerInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif,.avif,.gif"
                      onChange={(e) => handleSelectMediaFile(e, 'welcomeBanner')}
                      className="hidden"
                    />

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!canChangeMedia}
                        onClick={() => iconInputRef.current?.click()}
                        className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[#FCCD31] disabled:opacity-50 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                        <span>{iconUrl ? 'Replace Icon' : 'Upload Icon'}</span>
                      </button>
                      {iconUrl && (
                        <button
                          type="button"
                          disabled={!canChangeMedia}
                          onClick={() => void handleRemoveServerMedia('icon')}
                          className="h-9 px-2.5 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 text-xs font-medium cursor-pointer"
                        >
                          Remove Icon
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!canChangeMedia}
                        onClick={() => bannerInputRef.current?.click()}
                        className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[#FCCD31] disabled:opacity-50 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                        <span>{bannerUrl ? 'Replace Banner' : 'Upload Banner'}</span>
                      </button>
                      {bannerUrl && (
                        <button
                          type="button"
                          disabled={!canChangeMedia}
                          onClick={() => void handleRemoveServerMedia('banner')}
                          className="h-9 px-2.5 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 text-xs font-medium cursor-pointer"
                        >
                          Remove Banner
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!canChangeMedia}
                        onClick={() => welcomeBannerInputRef.current?.click()}
                        className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 hover:border-[#FCCD31] disabled:opacity-50 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                        <span>{welcomeBannerUrl ? 'Replace Welcome Banner' : 'Welcome Banner'}</span>
                      </button>
                      {welcomeBannerUrl && (
                        <button
                          type="button"
                          disabled={!canChangeMedia}
                          onClick={() => void handleRemoveServerMedia('welcomeBanner')}
                          className="h-9 px-2.5 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 text-xs font-medium cursor-pointer"
                        >
                          Remove Welcome
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Server Name</label>
                      <input
                        type="text"
                        required
                        disabled={!canEditProfile}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Unique Server URL Slug</label>
                      <input
                        type="text"
                        required
                        disabled={!canEditProfile}
                        value={slug}
                        onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                        placeholder="liquid-design-lab"
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Visibility</label>
                      <select
                        disabled={!canEditProfile}
                        value={visibility}
                        onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      >
                        <option value="public">Public (Discoverable)</option>
                        <option value="private">Private (Invite Only)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Primary Category</label>
                      <select
                        disabled={!canEditProfile}
                        value={category}
                        onChange={(e) => setCategory(e.target.value as CommunitySpace['category'])}
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      >
                        {['Technology', 'Design', 'Music', 'Gaming', 'Science', 'Community', 'Education'].map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Language</label>
                      <input
                        type="text"
                        disabled={!canEditProfile}
                        value={language}
                        onChange={(e) => setLanguage(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">Description</label>
                    <textarea
                      rows={2}
                      disabled={!canEditProfile}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">Discovery Topic Tags (comma-separated)</label>
                    <input
                      type="text"
                      disabled={!canEditProfile}
                      value={tagsText}
                      onChange={(e) => setTagsText(e.target.value)}
                      placeholder="ui-design, glassmorphism, open-source"
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                    <div>
                      <label className="block text-xs font-medium mb-1">Accent Color</label>
                      <input
                        type="color"
                        disabled={!canEditProfile}
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="w-full h-9 rounded-lg border border-neutral-200 cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Server Theme</label>
                      <select
                        disabled={!canEditProfile}
                        value={serverTheme}
                        onChange={(e) => setServerTheme(e.target.value as NonNullable<CommunitySpace['serverTheme']>)}
                        className="w-full h-9 px-2 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      >
                        <option value="glass-orange">Happer Yellow Glass</option>
                        <option value="light">Light Frost</option>
                        <option value="dark">Dark Slate</option>
                        <option value="obsidian">Obsidian</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Chat Canvas</label>
                      <select
                        disabled={!canEditProfile}
                        value={serverBackground}
                        onChange={(e) =>
                          setServerBackground(e.target.value as NonNullable<CommunitySpace['serverBackground']>)
                        }
                        className="w-full h-9 px-2 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      >
                        <option value="clean">Clean Neutral</option>
                        <option value="warm-glow">Warm Glow</option>
                        <option value="obsidian-grid">Obsidian Grid</option>
                        <option value="frosted-amber">Frosted Amber</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Server Badge</label>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          maxLength={12}
                          disabled={!canEditProfile}
                          value={serverTagText}
                          onChange={(e) => setServerTagText(e.target.value.toUpperCase())}
                          className="w-full h-9 px-2 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs font-bold"
                        />
                        <input
                          type="color"
                          disabled={!canEditProfile}
                          value={serverTagColor}
                          onChange={(e) => setServerTagColor(e.target.value)}
                          aria-label="Server badge color"
                          className="w-9 h-9 rounded-lg border border-neutral-200 shrink-0"
                        />
                      </div>
                    </div>
                  </div>

                  {canEditProfile && (
                    <TagEmojiPickerEditor
                      compact
                      userTagEmojis={userTagEmojis}
                      onTagEmojisChange={onTagEmojisChange}
                      selectedEmojiId={serverTagEmojiId}
                      selectedEmojiUrl={serverTagEmojiUrl}
                      selectedEmojiName={serverTagEmojiName}
                      tagText={serverTagText || 'VIP'}
                      tagColor={serverTagColor}
                      onSelect={(next) => {
                        setServerTagEmojiId(next.emojiId || '');
                        setServerTagEmojiUrl(next.emojiUrl || '');
                        setServerTagEmojiName(next.emojiName || '');
                        setServerTagEmojiAnimated(Boolean(next.emojiAnimated));
                      }}
                      onToast={onToast}
                    />
                  )}

                  <div>
                    <label className="block text-xs font-medium mb-1">Welcome Screen Message</label>
                    <input
                      type="text"
                      disabled={!canEditProfile}
                      value={welcomeMessage}
                      onChange={(e) => setWelcomeMessage(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">Server Rules (One per line)</label>
                    <textarea
                      rows={3}
                      disabled={!canEditProfile}
                      value={rulesText}
                      onChange={(e) => setRulesText(e.target.value)}
                      className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>

                  <div className="flex items-center gap-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={savingProfile || (!canEditProfile && !canChangeMedia)}
                      className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>{savingProfile ? 'Saving...' : 'Save Server Profile'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setName(community.name);
                        setSlug(community.slug);
                        setDescription(community.description);
                        setIconUrl(community.iconUrl || '');
                        setBannerUrl(community.bannerUrl || '');
                        setWelcomeBannerUrl(community.welcomeBannerUrl || '');
                        setAccentColor(community.accentColor || '#FCCD31');
                        setServerTagText(community.tagText ?? '');
                        setServerTagColor(community.tagColor || '#FCCD31');
                        setServerTagEmojiId(community.tagEmojiId || '');
                        setServerTagEmojiUrl(community.tagEmojiUrl || '');
                        setServerTagEmojiName(community.tagEmojiName || '');
                        setServerTagEmojiAnimated(Boolean(community.tagEmojiAnimated));
                      }}
                      className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                </form>

                {/* Live Server Card Preview */}
                <div className="lg:col-span-5 space-y-3">
                  <p className="text-xs font-bold text-neutral-500">Live Server Card &amp; Header Preview</p>
                  <div className="rounded-2xl overflow-hidden border border-neutral-200/80 dark:border-white/10 bg-white dark:bg-neutral-950 shadow-sm">
                    <div
                      className="h-32 w-full relative bg-cover bg-center"
                      style={
                        bannerUrl
                          ? { backgroundImage: `url(${bannerUrl})` }
                          : { background: `linear-gradient(135deg, ${accentColor} 0%, #FFE066 100%)` }
                      }
                    >
                      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
                      {(serverTagText || serverTagEmojiUrl) && (
                        <span
                          className="absolute bottom-3 right-3 inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded bg-black/60 text-white"
                          style={{ border: `1px solid ${serverTagColor}` }}
                        >
                          {serverTagEmojiUrl && (
                            <img
                              src={serverTagEmojiUrl}
                              alt={serverTagEmojiName || 'Server tag emoji'}
                              referrerPolicy="no-referrer"
                              className="w-3.5 h-3.5 object-contain shrink-0"
                            />
                          )}
                          {serverTagText && <span>{serverTagText}</span>}
                        </span>
                      )}
                    </div>
                    <div className="p-5 -mt-8 relative space-y-3">
                      {iconUrl ? (
                        <img
                          src={iconUrl}
                          alt={name}
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 rounded-2xl object-cover border-2 border-white dark:border-neutral-950 shadow-md bg-neutral-900"
                        />
                      ) : (
                        <div
                          className="w-14 h-14 rounded-2xl flex items-center justify-center text-white font-bold text-lg border-2 border-white dark:border-neutral-950 shadow-md"
                          style={{ backgroundColor: accentColor }}
                        >
                          {(name || 'MS').slice(0, 2).toUpperCase()}
                        </div>
                      )}

                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-base font-bold text-neutral-900 dark:text-neutral-100 inline-flex items-center min-w-0">
                            <span className="truncate">{name || 'Server Name'}</span>
                            {community.isVerified && <VerifiedServerBadge />}
                          </h4>
                          {visibility === 'public' ? (
                            <Globe className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                          ) : (
                            <Lock className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400" />
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-500 font-mono mt-0.5">
                          happer.ai.studio/s/{slug || 'server'} · {members.length} members · {language}
                        </p>
                      </div>

                      <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                        {description || 'Your server description will appear in Discover and invites.'}
                      </p>

                      {welcomeBannerUrl && (
                        <div className="pt-2 border-t border-neutral-200/70 dark:border-white/10 space-y-1">
                          <p className="text-[11px] font-medium text-neutral-500">Channel Welcome Banner</p>
                          <img
                            src={welcomeBannerUrl}
                            alt="Welcome banner"
                            referrerPolicy="no-referrer"
                            className="w-full h-20 rounded-xl object-cover"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Owner-Only Transfer Server Ownership & Delete Server */}
                  {isServerOwner && (
                    <div className="p-4 rounded-2xl border border-rose-200/80 dark:border-rose-500/30 bg-rose-50/40 dark:bg-rose-500/[0.04] space-y-4">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                        <h4 className="text-xs font-bold text-rose-700 dark:text-rose-300">
                          Server Ownership &amp; Danger Zone (Owner Only)
                        </h4>
                      </div>

                      {/* Transfer Server Ownership */}
                      <form onSubmit={handleTransferOwnership} className="space-y-2 pt-1">
                        <p className="text-[11px] font-semibold text-neutral-800 dark:text-neutral-200">
                          Transfer Server Ownership
                        </p>
                        <select
                          value={transferTargetUid}
                          onChange={(e) => setTransferTargetUid(e.target.value)}
                          aria-label="Select new server owner"
                          className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                        >
                          <option value="">Select member to become Owner...</option>
                          {members
                            .filter((m) => m.uid !== community.ownerId)
                            .map((m) => (
                              <option key={m.uid} value={m.uid}>
                                {users[m.uid]?.displayName || m.uid} (@{users[m.uid]?.username || m.uid})
                              </option>
                            ))}
                        </select>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={transferConfirmText}
                            onChange={(e) => setTransferConfirmText(e.target.value)}
                            placeholder={`Type "${community.name}" to confirm`}
                            aria-label="Confirm server name for ownership transfer"
                            className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                          />
                          <button
                            type="submit"
                            disabled={
                              transferringOwnership ||
                              !transferTargetUid ||
                              transferConfirmText.trim() !== community.name
                            }
                            className="h-9 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            {transferringOwnership ? 'Transferring...' : 'Transfer'}
                          </button>
                        </div>
                      </form>

                      {/* Delete Server Permanently */}
                      <form
                        onSubmit={handleDeleteServerPermanently}
                        className="space-y-2 pt-3 border-t border-rose-200/70 dark:border-rose-500/20"
                      >
                        <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                          Delete Server Permanently
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={deleteServerConfirmText}
                            onChange={(e) => setDeleteServerConfirmText(e.target.value)}
                            placeholder={`Type "${community.name}" to delete`}
                            aria-label="Confirm server name for deletion"
                            className="flex-1 h-9 px-3 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-white dark:bg-neutral-950 text-xs"
                          />
                          <button
                            type="submit"
                            disabled={deletingServer || deleteServerConfirmText.trim() !== community.name}
                            className="h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            {deletingServer ? 'Deleting...' : 'Delete Server'}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ==============================================================
                2. CHANNELS, CATEGORIES & PERMISSION OVERRIDES
               ============================================================== */}
            {tab === 'channels' && (
              <div className="space-y-6">
                {/* Category Manager */}
                <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold flex items-center gap-1.5">
                      <FolderPlus className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                      <span>Channel Categories</span>
                    </h4>
                  </div>
                  <form onSubmit={handleCreateCategory} className="flex gap-2">
                    <input
                      type="text"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      placeholder="New category name (e.g. Community Hub)"
                      aria-label="New category name"
                      className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                    >
                      + Add Category
                    </button>
                  </form>

                  <div className="flex flex-wrap gap-2">
                    {categories
                      .slice()
                      .sort((a, b) => a.position - b.position)
                      .map((cat) => (
                        <div
                          key={cat.id}
                          className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-white/15 flex items-center gap-2 text-xs"
                        >
                          {renamingCategoryId === cat.id ? (
                            <>
                              <input
                                type="text"
                                value={renameCategoryDraft}
                                onChange={(e) => setRenameCategoryDraft(e.target.value)}
                                aria-label="Rename category"
                                className="h-6 w-28 px-2 rounded border border-[#FCCD31] bg-transparent text-xs"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  if (renameCategoryDraft.trim()) {
                                    await apiRequest(
                                      `/api/communities/${community.id}/categories/${cat.id}`,
                                      {
                                        method: 'PATCH',
                                        body: JSON.stringify({ name: renameCategoryDraft.trim() }),
                                      }
                                    );
                                    onRefresh();
                                  }
                                  setRenamingCategoryId(null);
                                }}
                                className="text-[#8F6300] dark:text-[#FCCD31] font-bold cursor-pointer"
                              >
                                Save
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingCategoryId(cat.id);
                                  setRenameCategoryDraft(cat.name);
                                }}
                                className="font-semibold hover:text-[#8F6300] dark:hover:text-[#FCCD31] cursor-pointer"
                              >
                                {cat.name}
                              </button>
                              {categories.length > 1 && (
                                <button
                                  type="button"
                                  aria-label={`Delete category ${cat.name}`}
                                  onClick={async () => {
                                    await apiRequest(
                                      `/api/communities/${community.id}/categories/${cat.id}`,
                                      { method: 'DELETE' }
                                    );
                                    onRefresh();
                                  }}
                                  className="text-rose-500 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      ))}
                  </div>
                </div>

                {/* Create Channel */}
                <form
                  onSubmit={handleCreateChannel}
                  className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3"
                >
                  <h4 className="text-xs font-bold">Create New Channel</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    <input
                      type="text"
                      required
                      value={chName}
                      onChange={(e) => setChName(e.target.value)}
                      placeholder="channel-name"
                      aria-label="New channel name"
                      className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                    <select
                      value={chType}
                      onChange={(e) => setChType(e.target.value as ChannelType)}
                      aria-label="Channel type"
                      className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="text">Text Channel</option>
                      <option value="voice">Voice Channel</option>
                      <option value="announcement">Announcement</option>
                      <option value="forum">Forum Channel</option>
                      <option value="media">Media Showcase</option>
                      <option value="private">Private Channel</option>
                      <option value="stage">Stage Room</option>
                    </select>
                    <select
                      value={chCategoryId}
                      onChange={(e) => setChCategoryId(e.target.value)}
                      aria-label="Channel category"
                      className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      max={3600}
                      value={chSlow}
                      onChange={(e) => setChSlow(Number(e.target.value))}
                      placeholder="Slow mode (s)"
                      aria-label="Slow mode seconds"
                      className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs tabular-nums"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Create</span>
                    </button>
                  </div>
                </form>

                {/* Channel List + Expandable Permission Overrides */}
                <div className="space-y-2.5">
                  {channels
                    .slice()
                    .sort((a, b) => a.position - b.position)
                    .map((ch) => {
                      const isExpanded = expandedChannelId === ch.id;
                      const catObj = categories.find((c) => c.id === ch.categoryId);
                      const activeOverride = (ch.overrides || []).find(
                        (o) => o.targetType === overrideTargetType && o.targetId === overrideTargetId
                      );

                      return (
                        <div
                          key={ch.id}
                          className="rounded-2xl border border-neutral-200/80 dark:border-white/10 overflow-hidden"
                        >
                          <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div>
                              <span className="font-bold text-neutral-900 dark:text-neutral-100">#{ch.name}</span>
                              <span className="text-neutral-500">
                                {' '}
                                · {ch.type}
                                {catObj ? ` · ${catObj.name}` : ''}
                                {ch.readOnly ? ' · Read-Only' : ''}
                              </span>
                              {ch.slowModeSeconds > 0 && (
                                <span className="text-neutral-500 tabular-nums">
                                  {' '}
                                  · {ch.slowModeSeconds}s slow mode
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setExpandedChannelId(isExpanded ? null : ch.id);
                                  if (!overrideTargetId && roles[0]) setOverrideTargetId(roles[0].id);
                                }}
                                className={`px-2.5 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                                  isExpanded
                                    ? 'border-[#FCCD31] text-[#8F6300] dark:text-[#FCCD31]'
                                    : 'border-neutral-200 dark:border-white/15'
                                }`}
                              >
                                <Sliders className="w-3 h-3" />
                                <span>Permissions</span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${ch.name} up`}
                                onClick={async () => {
                                  await apiRequest(`/api/communities/${community.id}/channels/${ch.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ direction: 'up' }),
                                  });
                                  onRefresh();
                                }}
                                className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${ch.name} down`}
                                onClick={async () => {
                                  await apiRequest(`/api/communities/${community.id}/channels/${ch.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ direction: 'down' }),
                                  });
                                  onRefresh();
                                }}
                                className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete channel ${ch.name}`}
                                onClick={async () => {
                                  await apiRequest(`/api/communities/${community.id}/channels/${ch.id}`, {
                                    method: 'DELETE',
                                  });
                                  onRefresh();
                                }}
                                className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="px-4 py-3.5 border-t border-neutral-200/70 dark:border-white/10 bg-neutral-50/70 dark:bg-white/[0.03] space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    value={overrideTargetType}
                                    onChange={(e) => {
                                      const nextType = e.target.value as 'role' | 'member';
                                      setOverrideTargetType(nextType);
                                      setOverrideTargetId(
                                        nextType === 'role' ? roles[0]?.id || '' : members[0]?.uid || ''
                                      );
                                    }}
                                    aria-label="Override target type"
                                    className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                                  >
                                    <option value="role">Role Override</option>
                                    <option value="member">Member Override</option>
                                  </select>

                                  <select
                                    value={overrideTargetId}
                                    onChange={(e) => setOverrideTargetId(e.target.value)}
                                    aria-label="Override target"
                                    className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                                  >
                                    {overrideTargetType === 'role'
                                      ? sortedRoles.map((r) => (
                                          <option key={r.id} value={r.id}>
                                            {r.name}
                                          </option>
                                        ))
                                      : members.map((m) => (
                                          <option key={m.uid} value={m.uid}>
                                            {users[m.uid]?.displayName || m.uid}
                                          </option>
                                        ))}
                                  </select>

                                  <label className="inline-flex items-center gap-1.5 text-xs ml-2 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(ch.readOnly)}
                                      onChange={async (e) => {
                                        await apiRequest(
                                          `/api/communities/${community.id}/channels/${ch.id}/overrides`,
                                          {
                                            method: 'PUT',
                                            body: JSON.stringify({
                                              overrides: ch.overrides || [],
                                              readOnly: e.target.checked,
                                            }),
                                          }
                                        );
                                        onRefresh();
                                      }}
                                      className="accent-[#FCCD31]"
                                    />
                                    <span>Read-Only Channel</span>
                                  </label>
                                </div>

                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(
                                      `/api/communities/${community.id}/channels/${ch.id}/sync-category`,
                                      { method: 'POST' }
                                    );
                                    onRefresh();
                                    onToast('Channel overrides synced with category!', 'success');
                                  }}
                                  className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>Sync with Category</span>
                                </button>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {CHANNEL_OVERRIDE_PERMS.map((perm) => {
                                  const state: 'allow' | 'inherit' | 'deny' = activeOverride?.allow.includes(perm.key)
                                    ? 'allow'
                                    : activeOverride?.deny.includes(perm.key)
                                    ? 'deny'
                                    : 'inherit';
                                  return (
                                    <div
                                      key={perm.key}
                                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between text-xs"
                                    >
                                      <span>{perm.label}</span>
                                      <div className="inline-flex rounded-lg border border-neutral-200 dark:border-white/15 overflow-hidden">
                                        {(['deny', 'inherit', 'allow'] as const).map((st) => (
                                          <button
                                            key={st}
                                            type="button"
                                            onClick={() =>
                                              void handleUpdateChannelOverride(
                                                ch,
                                                overrideTargetType,
                                                overrideTargetId,
                                                perm.key,
                                                st
                                              )
                                            }
                                            className={`px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${
                                              state === st
                                                ? st === 'allow'
                                                  ? 'bg-emerald-600 text-white'
                                                  : st === 'deny'
                                                  ? 'bg-rose-600 text-white'
                                                  : 'bg-neutral-700 text-white'
                                                : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-white/10'
                                            }`}
                                          >
                                            {st === 'deny' ? 'Deny' : st === 'allow' ? 'Allow' : 'Inherit'}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* ==============================================================
                3. COMPLETE ROLE SYSTEM (42 PERMISSIONS + HIERARCHY + BULK)
               ============================================================== */}
            {tab === 'roles' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <form onSubmit={handleCreateRole} className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      required
                      disabled={!canManageRoles}
                      value={newRoleName}
                      onChange={(e) => setNewRoleName(e.target.value)}
                      placeholder="New role name..."
                      aria-label="Custom role name"
                      className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                    <input
                      type="color"
                      disabled={!canManageRoles}
                      value={newRoleColor}
                      onChange={(e) => setNewRoleColor(e.target.value)}
                      aria-label="Role color"
                      className="w-9 h-9 rounded-lg border border-neutral-200 cursor-pointer"
                    />
                    <button
                      type="submit"
                      disabled={!canManageRoles}
                      className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      + Create Role
                    </button>
                  </form>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={roleSearch}
                      onChange={(e) => setRoleSearch(e.target.value)}
                      placeholder="Filter roles..."
                      aria-label="Filter roles"
                      className="h-9 pl-8 pr-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  {/* Role Hierarchy List + Owner Multi-Role Icon Priority */}
                  <div className="md:col-span-4 space-y-3">
                    <div className="space-y-1.5">
                      {filteredRoles.map((r) => {
                        const showBadge = r.showRoleIcon !== false && Boolean(r.iconUrl || r.showRoleIcon);
                        return (
                          <div
                            key={r.id}
                            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 border ${
                              selectedRole?.id === r.id
                                ? 'border-[#FCCD31] bg-[#FCCD31]/10'
                                : 'border-neutral-200/80 dark:border-white/10'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedRoleId(r.id)}
                              className="flex-1 flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
                              style={{ color: r.color }}
                            >
                              {showBadge && (
                                <RoleBadgeIcon
                                  badge={{
                                    roleName: r.name,
                                    color: r.color,
                                    icon: r.icon || 'shield',
                                    iconUrl: r.iconUrl,
                                  }}
                                  size="xs"
                                />
                              )}
                              <span className="truncate">{r.name}</span>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="text-[10px] text-neutral-400 tabular-nums">#{r.position}</span>
                              {r.baseType !== 'owner' && canManageRoles && (
                                <>
                                  <button
                                    type="button"
                                    aria-label={`Move role ${r.name} higher`}
                                    onClick={() => void handleMoveRole(r.id, 'up')}
                                    className="p-1 rounded hover:bg-neutral-200/60 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Move role ${r.name} lower`}
                                    onClick={() => void handleMoveRole(r.id, 'down')}
                                    className="p-1 rounded hover:bg-neutral-200/60 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {isServerOwner && iconEnabledRolesOrdered.length > 1 && (
                      <div className="p-3 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-2 bg-neutral-50/70 dark:bg-white/[0.02]">
                        <div>
                          <h5 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                            Multi-Role Badge Priority
                          </h5>
                          <p className="text-[11px] text-neutral-500 leading-snug">
                            Choose which role badge icon displays first when a member holds multiple roles.
                          </p>
                        </div>
                        <div className="space-y-1">
                          {iconEnabledRolesOrdered.map((r, idx) => (
                            <div
                              key={r.id}
                              className="px-2.5 py-1.5 rounded-lg border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-2 text-xs bg-white dark:bg-neutral-950"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-mono text-neutral-400 tabular-nums">
                                  {idx + 1}.
                                </span>
                                <RoleBadgeIcon
                                  badge={{
                                    roleName: r.name,
                                    color: r.color,
                                    icon: r.icon || 'shield',
                                    iconUrl: r.iconUrl,
                                  }}
                                  size="xs"
                                />
                                <span className="font-semibold truncate" style={{ color: r.color }}>
                                  {r.name}
                                </span>
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label={`Prioritize ${r.name} higher`}
                                  onClick={() => void handleReorderRoleIconPriority(r.id, 'up')}
                                  className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === iconEnabledRolesOrdered.length - 1}
                                  aria-label={`Prioritize ${r.name} lower`}
                                  onClick={() => void handleReorderRoleIconPriority(r.id, 'down')}
                                  className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Role Editor & 42 Permissions */}
                  {selectedRole && (
                    <div className="md:col-span-8 p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="color"
                            disabled={!canEditSelectedRole}
                            value={selectedRole.color}
                            onChange={(e) => void handlePatchRole(selectedRole.id, { color: e.target.value })}
                            aria-label="Selected role color"
                            className="w-8 h-8 rounded-lg border border-neutral-200 cursor-pointer disabled:opacity-40"
                          />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <h4 className="text-sm font-bold" style={{ color: selectedRole.color }}>
                                {selectedRole.name}
                              </h4>
                              {selectedRole.showRoleIcon !== false &&
                                (selectedRole.iconUrl || selectedRole.showRoleIcon) && (
                                  <RoleBadgeIcon
                                    badge={{
                                      roleName: selectedRole.name,
                                      color: selectedRole.color,
                                      icon: selectedRole.icon || 'shield',
                                      iconUrl: selectedRole.iconUrl,
                                    }}
                                    size="sm"
                                  />
                                )}
                            </div>
                            <p className="text-[11px] text-neutral-500">
                              Rank {selectedRole.position} · 42 granular permissions
                              {!canEditSelectedRole ? ' · Read-only (above or equal to your rank)' : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={!canEditSelectedRole}
                            onClick={async () => {
                              try {
                                const res = await apiRequest<{ role: CommunityRole }>(
                                  `/api/communities/${community.id}/roles/${selectedRole.id}/duplicate`,
                                  { method: 'POST' }
                                );
                                void syncRoleToFirestore(res.role, community.ownerId).catch(() => {});
                                setSelectedRoleId(res.role.id);
                                onRefresh();
                                onToast(`Duplicated ${selectedRole.name}!`, 'success');
                              } catch (err: unknown) {
                                onToast(err instanceof Error ? err.message : 'Duplicate failed.', 'error');
                              }
                            }}
                            className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Duplicate</span>
                          </button>

                          {!selectedRole.isDefault && selectedRole.baseType !== 'owner' && (
                            <button
                              type="button"
                              disabled={!canEditSelectedRole}
                              onClick={() => setConfirmDeleteRoleId(selectedRole.id)}
                              className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-xs font-medium text-rose-600 disabled:opacity-40 cursor-pointer"
                            >
                              Delete Role
                            </button>
                          )}
                        </div>
                      </div>

                      {confirmDeleteRoleId === selectedRole.id && (
                        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-rose-700 dark:text-rose-300">
                            Permanently delete role "{selectedRole.name}" and unassign from members?
                          </span>
                          <div className="flex gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoleId(null)}
                              className="px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-white/20 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(
                                  `/api/communities/${community.id}/roles/${selectedRole.id}`,
                                  { method: 'DELETE' }
                                );
                                setConfirmDeleteRoleId(null);
                                onRefresh();
                                onToast('Role deleted.', 'info');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Role Badge Icon Customization (Discord-Style) */}
                      <div className="p-3.5 rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-neutral-50/70 dark:bg-white/[0.03] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h5 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                              Role Badge Icon
                            </h5>
                            <p className="text-[11px] text-neutral-500">
                              Upload a custom image (PNG, JPG, WEBP, SVG, Animated GIF up to 4 MB) or pick a built-in badge icon.
                            </p>
                          </div>
                          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canEditSelectedRole}
                              checked={
                                selectedRole.showRoleIcon !== false &&
                                Boolean(selectedRole.showRoleIcon || selectedRole.iconUrl)
                              }
                              onChange={(e) =>
                                void handlePatchRole(selectedRole.id, { showRoleIcon: e.target.checked })
                              }
                              className="accent-[#FCCD31]"
                            />
                            <span>Show Role Icon</span>
                          </label>
                        </div>

                        <input
                          ref={roleIconInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif,.svg,.gif"
                          onChange={(e) => void handleUploadRoleIconFile(e)}
                          className="hidden"
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={!canEditSelectedRole || uploadingRoleIcon}
                            onClick={() => roleIconInputRef.current?.click()}
                            className="h-8 px-3 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>
                              {uploadingRoleIcon
                                ? 'Uploading...'
                                : selectedRole.iconUrl
                                ? 'Replace Custom Icon'
                                : 'Upload Custom Icon'}
                            </span>
                          </button>

                          {selectedRole.iconUrl && (
                            <button
                              type="button"
                              disabled={!canEditSelectedRole}
                              onClick={() =>
                                void handlePatchRole(selectedRole.id, {
                                  iconUrl: '',
                                  iconMimeType: '',
                                  iconAnimated: false,
                                })
                              }
                              className="h-8 px-2.5 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 text-xs font-medium disabled:opacity-50 cursor-pointer"
                            >
                              Remove Custom Icon
                            </button>
                          )}
                        </div>

                        <div>
                          <p className="text-[11px] font-medium text-neutral-500 mb-1.5">Built-in Role Icons</p>
                          <div className="flex flex-wrap gap-1.5">
                            {BUILT_IN_ROLE_ICONS.map((iconKey) => {
                              const activeBuiltIn =
                                !selectedRole.iconUrl && (selectedRole.icon || 'shield') === iconKey;
                              return (
                                <button
                                  key={iconKey}
                                  type="button"
                                  disabled={!canEditSelectedRole}
                                  title={iconKey}
                                  aria-label={`Select ${iconKey} role icon`}
                                  onClick={() =>
                                    void handlePatchRole(selectedRole.id, {
                                      icon: iconKey,
                                      iconUrl: '',
                                      iconMimeType: '',
                                      iconAnimated: false,
                                      showRoleIcon: true,
                                    })
                                  }
                                  className={`w-8 h-8 rounded-xl border inline-flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer ${
                                    activeBuiltIn
                                      ? 'border-[#FCCD31] bg-[#FCCD31]/15'
                                      : 'border-neutral-200 dark:border-white/10 bg-white dark:bg-neutral-950 hover:border-[#FCCD31]/60'
                                  }`}
                                >
                                  <RoleBadgeIcon
                                    badge={{
                                      roleName: selectedRole.name,
                                      color: selectedRole.color,
                                      icon: iconKey,
                                    }}
                                    size="sm"
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Live Member Name + Role Badge Preview */}
                        <div className="px-3 py-2 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-neutral-500">Live Chat &amp; Member List Preview</span>
                          <div className="flex items-center gap-2 min-w-0">
                            <UserAvatar user={currentUser} size="xs" showStatus={false} />
                            <StyledDisplayName
                              name={currentUser.displayName}
                              font={currentUser.displayFont}
                              effect={currentUser.nameEffect}
                              roleBadge={
                                selectedRole.showRoleIcon !== false &&
                                (selectedRole.showRoleIcon || selectedRole.iconUrl)
                                  ? {
                                      roleId: selectedRole.id,
                                      roleName: selectedRole.name,
                                      color: selectedRole.color,
                                      icon: selectedRole.icon || 'shield',
                                      iconUrl: selectedRole.iconUrl,
                                      iconAnimated: selectedRole.iconAnimated,
                                      position: selectedRole.position,
                                    }
                                  : undefined
                              }
                              tagText={serverTagText || undefined}
                              tagColor={serverTagColor}
                              tagEmojiUrl={serverTagEmojiUrl || undefined}
                              tagEmojiName={serverTagEmojiName || undefined}
                              className="text-xs font-semibold"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Role Display Toggles */}
                      <div className="flex flex-wrap items-center gap-4 text-xs">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!canEditSelectedRole}
                            checked={Boolean(selectedRole.hoist)}
                            onChange={(e) => void handlePatchRole(selectedRole.id, { hoist: e.target.checked })}
                            className="accent-[#FCCD31]"
                          />
                          <span>Display role members separately (Hoist)</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!canEditSelectedRole}
                            checked={Boolean(selectedRole.mentionable)}
                            onChange={(e) =>
                              void handlePatchRole(selectedRole.id, { mentionable: e.target.checked })
                            }
                            className="accent-[#FCCD31]"
                          />
                          <span>Allow anyone to @mention this role</span>
                        </label>
                      </div>

                      {/* Bulk Role Assignment */}
                      {!selectedRole.isDefault && (
                        <div className="p-3 rounded-xl bg-neutral-50 dark:bg-white/[0.03] border border-neutral-200/70 dark:border-white/10 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold">Bulk Role Assignment</span>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={bulkMemberUids.length === 0 || !canEditSelectedRole}
                                onClick={() => void handleBulkRoleAssign('add')}
                                className="px-2.5 py-1 rounded-lg bg-[#FCCD31] text-[#141413] text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                              >
                                Assign ({bulkMemberUids.length})
                              </button>
                              <button
                                type="button"
                                disabled={bulkMemberUids.length === 0 || !canEditSelectedRole}
                                onClick={() => void handleBulkRoleAssign('remove')}
                                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                              >
                                Remove ({bulkMemberUids.length})
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                            {members.map((m) => {
                              const u = users[m.uid];
                              const checked = bulkMemberUids.includes(m.uid);
                              const hasIt = m.roleIds.includes(selectedRole.id);
                              return (
                                <button
                                  key={m.uid}
                                  type="button"
                                  onClick={() =>
                                    setBulkMemberUids((prev) =>
                                      prev.includes(m.uid) ? prev.filter((x) => x !== m.uid) : [...prev, m.uid]
                                    )
                                  }
                                  className={`px-2 py-1 rounded-lg text-[11px] border cursor-pointer ${
                                    checked
                                      ? 'border-[#FCCD31] bg-[#FCCD31]/15 font-semibold'
                                      : 'border-neutral-200 dark:border-white/10'
                                  }`}
                                >
                                  {u?.displayName || m.uid}
                                  {hasIt ? ' ✓' : ''}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Permission Search & Grouped Matrix */}
                      <div>
                        <input
                          type="text"
                          value={permSearch}
                          onChange={(e) => setPermSearch(e.target.value)}
                          placeholder="Search 42 permissions..."
                          aria-label="Search permissions"
                          className="w-full h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs mb-3"
                        />

                        <div className="space-y-4 max-h-96 overflow-y-auto pr-1">
                          {PERMISSION_GROUPS.map((groupName) => {
                            const items = PERMISSION_CATALOG.filter(
                              (p) =>
                                p.group === groupName &&
                                (!permSearch.trim() ||
                                  p.label.toLowerCase().includes(permSearch.toLowerCase()) ||
                                  p.description.toLowerCase().includes(permSearch.toLowerCase()))
                            );
                            if (items.length === 0) return null;
                            return (
                              <div key={groupName} className="space-y-1.5">
                                <h5 className="text-[11px] font-bold text-neutral-500">{groupName}</h5>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {items.map((perm) => (
                                    <label
                                      key={perm.key}
                                      className="flex items-start justify-between gap-2 px-3 py-2 rounded-xl bg-neutral-50 dark:bg-white/5 text-xs cursor-pointer"
                                    >
                                      <div className="min-w-0">
                                        <p className="font-semibold text-neutral-900 dark:text-neutral-100">
                                          {perm.label}
                                        </p>
                                        <p className="text-[10px] text-neutral-500 leading-snug">
                                          {perm.description}
                                        </p>
                                      </div>
                                      <input
                                        type="checkbox"
                                        disabled={
                                          !canEditSelectedRole ||
                                          (!isServerOwner && !checkPerm(perm.key))
                                        }
                                        checked={Boolean(selectedRole.permissions[perm.key])}
                                        onChange={() =>
                                          void handlePatchRole(selectedRole.id, {
                                            permissions: {
                                              ...selectedRole.permissions,
                                              [perm.key]: !selectedRole.permissions[perm.key],
                                            },
                                          })
                                        }
                                        className="w-4 h-4 mt-0.5 accent-[#FCCD31] shrink-0 disabled:opacity-40"
                                      />
                                    </label>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ==============================================================
                4. FREE COMMUNITY TAGS
               ============================================================== */}
            {tab === 'tags' && (
              <div className="space-y-5 max-w-2xl">
                <p className="text-xs text-neutral-500">
                  Server Tags display beside member names in channels, member lists, and user profiles — including custom uploaded image &amp; animated GIF emojis.
                </p>
                <form
                  onSubmit={handleCreateTag}
                  className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="text"
                      maxLength={14}
                      value={tagLabel}
                      onChange={(e) => setTagLabel(e.target.value)}
                      placeholder="Tag text (e.g. VIP, PRO, ELITE)"
                      aria-label="New community tag text"
                      className="flex-1 min-w-[160px] h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                    <input
                      type="color"
                      value={tagColor}
                      onChange={(e) => setTagColor(e.target.value)}
                      aria-label="Community tag color"
                      className="w-9 h-9 rounded-lg border border-neutral-200 cursor-pointer"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
                    >
                      Create Server Tag
                    </button>
                  </div>

                  <TagEmojiPickerEditor
                    compact
                    userTagEmojis={userTagEmojis}
                    onTagEmojisChange={onTagEmojisChange}
                    selectedEmojiId={newTagEmoji.emojiId}
                    selectedEmojiUrl={newTagEmoji.emojiUrl}
                    selectedEmojiName={newTagEmoji.emojiName}
                    tagText={tagLabel || 'VIP'}
                    tagColor={tagColor}
                    onSelect={(next) => setNewTagEmoji(next)}
                    onToast={onToast}
                  />
                </form>

                <div className="space-y-2.5">
                  {tags.map((tg) => {
                    const isEditing = editingTagId === tg.id;
                    return (
                      <div
                        key={tg.id}
                        className="p-3 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-semibold"
                            style={{
                              color: tg.color,
                              borderColor: `${tg.color}55`,
                              backgroundColor: `${tg.color}12`,
                            }}
                          >
                            {tg.emojiUrl && (
                              <img
                                src={tg.emojiUrl}
                                alt={tg.emojiName || 'Tag emoji'}
                                referrerPolicy="no-referrer"
                                className="w-4 h-4 object-contain shrink-0"
                              />
                            )}
                            {tg.label && <span>{tg.label}</span>}
                          </span>

                          {canEditProfile && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingTagId(null);
                                  } else {
                                    setEditingTagId(tg.id);
                                    setEditTagLabel(tg.label || '');
                                    setEditTagColor(tg.color || '#FCCD31');
                                    setEditTagEmoji({
                                      emojiId: tg.emojiId,
                                      emojiUrl: tg.emojiUrl,
                                      emojiName: tg.emojiName,
                                      emojiAnimated: tg.emojiAnimated,
                                    });
                                  }
                                }}
                                className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-medium cursor-pointer"
                              >
                                {isEditing ? 'Cancel' : 'Customize Emoji / Text'}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete tag ${tg.label}`}
                                onClick={async () => {
                                  try {
                                    await apiRequest(`/api/communities/${community.id}/tags/${tg.id}`, {
                                      method: 'DELETE',
                                    });
                                    onRefresh();
                                    onToast('Tag deleted.', 'info');
                                  } catch (err: unknown) {
                                    onToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
                                  }
                                }}
                                className="h-8 w-8 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-500 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {isEditing && (
                          <div className="pt-2 border-t border-neutral-200/70 dark:border-white/10 space-y-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                maxLength={14}
                                value={editTagLabel}
                                onChange={(e) => setEditTagLabel(e.target.value)}
                                placeholder="Tag text"
                                className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                              />
                              <input
                                type="color"
                                value={editTagColor}
                                onChange={(e) => setEditTagColor(e.target.value)}
                                className="w-9 h-9 rounded-lg border border-neutral-200 cursor-pointer"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const res = await apiRequest<{ tag: CommunityTagItem }>(
                                      `/api/communities/${community.id}/tags/${tg.id}`,
                                      {
                                        method: 'PATCH',
                                        body: JSON.stringify({
                                          label: editTagLabel.trim(),
                                          color: editTagColor,
                                          emojiId: editTagEmoji.emojiId || '',
                                          emojiUrl: editTagEmoji.emojiUrl || '',
                                          emojiName: editTagEmoji.emojiName || '',
                                          emojiAnimated: Boolean(editTagEmoji.emojiAnimated),
                                        }),
                                      }
                                    );
                                    if (res.tag) {
                                      void syncCommunityTagToFirestore(res.tag, community.ownerId).catch(() => {});
                                    }
                                    setEditingTagId(null);
                                    onRefresh();
                                    onToast('Server Tag updated!', 'success');
                                  } catch (err: unknown) {
                                    onToast(err instanceof Error ? err.message : 'Update failed.', 'error');
                                  }
                                }}
                                className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                              >
                                Save Tag
                              </button>
                            </div>

                            <TagEmojiPickerEditor
                              compact
                              userTagEmojis={userTagEmojis}
                              onTagEmojisChange={onTagEmojisChange}
                              selectedEmojiId={editTagEmoji.emojiId}
                              selectedEmojiUrl={editTagEmoji.emojiUrl}
                              selectedEmojiName={editTagEmoji.emojiName}
                              tagText={editTagLabel || 'VIP'}
                              tagColor={editTagColor}
                              onSelect={(next) => setEditTagEmoji(next)}
                              onToast={onToast}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==============================================================
                5. INVITATIONS
               ============================================================== */}
            {tab === 'invites' && (
              <div className="space-y-5">
                <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                  <div>
                    <label className="block text-[11px] text-neutral-500 mb-1">Custom Code (Optional)</label>
                    <input
                      type="text"
                      value={customInviteCode}
                      onChange={(e) => setCustomInviteCode(e.target.value)}
                      placeholder="e.g. MASTO2026"
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-neutral-500 mb-1">Max Uses (0 = Unlimited)</label>
                    <input
                      type="number"
                      min={0}
                      value={inviteMaxUses}
                      onChange={(e) => setInviteMaxUses(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-neutral-500 mb-1">Expires In Hours (0 = Never)</label>
                    <input
                      type="number"
                      min={0}
                      value={inviteExpiryHours}
                      onChange={(e) => setInviteExpiryHours(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                  >
                    Generate Invite
                  </button>
                </form>

                <div className="space-y-2">
                  {invites.map((inv) => (
                    <div
                      key={inv.code}
                      className="px-4 py-3 rounded-xl border border-neutral-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold text-neutral-900 dark:text-neutral-100">{inv.code}</span>
                        <span className="text-neutral-500 tabular-nums">
                          {' '}
                          · Uses: {inv.uses}/{inv.maxUses || '∞'} · {inv.revoked ? 'Revoked' : 'Active'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(inv.code);
                            onToast(`Copied invite code ${inv.code}`, 'info');
                          }}
                          className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-white/15 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </button>
                        {!inv.revoked && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/invites/${inv.code}`, { method: 'DELETE' });
                              onRefresh();
                            }}
                            className="px-2.5 py-1 rounded-lg text-rose-500 border border-rose-200 dark:border-rose-500/30 cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ==============================================================
                6. MEMBERS & MULTI-ROLE ASSIGNMENT
               ============================================================== */}
            {tab === 'members' && (
              <div className="space-y-3">
                <div className="relative max-w-sm">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Search server members..."
                    aria-label="Search server members"
                    className="w-full h-9 pl-8 pr-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                  />
                </div>

                {filteredMembers.map((m) => {
                  const u = users[m.uid];
                  const suspended = isMemberTimedOut(m);
                  const customRoles = sortedRoles.filter((r) => !r.isDefault);
                  const canModThis = canModerateTarget(
                    myMember,
                    m,
                    community.ownerId,
                    roles,
                    'warn_members'
                  );

                  const memberRoleBadge = resolveMemberRoleIcon(
                    m,
                    community.ownerId,
                    roles,
                    community
                  );
                  const memberTag = tags.find((tg) => tg.id === m.tagId);
                  const memberTagEmojiUrl =
                    memberTag?.emojiUrl ||
                    (memberTag && memberTag.label === community.tagText
                      ? community.tagEmojiUrl
                      : undefined) ||
                    (!memberTag ? u?.communityTagEmojiUrl : undefined);
                  const memberTagEmojiName =
                    memberTag?.emojiName ||
                    (memberTag && memberTag.label === community.tagText
                      ? community.tagEmojiName
                      : undefined) ||
                    (!memberTag ? u?.communityTagEmojiName : undefined);

                  return (
                    <div
                      key={m.uid}
                      className="px-4 py-3 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar user={u} size="xs" />
                          <div className="min-w-0">
                            <StyledDisplayName
                              name={u?.displayName || m.uid}
                              font={u?.displayFont}
                              effect={u?.nameEffect}
                              nameColor={u?.nameColor}
                              roleBadge={memberRoleBadge}
                              tagText={memberTag?.label || u?.communityTagText}
                              tagColor={memberTag?.color || u?.communityTagColor}
                              tagEmojiUrl={memberTagEmojiUrl}
                              tagEmojiName={memberTagEmojiName}
                              className="font-bold text-neutral-900 dark:text-neutral-100"
                            />
                            <p className="text-[11px] text-neutral-500">
                              @{u?.username} · {m.baseRole}
                              {suspended ? ' · Suspended' : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={m.baseRole}
                            disabled={
                              m.baseRole === 'owner' ||
                              m.uid === community.ownerId ||
                              !canManageMembers ||
                              (!isServerOwner &&
                                getHighestRolePosition(m, community.ownerId, roles) >= actorHighestRank)
                            }
                            aria-label={`Base role for ${u?.displayName || m.uid}`}
                            onChange={async (e) => {
                              try {
                                await apiRequest(`/api/communities/${community.id}/members/${m.uid}/roles`, {
                                  method: 'POST',
                                  body: JSON.stringify({ baseRole: e.target.value }),
                                });
                                onRefresh();
                              } catch (err: unknown) {
                                onToast(err instanceof Error ? err.message : 'Role change denied.', 'error');
                              }
                            }}
                            className="h-8 px-2 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 disabled:opacity-50"
                          >
                            {m.baseRole === 'owner' && (
                              <option value="owner" disabled>
                                Owner
                              </option>
                            )}
                            <option value="admin" disabled={!isServerOwner}>
                              Admin {isServerOwner ? '' : '(Owner Only)'}
                            </option>
                            <option value="moderator">Moderator</option>
                            <option value="member">Member</option>
                            <option value="guest">Guest</option>
                          </select>

                          <select
                            value={m.tagId || ''}
                            disabled={!canManageMembers && !canManageTags}
                            aria-label={`Assign tag for ${u?.displayName || m.uid}`}
                            onChange={async (e) => {
                              try {
                                await apiRequest(`/api/communities/${community.id}/members/${m.uid}/tag`, {
                                  method: 'POST',
                                  body: JSON.stringify({ tagId: e.target.value }),
                                });
                                onRefresh();
                              } catch (err: unknown) {
                                onToast(err instanceof Error ? err.message : 'Tag assignment denied.', 'error');
                              }
                            }}
                            className="h-8 px-2 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 disabled:opacity-50"
                          >
                            <option value="">No Tag</option>
                            {tags.map((tg) => (
                              <option key={tg.id} value={tg.id}>
                                {tg.label}
                              </option>
                            ))}
                          </select>

                          {canModThis && (
                            <button
                              type="button"
                              onClick={() => {
                                setModTargetUid(m.uid);
                                setTab('moderation');
                              }}
                              className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 font-semibold cursor-pointer"
                            >
                              Moderate
                            </button>
                          )}
                        </div>
                      </div>

                      {customRoles.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] text-neutral-400">Custom Roles:</span>
                          {customRoles.map((cr) => {
                            const active = m.roleIds.includes(cr.id);
                            const canToggleThisRole =
                              isServerOwner || (canManageMembers && cr.position < actorHighestRank);
                            return (
                              <button
                                key={cr.id}
                                type="button"
                                disabled={!canToggleThisRole}
                                onClick={async () => {
                                  try {
                                    await apiRequest(
                                      `/api/communities/${community.id}/members/${m.uid}/roles`,
                                      {
                                        method: 'POST',
                                        body: JSON.stringify({ toggleRoleId: cr.id }),
                                      }
                                    );
                                    onRefresh();
                                  } catch (err: unknown) {
                                    onToast(err instanceof Error ? err.message : 'Role toggle denied.', 'error');
                                  }
                                }}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border disabled:opacity-40 cursor-pointer ${
                                  active ? 'bg-[#FCCD31]/15' : 'opacity-65 hover:opacity-100'
                                }`}
                                style={{
                                  color: cr.color,
                                  borderColor: active ? cr.color : 'rgba(150,150,150,0.3)',
                                }}
                              >
                                {active ? '✓ ' : '+ '}
                                {cr.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* ==============================================================
                7. SAFETY, MODERATION ACTIONS, WARNINGS, APPEALS & AUDIT LOGS
               ============================================================== */}
            {tab === 'moderation' && (
              <div className="space-y-6">
                {/* Execute Moderation Action */}
                <form
                  onSubmit={requestModerate}
                  className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3"
                >
                  <h4 className="text-xs font-bold flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-rose-500" />
                    <span>Execute Moderation Action (Ban, Temp Ban, Kick, Suspend, Warning)</span>
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <select
                      required
                      value={modTargetUid}
                      onChange={(e) => setModTargetUid(e.target.value)}
                      aria-label="Member to moderate"
                      className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="">Select member...</option>
                      {members
                        .filter((m) => m.uid !== community.ownerId && m.uid !== currentUser.uid)
                        .map((m) => (
                          <option key={m.uid} value={m.uid}>
                            {users[m.uid]?.displayName || m.uid} (@{users[m.uid]?.username || m.uid})
                          </option>
                        ))}
                    </select>

                    <select
                      value={modAction}
                      onChange={(e) =>
                        setModAction(e.target.value as 'warn' | 'suspend' | 'kick' | 'temp_ban' | 'ban')
                      }
                      aria-label="Moderation action type"
                      className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="warn">Issue Warning</option>
                      <option value="suspend">Suspend Member</option>
                      <option value="kick">Kick Member</option>
                      <option value="temp_ban">Temporary Ban</option>
                      <option value="ban">Permanent Ban</option>
                    </select>

                    {(modAction === 'suspend' || modAction === 'temp_ban') && (
                      <select
                        value={modDurationMin}
                        onChange={(e) => setModDurationMin(Number(e.target.value))}
                        aria-label="Moderation duration"
                        className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs tabular-nums"
                      >
                        <option value={15}>15 minutes</option>
                        <option value={30}>30 minutes</option>
                        <option value={60}>1 hour</option>
                        <option value={360}>6 hours</option>
                        <option value={1440}>24 hours (1d)</option>
                        <option value={10080}>7 days</option>
                      </select>
                    )}

                    {modAction === 'warn' && (
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={modPoints}
                        onChange={(e) => setModPoints(Number(e.target.value))}
                        aria-label="Warning points"
                        placeholder="Points"
                        className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs tabular-nums"
                      />
                    )}

                    <input
                      type="text"
                      required
                      value={modReason}
                      onChange={(e) => setModReason(e.target.value)}
                      placeholder="Reason (logged in audit history)..."
                      aria-label="Moderation reason"
                      className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-neutral-500">
                      Tip: You can also run <code>/ban</code>, <code>/kick</code>, <code>/suspend</code>, and{' '}
                      <code>/warning</code> directly inside any channel.
                    </span>
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Execute Action
                    </button>
                  </div>
                </form>

                {/* Active Bans & Active Suspensions */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-2.5">
                    <h4 className="text-xs font-bold flex items-center gap-1.5">
                      <Ban className="w-3.5 h-3.5 text-rose-500" />
                      <span>Banned Users ({community.bannedUserIds.length})</span>
                    </h4>
                    {community.bannedUserIds.length === 0 ? (
                      <p className="text-xs text-neutral-500">No banned users in this server.</p>
                    ) : (
                      community.bannedUserIds.map((bUid) => {
                        const u = users[bUid];
                        const exp = community.bannedUntil?.[bUid];
                        const rsn = community.banReasons?.[bUid];
                        return (
                          <div
                            key={bUid}
                            className="p-2.5 rounded-xl bg-neutral-50 dark:bg-white/5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold truncate">
                                {u ? `${u.displayName} (@${u.username})` : bUid}
                              </p>
                              <p className="text-[11px] text-neutral-500 truncate">
                                {exp ? `Expires ${new Date(exp).toLocaleString()}` : 'Permanent Ban'}
                                {rsn ? ` · ${rsn}` : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void executeModeration({
                                  targetUid: bUid,
                                  actionType: 'unban',
                                  reason: 'Unbanned by moderator',
                                })
                              }
                              className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0 cursor-pointer"
                            >
                              Unban
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-2.5">
                    <h4 className="text-xs font-bold">Active Suspensions ({activeSuspensions.length})</h4>
                    {activeSuspensions.length === 0 ? (
                      <p className="text-xs text-neutral-500">No members are currently suspended.</p>
                    ) : (
                      activeSuspensions.map((sm) => {
                        const u = users[sm.uid];
                        return (
                          <div
                            key={sm.uid}
                            className="p-2.5 rounded-xl bg-neutral-50 dark:bg-white/5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold truncate">
                                {u ? `${u.displayName} (@${u.username})` : sm.uid}
                              </p>
                              <p className="text-[11px] text-neutral-500 truncate tabular-nums">
                                Until {sm.timeoutUntil ? new Date(sm.timeoutUntil).toLocaleString() : ''}
                                {sm.timeoutReason ? ` · ${sm.timeoutReason}` : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void executeModeration({
                                  targetUid: sm.uid,
                                  actionType: 'unsuspend',
                                  reason: 'Suspension lifted early',
                                })
                              }
                              className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0 cursor-pointer"
                            >
                              Unsuspend
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Warning History & Removal */}
                <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold">Active Warning Records ({activeWarnings.length})</h4>
                    <select
                      value={warningFilterUid}
                      onChange={(e) => setWarningFilterUid(e.target.value)}
                      aria-label="Filter warnings by member"
                      className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    >
                      <option value="all">All Members</option>
                      {members.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {users[m.uid]?.displayName || m.uid}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeWarnings.length === 0 ? (
                    <p className="text-xs text-neutral-500">No active warnings recorded.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {activeWarnings.map((w) => (
                        <div
                          key={w.id}
                          className="px-3 py-2 rounded-xl bg-neutral-50 dark:bg-white/5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold">
                              {users[w.targetUid]?.displayName || w.targetUid}
                            </span>
                            <span className="text-neutral-500 tabular-nums">
                              {' '}
                              · {w.points} pt(s) · by @{users[w.moderatorId]?.username || 'mod'} — {w.reason}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/communities/${community.id}/warnings/${w.id}`, {
                                  method: 'DELETE',
                                });
                                onRefresh();
                                onToast('Warning removed from member history.', 'info');
                              } catch (err: unknown) {
                                onToast(err instanceof Error ? err.message : 'Unable to remove warning.', 'error');
                              }
                            }}
                            className="px-2 py-1 rounded-lg text-rose-500 border border-rose-200 dark:border-rose-500/30 shrink-0 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Member Appeals Queue */}
                <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3">
                  <h4 className="text-xs font-bold">Member Appeals ({communityAppeals.length})</h4>
                  {communityAppeals.length === 0 ? (
                    <p className="text-xs text-neutral-500">No appeals submitted yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {communityAppeals.map((ap) => (
                        <div
                          key={ap.id}
                          className="p-3 rounded-xl bg-neutral-50 dark:bg-white/5 space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold">
                              {users[ap.appellantUid]?.displayName || ap.appellantUid} · {ap.actionType.toUpperCase()} Appeal
                            </span>
                            <span className="text-[11px] text-neutral-500 capitalize">{ap.status}</span>
                          </div>
                          <p className="text-neutral-700 dark:text-neutral-300">{ap.statement}</p>
                          {ap.status === 'pending' && (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={appealNoteById[ap.id] || ''}
                                onChange={(e) =>
                                  setAppealNoteById((prev) => ({ ...prev, [ap.id]: e.target.value }))
                                }
                                placeholder="Optional moderator note..."
                                aria-label="Appeal review note"
                                className="flex-1 h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiRequest(`/api/communities/${community.id}/appeals/${ap.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({
                                      status: 'approved',
                                      reviewNote: appealNoteById[ap.id] || 'Approved',
                                    }),
                                  });
                                  onRefresh();
                                  onToast('Appeal approved and restriction lifted!', 'success');
                                }}
                                className="h-8 px-3 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiRequest(`/api/communities/${community.id}/appeals/${ap.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({
                                      status: 'rejected',
                                      reviewNote: appealNoteById[ap.id] || 'Rejected',
                                    }),
                                  });
                                  onRefresh();
                                  onToast('Appeal rejected.', 'info');
                                }}
                                className="h-8 px-3 rounded-lg border border-rose-300 text-rose-600 font-semibold cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Warning Points Thresholds & Auto-Mod */}
                <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3">
                  <h4 className="text-xs font-bold">Automatic Warning Thresholds &amp; Auto-Moderation</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[11px] text-neutral-500 mb-1">Default Warn Pts</label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={defaultWarnPts}
                        onChange={(e) => setDefaultWarnPts(Number(e.target.value))}
                        className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-neutral-500 mb-1">Auto-Suspend At Pts</label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={autoSuspendPts}
                        onChange={(e) => setAutoSuspendPts(Number(e.target.value))}
                        className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-neutral-500 mb-1">Suspend Mins</label>
                      <input
                        type="number"
                        min={5}
                        max={10080}
                        value={autoSuspendMins}
                        onChange={(e) => setAutoSuspendMins(Number(e.target.value))}
                        className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-neutral-500 mb-1">Auto-Ban At Pts</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={autoBanPts}
                        onChange={(e) => setAutoBanPts(Number(e.target.value))}
                        className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appealsEnabled}
                        onChange={(e) => setAppealsEnabled(e.target.checked)}
                        className="accent-[#FCCD31]"
                      />
                      <span>Allow Member Appeals</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={spamDetection}
                        onChange={(e) => setSpamDetection(e.target.checked)}
                        className="accent-[#FCCD31]"
                      />
                      <span>Burst Spam Filter</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={linkFiltering}
                        onChange={(e) => setLinkFiltering(e.target.checked)}
                        className="accent-[#FCCD31]"
                      />
                      <span>External Link Filter</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inviteProtection}
                        onChange={(e) => setInviteProtection(e.target.checked)}
                        className="accent-[#FCCD31]"
                      />
                      <span>Invite Protection</span>
                    </label>
                  </div>

                  <div>
                    <label className="block text-[11px] text-neutral-500 mb-1">
                      Blocked Words (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={blockedWordsStr}
                      onChange={(e) => setBlockedWordsStr(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveModConfigAndAutoMod}
                    className="px-4 py-1.5 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                  >
                    Save Moderation &amp; Safety Rules
                  </button>
                </div>

                {/* Filterable Moderation & Audit Logs */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold">
                      Moderation &amp; Audit History ({filteredModLogs.length} / {auditLogs.length} audit events)
                    </h4>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={modLogSearch}
                        onChange={(e) => setModLogSearch(e.target.value)}
                        placeholder="Search logs..."
                        aria-label="Search moderation logs"
                        className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      />
                      <select
                        value={modLogFilter}
                        onChange={(e) => setModLogFilter(e.target.value)}
                        aria-label="Filter moderation action type"
                        className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      >
                        <option value="all">All Actions</option>
                        <option value="ban">Ban</option>
                        <option value="temp_ban">Temp Ban</option>
                        <option value="unban">Unban</option>
                        <option value="kick">Kick</option>
                        <option value="timeout">Suspend</option>
                        <option value="unsuspend">Unsuspend</option>
                        <option value="warn">Warning</option>
                      </select>
                    </div>
                  </div>

                  {filteredModLogs.length === 0 ? (
                    <p className="text-xs text-neutral-500">No matching moderation events.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto">
                      {filteredModLogs.map((log) => (
                        <div
                          key={log.id}
                          className="px-3.5 py-2 rounded-xl bg-neutral-50 dark:bg-white/5 text-xs flex flex-wrap items-center justify-between gap-2"
                        >
                          <span>
                            <strong>{log.actionType.toUpperCase()}</strong> on{' '}
                            {users[log.targetUid]?.displayName || log.targetUid} by @
                            {users[log.moderatorId]?.username || 'mod'} — {log.reason}
                          </span>
                          <span className="text-[11px] text-neutral-400 tabular-nums">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ==============================================================
                8. BOTS & WEBHOOKS
               ============================================================== */}
            {tab === 'integrations' && (
              <div className="space-y-6">
                <div className="p-5 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-4 bg-neutral-50/50 dark:bg-neutral-900/40">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-[#FCCD31]/15 flex items-center justify-center text-[#8F6300] dark:text-[#FCCD31]">
                        <Bot className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Custom Server Bots & Chat Hooks</h4>
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                          Create custom bots and use them in chat via <code>/bot-name/message</code>. You can choose whether members can also invoke them.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Bot creation form */}
                  <div className="p-4 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-neutral-950 space-y-3 shadow-xs">
                    <h5 className="text-xs font-bold text-neutral-800 dark:text-neutral-200">Create New Bot</h5>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 block mb-1">
                          Bot Name *
                        </label>
                        <input
                          type="text"
                          value={botName}
                          onChange={(e) => setBotName(e.target.value)}
                          placeholder="e.g. Announcer, HelperBot"
                          aria-label="Bot name"
                          className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 block mb-1">
                          Bot Description
                        </label>
                        <input
                          type="text"
                          value={botDesc}
                          onChange={(e) => setBotDesc(e.target.value)}
                          placeholder="e.g. Community assistant & event notifier"
                          aria-label="Bot description"
                          className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 block mb-1">
                          Bot Profile Picture (PFP)
                        </label>
                        <div className="flex gap-2 items-center">
                          {botPfp ? (
                            <img src={botPfp} alt="Bot PFP" className="w-9 h-9 rounded-xl object-cover ring-2 ring-[#FCCD31]/30 shrink-0" />
                          ) : (
                            <div className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-400 shrink-0">
                              <Bot className="w-4 h-4" />
                            </div>
                          )}
                          <label className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            <span>{botUploadingPfp ? 'Uploading...' : 'Upload PFP'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                setBotUploadingPfp(true);
                                try {
                                  const { file: opt } = await compressImageForUpload(file, { maxWidth: 512, maxHeight: 512, quality: 0.9 });
                                  const up = await uploadMediaFile(opt, 'attachment');
                                  setBotPfp(up.url);
                                  onToast('Bot PFP uploaded!', 'success');
                                } catch (err: unknown) {
                                  onToast(err instanceof Error ? err.message : 'Upload failed', 'error');
                                } finally {
                                  setBotUploadingPfp(false);
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 block mb-1">
                          Bot Banner
                        </label>
                        <div className="flex gap-2 items-center">
                          {botBanner ? (
                            <img src={botBanner} alt="Bot Banner" className="w-16 h-9 rounded-xl object-cover ring-2 ring-[#FCCD31]/30 shrink-0" />
                          ) : (
                            <div className="w-16 h-9 rounded-xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-400 shrink-0 text-[10px]">
                              No banner
                            </div>
                          )}
                          <label className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            <span>{botUploadingBanner ? 'Uploading...' : 'Upload Banner'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                setBotUploadingBanner(true);
                                try {
                                  const { file: opt } = await compressImageForUpload(file, { maxWidth: 1200, maxHeight: 400, quality: 0.85 });
                                  const up = await uploadMediaFile(opt, 'attachment');
                                  setBotBanner(up.url);
                                  onToast('Bot banner uploaded!', 'success');
                                } catch (err: unknown) {
                                  onToast(err instanceof Error ? err.message : 'Upload failed', 'error');
                                } finally {
                                  setBotUploadingBanner(false);
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    </div>

                    <div className="pt-1 flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer text-xs text-neutral-700 dark:text-neutral-300">
                        <input
                          type="checkbox"
                          checked={botAllowMembers}
                          onChange={(e) => setBotAllowMembers(e.target.checked)}
                          className="w-4 h-4 rounded text-[#8F6300] dark:text-[#FCCD31] focus:ring-[#FCCD31]"
                        />
                        <span>Allow all server members to invoke this bot (if unchecked, only server admins can use it)</span>
                      </label>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!botName.trim()) {
                            onToast('Please enter a bot name.', 'error');
                            return;
                          }
                          try {
                            await apiRequest(`/api/communities/${community.id}/bots`, {
                              method: 'POST',
                              body: JSON.stringify({
                                name: botName.trim(),
                                description: botDesc.trim(),
                                avatarUrl: botPfp.trim() || undefined,
                                bannerUrl: botBanner.trim() || undefined,
                                allowMembers: botAllowMembers,
                                prefix: '/',
                              }),
                            });
                            setBotName('');
                            setBotDesc('');
                            setBotPfp('');
                            setBotBanner('');
                            setBotAllowMembers(false);
                            onRefresh();
                            onToast(`Bot created! Use in chat: /${botName.trim().toLowerCase().replace(/\s+/g, '-')}/message`, 'success');
                          } catch (err: unknown) {
                            onToast(err instanceof Error ? err.message : 'Failed to create bot.', 'error');
                          }
                        }}
                        className="px-5 h-9 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer shadow-xs whitespace-nowrap"
                      >
                        Create Bot
                      </button>
                    </div>
                  </div>

                  {/* Active Bots List */}
                  <div className="space-y-2 pt-2">
                    <h5 className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                      Configured Bots ({bots.length})
                    </h5>
                    {bots.length === 0 ? (
                      <p className="text-xs text-neutral-500 py-3 text-center">
                        No bots configured yet. Create a bot above to use commands like <code>/bot-name/message</code>.
                      </p>
                    ) : (
                      bots.map((b) => (
                        <div
                          key={b.id}
                          className="p-3 rounded-xl border border-neutral-200/70 dark:border-white/10 bg-white dark:bg-neutral-950 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {b.avatarUrl ? (
                              <img src={b.avatarUrl} alt={b.name} className="w-10 h-10 rounded-xl object-cover ring-2 ring-[#FCCD31]/30 shrink-0" />
                            ) : (
                              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FCCD31] to-[#FFE066] text-[#141413] flex items-center justify-center font-bold shrink-0">
                                <Bot className="w-5 h-5" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-neutral-900 dark:text-neutral-100">{b.name}</span>
                                <span className="px-1.5 py-0.5 rounded-md bg-[#FCCD31]/15 text-[#8F6300] dark:text-[#FCCD31] font-bold text-[10px]">BOT</span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                  b.allowMembers
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
                                }`}>
                                  {b.allowMembers ? 'All Members' : 'Admin Only'}
                                </span>
                              </div>
                              <p className="text-[11px] text-neutral-500 truncate">{b.description || 'Custom server bot assistant'}</p>
                              <p className="text-[11px] text-[#8F6300] dark:text-[#FCCD31] font-mono mt-0.5">
                                /{b.name.toLowerCase().replace(/\s+/g, '-')}/[message]
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiRequest(`/api/communities/${community.id}/bots/${b.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ allowMembers: !b.allowMembers }),
                                  });
                                  onRefresh();
                                  onToast(`Updated permission for @${b.name}`, 'info');
                                } catch (err: unknown) {
                                  onToast(err instanceof Error ? err.message : 'Update failed', 'error');
                                }
                              }}
                              className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] font-medium hover:border-[#FCCD31] cursor-pointer"
                            >
                              {b.allowMembers ? 'Restrict to Admins' : 'Allow All Members'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.confirm(`Delete bot @${b.name}?`)) return;
                                try {
                                  await apiRequest(`/api/communities/${community.id}/bots/${b.id}`, {
                                    method: 'DELETE',
                                  });
                                  onRefresh();
                                  onToast(`Deleted bot @${b.name}`, 'success');
                                } catch (err: unknown) {
                                  onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
                                }
                              }}
                              className="h-8 w-8 rounded-lg border border-rose-300/60 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center cursor-pointer"
                              title="Delete bot"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 space-y-3">
                  <h4 className="text-xs font-bold">Channel Webhooks</h4>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={whName}
                      onChange={(e) => setWhName(e.target.value)}
                      placeholder="Webhook name..."
                      aria-label="Webhook name"
                      className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    />
                    <select
                      value={whChannelId}
                      onChange={(e) => setWhChannelId(e.target.value)}
                      aria-label="Webhook target channel"
                      className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                    >
                      {channels
                        .filter((c) => c.type === 'text' || c.type === 'announcement')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            #{c.name}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!whName.trim()) return;
                        await apiRequest(`/api/communities/${community.id}/webhooks`, {
                          method: 'POST',
                          body: JSON.stringify({ name: whName, channelId: whChannelId }),
                        });
                        setWhName('');
                        onRefresh();
                        onToast('Webhook created!', 'success');
                      }}
                      className="px-4 h-9 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                    >
                      Create Webhook
                    </button>
                  </div>
                  {webhooks.map((w) => (
                    <div
                      key={w.id}
                      className="py-2 border-t border-neutral-100 dark:border-white/5 flex items-center justify-between text-xs"
                    >
                      <div>
                        <strong>{w.name}</strong> · <span className="font-mono text-neutral-500">{w.maskedToken}</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/webhooks/${w.id}/test`, { method: 'POST' });
                          onToast('Webhook test message dispatched!', 'success');
                        }}
                        className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-white/15 text-xs cursor-pointer"
                      >
                        Send Test Event
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Crop Modal for Server Icon & Banners */}
      {cropRequest && (
        <ImageCropModal
          file={cropRequest.file}
          aspect={cropRequest.kind === 'icon' ? 'square' : 'banner'}
          title={
            cropRequest.kind === 'icon'
              ? 'Crop & Preview Server Icon'
              : cropRequest.kind === 'banner'
              ? 'Crop & Preview Server Banner'
              : 'Crop & Preview Welcome Banner'
          }
          onCancel={() => setCropRequest(null)}
          onConfirm={(cropped) => void handleCropConfirmed(cropped)}
        />
      )}

      {/* Confirmation Dialog for Destructive Moderation Actions */}
      {confirmModModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm moderation action"
          className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Confirm {confirmModModal.actionType.replace('_', ' ').toUpperCase()}
                </h4>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  Are you sure you want to apply{' '}
                  <strong>{confirmModModal.actionType.replace('_', ' ')}</strong> to{' '}
                  <strong>
                    {users[confirmModModal.targetUid]?.displayName || confirmModModal.targetUid}
                  </strong>
                  ? Reason: "{confirmModModal.reason}"
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModModal(null)}
                className="h-9 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeModeration(confirmModModal)}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Action
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
