export type UserStatus = 'online' | 'idle' | 'dnd' | 'offline';

export type DisplayFontName =
  | 'GG SANS'
  | 'Tempo'
  | 'Jellybean'
  | 'Monkey Bars'
  | 'Sakura'
  | 'Modern'
  | '8Bit'
  | 'Mainframe'
  | 'Vampyre'
  | 'Etna';

export type NameEffectName =
  | 'Solid'
  | 'Gradient'
  | 'Neon'
  | 'Toon'
  | 'Gummy'
  | 'Prism'
  | 'Aurora'
  | 'Chrome';

export type NamePlateStyle =
  | 'None'
  | 'Liquid Sunset'
  | 'Solar Flare'
  | 'Frosted Quartz'
  | 'Obsidian Ember'
  | 'Sakura Mist'
  | 'Cyber Grid';

export type AvatarDecorationStyle = string;

export type BannerDecorationStyle =
  | 'None'
  | 'Glass Waves'
  | 'Solar Rays'
  | 'Starlight'
  | 'Scanlines'
  | 'Blossom Drift';

export type ChannelType =
  | 'text'
  | 'voice'
  | 'announcement'
  | 'forum'
  | 'media'
  | 'private'
  | 'stage';

export type PermissionKey =
  // Server Management
  | 'manage_community'
  | 'edit_server_profile'
  | 'change_server_icon_banner'
  | 'create_invitations'
  | 'manage_channels'
  | 'manage_categories'
  | 'manage_roles'
  | 'manage_members'
  | 'manage_events'
  | 'manage_announcements'
  // Moderation
  | 'view_channel'
  | 'ban_members'
  | 'kick_members'
  | 'timeout_members'
  | 'warn_members'
  | 'manage_warnings'
  | 'manage_moderation'
  | 'view_audit_logs'
  | 'manage_reports'
  // Messaging
  | 'send_messages'
  | 'edit_own_messages'
  | 'delete_own_messages'
  | 'delete_messages'
  | 'attach_files'
  | 'embed_links'
  | 'add_reactions'
  | 'use_custom_emojis'
  | 'use_stickers'
  | 'send_gifs'
  | 'create_polls'
  | 'manage_polls'
  | 'manage_messages'
  | 'manage_threads'
  | 'mention_everyone'
  // Voice & Media
  | 'manage_voice_rooms'
  | 'join_voice'
  | 'speak_voice'
  | 'share_video'
  | 'share_screen'
  | 'mute_members'
  | 'deafen_members'
  | 'move_members';

export type BaseRoleType = 'owner' | 'admin' | 'moderator' | 'member' | 'guest';

export interface UserMediaPrefs {
  favouriteEmojis: string[]; // emoji ids or raw symbols
  recentEmojis: string[];
  favouriteStickers: string[]; // sticker ids
  recentStickers: string[];
  favouriteGifs: string[]; // gif urls or ids
  recentGifs: string[];
}

export interface UserProfileData {
  uid: string;
  firebaseUid?: string;
  email?: string;
  recoveryEmail?: string;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string;
  bannerUrl: string;
  status: UserStatus;
  customActivity?: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  twoFactorMethod?: 'totp' | 'legacy';
  twoFactorReminderDismissedAt?: string;
  isPlatformAdmin: boolean;
  banned?: boolean;
  uploadSuspended?: boolean;
  createdAt: string;
  displayFont: DisplayFontName;
  nameEffect: NameEffectName;
  nameColor?: string;
  accentColor: string;
  profileGradient: string;
  gradientPresetId?: string;
  gradientDirection?: 'to bottom' | 'to top' | 'to right' | 'to left' | '135deg';
  gradientIsCustom?: boolean;
  gradientStops?: Array<{ color: string; position: number }>;
  profileTheme: 'light' | 'dark' | 'glass-orange' | 'obsidian';
  namePlate: NamePlateStyle;
  avatarDecoration: AvatarDecorationStyle;
  bannerDecoration: BannerDecorationStyle;
  communityTagText: string;
  communityTagColor: string;
  communityTagEmojiId?: string;
  communityTagEmojiUrl?: string;
  communityTagEmojiName?: string;
  communityTagEmojiAnimated?: boolean;
  profileUpdatedAt?: string;
  profileRevision?: number;
  needsVaultHydration?: boolean;
  privacy: {
    profileVisibility: 'public' | 'friends' | 'private';
    showOnlineStatus: boolean;
    messagePermission: 'everyone' | 'friends' | 'none';
    friendRequestPermission: 'everyone' | 'mutuals' | 'none';
  };
  notificationPrefs: {
    messages: boolean;
    communities: boolean;
    mentions: boolean;
    events: boolean;
    pushEnabled: boolean;
    soundEnabled: boolean;
  };
  chatPrefs: {
    bubbleStyle: 'glass' | 'modern' | 'compact';
    chatBackground: 'clean' | 'warm-glow' | 'obsidian-grid' | 'frosted-amber';
    accentColor: string;
  };
  mediaPrefs?: UserMediaPrefs;
}

export interface SessionRecord {
  id: string;
  uid: string;
  deviceName: string;
  platform: string;
  ipSummary: string;
  createdAt: string;
  lastActiveAt: string;
  current?: boolean;
}

export interface LoginHistoryEntry {
  id: string;
  uid: string;
  deviceName: string;
  platform: string;
  method: 'password' | 'google' | '2fa';
  timestamp: string;
  success: boolean;
}

export interface AttachmentItem {
  id: string;
  kind: 'image' | 'video' | 'document' | 'gif' | 'sticker' | 'voice';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  durationSec?: number;
  provider?: string;
  attribution?: string;
}

export interface ReactionGroup {
  emoji: string; // standard emoji or ':shortcode:'
  userIds: string[];
}

export interface ChatMessage {
  id: string;
  clientTempId?: string;
  deliveryStatus?: 'sending' | 'sent' | 'failed';
  authorId: string;
  targetId: string;
  targetType: 'conversation' | 'channel';
  communityId?: string;
  threadId?: string;
  content: string;
  replyToId?: string;
  forwardedFrom?: string;
  pinned: boolean;
  edited: boolean;
  reactions: ReactionGroup[];
  attachments: AttachmentItem[];
  mentions: string[];
  readBy: string[];
  delivered: boolean;
  isBot?: boolean;
  botName?: string;
  botAvatarUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageThreadItem {
  id: string;
  communityId: string;
  channelId: string;
  parentMessageId: string;
  creatorId: string;
  title: string;
  messageCount: number;
  createdAt: string;
}

export interface DirectConversation {
  id: string;
  type: 'dm' | 'group';
  name: string;
  description: string;
  iconUrl: string;
  ownerId: string;
  memberIds: string[];
  adminIds: string[];
  pinnedBy: string[];
  mutedBy: string[];
  unreadCountBy: Record<string, number>;
  lastMessageAt: string;
  lastMessagePreview: string;
  isDemo?: boolean;
}

export interface UserTagEmojiItem {
  id: string;
  uid: string;
  name: string;
  imageUrl: string;
  storagePath?: string;
  mimeType: string;
  animated: boolean;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface CommunityTagItem {
  id: string;
  communityId: string;
  creatorId?: string;
  label: string;
  color: string;
  visiblePublicly: boolean;
  emojiId?: string;
  emojiUrl?: string;
  emojiName?: string;
  emojiAnimated?: boolean;
}

export interface CommunityRole {
  id: string;
  communityId: string;
  name: string;
  color: string;
  icon: string;
  iconUrl?: string;
  iconMimeType?: string;
  iconAnimated?: boolean;
  showRoleIcon?: boolean;
  iconPriority?: number;
  description: string;
  position: number;
  hoist: boolean;
  mentionable?: boolean;
  isDefault?: boolean;
  baseType?: BaseRoleType;
  permissions: Record<PermissionKey, boolean>;
}

export interface ChannelPermissionOverride {
  targetType: 'role' | 'member';
  targetId: string; // roleId or uid
  allow: PermissionKey[];
  deny: PermissionKey[];
}

export interface ChannelCategoryItem {
  id: string;
  communityId: string;
  name: string;
  position: number;
  overrides?: ChannelPermissionOverride[];
}

export interface ChannelItem {
  id: string;
  communityId: string;
  categoryId: string;
  name: string;
  type: ChannelType;
  description: string;
  icon: string;
  position: number;
  slowModeSeconds: number;
  restrictedRoleIds: string[];
  readOnly?: boolean;
  overrides?: ChannelPermissionOverride[];
}

export interface CommunityMemberRecord {
  uid: string;
  communityId: string;
  baseRole: BaseRoleType;
  roleIds: string[];
  tagId?: string;
  joinedAt: string;
  timeoutUntil?: string;
  timeoutReason?: string;
}

export interface CommunityInviteItem {
  code: string;
  communityId: string;
  creatorId: string;
  maxUses: number; // 0 = unlimited / permanent
  uses: number;
  expiresAt: string | null; // null = permanent
  revoked: boolean;
  createdAt: string;
}

export interface CommunityEventItem {
  id: string;
  communityId: string;
  creatorId: string;
  title: string;
  description: string;
  startsAt: string;
  location: string;
  isOnline: boolean;
  bannerColor: string;
  interestedIds: string[];
  goingIds: string[];
  reminderSetIds: string[];
  status: 'scheduled' | 'live' | 'completed';
  createdAt: string;
}

export interface PollOption {
  id: string;
  text: string;
  voterIds: string[];
}

export interface CommunityPollItem {
  id: string;
  communityId: string;
  channelId: string;
  creatorId: string;
  question: string;
  imageUrl?: string;
  options: PollOption[];
  expiresAt: string | null;
  allowedRoleIds: string[];
  status: 'open' | 'closed';
  createdAt: string;
}

export interface ForumReply {
  id: string;
  authorId: string;
  content: string;
  createdAt: string;
}

export interface ForumPostItem {
  id: string;
  communityId: string;
  channelId: string;
  authorId: string;
  title: string;
  description: string;
  tags: string[];
  reactions: ReactionGroup[];
  replies: ForumReply[];
  pinned: boolean;
  createdAt: string;
}

export interface WebhookItem {
  id: string;
  communityId: string;
  channelId: string;
  creatorId: string;
  name: string;
  maskedToken: string;
  events: string[];
  active: boolean;
  createdAt: string;
}

export interface BotAccountItem {
  id: string;
  communityId: string;
  ownerId: string;
  name: string;
  slug?: string;
  prefix: string;
  description: string;
  avatarUrl?: string;
  bannerUrl?: string;
  allowMembers?: boolean;
  commands: string[];
  permissions: PermissionKey[];
  active: boolean;
  createdAt: string;
}

export interface CommunityModerationConfig {
  defaultWarningPoints: number;
  autoSuspendAtPoints: number; // 0 = disabled
  autoSuspendMinutes: number;
  autoBanAtPoints: number; // 0 = disabled
  appealsEnabled: boolean;
}

export interface CommunitySpace {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: 'Technology' | 'Gaming' | 'Design' | 'Music' | 'Science' | 'Community' | 'Education';
  tags?: string[];
  visibility: 'public' | 'private';
  language: string;
  ownerId: string;
  ownerFirebaseUid?: string;
  ownershipReviewRequired?: boolean;
  iconUrl: string;
  bannerUrl: string;
  welcomeBannerUrl?: string;
  accentColor: string;
  serverTheme?: 'light' | 'dark' | 'glass-orange' | 'obsidian';
  serverBackground?: 'clean' | 'warm-glow' | 'obsidian-grid' | 'frosted-amber';
  tagText: string;
  tagColor: string;
  tagEmojiId?: string;
  tagEmojiUrl?: string;
  tagEmojiName?: string;
  tagEmojiAnimated?: boolean;
  isVerified?: boolean;
  roleIconPriorityOrder?: string[];
  autoJoinNewUsers?: boolean;
  autoJoinedCount?: number;
  welcomeMessage: string;
  rules: string[];
  customEmojis: { id: string; shortcode: string; symbol: string; imageUrl?: string; animated?: boolean; uploaderId?: string }[];
  customStickers: { id: string; name: string; symbol: string; imageUrl?: string; animated?: boolean; uploaderId?: string }[];
  autoMod: {
    spamDetection: boolean;
    blockedWords: string[];
    linkFiltering: boolean;
    inviteProtection: boolean;
  };
  moderationConfig?: CommunityModerationConfig;
  bannedUserIds: string[];
  bannedUntil?: Record<string, string | null>; // uid -> ISO expiry or null for permanent
  banReasons?: Record<string, string>;
  isDemo?: boolean;
  createdAt: string;
}

export interface CustomEmojiItem {
  id: string;
  shortcode: string; // e.g. ":ali:"
  name: string; // e.g. "ali"
  imageUrl: string;
  mimeType: string;
  animated: boolean;
  category: 'Reactions' | 'Characters' | 'Memes' | 'Gaming' | 'Design' | 'Community' | 'Celebration';
  scope: 'global' | 'server';
  communityId?: string;
  uploaderId: string;
  uploaderUsername: string;
  usageCount: number;
  featured?: boolean;
  status: 'approved' | 'pending' | 'rejected';
  createdAt: string;
}

export interface StickerPackItem {
  id: string;
  name: string;
  description: string;
  bannerUrl?: string;
  scope: 'global' | 'server';
  communityId?: string;
  creatorId: string;
  creatorUsername: string;
  featured?: boolean;
  status: 'approved' | 'pending' | 'rejected';
  createdAt: string;
}

export interface CustomStickerItem {
  id: string;
  name: string;
  description: string;
  packId?: string;
  packName?: string;
  imageUrl: string;
  mimeType: string;
  animated: boolean;
  category: 'Expressive' | 'Characters' | 'Greetings' | 'Gaming' | 'Vibes' | 'Community';
  scope: 'global' | 'server';
  communityId?: string;
  uploaderId: string;
  uploaderUsername: string;
  usageCount: number;
  featured?: boolean;
  status: 'approved' | 'pending' | 'rejected';
  createdAt: string;
}

export interface ExternalGifItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
  width: number;
  height: number;
  category: string;
  provider: 'Tenor' | 'GIPHY' | 'Happer Curated';
  attribution: string;
}

export interface ModerationWarningRecord {
  id: string;
  communityId: string;
  targetUid: string;
  moderatorId: string;
  reason: string;
  points: number;
  active: boolean;
  removedBy?: string;
  removedAt?: string;
  createdAt: string;
}

export interface ModerationAppealRecord {
  id: string;
  communityId: string;
  appellantUid: string;
  actionType: 'ban' | 'temp_ban' | 'suspend' | 'warning';
  statement: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewNote?: string;
  createdAt: string;
  reviewedAt?: string;
}

export interface ModerationLogEntry {
  id: string;
  communityId: string;
  moderatorId: string;
  targetUid: string;
  actionType:
    | 'kick'
    | 'ban'
    | 'temp_ban'
    | 'unban'
    | 'timeout'
    | 'unsuspend'
    | 'warn'
    | 'remove_warn'
    | 'delete_msg'
    | 'automod'
    | 'appeal_approved'
    | 'appeal_rejected';
  reason: string;
  durationMinutes?: number;
  expiresAt?: string | null;
  points?: number;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorId: string;
  scopeId: string; // communityId or 'platform'
  event: string;
  summary: string;
  createdAt: string;
}

export interface SafetyReportItem {
  id: string;
  reporterId: string;
  targetType: 'user' | 'community' | 'message' | 'emoji' | 'sticker';
  targetId: string;
  communityId?: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
  resolvedBy?: string;
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  senderId: string;
  category:
    | 'message'
    | 'friend_request'
    | 'invite'
    | 'announcement'
    | 'mention'
    | 'reply'
    | 'reaction'
    | 'event'
    | 'moderation'
    | 'system';
  title: string;
  body: string;
  linkTarget?: { nav: NavigationSection; communityId?: string; channelId?: string; conversationId?: string };
  read: boolean;
  createdAt: string;
}

export interface SavedMessageRecord {
  id: string;
  uid: string;
  note: string;
  sourceLabel: string;
  originalMessageId?: string;
  attachments: AttachmentItem[];
  createdAt: string;
}

export interface FriendRequestRecord {
  id: string;
  fromUid: string;
  toUid: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}

export interface VoiceParticipant {
  uid: string;
  roomId: string; // channelId or conversationId
  muted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  speaking: boolean;
  joinedAt: string;
}

export interface WaitlistEntry {
  id: string;
  email: string;
  displayName: string;
  countryCode: string;
  countryName: string;
  note?: string;
  status: 'waiting' | 'invited';
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type NavigationSection =
  | 'home'
  | 'dms'
  | 'friends'
  | 'communities'
  | 'discover'
  | 'notifications'
  | 'saved'
  | 'events'
  | 'settings'
  | 'profile'
  | 'happing'
  | 'admin';
