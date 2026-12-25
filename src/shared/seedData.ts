import type {
  AuditLogRecord,
  BotAccountItem,
  ChannelCategoryItem,
  ChannelItem,
  ChatMessage,
  CommunityEventItem,
  CommunityInviteItem,
  CommunityMemberRecord,
  CommunityModerationConfig,
  CommunityPollItem,
  CommunityRole,
  CommunitySpace,
  CommunityTagItem,
  CustomEmojiItem,
  CustomStickerItem,
  DirectConversation,
  ForumPostItem,
  FriendRequestRecord,
  LoginHistoryEntry,
  MessageThreadItem,
  ModerationAppealRecord,
  ModerationLogEntry,
  ModerationWarningRecord,
  NotificationItem,
  SafetyReportItem,
  SavedMessageRecord,
  SessionRecord,
  StickerPackItem,
  UserProfileData,
  UserTagEmojiItem,
  WebhookItem,
} from '../types/mastodon.ts';
import { buildDefaultRolePermissions } from '../utils/permissions.ts';

export interface StoredUserSecret {
  uid: string;
  email: string;
  passwordSalt: string;
  passwordHash: string;
  twoFactorSecret: string;
  totpSecret?: string;
  totpPendingSecret?: string;
  totpLastUsedStep?: number;
  backupCodeHashes?: string[];
  verificationCode: string;
  resetCode?: string;
}

export interface UploadedMediaBlob {
  fileName: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
  uploaderId: string;
  purpose: string;
  createdAt: string;
}

export interface WaitlistEntryRecord {
  id: string;
  email: string;
  name?: string;
  countryCode: string;
  countryName: string;
  position: number;
  createdAt: string;
}

export interface MastodonServerState {
  users: Record<string, UserProfileData>;
  secrets: Record<string, StoredUserSecret>;
  sessions: Record<string, SessionRecord & { tokenHash: string }>;
  revokedSessionIds?: Record<string, string>;
  loginHistory: LoginHistoryEntry[];
  friendships: Record<string, string[]>;
  friendRequests: FriendRequestRecord[];
  blockedUsers: Record<string, string[]>;
  conversations: DirectConversation[];
  messages: ChatMessage[];
  threads: MessageThreadItem[];
  communities: CommunitySpace[];
  communityMembers: CommunityMemberRecord[];
  communityTags: CommunityTagItem[];
  roles: CommunityRole[];
  categories: ChannelCategoryItem[];
  channels: ChannelItem[];
  invites: CommunityInviteItem[];
  events: CommunityEventItem[];
  polls: CommunityPollItem[];
  forumPosts: ForumPostItem[];
  webhooks: (WebhookItem & { secretToken: string })[];
  bots: BotAccountItem[];
  globalEmojis: CustomEmojiItem[];
  stickerPacks: StickerPackItem[];
  globalStickers: CustomStickerItem[];
  userTagEmojis?: UserTagEmojiItem[];
  uploadedFiles?: Record<string, UploadedMediaBlob>;
  warnings: ModerationWarningRecord[];
  appeals: ModerationAppealRecord[];
  moderationLogs: ModerationLogEntry[];
  auditLogs: AuditLogRecord[];
  reports: SafetyReportItem[];
  notifications: NotificationItem[];
  savedMessages: SavedMessageRecord[];
  waitlistEntries?: WaitlistEntryRecord[];
  platformAnnouncements: { id: string; title: string; body: string; createdAt: string; authorId: string }[];
  systemConfig: {
    registrationOpen: boolean;
    maxUploadMb: number;
    maxVoiceParticipants: number;
    rateLimitPerMinute: number;
    strictMediaReview?: boolean;
  };
}

function makeBadgeSvgDataUrl(label: string, bgA: string, bgB: string, glyph: string, animated: boolean = false): string {
  const animTag = animated
    ? `<animateTransform attributeName="transform" type="scale" values="1;1.08;1" dur="1.4s" repeatCount="indefinite" additive="sum" />`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgA}"/>
        <stop offset="100%" stop-color="${bgB}"/>
      </linearGradient>
    </defs>
    <rect x="6" y="6" width="116" height="116" rx="30" fill="url(#g)" stroke="#ffffff" stroke-opacity="0.45" stroke-width="4"/>
    <g transform="translate(64,60)">${animTag}
      <text x="0" y="6" text-anchor="middle" font-size="52" font-family="system-ui, sans-serif">${glyph}</text>
    </g>
    <rect x="20" y="90" width="88" height="24" rx="12" fill="#0f172a" fill-opacity="0.78"/>
    <text x="64" y="106" text-anchor="middle" fill="#ffffff" font-size="13" font-weight="800" font-family="system-ui, sans-serif">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function createDefaultModerationConfig(): CommunityModerationConfig {
  return {
    defaultWarningPoints: 1,
    autoSuspendAtPoints: 3,
    autoSuspendMinutes: 60,
    autoBanAtPoints: 5,
    appealsEnabled: true,
  };
}

export function createStarterGlobalEmojis(now: string = '2026-11-01T14:00:00.000Z'): CustomEmojiItem[] {
  return [
    {
      id: 'gem_ali',
      shortcode: ':ali:',
      name: 'ali',
      imageUrl: makeBadgeSvgDataUrl('ALI', '#FCCD31', '#F59E0B', '😎'),
      mimeType: 'image/svg+xml',
      animated: false,
      category: 'Characters',
      scope: 'global',
      uploaderId: 'u_demo_explorer',
      uploaderUsername: 'mastodon_explorer',
      usageCount: 42,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gem_adam',
      shortcode: ':adam:',
      name: 'adam',
      imageUrl: makeBadgeSvgDataUrl('ADAM', '#0EA5E9', '#6366F1', '🚀'),
      mimeType: 'image/svg+xml',
      animated: false,
      category: 'Characters',
      scope: 'global',
      uploaderId: 'u_marcus',
      uploaderUsername: 'marcus_rtc',
      usageCount: 37,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gem_happy',
      shortcode: ':happy:',
      name: 'happy',
      imageUrl: makeBadgeSvgDataUrl('HAPPY', '#10B981', '#FACC15', '😄', true),
      mimeType: 'image/svg+xml',
      animated: true,
      category: 'Reactions',
      scope: 'global',
      uploaderId: 'u_elena',
      uploaderUsername: 'elena.ui',
      usageCount: 64,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gem_masto_hare',
      shortcode: ':masto_hare:',
      name: 'masto_hare',
      imageUrl: '/assets/aistudio/image_6d3f83c3.png',
      mimeType: 'image/png',
      animated: false,
      category: 'Community',
      scope: 'global',
      uploaderId: 'u_demo_explorer',
      uploaderUsername: 'mastodon_explorer',
      usageCount: 89,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gem_liquid_fire',
      shortcode: ':liquid_fire:',
      name: 'liquid_fire',
      imageUrl: makeBadgeSvgDataUrl('HYPE', '#FCCD31', '#EF4444', '🔥', true),
      mimeType: 'image/svg+xml',
      animated: true,
      category: 'Reactions',
      scope: 'global',
      uploaderId: 'u_elena',
      uploaderUsername: 'elena.ui',
      usageCount: 51,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gem_party_star',
      shortcode: ':party_star:',
      name: 'party_star',
      imageUrl: makeBadgeSvgDataUrl('GG!', '#EC4899', '#FCCD31', '🌟', true),
      mimeType: 'image/svg+xml',
      animated: true,
      category: 'Celebration',
      scope: 'global',
      uploaderId: 'u_hana',
      uploaderUsername: 'hana.pixel',
      usageCount: 29,
      featured: false,
      status: 'approved',
      createdAt: now,
    },
  ];
}

export function createStarterStickerPacks(now: string = '2026-11-01T14:00:00.000Z'): StickerPackItem[] {
  return [
    {
      id: 'pack_liquid_hares',
      name: 'Liquid Glass Hares',
      description: 'Official Happer expressive sticker pack shared across every chat and server.',
      scope: 'global',
      creatorId: 'u_elena',
      creatorUsername: 'elena.ui',
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'pack_cyber_vibes',
      name: 'Ship It & Synth Vibes',
      description: 'Animated celebration stickers for builders, gamers, and late-night voice rooms.',
      scope: 'global',
      creatorId: 'u_marcus',
      creatorUsername: 'marcus_rtc',
      featured: true,
      status: 'approved',
      createdAt: now,
    },
  ];
}

export function createStarterGlobalStickers(now: string = '2026-11-01T14:00:00.000Z'): CustomStickerItem[] {
  return [
    {
      id: 'gst_welcome_wave',
      name: 'Welcome Wave',
      description: 'Warm Happer yellow wave greeting sticker',
      packId: 'pack_liquid_hares',
      packName: 'Liquid Glass Hares',
      imageUrl: makeBadgeSvgDataUrl('HELLO!', '#FCCD31', '#FFB347', '👋', true),
      mimeType: 'image/svg+xml',
      animated: true,
      category: 'Greetings',
      scope: 'global',
      uploaderId: 'u_elena',
      uploaderUsername: 'elena.ui',
      usageCount: 55,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gst_leaping_hare',
      name: 'Happer Leap',
      description: 'Official Happer emblem sticker',
      packId: 'pack_liquid_hares',
      packName: 'Liquid Glass Hares',
      imageUrl: '/assets/aistudio/image_6d3f83c3.png',
      mimeType: 'image/png',
      animated: false,
      category: 'Community',
      scope: 'global',
      uploaderId: 'u_demo_explorer',
      uploaderUsername: 'mastodon_explorer',
      usageCount: 72,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gst_ship_rocket',
      name: 'Shipped to Prod',
      description: 'Launch rocket celebration sticker',
      packId: 'pack_cyber_vibes',
      packName: 'Ship It & Synth Vibes',
      imageUrl: makeBadgeSvgDataUrl('SHIPPED', '#0EA5E9', '#FCCD31', '🚀', true),
      mimeType: 'image/svg+xml',
      animated: true,
      category: 'Expressive',
      scope: 'global',
      uploaderId: 'u_marcus',
      uploaderUsername: 'marcus_rtc',
      usageCount: 48,
      featured: true,
      status: 'approved',
      createdAt: now,
    },
    {
      id: 'gst_synth_jam',
      name: 'Synth Jamming',
      description: 'Late-night modular synth vibes',
      packId: 'pack_cyber_vibes',
      packName: 'Ship It & Synth Vibes',
      imageUrl: makeBadgeSvgDataUrl('VIBES', '#F59E0B', '#EC4899', '🎧', true),
      mimeType: 'image/svg+xml',
      animated: true,
      category: 'Vibes',
      scope: 'global',
      uploaderId: 'u_hana',
      uploaderUsername: 'hana.pixel',
      usageCount: 34,
      featured: false,
      status: 'approved',
      createdAt: now,
    },
  ];
}

export function createDefaultCommunityRoles(communityId: string): CommunityRole[] {
  return [
    {
      id: `${communityId}_role_owner`,
      communityId,
      name: 'Owner',
      color: '#FCCD31',
      icon: 'crown',
      showRoleIcon: true,
      description: 'Community founder with full sovereign permissions.',
      position: 1000,
      hoist: true,
      isDefault: true,
      baseType: 'owner',
      permissions: buildDefaultRolePermissions('owner'),
    },
    {
      id: `${communityId}_role_admin`,
      communityId,
      name: 'Admin',
      color: '#FCCD31',
      icon: 'shield',
      showRoleIcon: true,
      description: 'Administrators managing channels, roles, and community safety.',
      position: 800,
      hoist: true,
      isDefault: true,
      baseType: 'admin',
      permissions: buildDefaultRolePermissions('admin'),
    },
    {
      id: `${communityId}_role_mod`,
      communityId,
      name: 'Moderator',
      color: '#10B981',
      icon: 'check-circle',
      showRoleIcon: true,
      description: 'Moderators keeping conversations welcoming and spam-free.',
      position: 500,
      hoist: true,
      isDefault: true,
      baseType: 'moderator',
      permissions: buildDefaultRolePermissions('moderator'),
    },
    {
      id: `${communityId}_role_member`,
      communityId,
      name: 'Member',
      color: '#64748B',
      icon: 'users',
      showRoleIcon: false,
      description: 'Standard community member.',
      position: 200,
      hoist: false,
      isDefault: true,
      baseType: 'member',
      permissions: buildDefaultRolePermissions('member'),
    },
    {
      id: `${communityId}_role_guest`,
      communityId,
      name: 'Guest',
      color: '#94A3B8',
      icon: 'eye',
      showRoleIcon: false,
      description: 'Read-only visitor role.',
      position: 50,
      hoist: false,
      isDefault: true,
      baseType: 'guest',
      permissions: buildDefaultRolePermissions('guest'),
    },
  ];
}

export function createInitialSeedState(
  hashPasswordFn: (password: string) => { salt: string; hash: string }
): MastodonServerState {
  const now = '2026-11-01T14:00:00.000Z';
  const demoPass = hashPasswordFn('Mastodon!2026');

  const users: Record<string, UserProfileData> = {
    u_demo_explorer: {
      uid: 'u_demo_explorer',
      email: 'demo@mastodon.app',
      recoveryEmail: 'recovery@mastodon.app',
      username: 'mastodon_explorer',
      displayName: 'Alex Vance',
      bio: 'Designing translucent interfaces & real-time communities on Happer ✨ [Demo Account]',
      avatarUrl: '',
      bannerUrl: '',
      status: 'online',
      customActivity: 'Exploring Liquid Glass UI',
      emailVerified: true,
      twoFactorEnabled: false,
      isPlatformAdmin: false,
      createdAt: '2026-09-12T10:00:00.000Z',
      displayFont: 'GG SANS',
      nameEffect: 'Gradient',
      accentColor: '#FCCD31',
      profileGradient: 'linear-gradient(135deg, #FCCD31 0%, #FFB347 100%)',
      profileTheme: 'glass-orange',
      namePlate: 'Liquid Sunset',
      avatarDecoration: 'Liquid Halo',
      bannerDecoration: 'Glass Waves',
      communityTagText: '',
      communityTagColor: '#FCCD31',
      privacy: {
        profileVisibility: 'public',
        showOnlineStatus: true,
        messagePermission: 'everyone',
        friendRequestPermission: 'everyone',
      },
      notificationPrefs: {
        messages: true,
        communities: true,
        mentions: true,
        events: true,
        pushEnabled: true,
        soundEnabled: true,
      },
      chatPrefs: {
        bubbleStyle: 'glass',
        chatBackground: 'clean',
        accentColor: '#FCCD31',
      },
    },
    u_elena: {
      uid: 'u_elena',
      email: 'elena@demo.mastodon.app',
      username: 'elena.ui',
      displayName: 'Elena Rostova',
      bio: 'Design Systems Architect · Typography & Frosted Optics 🌸 [Demo Profile]',
      avatarUrl: '',
      bannerUrl: '',
      status: 'online',
      customActivity: 'Refining iOS 27 Glass Tokens',
      emailVerified: true,
      twoFactorEnabled: true,
      isPlatformAdmin: false,
      createdAt: '2026-08-19T09:30:00.000Z',
      displayFont: 'Sakura',
      nameEffect: 'Prism',
      accentColor: '#FCCD31',
      profileGradient: 'linear-gradient(135deg, #FCCD31 0%, #EC4899 100%)',
      profileTheme: 'light',
      namePlate: 'Sakura Mist',
      avatarDecoration: 'Sakura Petals',
      bannerDecoration: 'Blossom Drift',
      communityTagText: 'DESIGN',
      communityTagColor: '#EC4899',
      privacy: {
        profileVisibility: 'public',
        showOnlineStatus: true,
        messagePermission: 'everyone',
        friendRequestPermission: 'everyone',
      },
      notificationPrefs: {
        messages: true,
        communities: true,
        mentions: true,
        events: true,
        pushEnabled: true,
        soundEnabled: true,
      },
      chatPrefs: {
        bubbleStyle: 'glass',
        chatBackground: 'clean',
        accentColor: '#FCCD31',
      },
    },
    u_marcus: {
      uid: 'u_marcus',
      email: 'marcus@demo.mastodon.app',
      username: 'marcus_rtc',
      displayName: 'Marcus Chen',
      bio: 'WebRTC & Low-Latency Audio Engineer · Open Web Advocate 🎧 [Demo Profile]',
      avatarUrl: '',
      bannerUrl: '',
      status: 'idle',
      customActivity: 'Testing Opus 48kHz Voice Rooms',
      emailVerified: true,
      twoFactorEnabled: true,
      isPlatformAdmin: false,
      createdAt: '2026-07-04T16:15:00.000Z',
      displayFont: 'Mainframe',
      nameEffect: 'Neon',
      accentColor: '#0EA5E9',
      profileGradient: 'linear-gradient(135deg, #0EA5E9 0%, #FCCD31 100%)',
      profileTheme: 'obsidian',
      namePlate: 'Cyber Grid',
      avatarDecoration: 'Amber Orbit',
      bannerDecoration: 'Scanlines',
      communityTagText: 'OSS',
      communityTagColor: '#0EA5E9',
      privacy: {
        profileVisibility: 'public',
        showOnlineStatus: true,
        messagePermission: 'everyone',
        friendRequestPermission: 'everyone',
      },
      notificationPrefs: {
        messages: true,
        communities: true,
        mentions: true,
        events: true,
        pushEnabled: true,
        soundEnabled: true,
      },
      chatPrefs: {
        bubbleStyle: 'modern',
        chatBackground: 'obsidian-grid',
        accentColor: '#0EA5E9',
      },
    },
    u_hana: {
      uid: 'u_hana',
      email: 'hana@demo.mastodon.app',
      username: 'hana.pixel',
      displayName: 'Hana Takahashi',
      bio: '8-Bit Composer & Modular Synth Enthusiast 🎹 [Demo Profile]',
      avatarUrl: '',
      bannerUrl: '',
      status: 'dnd',
      customActivity: 'Recording modular synth stems',
      emailVerified: true,
      twoFactorEnabled: false,
      isPlatformAdmin: false,
      createdAt: '2026-10-01T11:45:00.000Z',
      displayFont: '8Bit',
      nameEffect: 'Gummy',
      accentColor: '#F59E0B',
      profileGradient: 'linear-gradient(135deg, #F59E0B 0%, #EF4444 100%)',
      profileTheme: 'dark',
      namePlate: 'Solar Flare',
      avatarDecoration: 'Pixel Frame',
      bannerDecoration: 'Solar Rays',
      communityTagText: 'SYNTH',
      communityTagColor: '#F59E0B',
      privacy: {
        profileVisibility: 'public',
        showOnlineStatus: true,
        messagePermission: 'everyone',
        friendRequestPermission: 'everyone',
      },
      notificationPrefs: {
        messages: true,
        communities: true,
        mentions: true,
        events: true,
        pushEnabled: true,
        soundEnabled: true,
      },
      chatPrefs: {
        bubbleStyle: 'glass',
        chatBackground: 'warm-glow',
        accentColor: '#F59E0B',
      },
    },
  };

  const secrets: Record<string, StoredUserSecret> = {
    u_demo_explorer: {
      uid: 'u_demo_explorer',
      email: 'demo@mastodon.app',
      passwordSalt: demoPass.salt,
      passwordHash: demoPass.hash,
      twoFactorSecret: 'MASTO-2FA-7741',
      verificationCode: '104928',
    },
    u_elena: {
      uid: 'u_elena',
      email: 'elena@demo.mastodon.app',
      passwordSalt: demoPass.salt,
      passwordHash: demoPass.hash,
      twoFactorSecret: 'MASTO-2FA-8821',
      verificationCode: '882910',
    },
    u_marcus: {
      uid: 'u_marcus',
      email: 'marcus@demo.mastodon.app',
      passwordSalt: demoPass.salt,
      passwordHash: demoPass.hash,
      twoFactorSecret: 'MASTO-2FA-9910',
      verificationCode: '991023',
    },
    u_hana: {
      uid: 'u_hana',
      email: 'hana@demo.mastodon.app',
      passwordSalt: demoPass.salt,
      passwordHash: demoPass.hash,
      twoFactorSecret: 'MASTO-2FA-3319',
      verificationCode: '331944',
    },
  };

  const communities: CommunitySpace[] = [
    {
      id: 'comm_oss_builders',
      slug: 'open-source-builders',
      name: 'Open Source Builders',
      description: 'Demo engineering collective building real-time WebRTC, distributed systems, and open web tools.',
      category: 'Technology',
      visibility: 'public',
      language: 'English',
      ownerId: 'u_marcus',
      iconUrl: '',
      bannerUrl: '',
      accentColor: '#0EA5E9',
      tagText: 'OSS',
      tagColor: '#0EA5E9',
      autoJoinNewUsers: false,
      autoJoinedCount: 0,
      welcomeMessage: 'Share what you are shipping today in #ship-log or hop into Pair Programming voice!',
      rules: [
        'Share reproducible snippets when asking debugging questions.',
        'Respect open-source licenses and credit contributors.',
      ],
      customEmojis: [{ id: 'em_4', shortcode: ':ship_it:', symbol: '🚢' }],
      customStickers: [{ id: 'st_4', name: 'Code Check', symbol: '✅' }],
      autoMod: {
        spamDetection: true,
        blockedWords: ['scamtoken'],
        linkFiltering: false,
        inviteProtection: false,
      },
      bannedUserIds: [],
      isDemo: true,
      createdAt: '2026-09-10T12:00:00.000Z',
    },
    {
      id: 'comm_solaris_audio',
      slug: 'solaris-audio',
      name: 'Solaris Synth & Audio',
      description: 'Demo sound design studio for modular synthesizers, live listening rooms, and lossless stems.',
      category: 'Music',
      visibility: 'public',
      language: 'English',
      ownerId: 'u_hana',
      iconUrl: '',
      bannerUrl: '',
      accentColor: '#F59E0B',
      tagText: 'SYNTH',
      tagColor: '#F59E0B',
      autoJoinNewUsers: false,
      autoJoinedCount: 0,
      welcomeMessage: 'Plug in your headphones and drop your latest synth patch in #patch-notes!',
      rules: ['Constructive audio critique only.', 'Label loudness peaks on experimental patches.'],
      customEmojis: [{ id: 'em_5', shortcode: ':synth_wave:', symbol: '🎛️' }],
      customStickers: [{ id: 'st_5', name: 'Studio Headphones', symbol: '🎧' }],
      autoMod: {
        spamDetection: true,
        blockedWords: [],
        linkFiltering: false,
        inviteProtection: false,
      },
      bannedUserIds: [],
      isDemo: true,
      createdAt: '2026-09-25T18:00:00.000Z',
    },
  ];

  const roles: CommunityRole[] = [
    ...createDefaultCommunityRoles('comm_oss_builders'),
    ...createDefaultCommunityRoles('comm_solaris_audio'),
  ];

  const categories: ChannelCategoryItem[] = [
    { id: 'cat_oss_main', communityId: 'comm_oss_builders', name: 'Engineering', position: 0 },
    { id: 'cat_sol_main', communityId: 'comm_solaris_audio', name: 'Sound Lab', position: 0 },
  ];

  const channels: ChannelItem[] = [
    {
      id: 'ch_oss_general',
      communityId: 'comm_oss_builders',
      categoryId: 'cat_oss_main',
      name: 'ship-log',
      type: 'text',
      description: 'Show off your latest commits and benchmarks.',
      icon: 'hash',
      position: 0,
      slowModeSeconds: 0,
      restrictedRoleIds: [],
    },
    {
      id: 'ch_oss_voice',
      communityId: 'comm_oss_builders',
      categoryId: 'cat_oss_main',
      name: 'Pair Programming',
      type: 'voice',
      description: 'Screen share & live debugging room.',
      icon: 'volume-2',
      position: 1,
      slowModeSeconds: 0,
      restrictedRoleIds: [],
    },
    {
      id: 'ch_sol_general',
      communityId: 'comm_solaris_audio',
      categoryId: 'cat_sol_main',
      name: 'patch-notes',
      type: 'text',
      description: 'Discuss synth patches, audio routing, and acoustics.',
      icon: 'hash',
      position: 0,
      slowModeSeconds: 0,
      restrictedRoleIds: [],
    },
    {
      id: 'ch_sol_voice',
      communityId: 'comm_solaris_audio',
      categoryId: 'cat_sol_main',
      name: 'Listening Room',
      type: 'voice',
      description: 'High-clarity WebRTC listening session.',
      icon: 'volume-2',
      position: 1,
      slowModeSeconds: 0,
      restrictedRoleIds: [],
    },
  ];

  const communityTags: CommunityTagItem[] = [
    { id: 'tag_oss', communityId: 'comm_oss_builders', label: 'OSS', color: '#0EA5E9', visiblePublicly: true },
    { id: 'tag_synth', communityId: 'comm_solaris_audio', label: 'SYNTH', color: '#F59E0B', visiblePublicly: true },
  ];

  const communityMembers: CommunityMemberRecord[] = [
    { uid: 'u_marcus', communityId: 'comm_oss_builders', baseRole: 'owner', roleIds: [], tagId: 'tag_oss', joinedAt: now },
    { uid: 'u_demo_explorer', communityId: 'comm_oss_builders', baseRole: 'member', roleIds: [], tagId: 'tag_oss', joinedAt: now },
    { uid: 'u_hana', communityId: 'comm_solaris_audio', baseRole: 'owner', roleIds: [], tagId: 'tag_synth', joinedAt: now },
  ];

  const invites: CommunityInviteItem[] = [
    {
      code: 'OSSBUILD',
      communityId: 'comm_oss_builders',
      creatorId: 'u_marcus',
      maxUses: 100,
      uses: 8,
      expiresAt: null,
      revoked: false,
      createdAt: now,
    },
  ];

  const conversations: DirectConversation[] = [
    {
      id: 'conv_demo_elena',
      type: 'dm',
      name: 'Elena Rostova',
      description: 'Direct Message',
      iconUrl: '',
      ownerId: 'u_elena',
      memberIds: ['u_demo_explorer', 'u_elena'],
      adminIds: ['u_demo_explorer', 'u_elena'],
      pinnedBy: ['u_demo_explorer'],
      mutedBy: [],
      unreadCountBy: { u_demo_explorer: 1, u_elena: 0 },
      lastMessageAt: '2026-11-01T14:20:00.000Z',
      lastMessagePreview: 'Try customizing your Name Effect to Prism or Neon in Profile — completely free!',
      isDemo: true,
    },
    {
      id: 'conv_group_design',
      type: 'group',
      name: 'Liquid Glass Sprint Crew',
      description: 'Demo group chat for UI tokens, WebRTC tests, and launch sync.',
      iconUrl: '',
      ownerId: 'u_demo_explorer',
      memberIds: ['u_demo_explorer', 'u_elena', 'u_marcus', 'u_hana'],
      adminIds: ['u_demo_explorer', 'u_elena'],
      pinnedBy: [],
      mutedBy: [],
      unreadCountBy: { u_demo_explorer: 0, u_elena: 0, u_marcus: 0, u_hana: 0 },
      lastMessageAt: '2026-11-01T14:25:00.000Z',
      lastMessagePreview: 'Marcus: WebRTC screen share & audio meters are live in Studio Voice Room.',
      isDemo: true,
    },
  ];

  const messages: ChatMessage[] = [
    {
      id: 'msg_seed_dm_1',
      authorId: 'u_elena',
      targetId: 'conv_demo_elena',
      targetType: 'conversation',
      content: 'Try customizing your Name Effect to Prism or Neon in Profile — completely free!',
      pinned: false,
      edited: false,
      reactions: [],
      attachments: [],
      mentions: [],
      readBy: ['u_elena'],
      delivered: true,
      createdAt: '2026-11-01T14:20:00.000Z',
      updatedAt: '2026-11-01T14:20:00.000Z',
    },
    {
      id: 'msg_seed_grp_1',
      authorId: 'u_marcus',
      targetId: 'conv_group_design',
      targetType: 'conversation',
      content: 'WebRTC screen share & audio meters are live in Studio Voice Room.',
      pinned: false,
      edited: false,
      reactions: [{ emoji: '🎧', userIds: ['u_hana'] }],
      attachments: [],
      mentions: [],
      readBy: ['u_marcus', 'u_demo_explorer'],
      delivered: true,
      createdAt: '2026-11-01T14:25:00.000Z',
      updatedAt: '2026-11-01T14:25:00.000Z',
    },
    {
      id: 'msg_seed_oss_1',
      authorId: 'u_marcus',
      targetId: 'ch_oss_general',
      targetType: 'channel',
      communityId: 'comm_oss_builders',
      content: 'Shipped P2P ICE candidate trickle + automatic reconnect over `/ws` today.',
      pinned: false,
      edited: false,
      reactions: [{ emoji: '⚡', userIds: ['u_demo_explorer'] }],
      attachments: [],
      mentions: [],
      readBy: ['u_marcus'],
      delivered: true,
      createdAt: '2026-11-01T14:18:00.000Z',
      updatedAt: '2026-11-01T14:18:00.000Z',
    },
  ];

  const events: CommunityEventItem[] = [
    {
      id: 'ev_webrtc_workshop',
      communityId: 'comm_oss_builders',
      creatorId: 'u_marcus',
      title: 'Zero-Cost WebRTC Mesh & LiveKit Architecture Deep Dive',
      description: 'Hands-on walkthrough of STUN/TURN NAT traversal, screen sharing, and audio spatialization.',
      startsAt: '2026-11-08T19:30:00.000Z',
      location: 'Pair Programming Voice Room',
      isOnline: true,
      bannerColor: '#0EA5E9',
      interestedIds: ['u_demo_explorer'],
      goingIds: ['u_marcus'],
      reminderSetIds: [],
      status: 'scheduled',
      createdAt: now,
    },
  ];

  const polls: CommunityPollItem[] = [];

  const forumPosts: ForumPostItem[] = [];

  const bots: BotAccountItem[] = [];

  const webhooks: (WebhookItem & { secretToken: string })[] = [];

  const auditLogs: AuditLogRecord[] = [];

  const notifications: NotificationItem[] = [
    {
      id: 'notif_seed_2',
      recipientId: 'u_demo_explorer',
      senderId: 'u_hana',
      category: 'friend_request',
      title: 'New friend request from Hana Takahashi (@hana.pixel)',
      body: 'Accept or decline in your Friends tab.',
      linkTarget: { nav: 'friends' },
      read: false,
      createdAt: '2026-11-01T14:10:00.000Z',
    },
  ];

  const savedMessages: SavedMessageRecord[] = [];

  return {
    users,
    secrets,
    sessions: {},
    revokedSessionIds: {},
    loginHistory: [
      {
        id: 'lh_seed_1',
        uid: 'u_demo_explorer',
        deviceName: 'Desktop Browser · Happer Web',
        platform: 'Web / Cross-Platform',
        method: 'password',
        timestamp: now,
        success: true,
      },
    ],
    friendships: {
      u_demo_explorer: ['u_elena', 'u_marcus'],
      u_elena: ['u_demo_explorer', 'u_hana'],
      u_marcus: ['u_demo_explorer'],
      u_hana: ['u_elena'],
    },
    friendRequests: [
      {
        id: 'fr_seed_1',
        fromUid: 'u_hana',
        toUid: 'u_demo_explorer',
        status: 'pending',
        createdAt: '2026-11-01T14:10:00.000Z',
      },
    ],
    blockedUsers: {},
    conversations,
    messages,
    threads: [] as MessageThreadItem[],
    communities,
    communityMembers,
    communityTags,
    roles,
    categories,
    channels,
    invites,
    events,
    polls,
    forumPosts,
    webhooks,
    bots,
    globalEmojis: createStarterGlobalEmojis(now),
    stickerPacks: createStarterStickerPacks(now),
    globalStickers: createStarterGlobalStickers(now),
    userTagEmojis: [],
    warnings: [],
    appeals: [],
    moderationLogs: [],
    auditLogs,
    reports: [
      {
        id: 'rep_seed_1',
        reporterId: 'u_marcus',
        targetType: 'message',
        targetId: 'msg_demo_flagged',
        communityId: 'comm_oss_builders',
        reason: 'Demo safety report: Unsolicited crypto promotion link tested against auto-mod.',
        status: 'open',
        createdAt: '2026-11-01T13:30:00.000Z',
      },
    ],
    notifications,
    savedMessages,
    waitlistEntries: [],
    platformAnnouncements: [
      {
        id: 'ann_seed_1',
        title: 'Welcome to Happer — 100% Free Customization & Real-Time Communities',
        body: 'Enjoy custom fonts, iridescent name effects, community tags, global custom emojis & stickers, and WebRTC voice/video rooms with zero subscription tiers.',
        createdAt: now,
        authorId: 'u_demo_explorer',
      },
    ],
    systemConfig: {
      registrationOpen: true,
      maxUploadMb: 25,
      maxVoiceParticipants: 16,
      rateLimitPerMinute: 90,
      strictMediaReview: false,
    },
  };
}
