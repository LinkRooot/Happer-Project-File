import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAnimatedImageBytes,
  evaluatePasswordStrength,
  extractMentions,
  validateEmailFormat,
  validateImageMagicBytes,
  validateMediaAssetUpload,
  validateProfileImageFile,
  validateRoleIconUpload,
  validateSafeSvgBytes,
  validateShortcode,
  validateSignupPayload,
  validateTagEmojiName,
  validateTagEmojiUpload,
  validateUsernameFormat,
} from './validation';
import {
  ALL_PERMISSIONS,
  buildDefaultRolePermissions,
  canAccessChannel,
  canModerateTarget,
  canPostInChannel,
  hasChannelPermission,
  hasPermission,
  resolveChannelPermissions,
  resolveMemberRoleIcon,
} from './permissions';
import {
  evaluateAutoModeration,
  evaluateWarningThresholdAction,
  parseModerationSlashCommand,
  validateInviteAcceptance,
} from './moderation';
import {
  AVATAR_DECORATION_CATALOG,
  AVATAR_DECORATIONS,
  DISPLAY_FONTS,
  NAME_EFFECTS,
  getAvatarDecorationAsset,
  getDisplayFontClass,
  getNameEffectClass,
} from './profileStyles';
import type {
  ChannelCategoryItem,
  ChannelItem,
  CommunityMemberRecord,
  CommunityRole,
} from '../types/mastodon';

test('Signup validation checks all 7 required fields and password strength', () => {
  assert.equal(validateEmailFormat('alex@mastodon.social'), true);
  assert.equal(validateEmailFormat('invalid-email'), false);

  assert.equal(validateUsernameFormat('alex_27').valid, true);
  assert.equal(validateUsernameFormat('ab').valid, false);
  assert.equal(validateUsernameFormat('Alex!').valid, false);

  const weak = evaluatePasswordStrength('short');
  assert.equal(weak.score, 0);

  const strong = evaluatePasswordStrength('Mastodon#2026!Liquid');
  assert.equal(strong.score, 4);

  const signupInvalid = validateSignupPayload({
    email: 'alex@mastodon.app',
    displayName: 'Alex Rivera',
    username: 'alex_rivera',
    password: 'StrongPassword!2026',
    confirmPassword: 'MismatchPassword!2026',
    recaptchaVerified: false,
    agreeTerms: false,
  });
  assert.equal(signupInvalid.valid, false);
  assert.ok(signupInvalid.errors.confirmPassword);
  assert.ok(signupInvalid.errors.recaptcha);
  assert.ok(signupInvalid.errors.agreeTerms);

  const signupValid = validateSignupPayload({
    email: 'alex@mastodon.app',
    displayName: 'Alex Rivera',
    username: 'alex_rivera',
    password: 'StrongPassword!2026',
    confirmPassword: 'StrongPassword!2026',
    recaptchaVerified: true,
    agreeTerms: true,
  });
  assert.equal(signupValid.valid, true);
});

test('Profile & custom media validators support PNG, WEBP, GIF, JPG, JPEG, AVIF and verify magic bytes', () => {
  assert.equal(validateProfileImageFile('image/png', 1024 * 500).valid, true);
  assert.equal(validateProfileImageFile('image/webp', 1024 * 500).valid, true);
  assert.equal(validateProfileImageFile('image/gif', 1024 * 1200).valid, true);
  assert.equal(validateProfileImageFile('image/jpeg', 1024 * 900).valid, true);
  assert.equal(validateProfileImageFile('image/avif', 1024 * 700).valid, true);
  assert.equal(validateProfileImageFile('application/x-msdownload', 1024).valid, false);
  assert.equal(validateProfileImageFile('image/png', 20 * 1024 * 1024).valid, false);

  assert.equal(validateMediaAssetUpload('image/gif', 2 * 1024 * 1024, 'emoji').valid, true);
  assert.equal(validateMediaAssetUpload('image/gif', 6 * 1024 * 1024, 'emoji').valid, false);
  assert.equal(validateMediaAssetUpload('image/avif', 6 * 1024 * 1024, 'sticker').valid, true);

  // Magic byte verification
  assert.equal(
    validateImageMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png'),
    true
  );
  assert.equal(
    validateImageMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), 'image/jpeg'),
    true
  );
  assert.equal(
    validateImageMagicBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'image/gif'),
    true
  );
  assert.equal(
    validateImageMagicBytes(
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
      'image/webp'
    ),
    true
  );
  assert.equal(
    validateImageMagicBytes(
      new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]),
      'image/avif'
    ),
    true
  );
  // Spoofed MZ executable claiming image/png must fail
  assert.equal(
    validateImageMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]), 'image/png'),
    false
  );

  // Shortcode validation
  const validSc = validateShortcode(':mastodon_spark:');
  assert.equal(validSc.valid, true);
  assert.equal(validSc.shortcode, ':mastodon_spark:');
  assert.equal(validateShortcode('a').valid, false);
});

test('42 granular RBAC permissions, category inheritance, channel overrides, and suspension enforcement', () => {
  assert.equal(ALL_PERMISSIONS.length, 42);

  const customRole: CommunityRole = {
    id: 'role_event_host',
    communityId: 'c1',
    name: 'Event Host',
    color: '#FF6900',
    icon: 'calendar',
    description: 'Manages community events',
    position: 350,
    hoist: true,
    permissions: {
      ...buildDefaultRolePermissions('member'),
      manage_events: true,
    },
  };

  const owner: CommunityMemberRecord = {
    uid: 'u_owner',
    communityId: 'c1',
    baseRole: 'owner',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00Z',
  };

  const mod: CommunityMemberRecord = {
    uid: 'u_mod',
    communityId: 'c1',
    baseRole: 'moderator',
    roleIds: [],
    joinedAt: '2026-11-01T00:00:00Z',
  };

  const memberWithEventRole: CommunityMemberRecord = {
    uid: 'u_member',
    communityId: 'c1',
    baseRole: 'member',
    roleIds: ['role_event_host'],
    joinedAt: '2026-11-01T00:00:00Z',
  };

  assert.equal(hasPermission(memberWithEventRole, 'u_owner', [customRole], 'manage_events'), true);
  assert.equal(hasPermission(memberWithEventRole, 'u_owner', [customRole], 'ban_members'), false);
  assert.equal(canModerateTarget(mod, memberWithEventRole, 'u_owner', [customRole], 'kick_members'), true);
  assert.equal(canModerateTarget(mod, owner, 'u_owner', [customRole], 'kick_members'), false);

  const categoryWithDeny: ChannelCategoryItem = {
    id: 'cat_vip',
    communityId: 'c1',
    name: 'VIP Lounge',
    position: 0,
    overrides: [
      {
        targetType: 'role',
        targetId: 'role_event_host',
        allow: [],
        deny: ['send_messages'],
      },
    ],
  };

  const textChannel: ChannelItem = {
    id: 'ch_vip',
    communityId: 'c1',
    categoryId: 'cat_vip',
    name: 'vip-chat',
    type: 'text',
    description: 'VIP updates',
    icon: 'hash',
    position: 0,
    slowModeSeconds: 0,
    restrictedRoleIds: [],
    overrides: [],
  };

  // Category deny blocks send_messages for role_event_host
  assert.equal(
    canPostInChannel(memberWithEventRole, 'u_owner', [customRole], textChannel, categoryWithDeny),
    false
  );

  // Member-specific channel override beats role deny
  const textChannelWithMemberAllow: ChannelItem = {
    ...textChannel,
    overrides: [
      {
        targetType: 'member',
        targetId: 'u_member',
        allow: ['send_messages'],
        deny: [],
      },
    ],
  };
  assert.equal(
    hasChannelPermission(
      memberWithEventRole,
      'u_owner',
      [customRole],
      textChannelWithMemberAllow,
      'send_messages',
      categoryWithDeny
    ),
    true
  );

  // Active suspension blocks send_messages even when channel override allows it
  const suspendedMember: CommunityMemberRecord = {
    ...memberWithEventRole,
    timeoutUntil: new Date(Date.now() + 60_000).toISOString(),
  };
  const resolvedSuspended = resolveChannelPermissions(
    suspendedMember,
    'u_owner',
    [customRole],
    textChannelWithMemberAllow,
    categoryWithDeny
  );
  assert.equal(resolvedSuspended.send_messages, false);

  const privateChannel: ChannelItem = {
    ...textChannel,
    id: 'ch_priv',
    type: 'private',
    restrictedRoleIds: ['role_event_host'],
  };
  assert.equal(canAccessChannel(memberWithEventRole, 'u_owner', [customRole], privateChannel), true);
  assert.equal(canAccessChannel(mod, 'u_owner', [customRole], privateChannel), false);
});

test('Slash moderation commands (/ban, /kick, /suspend, /warning, /unban, /unsuspend) and warning thresholds', () => {
  const permBan = parseModerationSlashCommand('/ban @alex_rivera Spamming malicious links');
  assert.equal(permBan.isModerationCommand, true);
  assert.equal(permBan.parsed?.action, 'ban');
  assert.equal(permBan.parsed?.targetIdentifier, 'alex_rivera');
  assert.equal(permBan.parsed?.reason, 'Spamming malicious links');

  const tempBan = parseModerationSlashCommand('/ban @alex_rivera 24h Cooling off');
  assert.equal(tempBan.parsed?.action, 'temp_ban');
  assert.equal(tempBan.parsed?.durationMinutes, 1440);
  assert.equal(tempBan.parsed?.reason, 'Cooling off');

  const unban = parseModerationSlashCommand('/unban @alex_rivera Appeal accepted');
  assert.equal(unban.parsed?.action, 'unban');

  const kick = parseModerationSlashCommand('/kick @mina.chen Off-topic disruption');
  assert.equal(kick.parsed?.action, 'kick');
  assert.equal(kick.parsed?.targetIdentifier, 'mina.chen');

  const suspend = parseModerationSlashCommand('/suspend @mina.chen 30m Heated argument');
  assert.equal(suspend.parsed?.action, 'suspend');
  assert.equal(suspend.parsed?.durationMinutes, 30);

  const unsuspend = parseModerationSlashCommand('/unsuspend @mina.chen Resolved');
  assert.equal(unsuspend.parsed?.action, 'unsuspend');

  const warn = parseModerationSlashCommand('/warning @mina.chen Please respect channel topic');
  assert.equal(warn.parsed?.action, 'warn');
  assert.equal(warn.parsed?.reason, 'Please respect channel topic');

  const missingUser = parseModerationSlashCommand('/ban');
  assert.equal(missingUser.isModerationCommand, true);
  assert.ok(missingUser.error);

  const modConfig = {
    warningThresholdEnabled: true,
    defaultWarningPoints: 1,
    autoSuspendAtPoints: 3,
    autoSuspendMinutes: 120,
    autoBanAtPoints: 5,
    appealsEnabled: true,
  };
  assert.equal(evaluateWarningThresholdAction(2, modConfig).autoAction, 'none');
  assert.deepEqual(evaluateWarningThresholdAction(3, modConfig), {
    autoAction: 'suspend',
    durationMinutes: 120,
  });
  assert.equal(evaluateWarningThresholdAction(5, modConfig).autoAction, 'ban');
});

test('Auto-moderation catches spam bursts, blocked words, and expired/maxed invites', () => {
  const config = {
    spamDetection: true,
    blockedWords: ['phishing', 'scamtoken'],
    linkFiltering: false,
    inviteProtection: true,
  };

  assert.equal(evaluateAutoModeration('Hello @alex_rivera welcome!', config, [], 10000).allowed, true);
  assert.deepEqual(extractMentions('Hey @Alex_Rivera and @mina.dev!'), ['alex_rivera', 'mina.dev']);

  const blocked = evaluateAutoModeration('Buy free scamtoken right now', config, [], 10000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.ruleTriggered, 'blocked_word');

  const burst = evaluateAutoModeration('Spam', config, [7000, 7500, 8000, 8500, 9000], 10000);
  assert.equal(burst.allowed, false);
  assert.equal(burst.ruleTriggered, 'spam_rate');

  assert.equal(
    validateInviteAcceptance({
      code: 'MASTO27',
      communityId: 'c1',
      creatorId: 'u1',
      maxUses: 5,
      uses: 5,
      expiresAt: null,
      revoked: false,
      createdAt: '2026-11-01T00:00:00Z',
    }).valid,
    false
  );
});

test('All 10 display fonts and 8 free name effects resolve cleanly', () => {
  assert.equal(DISPLAY_FONTS.length, 10);
  assert.ok(DISPLAY_FONTS.includes('GG SANS'));
  assert.ok(DISPLAY_FONTS.includes('Sakura'));
  assert.ok(DISPLAY_FONTS.includes('8Bit'));
  assert.ok(DISPLAY_FONTS.includes('Vampyre'));
  assert.ok(DISPLAY_FONTS.includes('Etna'));
  assert.equal(getDisplayFontClass('Sakura'), 'font-display-sakura');
  assert.equal(NAME_EFFECTS.length, 8);
  assert.equal(getNameEffectClass('Prism'), 'name-effect-prism');
});

test('Avatar decoration catalog includes all 43 uploaded PNG/APNG overlays plus classic rings', () => {
  const imageDecorations = AVATAR_DECORATION_CATALOG.filter((d) => d.isImage && d.imageUrl);
  assert.equal(imageDecorations.length, 43);
  assert.ok(AVATAR_DECORATIONS.includes('Rift Butterfly'));
  assert.ok(AVATAR_DECORATIONS.includes('How To Train Your Dragon'));
  assert.equal(
    getAvatarDecorationAsset('Rift Butterfly')?.imageUrl,
    '/assets/aistudio/rift_butterfly_cb46bc76.png'
  );
  assert.equal(getAvatarDecorationAsset('Liquid Halo')?.isImage, false);
});

test('APNG, animated GIF, and animated WEBP detection preserves animations without false positives', () => {
  // Static PNG (IHDR -> IDAT)
  const staticPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0,
    0x00, 0x00, 0x00, 0x04, 0x49, 0x44, 0x41, 0x54, 1, 2, 3, 4, 0, 0, 0, 0,
  ]);
  assert.equal(detectAnimatedImageBytes(staticPng, 'image/png'), false);

  // APNG (IHDR -> acTL -> IDAT)
  const apng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0,
    0x00, 0x00, 0x00, 0x08, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
    0x00, 0x00, 0x00, 0x04, 0x49, 0x44, 0x41, 0x54, 1, 2, 3, 4, 0, 0, 0, 0,
  ]);
  assert.equal(detectAnimatedImageBytes(apng, 'image/png'), true);

  // Animated GIF
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0]);
  assert.equal(detectAnimatedImageBytes(gif, 'image/gif'), true);

  // Animated WEBP (RIFF....WEBPVP8X with animation flag bit 0x02 at byte 20)
  const animWebp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 30, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x02, 0, 0, 0,
  ]);
  assert.equal(detectAnimatedImageBytes(animWebp, 'image/webp'), true);
});

test('Tag emoji validation, safe SVG role icon validation, and multi-role icon priority resolution', () => {
  const validTag = validateTagEmojiName('  Fire Dragon  ');
  assert.equal(validTag.valid, true);
  assert.equal(validTag.name, 'Fire Dragon');
  assert.equal(validTag.cleanName, 'Fire Dragon');
  assert.equal(validateTagEmojiUpload('image/avif', 200_000).valid, true);
  assert.equal(validateRoleIconUpload('image/svg+xml', 50_000).valid, true);

  const safeSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>');
  assert.equal(validateSafeSvgBytes(safeSvg).valid, true);
  const unsafeSvg = new TextEncoder().encode('<svg onload="alert(1)"><script>evil()</script></svg>');
  assert.equal(validateSafeSvgBytes(unsafeSvg).valid, false);

  const roles: CommunityRole[] = [
    {
      id: 'r_mod',
      communityId: 'c1',
      name: 'Moderator',
      description: 'Moderation staff',
      color: '#10B981',
      icon: 'shield',
      iconUrl: '/uploads/mod.png',
      showRoleIcon: true,
      position: 50,
      hoist: true,
      mentionable: true,
      permissions: buildDefaultRolePermissions('moderator'),
    },
    {
      id: 'r_vip',
      communityId: 'c1',
      name: 'VIP',
      description: 'VIP members',
      color: '#F59E0B',
      icon: 'gem',
      iconUrl: '/uploads/vip.gif',
      showRoleIcon: true,
      position: 20,
      hoist: false,
      mentionable: true,
      permissions: buildDefaultRolePermissions('member'),
    },
  ];
  const member: CommunityMemberRecord = {
    uid: 'u_2',
    communityId: 'c1',
    baseRole: 'member',
    roleIds: ['r_vip', 'r_mod'],
    joinedAt: '2026-11-01T00:00:00Z',
  };
  // Default hierarchy: Moderator (pos 50) wins over VIP (pos 20)
  assert.equal(resolveMemberRoleIcon(member, 'u_owner', roles)?.roleId, 'r_mod');
  // Custom server owner priority order: VIP prioritized ahead of Moderator
  assert.equal(
    resolveMemberRoleIcon(member, 'u_owner', roles, { id: 'c1', roleIconPriorityOrder: ['r_vip', 'r_mod'] })?.roleId,
    'r_vip'
  );
});
