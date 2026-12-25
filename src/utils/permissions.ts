import type {
  BaseRoleType,
  ChannelCategoryItem,
  ChannelItem,
  ChannelPermissionOverride,
  CommunityMemberRecord,
  CommunityRole,
  CommunitySpace,
  PermissionKey,
} from '../types/mastodon.ts';

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  group: 'Server Management' | 'Moderation' | 'Messaging' | 'Voice & Media';
}

export const PLATFORM_ADMIN_EMAILS = [
  'minhajanimates@gmail.com',
  'johndispatcher121@gmail.com',
  'thexenozdevz@gmail.com',
] as const;

export function isPlatformAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (PLATFORM_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export const PERMISSION_CATALOG: PermissionMeta[] = [
  // Server Management
  { key: 'manage_community', label: 'Manage Server', description: 'Configure core server settings, auto-mod, and integrations.', group: 'Server Management' },
  { key: 'edit_server_profile', label: 'Edit Server Profile', description: 'Update server name, description, unique URL, theme, and tags.', group: 'Server Management' },
  { key: 'change_server_icon_banner', label: 'Change Server Icon & Banner', description: 'Upload, crop, replace, or remove server icon and banners.', group: 'Server Management' },
  { key: 'create_invitations', label: 'Create Invitations', description: 'Generate invite links for new members to join.', group: 'Server Management' },
  { key: 'manage_channels', label: 'Manage Channels', description: 'Create, edit, delete, and configure channel overrides.', group: 'Server Management' },
  { key: 'manage_categories', label: 'Manage Categories', description: 'Create, rename, reorder, and configure channel categories.', group: 'Server Management' },
  { key: 'manage_roles', label: 'Manage Roles', description: 'Create, duplicate, reorder, and assign roles below your rank.', group: 'Server Management' },
  { key: 'manage_members', label: 'Manage Members', description: 'Assign member roles, community tags, and nicknames.', group: 'Server Management' },
  { key: 'manage_events', label: 'Manage Events', description: 'Schedule, edit, and host community events.', group: 'Server Management' },
  { key: 'manage_announcements', label: 'Post Announcements', description: 'Publish updates in announcement channels.', group: 'Server Management' },

  // Moderation
  { key: 'view_channel', label: 'View Channels', description: 'Read channel history and see channels in the sidebar.', group: 'Moderation' },
  { key: 'ban_members', label: 'Ban & Unban Members', description: 'Permanently or temporarily ban and unban lower-ranked members.', group: 'Moderation' },
  { key: 'kick_members', label: 'Kick Members', description: 'Remove lower-ranked members from the server.', group: 'Moderation' },
  { key: 'timeout_members', label: 'Suspend / Unsuspend Members', description: 'Temporarily restrict members from sending messages or speaking.', group: 'Moderation' },
  { key: 'warn_members', label: 'Warn Members', description: 'Issue formal warnings with warning points.', group: 'Moderation' },
  { key: 'manage_warnings', label: 'Manage Warnings & Appeals', description: 'Remove incorrect warnings and review member appeals.', group: 'Moderation' },
  { key: 'manage_moderation', label: 'Manage Auto-Mod & Thresholds', description: 'Configure warning thresholds and auto-moderation filters.', group: 'Moderation' },
  { key: 'view_audit_logs', label: 'View Audit Logs', description: 'Inspect server moderation and configuration audit history.', group: 'Moderation' },
  { key: 'manage_reports', label: 'Manage Reports', description: 'Review and resolve safety reports within the server.', group: 'Moderation' },

  // Messaging
  { key: 'send_messages', label: 'Send Messages', description: 'Post messages in text, media, and forum channels.', group: 'Messaging' },
  { key: 'edit_own_messages', label: 'Edit Own Messages', description: 'Edit messages you previously sent.', group: 'Messaging' },
  { key: 'delete_own_messages', label: 'Delete Own Messages', description: 'Delete messages you previously sent.', group: 'Messaging' },
  { key: 'delete_messages', label: 'Delete Others’ Messages', description: 'Remove messages sent by other members.', group: 'Messaging' },
  { key: 'attach_files', label: 'Attach Files & Media', description: 'Upload images, videos, audio, and documents.', group: 'Messaging' },
  { key: 'embed_links', label: 'Embed Links', description: 'Share external URLs with rich previews.', group: 'Messaging' },
  { key: 'add_reactions', label: 'Add Reactions', description: 'React to messages using standard or custom emojis.', group: 'Messaging' },
  { key: 'use_custom_emojis', label: 'Use Custom Emojis', description: 'Use global and server custom emojis in messages and reactions.', group: 'Messaging' },
  { key: 'use_stickers', label: 'Use Stickers', description: 'Send global and server custom stickers.', group: 'Messaging' },
  { key: 'send_gifs', label: 'Send GIFs', description: 'Search and send animated GIFs from the picker.', group: 'Messaging' },
  { key: 'create_polls', label: 'Create Polls', description: 'Publish interactive polls in channels.', group: 'Messaging' },
  { key: 'manage_polls', label: 'Manage Polls', description: 'Close or delete polls created by any member.', group: 'Messaging' },
  { key: 'manage_messages', label: 'Pin & Manage Messages', description: 'Pin/unpin important messages in channels.', group: 'Messaging' },
  { key: 'manage_threads', label: 'Manage Threads', description: 'Create, rename, or archive discussion threads.', group: 'Messaging' },
  { key: 'mention_everyone', label: 'Mention @everyone & Roles', description: 'Trigger notifications for everyone or mentionable roles.', group: 'Messaging' },

  // Voice & Media
  { key: 'manage_voice_rooms', label: 'Manage Voice & Stage Rooms', description: 'Configure voice/stage channels and speaker queues.', group: 'Voice & Media' },
  { key: 'join_voice', label: 'Connect to Voice', description: 'Join voice and stage channels.', group: 'Voice & Media' },
  { key: 'speak_voice', label: 'Speak in Voice', description: 'Transmit microphone audio in voice rooms.', group: 'Voice & Media' },
  { key: 'share_video', label: 'Video Camera', description: 'Turn on camera video inside voice rooms.', group: 'Voice & Media' },
  { key: 'share_screen', label: 'Screen Share', description: 'Broadcast screen or application window in voice rooms.', group: 'Voice & Media' },
  { key: 'mute_members', label: 'Mute Members', description: 'Server-mute participants in voice rooms.', group: 'Voice & Media' },
  { key: 'deafen_members', label: 'Deafen Members', description: 'Server-deafen participants in voice rooms.', group: 'Voice & Media' },
  { key: 'move_members', label: 'Move Members', description: 'Move participants between voice channels.', group: 'Voice & Media' },
];

export const ALL_PERMISSIONS: PermissionKey[] = PERMISSION_CATALOG.map((p) => p.key);

export const PERMISSION_GROUPS: Array<'Server Management' | 'Moderation' | 'Messaging' | 'Voice & Media'> = [
  'Server Management',
  'Moderation',
  'Messaging',
  'Voice & Media',
];

export function buildDefaultRolePermissions(baseRole: BaseRoleType): Record<PermissionKey, boolean> {
  const none = {} as Record<PermissionKey, boolean>;
  for (const k of ALL_PERMISSIONS) {
    none[k] = false;
  }

  if (baseRole === 'owner' || baseRole === 'admin') {
    const all = { ...none };
    for (const k of ALL_PERMISSIONS) {
      all[k] = true;
    }
    return all;
  }

  if (baseRole === 'moderator') {
    return {
      ...none,
      view_channel: true,
      create_invitations: true,
      manage_events: true,
      ban_members: true,
      kick_members: true,
      timeout_members: true,
      warn_members: true,
      manage_warnings: true,
      manage_moderation: true,
      view_audit_logs: true,
      manage_reports: true,
      send_messages: true,
      edit_own_messages: true,
      delete_own_messages: true,
      delete_messages: true,
      attach_files: true,
      embed_links: true,
      add_reactions: true,
      use_custom_emojis: true,
      use_stickers: true,
      send_gifs: true,
      create_polls: true,
      manage_polls: true,
      manage_messages: true,
      manage_threads: true,
      mention_everyone: true,
      manage_voice_rooms: true,
      join_voice: true,
      speak_voice: true,
      share_video: true,
      share_screen: true,
      mute_members: true,
      deafen_members: true,
      move_members: true,
    };
  }

  if (baseRole === 'member') {
    return {
      ...none,
      view_channel: true,
      create_invitations: true,
      send_messages: true,
      edit_own_messages: true,
      delete_own_messages: true,
      attach_files: true,
      embed_links: true,
      add_reactions: true,
      use_custom_emojis: true,
      use_stickers: true,
      send_gifs: true,
      create_polls: true,
      join_voice: true,
      speak_voice: true,
      share_video: true,
      share_screen: true,
    };
  }

  // guest (read-only)
  return {
    ...none,
    view_channel: true,
  };
}

export function backfillRolePermissions(
  existing: Partial<Record<PermissionKey, boolean>> | undefined,
  baseType: BaseRoleType = 'member'
): Record<PermissionKey, boolean> {
  const defaults = buildDefaultRolePermissions(baseType);
  if (!existing) return defaults;
  const merged = { ...defaults };
  for (const k of ALL_PERMISSIONS) {
    if (typeof existing[k] === 'boolean') {
      merged[k] = Boolean(existing[k]);
    }
  }
  if (existing.manage_community) {
    if (typeof existing.edit_server_profile !== 'boolean') merged.edit_server_profile = true;
    if (typeof existing.change_server_icon_banner !== 'boolean') merged.change_server_icon_banner = true;
  }
  if (existing.manage_channels && typeof existing.manage_categories !== 'boolean') {
    merged.manage_categories = true;
  }
  if ((existing.timeout_members || existing.ban_members || existing.kick_members) && typeof existing.warn_members !== 'boolean') {
    merged.warn_members = true;
  }
  return merged;
}

export const SERVER_SETTINGS_PERMISSIONS: PermissionKey[] = [
  'manage_community',
  'edit_server_profile',
  'change_server_icon_banner',
  'manage_channels',
  'manage_categories',
  'manage_roles',
  'manage_members',
  'manage_moderation',
  'manage_warnings',
  'kick_members',
  'ban_members',
  'timeout_members',
  'warn_members',
  'view_audit_logs',
];

export function isTrueServerOwner(
  userUid: string | undefined,
  community: Pick<CommunitySpace, 'ownerId' | 'ownershipReviewRequired'> | undefined
): boolean {
  if (!userUid || !community) return false;
  if (community.ownershipReviewRequired) return false;
  return Boolean(community.ownerId) && community.ownerId === userUid;
}

export function isMemberTimedOut(member: CommunityMemberRecord | undefined, nowMs: number = Date.now()): boolean {
  if (!member?.timeoutUntil) return false;
  return new Date(member.timeoutUntil).getTime() > nowMs;
}

export function resolveMemberPermissions(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  nowMs: number = Date.now(),
  ownershipReviewRequired: boolean = false
): Record<PermissionKey, boolean> {
  if (!member) {
    return buildDefaultRolePermissions('guest');
  }
  const isOwner = Boolean(communityOwnerId) && !ownershipReviewRequired && member.uid === communityOwnerId;
  if (isOwner) {
    return buildDefaultRolePermissions('owner');
  }

  const timedOut = isMemberTimedOut(member, nowMs);
  const effectiveBaseRole: BaseRoleType = member.baseRole === 'owner' ? 'admin' : member.baseRole;
  const defaultRole = roles.find(
    (r) => r.communityId === member.communityId && r.isDefault && r.baseType === effectiveBaseRole
  );
  const rawBase = defaultRole ? defaultRole.permissions : buildDefaultRolePermissions(effectiveBaseRole);
  const combined = {} as Record<PermissionKey, boolean>;
  for (const perm of ALL_PERMISSIONS) {
    combined[perm] = Boolean(rawBase[perm]);
  }

  for (const roleId of member.roleIds) {
    const found = roles.find(
      (r) => r.id === roleId && r.communityId === member.communityId && r.baseType !== 'owner'
    );
    if (found) {
      for (const perm of ALL_PERMISSIONS) {
        if (found.permissions[perm]) {
          combined[perm] = true;
        }
      }
    }
  }

  if (ownershipReviewRequired) {
    for (const key of SERVER_SETTINGS_PERMISSIONS) {
      combined[key] = false;
    }
    combined.create_invitations = false;
    combined.manage_events = false;
    combined.manage_announcements = false;
    combined.delete_messages = false;
    combined.manage_polls = false;
    combined.manage_messages = false;
    combined.manage_threads = false;
    combined.manage_voice_rooms = false;
    combined.mute_members = false;
    combined.deafen_members = false;
    combined.move_members = false;
  }

  if (timedOut) {
    combined.send_messages = false;
    combined.attach_files = false;
    combined.add_reactions = false;
    combined.create_polls = false;
    combined.create_invitations = false;
    combined.speak_voice = false;
    combined.share_video = false;
    combined.share_screen = false;
  }

  return combined;
}

export function hasPermission(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  permission: PermissionKey,
  nowMs: number = Date.now(),
  ownershipReviewRequired: boolean = false
): boolean {
  const perms = resolveMemberPermissions(member, communityOwnerId, roles, nowMs, ownershipReviewRequired);
  return Boolean(perms[permission]);
}

export function canAccessServerSettings(
  userUid: string | undefined,
  member: CommunityMemberRecord | undefined,
  community: Pick<CommunitySpace, 'id' | 'ownerId' | 'bannedUserIds' | 'ownershipReviewRequired'> | undefined,
  roles: CommunityRole[],
  nowMs: number = Date.now()
): boolean {
  if (!userUid || !community) return false;
  if (community.ownershipReviewRequired) return false;
  if (community.bannedUserIds?.includes(userUid)) return false;
  if (isTrueServerOwner(userUid, community)) return true;
  if (!member || member.uid !== userUid || member.communityId !== community.id) return false;
  const perms = resolveMemberPermissions(member, community.ownerId, roles, nowMs, Boolean(community.ownershipReviewRequired));
  return SERVER_SETTINGS_PERMISSIONS.some((key) => Boolean(perms[key]));
}

export function validateRolePermissionEscalation(
  actor: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  baselinePermissions: Partial<Record<PermissionKey, boolean>> | undefined,
  requestedPermissions: Partial<Record<PermissionKey, boolean>> | undefined
): { ok: boolean; forbiddenKeys: PermissionKey[] } {
  if (!requestedPermissions) return { ok: true, forbiddenKeys: [] };
  if (Boolean(communityOwnerId) && actor?.uid === communityOwnerId) {
    return { ok: true, forbiddenKeys: [] };
  }
  const actorPerms = resolveMemberPermissions(actor, communityOwnerId, roles);
  const forbiddenKeys: PermissionKey[] = [];
  for (const key of ALL_PERMISSIONS) {
    if (typeof requestedPermissions[key] !== 'boolean') continue;
    const nextVal = Boolean(requestedPermissions[key]);
    const prevVal = baselinePermissions ? Boolean(baselinePermissions[key]) : false;
    if (nextVal !== prevVal && !actorPerms[key]) {
      forbiddenKeys.push(key);
    }
  }
  return { ok: forbiddenKeys.length === 0, forbiddenKeys };
}

export function clampPermissionsToActor(
  actor: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  sourcePermissions: Record<PermissionKey, boolean>
): Record<PermissionKey, boolean> {
  if (Boolean(communityOwnerId) && actor?.uid === communityOwnerId) {
    return { ...sourcePermissions };
  }
  const actorPerms = resolveMemberPermissions(actor, communityOwnerId, roles);
  const clamped = {} as Record<PermissionKey, boolean>;
  for (const key of ALL_PERMISSIONS) {
    clamped[key] = Boolean(sourcePermissions[key] && actorPerms[key]);
  }
  return clamped;
}

export function validateOverridePermissionEscalation(
  actor: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  previousOverrides: ChannelPermissionOverride[] | undefined,
  nextOverrides: ChannelPermissionOverride[] | undefined
): { ok: boolean; forbiddenKeys: PermissionKey[] } {
  if (!nextOverrides) return { ok: true, forbiddenKeys: [] };
  if (Boolean(communityOwnerId) && actor?.uid === communityOwnerId) {
    return { ok: true, forbiddenKeys: [] };
  }
  const actorPerms = resolveMemberPermissions(actor, communityOwnerId, roles);
  const prevMap = new Map<string, { allow: Set<PermissionKey>; deny: Set<PermissionKey> }>();
  for (const ov of previousOverrides || []) {
    prevMap.set(`${ov.targetType}:${ov.targetId}`, {
      allow: new Set(ov.allow || []),
      deny: new Set(ov.deny || []),
    });
  }
  const nextMap = new Map<string, { allow: Set<PermissionKey>; deny: Set<PermissionKey> }>();
  for (const ov of nextOverrides) {
    nextMap.set(`${ov.targetType}:${ov.targetId}`, {
      allow: new Set(ov.allow || []),
      deny: new Set(ov.deny || []),
    });
  }
  const allTargets = new Set<string>([...prevMap.keys(), ...nextMap.keys()]);
  const forbiddenSet = new Set<PermissionKey>();

  for (const targetKey of allTargets) {
    const prev = prevMap.get(targetKey) || { allow: new Set<PermissionKey>(), deny: new Set<PermissionKey>() };
    const next = nextMap.get(targetKey) || { allow: new Set<PermissionKey>(), deny: new Set<PermissionKey>() };
    for (const perm of ALL_PERMISSIONS) {
      const allowChanged = prev.allow.has(perm) !== next.allow.has(perm);
      const denyChanged = prev.deny.has(perm) !== next.deny.has(perm);
      if ((allowChanged || denyChanged) && !actorPerms[perm]) {
        forbiddenSet.add(perm);
      }
    }
  }

  const forbiddenKeys = Array.from(forbiddenSet);
  return { ok: forbiddenKeys.length === 0, forbiddenKeys };
}

function applyOverrideSet(
  perms: Record<PermissionKey, boolean>,
  overrides: ChannelPermissionOverride[] | undefined,
  member: CommunityMemberRecord,
  communityRoles: CommunityRole[]
): void {
  if (!overrides || overrides.length === 0) return;

  // 1. Apply matching role overrides sorted from lowest position to highest, with deny beating allow at same tier
  const memberRoleSet = new Set(member.roleIds);
  const effectiveBase: BaseRoleType = member.baseRole === 'owner' ? 'admin' : member.baseRole;
  // Also match default baseRole role object if present
  for (const r of communityRoles) {
    if (r.communityId === member.communityId && r.isDefault && r.baseType === effectiveBase) {
      memberRoleSet.add(r.id);
    }
  }

  const roleOverrides = overrides
    .filter((o) => o.targetType === 'role' && memberRoleSet.has(o.targetId))
    .sort((a, b) => {
      const posA = communityRoles.find((r) => r.id === a.targetId)?.position ?? 0;
      const posB = communityRoles.find((r) => r.id === b.targetId)?.position ?? 0;
      return posA - posB;
    });

  const roleAllow = new Set<PermissionKey>();
  const roleDeny = new Set<PermissionKey>();
  for (const ov of roleOverrides) {
    for (const k of ov.allow || []) roleAllow.add(k);
    for (const k of ov.deny || []) roleDeny.add(k);
  }
  for (const k of roleAllow) perms[k] = true;
  for (const k of roleDeny) perms[k] = false;

  // 2. Apply explicit member-specific override (highest priority over role overrides)
  const memberOverride = overrides.find((o) => o.targetType === 'member' && o.targetId === member.uid);
  if (memberOverride) {
    for (const k of memberOverride.allow || []) perms[k] = true;
    for (const k of memberOverride.deny || []) perms[k] = false;
  }
}

export function resolveChannelPermissions(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  channel: ChannelItem,
  category?: ChannelCategoryItem,
  nowMs: number = Date.now(),
  ownershipReviewRequired: boolean = false
): Record<PermissionKey, boolean> {
  if (!member) {
    const guestPerms = buildDefaultRolePermissions('guest');
    if (channel.type === 'private' || channel.restrictedRoleIds.length > 0) {
      guestPerms.view_channel = false;
    }
    return guestPerms;
  }

  if (Boolean(communityOwnerId) && !ownershipReviewRequired && member.uid === communityOwnerId) {
    return buildDefaultRolePermissions('owner');
  }

  const perms = resolveMemberPermissions(member, communityOwnerId, roles, nowMs, ownershipReviewRequired);

  // Admins/managers with explicit manage_community or manage_channels retain channel visibility unless denied at member level
  const isServerAdmin = perms.manage_community || perms.manage_channels;

  // Legacy restrictedRoleIds / private channel gate before explicit overrides
  if (!isServerAdmin && (channel.type === 'private' || channel.restrictedRoleIds.length > 0)) {
    if (channel.restrictedRoleIds.length === 0) {
      perms.view_channel = member.baseRole !== 'guest';
    } else {
      perms.view_channel = member.roleIds.some((id) => channel.restrictedRoleIds.includes(id));
    }
  }

  // Category-level permission inheritance
  if (category?.overrides?.length) {
    applyOverrideSet(perms, category.overrides, member, roles);
  }

  // Channel-level overrides (override category inheritance)
  if (channel.overrides?.length) {
    applyOverrideSet(perms, channel.overrides, member, roles);
  }

  if (channel.type === 'announcement' && !perms.manage_announcements && !isServerAdmin) {
    perms.send_messages = false;
  }

  if (channel.readOnly && !isServerAdmin && !perms.manage_messages) {
    perms.send_messages = false;
  }

  // Active suspension always blocks outbound posting/speaking even if a channel override allowed send_messages
  if (isMemberTimedOut(member, nowMs)) {
    perms.send_messages = false;
    perms.attach_files = false;
    perms.add_reactions = false;
    perms.create_polls = false;
    perms.speak_voice = false;
    perms.share_video = false;
    perms.share_screen = false;
  }

  if (!perms.view_channel) {
    perms.send_messages = false;
    perms.join_voice = false;
  }

  return perms;
}

export function canAccessChannel(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  channel: ChannelItem,
  category?: ChannelCategoryItem
): boolean {
  if (!member) {
    if (channel.type === 'private' || channel.restrictedRoleIds.length > 0) return false;
    const hasPublicDeny = channel.overrides?.some((o) => o.deny?.includes('view_channel'));
    return !hasPublicDeny;
  }
  if (Boolean(communityOwnerId) && member.uid === communityOwnerId) return true;
  const perms = resolveChannelPermissions(member, communityOwnerId, roles, channel, category);
  return Boolean(perms.view_channel);
}

export function canPostInChannel(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  channel: ChannelItem,
  category?: ChannelCategoryItem
): boolean {
  if (!member) return false;
  const perms = resolveChannelPermissions(member, communityOwnerId, roles, channel, category);
  return Boolean(perms.view_channel && perms.send_messages);
}

export function hasChannelPermission(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  channel: ChannelItem,
  permission: PermissionKey,
  category?: ChannelCategoryItem
): boolean {
  const perms = resolveChannelPermissions(member, communityOwnerId, roles, channel, category);
  return Boolean(perms[permission]);
}

export function getHighestRolePosition(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[]
): number {
  if (!member) return 0;
  if (Boolean(communityOwnerId) && member.uid === communityOwnerId) return 1000;
  const effectiveBase: BaseRoleType = member.baseRole === 'owner' ? 'admin' : member.baseRole;
  const baseScore: Record<BaseRoleType, number> = {
    owner: 800,
    admin: 800,
    moderator: 500,
    member: 200,
    guest: 50,
  };
  const defaultRole = roles.find(
    (item) => item.communityId === member.communityId && item.isDefault && item.baseType === effectiveBase
  );
  let highest = defaultRole ? Math.min(999, defaultRole.position) : baseScore[effectiveBase] ?? 50;
  for (const roleId of member.roleIds) {
    const r = roles.find(
      (item) => item.id === roleId && item.communityId === member.communityId && item.baseType !== 'owner'
    );
    if (r && r.position > highest) {
      highest = Math.min(999, r.position);
    }
  }
  return Math.min(999, highest);
}

export function canModerateTarget(
  actor: CommunityMemberRecord | undefined,
  target: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  requiredPerm: PermissionKey
): boolean {
  if (!actor || !target) return false;
  if (!communityOwnerId) return false;
  if (actor.uid === target.uid) return false;
  if (target.uid === communityOwnerId) return false;
  if (!hasPermission(actor, communityOwnerId, roles, requiredPerm)) return false;
  const actorRank = getHighestRolePosition(actor, communityOwnerId, roles);
  const targetRank = getHighestRolePosition(target, communityOwnerId, roles);
  return actorRank > targetRank;
}

export const BUILT_IN_ROLE_ICONS = [
  'crown',
  'shield',
  'check-circle',
  'sparkles',
  'star',
  'zap',
  'flame',
  'gem',
  'award',
  'sword',
  'wrench',
  'heart',
  'rocket',
] as const;

export type BuiltInRoleIconKey = (typeof BUILT_IN_ROLE_ICONS)[number];

export interface ResolvedRoleBadge {
  roleId: string;
  roleName: string;
  color: string;
  icon: string;
  iconUrl?: string;
  iconAnimated?: boolean;
  position: number;
}

export function resolveAllMemberRoleIcons(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  community?: Pick<CommunitySpace, 'id' | 'roleIconPriorityOrder'>
): ResolvedRoleBadge[] {
  if (!member) return [];
  const effectiveBase: BaseRoleType =
    Boolean(communityOwnerId) && member.uid === communityOwnerId
      ? 'owner'
      : member.baseRole === 'owner'
      ? 'admin'
      : member.baseRole;

  const heldIds = new Set<string>(member.roleIds || []);
  for (const r of roles) {
    if (r.communityId === member.communityId && r.isDefault && r.baseType === effectiveBase) {
      heldIds.add(r.id);
    }
  }

  const eligible = roles.filter((r) => {
    if (r.communityId !== member.communityId || !heldIds.has(r.id)) return false;
    if (r.showRoleIcon === false) return false;
    return Boolean(r.iconUrl) || Boolean(r.showRoleIcon);
  });

  const priorityOrder = community?.roleIconPriorityOrder || [];

  eligible.sort((a, b) => {
    if (priorityOrder.length > 0) {
      const idxA = priorityOrder.indexOf(a.id);
      const idxB = priorityOrder.indexOf(b.id);
      if (idxA !== -1 || idxB !== -1) {
        if (idxA === -1) return 1;
        if (idxB === -1) return -1;
        if (idxA !== idxB) return idxA - idxB;
      }
    }
    if (typeof a.iconPriority === 'number' || typeof b.iconPriority === 'number') {
      const pa = a.iconPriority ?? -1;
      const pb = b.iconPriority ?? -1;
      if (pa !== pb) return pb - pa;
    }
    if (b.position !== a.position) {
      return b.position - a.position;
    }
    return a.id.localeCompare(b.id);
  });

  return eligible.map((r) => ({
    roleId: r.id,
    roleName: r.name,
    color: r.color || '#FCCD31',
    icon: r.icon || 'shield',
    iconUrl: r.iconUrl || undefined,
    iconAnimated: Boolean(r.iconAnimated),
    position: r.position,
  }));
}

export function resolveMemberRoleIcon(
  member: CommunityMemberRecord | undefined,
  communityOwnerId: string,
  roles: CommunityRole[],
  community?: Pick<CommunitySpace, 'id' | 'roleIconPriorityOrder'>
): ResolvedRoleBadge | undefined {
  const all = resolveAllMemberRoleIcons(member, communityOwnerId, roles, community);
  return all[0];
}
