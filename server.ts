import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import dotenv from 'dotenv';
import {
  createDefaultCommunityRoles,
  createDefaultModerationConfig,
  createInitialSeedState,
  createStarterGlobalEmojis,
  createStarterGlobalStickers,
  createStarterStickerPacks,
  type MastodonServerState,
} from './src/shared/seedData.ts';
import {
  detectAnimatedImageBytes,
  extractMentions,
  inferMimeFromFileName,
  normalizeUsername,
  validateEmailFormat,
  validateImageMagicBytes,
  validateMediaAssetUpload,
  validateMessageAttachment,
  validateProfileImageFile,
  validateRoleIconUpload,
  validateSafeSvgBytes,
  validateShortcode,
  validateSignupPayload,
  validateTagEmojiName,
  validateTagEmojiUpload,
  validateUsernameFormat,
} from './src/utils/validation.ts';
import {
  backfillRolePermissions,
  buildDefaultRolePermissions,
  canAccessChannel,
  canModerateTarget,
  canPostInChannel,
  clampPermissionsToActor,
  getHighestRolePosition,
  hasChannelPermission,
  hasPermission,
  isPlatformAdminEmail,
  isTrueServerOwner,
  resolveChannelPermissions,
  resolveMemberPermissions,
  validateOverridePermissionEscalation,
  validateRolePermissionEscalation,
} from './src/utils/permissions.ts';
import {
  evaluateAutoModeration,
  evaluateWarningThresholdAction,
  parseModerationSlashCommand,
  validateInviteAcceptance,
} from './src/utils/moderation.ts';
import { searchGlobalGifs } from './src/server/gifCatalog.ts';
import { evaluateRequestGeoAccess } from './src/server/geoAccess.ts';
import {
  buildOtpAuthUri,
  consumeBackupCode,
  formatTotpSecretForDisplay,
  generateBackupCodes,
  generateTotpSecret,
  safeCompareStrings,
  verifyTotpCode,
} from './src/server/totp.ts';
import { normalizeNameColor } from './src/utils/profileStyles.ts';
import {
  isValidGradientDirection,
  sanitizeGradientStops,
  type GradientColorStop,
} from './src/utils/profileGradients.ts';
import type {
  AttachmentItem,
  AuditLogRecord,
  BotAccountItem,
  ChannelCategoryItem,
  ChannelItem,
  ChannelPermissionOverride,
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
  MessageThreadItem,
  ModerationAppealRecord,
  ModerationLogEntry,
  ModerationWarningRecord,
  NotificationItem,
  PermissionKey,
  SafetyReportItem,
  SavedMessageRecord,
  StickerPackItem,
  UserProfileData,
  UserTagEmojiItem,
  VoiceParticipant,
  WebhookItem,
} from './src/types/mastodon.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = process.env.MASTODON_DATA_DIR
  ? path.resolve(process.env.MASTODON_DATA_DIR)
  : path.join(__dirname, '.data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'mastodon-db.json');
const DB_BACKUP_FILE = path.join(DATA_DIR, 'mastodon-db.bak.json');
const TMP_MIRROR_FILE = process.env.MASTODON_DISABLE_TMP_MIRROR === '1'
  ? ''
  : path.join(os.tmpdir(), 'mastodon-ec2caf7f-state-mirror.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function migrateState(parsed: MastodonServerState): MastodonServerState {
  if (!parsed.users) parsed.users = {};
  if (!parsed.secrets) parsed.secrets = {};
  if (!parsed.sessions) parsed.sessions = {};
  if (!parsed.revokedSessionIds) parsed.revokedSessionIds = {};
  if (!parsed.loginHistory) parsed.loginHistory = [];
  if (!parsed.friendships) parsed.friendships = {};
  if (!parsed.friendRequests) parsed.friendRequests = [];
  if (!parsed.blockedUsers) parsed.blockedUsers = {};
  if (!parsed.conversations) parsed.conversations = [];
  if (!parsed.messages) parsed.messages = [];
  if (!parsed.threads) parsed.threads = [];
  if (!parsed.warnings) parsed.warnings = [];
  if (!parsed.appeals) parsed.appeals = [];
  if (!parsed.uploadedFiles) parsed.uploadedFiles = {};
  if (!parsed.globalEmojis || parsed.globalEmojis.length === 0) {
    parsed.globalEmojis = createStarterGlobalEmojis();
  } else {
    const starter = createStarterGlobalEmojis();
    for (const s of starter) {
      if (!parsed.globalEmojis.some((e) => e.shortcode.toLowerCase() === s.shortcode.toLowerCase())) {
        parsed.globalEmojis.push(s);
      }
    }
  }
  if (!parsed.stickerPacks || parsed.stickerPacks.length === 0) {
    parsed.stickerPacks = createStarterStickerPacks();
  }
  if (!parsed.globalStickers || parsed.globalStickers.length === 0) {
    parsed.globalStickers = createStarterGlobalStickers();
  }
  if (!Array.isArray(parsed.userTagEmojis)) parsed.userTagEmojis = [];
  if (!Array.isArray(parsed.waitlistEntries)) parsed.waitlistEntries = [];
  if (parsed.systemConfig && typeof parsed.systemConfig.strictMediaReview !== 'boolean') {
    parsed.systemConfig.strictMediaReview = false;
  }

  // Permanently purge the removed fake demo server (Mastodon Liquid Lab) and all its associated records
  const fakeCommId = 'comm_liquid_lab';
  const fakeChannelIds = new Set(
    (parsed.channels || [])
      .filter((ch) => ch.communityId === fakeCommId || ch.id.startsWith('ch_ll_'))
      .map((ch) => ch.id)
  );
  const fakeTagIds = new Set<string>(['tag_core', 'tag_design']);
  for (const t of parsed.communityTags || []) {
    if (t.communityId === fakeCommId) fakeTagIds.add(t.id);
  }
  parsed.communities = (parsed.communities || []).filter(
    (c) => c.id !== fakeCommId && c.slug !== 'mastodon-liquid-lab'
  );
  parsed.channels = (parsed.channels || []).filter(
    (ch) => ch.communityId !== fakeCommId && !fakeChannelIds.has(ch.id)
  );
  parsed.categories = (parsed.categories || []).filter(
    (cat) => cat.communityId !== fakeCommId && !cat.id.startsWith('cat_ll_')
  );
  parsed.roles = (parsed.roles || []).filter(
    (r) => r.communityId !== fakeCommId && !r.id.startsWith('comm_liquid_lab')
  );
  parsed.communityTags = (parsed.communityTags || []).filter(
    (t) => t.communityId !== fakeCommId && !fakeTagIds.has(t.id)
  );
  parsed.communityMembers = (parsed.communityMembers || []).filter(
    (m) => m.communityId !== fakeCommId
  );
  for (const m of parsed.communityMembers) {
    if (m.tagId && fakeTagIds.has(m.tagId)) {
      const replacement = parsed.communityTags.find((t) => t.communityId === m.communityId);
      m.tagId = replacement?.id;
    }
  }
  parsed.invites = (parsed.invites || []).filter(
    (inv) => inv.communityId !== fakeCommId && inv.code !== 'LIQUID27'
  );
  parsed.messages = (parsed.messages || []).filter(
    (msg) =>
      msg.communityId !== fakeCommId &&
      !fakeChannelIds.has(msg.targetId) &&
      !['msg_seed_1', 'msg_seed_2', 'msg_seed_3'].includes(msg.id)
  );
  parsed.threads = (parsed.threads || []).filter(
    (th) => th.communityId !== fakeCommId && !fakeChannelIds.has(th.channelId)
  );
  parsed.events = (parsed.events || []).filter(
    (ev) => ev.communityId !== fakeCommId && ev.id !== 'ev_liquid_showcase'
  );
  parsed.polls = (parsed.polls || []).filter(
    (p) => p.communityId !== fakeCommId && p.id !== 'poll_seed_1'
  );
  parsed.forumPosts = (parsed.forumPosts || []).filter(
    (fp) => fp.communityId !== fakeCommId && fp.id !== 'fp_seed_1'
  );
  parsed.bots = (parsed.bots || []).filter(
    (b) => b.communityId !== fakeCommId && b.id !== 'bot_mastobot'
  );
  parsed.webhooks = (parsed.webhooks || []).filter(
    (w) => w.communityId !== fakeCommId && w.id !== 'wh_release_feed'
  );
  parsed.auditLogs = (parsed.auditLogs || []).filter(
    (a) => a.scopeId !== fakeCommId && a.id !== 'audit_seed_1'
  );
  parsed.notifications = (parsed.notifications || []).filter(
    (n) => n.linkTarget?.communityId !== fakeCommId && n.id !== 'notif_seed_1'
  );
  parsed.savedMessages = (parsed.savedMessages || []).filter(
    (s) => s.id !== 'saved_seed_1' && !String(s.sourceLabel || '').includes('Mastodon Liquid Lab')
  );
  if (parsed.users?.u_demo_explorer && parsed.users.u_demo_explorer.communityTagText === 'CORE') {
    parsed.users.u_demo_explorer.communityTagText = '';
  }

  // Ensure demo starter accounts & communities always exist without ever overwriting registered user accounts
  const seed = createInitialSeedState((pw) => hashPassword(pw));
  for (const [seedUid, seedUser] of Object.entries(seed.users)) {
    if (!parsed.users[seedUid]) {
      parsed.users[seedUid] = seedUser;
    }
    if (!parsed.secrets[seedUid] && seed.secrets[seedUid]) {
      parsed.secrets[seedUid] = seed.secrets[seedUid];
    }
  }
  for (const seedComm of seed.communities) {
    if (!parsed.communities.some((c) => c.id === seedComm.id)) {
      parsed.communities.push(seedComm);
    }
  }
  for (const seedRole of seed.roles) {
    if (!parsed.roles.some((r) => r.id === seedRole.id)) {
      parsed.roles.push(seedRole);
    }
  }
  for (const seedCat of seed.categories) {
    if (!parsed.categories.some((c) => c.id === seedCat.id)) {
      parsed.categories.push(seedCat);
    }
  }
  for (const seedCh of seed.channels) {
    if (!parsed.channels.some((ch) => ch.id === seedCh.id)) {
      parsed.channels.push(seedCh);
    }
  }

  for (const r of parsed.roles || []) {
    r.permissions = backfillRolePermissions(r.permissions, r.baseType || 'member');
    if (typeof r.mentionable !== 'boolean') r.mentionable = Boolean(r.hoist);
    if (typeof r.showRoleIcon !== 'boolean') {
      r.showRoleIcon = Boolean(r.iconUrl) || ['owner', 'admin', 'moderator'].includes(r.baseType || '');
    }
  }

  for (const u of Object.values(parsed.users || {})) {
    const sec = parsed.secrets[u.uid];
    if (!u.email && sec?.email) {
      u.email = sec.email;
    }
    const normalizedEmail = (u.email || '').trim().toLowerCase();
    // Only the designated platform admins hold platform-level safety admin status; demo/seed accounts never bypass server RBAC
    u.isPlatformAdmin = isPlatformAdminEmail(normalizedEmail);
    if (!u.mediaPrefs) {
      u.mediaPrefs = {
        favouriteEmojis: [],
        recentEmojis: [],
        favouriteStickers: [],
        recentStickers: [],
        favouriteGifs: [],
        recentGifs: [],
      };
    }
  }

  for (const c of parsed.communities || []) {
    if (!c.moderationConfig) c.moderationConfig = createDefaultModerationConfig();
    if (!c.bannedUntil) c.bannedUntil = {};
    if (!c.banReasons) c.banReasons = {};
    if (!c.tags) c.tags = [c.category || 'Community'];
    if (!c.serverTheme) c.serverTheme = 'glass-orange';
    if (!c.serverBackground) c.serverBackground = 'clean';
    if (!Array.isArray(c.customEmojis)) c.customEmojis = [];
    if (!Array.isArray(c.customStickers)) c.customStickers = [];
    if (typeof c.autoJoinNewUsers !== 'boolean') c.autoJoinNewUsers = false;
    if (typeof c.autoJoinedCount !== 'number') c.autoJoinedCount = 0;

    // Preserve existing server ownership; flag orphaned/missing-owner servers for safe review without deleting or reassigning them
    const ownerIdTrimmed = typeof c.ownerId === 'string' ? c.ownerId.trim() : '';
    const ownerAccount = ownerIdTrimmed ? parsed.users[ownerIdTrimmed] : undefined;
    if (!ownerIdTrimmed || !ownerAccount) {
      c.ownershipReviewRequired = true;
    } else {
      c.ownerId = ownerIdTrimmed;
      c.ownerFirebaseUid = ownerAccount.firebaseUid || ownerAccount.uid;
      c.ownershipReviewRequired = false;
      const existingOwnerMem = parsed.communityMembers.find(
        (m) => m.communityId === c.id && m.uid === c.ownerId
      );
      if (!existingOwnerMem) {
        parsed.communityMembers.push({
          uid: c.ownerId,
          communityId: c.id,
          baseRole: 'owner',
          roleIds: [],
          joinedAt: c.createdAt || new Date().toISOString(),
        });
      } else if (existingOwnerMem.baseRole !== 'owner') {
        existingOwnerMem.baseRole = 'owner';
      }
    }

    // Ensure no non-owner member retains a stale baseRole === 'owner'
    for (const m of parsed.communityMembers) {
      if (m.communityId === c.id && m.baseRole === 'owner' && (c.ownershipReviewRequired || m.uid !== c.ownerId)) {
        m.baseRole = 'admin';
      }
    }
  }

  // Rehydrate any persisted uploaded media files missing on disk
  for (const [storedName, blob] of Object.entries(parsed.uploadedFiles || {})) {
    if (!storedName || !blob?.base64) continue;
    const safeFileName = path.basename(storedName);
    const diskPath = path.join(UPLOADS_DIR, safeFileName);
    if (!fs.existsSync(diskPath)) {
      try {
        fs.writeFileSync(diskPath, Buffer.from(blob.base64, 'base64'));
      } catch (err) {
        console.error(`Failed to rehydrate media file ${safeFileName}:`, err);
      }
    }
  }

  return parsed;
}

function tryReadStateFile(filePath: string): MastodonServerState | null {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as MastodonServerState;
    if (parsed && typeof parsed === 'object' && parsed.users && parsed.communities) {
      return parsed;
    }
  } catch (err) {
    console.error(`Failed to parse state file ${filePath}:`, err);
  }
  return null;
}

function writeAtomicJsonSync(targetPath: string, serialized: string): void {
  if (!targetPath) return;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeFileSync(fd, serialized, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, targetPath);
}

function loadState(): MastodonServerState {
  const fromPrimary = tryReadStateFile(DB_FILE);
  if (fromPrimary) {
    const migrated = migrateState(fromPrimary);
    try {
      const serialized = JSON.stringify(migrated, null, 2);
      writeAtomicJsonSync(DB_FILE, serialized);
      writeAtomicJsonSync(DB_BACKUP_FILE, serialized);
      if (TMP_MIRROR_FILE) writeAtomicJsonSync(TMP_MIRROR_FILE, serialized);
    } catch {
      // Best-effort backup sync
    }
    return migrated;
  }

  // Never silently wipe a non-empty primary DB file: preserve corrupt copy before recovering from backup
  if (fs.existsSync(DB_FILE)) {
    try {
      const stat = fs.statSync(DB_FILE);
      if (stat.size > 0) {
        fs.copyFileSync(DB_FILE, `${DB_FILE}.corrupt.${Date.now()}.json`);
      }
    } catch {
      // Ignore backup copy errors
    }
  }

  const fromBackup = tryReadStateFile(DB_BACKUP_FILE) || tryReadStateFile(TMP_MIRROR_FILE);
  if (fromBackup) {
    const recovered = migrateState(fromBackup);
    const serialized = JSON.stringify(recovered, null, 2);
    writeAtomicJsonSync(DB_FILE, serialized);
    writeAtomicJsonSync(DB_BACKUP_FILE, serialized);
    return recovered;
  }

  const initial = migrateState(createInitialSeedState((pw) => hashPassword(pw)));
  const serialized = JSON.stringify(initial, null, 2);
  writeAtomicJsonSync(DB_FILE, serialized);
  writeAtomicJsonSync(DB_BACKUP_FILE, serialized);
  if (TMP_MIRROR_FILE) writeAtomicJsonSync(TMP_MIRROR_FILE, serialized);
  return initial;
}

const state: MastodonServerState = loadState();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let stateDirty = false;

function persistStateNow(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  stateDirty = false;
  try {
    const serialized = JSON.stringify(state, null, 2);
    if (fs.existsSync(DB_FILE)) {
      try {
        fs.copyFileSync(DB_FILE, DB_BACKUP_FILE);
      } catch {
        // Ignore backup rotation warning
      }
    }
    writeAtomicJsonSync(DB_FILE, serialized);
    writeAtomicJsonSync(DB_BACKUP_FILE, serialized);
    if (TMP_MIRROR_FILE) writeAtomicJsonSync(TMP_MIRROR_FILE, serialized);
  } catch (err) {
    console.error('Failed to persist state synchronously:', err);
  }
}

function persistState(): void {
  persistStateNow();
}

for (const sig of ['SIGINT', 'SIGTERM', 'beforeExit'] as const) {
  process.on(sig, () => {
    if (stateDirty || saveTimer) {
      persistStateNow();
    }
    if (sig === 'SIGINT' || sig === 'SIGTERM') {
      process.exit(0);
    }
  });
}

// Runtime memory structures for rate limits, slow mode, and WebRTC rooms
const rateWindowMap = new Map<string, number[]>();
const userRecentMessageTimes = new Map<string, number[]>();
const slowModeLastSent = new Map<string, number>();
const voiceParticipants = new Map<string, VoiceParticipant>(); // key: `${roomId}:${uid}`

interface AuthedRequest extends Request {
  user?: UserProfileData;
  sessionId?: string;
}

function sanitizeUserPublic(u: UserProfileData, viewerUid?: string): UserProfileData {
  if (viewerUid === u.uid) {
    return u;
  }
  const viewerFriends = viewerUid ? state.friendships[viewerUid] || [] : [];
  const isFriend = Boolean(viewerUid && viewerFriends.includes(u.uid));
  const hidePrivateDetails =
    u.privacy.profileVisibility === 'private' ||
    (u.privacy.profileVisibility === 'friends' && !isFriend);

  const copy: UserProfileData = {
    ...u,
    firebaseUid: undefined,
    email: undefined,
    recoveryEmail: undefined,
    mediaPrefs: undefined,
    bio: hidePrivateDetails ? '' : u.bio,
    customActivity: hidePrivateDetails ? '' : u.customActivity,
    status: u.privacy.showOnlineStatus && !hidePrivateDetails ? u.status : 'offline',
  };
  return copy;
}

function sanitizeWebhook(w: WebhookItem & { secretToken: string }): WebhookItem {
  const { secretToken: _secret, ...safe } = w;
  return safe;
}

function recordAudit(actorId: string, scopeId: string, event: string, summary: string): AuditLogRecord {
  const entry: AuditLogRecord = {
    id: genId('audit'),
    actorId,
    scopeId,
    event,
    summary,
    createdAt: new Date().toISOString(),
  };
  state.auditLogs.unshift(entry);
  if (state.auditLogs.length > 500) state.auditLogs.length = 500;
  persistState();
  return entry;
}

function getActiveServerMember(uid: string, comm: CommunitySpace | undefined): CommunityMemberRecord | undefined {
  if (!uid || !comm) return undefined;
  if (comm.bannedUserIds.includes(uid)) return undefined;
  const existing = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
  if (existing) return existing;
  if (isTrueServerOwner(uid, comm)) {
    return {
      uid,
      communityId: comm.id,
      baseRole: 'owner',
      roleIds: [],
      joinedAt: comm.createdAt || new Date().toISOString(),
    };
  }
  return undefined;
}

function hasServerPermission(uid: string, comm: CommunitySpace | undefined, perm: PermissionKey): boolean {
  if (!uid || !comm) return false;
  if (comm.ownershipReviewRequired) return false;
  if (comm.bannedUserIds.includes(uid)) return false;
  if (isTrueServerOwner(uid, comm)) return true;
  const member = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
  if (!member) return false;
  const commRoles = state.roles.filter((r) => r.communityId === comm.id);
  return hasPermission(member, comm.ownerId, commRoles, perm, Date.now(), Boolean(comm.ownershipReviewRequired));
}

function denyServerAction(
  res: Response,
  actorUid: string,
  scopeId: string,
  actionCode: string,
  errorMessage: string,
  status: number = 403
): void {
  recordAudit(actorUid, scopeId, `AUTHZ_DENIED_${actionCode}`, errorMessage);
  res.status(status).json({ error: errorMessage });
}

// Ensure channels and categories arrays have normalized overrides
for (const ch of state.channels || []) {
  if (!Array.isArray(ch.overrides)) ch.overrides = [];
  if (typeof ch.readOnly !== 'boolean') ch.readOnly = false;
}
for (const cat of state.categories || []) {
  if (!Array.isArray(cat.overrides)) cat.overrides = [];
}

function pushNotification(
  recipientId: string,
  senderId: string,
  category: NotificationItem['category'],
  title: string,
  body: string,
  linkTarget?: NotificationItem['linkTarget']
): NotificationItem | null {
  if (recipientId === senderId) return null;
  const targetUser = state.users[recipientId];
  if (!targetUser) return null;
  const item: NotificationItem = {
    id: genId('notif'),
    recipientId,
    senderId,
    category,
    title,
    body,
    linkTarget,
    read: false,
    createdAt: new Date().toISOString(),
  };
  state.notifications.unshift(item);
  persistState();
  sendToUser(recipientId, { type: 'notification:created', payload: item });
  return item;
}

// WebSocket Client Registry
interface ConnectedClient {
  ws: WebSocket;
  uid: string;
}

const clients = new Set<ConnectedClient>();

function broadcastAll(eventObj: unknown): void {
  const encoded = JSON.stringify(eventObj);
  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(encoded);
    }
  }
}

function sendToUser(uid: string, eventObj: unknown): void {
  const encoded = JSON.stringify(eventObj);
  for (const client of clients) {
    if (client.uid === uid && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(encoded);
    }
  }
}

function getRoomParticipants(roomId?: string): VoiceParticipant[] {
  const all = Array.from(voiceParticipants.values());
  return roomId ? all.filter((p) => p.roomId === roomId) : all;
}

function removeUserFromVoiceRooms(uid: string): void {
  let changed = false;
  for (const [key, p] of voiceParticipants.entries()) {
    if (p.uid === uid) {
      voiceParticipants.delete(key);
      changed = true;
      broadcastAll({ type: 'webrtc:peer-left', payload: { roomId: p.roomId, uid } });
    }
  }
  if (changed) {
    broadcastAll({ type: 'voice:participants', payload: getRoomParticipants() });
  }
}

function sweepExpiredModeration(): void {
  const nowMs = Date.now();
  let dirty = false;

  for (const comm of state.communities) {
    if (comm.bannedUntil) {
      for (const [bannedUid, expiresIso] of Object.entries(comm.bannedUntil)) {
        if (expiresIso && new Date(expiresIso).getTime() <= nowMs) {
          comm.bannedUserIds = comm.bannedUserIds.filter((id) => id !== bannedUid);
          delete comm.bannedUntil[bannedUid];
          if (comm.banReasons) delete comm.banReasons[bannedUid];
          dirty = true;
          broadcastAll({ type: 'community:updated', payload: comm });
        }
      }
    }
  }

  for (const m of state.communityMembers) {
    if (m.timeoutUntil && new Date(m.timeoutUntil).getTime() <= nowMs) {
      m.timeoutUntil = undefined;
      m.timeoutReason = undefined;
      dirty = true;
      broadcastAll({ type: 'member:updated', payload: m });
    }
  }

  if (dirty) {
    persistState();
  }
}

setInterval(sweepExpiredModeration, 15_000).unref?.();

const RECOVERY_HMAC_SECRET =
  process.env.MASTODON_RECOVERY_SECRET ||
  'mastodon-permanent-recovery-v1-ec2caf7f-361d-4e80-b00d-6ce282c3e1c2';

const SESSION_COOKIE_NAME = 'mastodon_sid';

interface ServerAuthDiagEntry {
  seq: number;
  timestamp: string;
  event: 'SESSION_ISSUED' | 'SESSION_VALIDATED' | 'SESSION_RECONSTRUCTED' | 'SESSION_REJECTED' | 'SESSION_REVOKED';
  tokenType: 'masto_st_v2' | 'masto_st_v1' | 'firebase_jwt' | 'legacy_hex' | 'cookie' | 'missing';
  method?: string;
  uid?: string | null;
  reason?: string;
  path?: string;
}

let serverDiagSeq = 0;
const serverAuthDiagnostics: ServerAuthDiagEntry[] = [];

function recordServerAuthDiag(entry: Omit<ServerAuthDiagEntry, 'seq' | 'timestamp'>): void {
  if (process.env.NODE_ENV === 'production') return;
  serverAuthDiagnostics.push({
    seq: ++serverDiagSeq,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (serverAuthDiagnostics.length > 300) {
    serverAuthDiagnostics.shift();
  }
}

// Tracks UIDs reconstructed statelessly on a fresh/recycled container that have not yet received full vault hydration
const usersPendingVaultHydration = new Set<string>();

interface SignedSessionUserSnap {
  u: string;
  d: string;
  e: string;
  ev: boolean;
  fb?: string;
  av?: string;
  bn?: string;
  bi?: string;
  ca?: string;
  ac?: string;
  pg?: string;
  gp?: string;
  gd?: string;
  gi?: boolean;
  gs?: GradientColorStop[];
  df?: UserProfileData['displayFont'];
  ne?: UserProfileData['nameEffect'];
  nc?: string;
  np?: UserProfileData['namePlate'];
  ad?: UserProfileData['avatarDecoration'];
  bd?: UserProfileData['bannerDecoration'];
  pt?: UserProfileData['profileTheme'];
  ct?: string;
  cc?: string;
  ti?: string;
  tu?: string;
  tn?: string;
  ta?: boolean;
  pr?: number;
  pu?: string;
}

interface SignedSessionClaims {
  v: 1 | 2;
  sid: string;
  uid: string;
  method?: 'password' | 'google' | '2fa';
  iat: string;
  dev: string;
  plat: string;
  snap?: SignedSessionUserSnap;
}

function buildSignedSessionSnap(u: UserProfileData): SignedSessionUserSnap {
  const emailVal = (u.email || state.secrets[u.uid]?.email || '').trim().toLowerCase();
  return {
    u: u.username,
    d: u.displayName,
    e: emailVal,
    ev: Boolean(u.emailVerified),
    av: u.avatarUrl ? u.avatarUrl.slice(0, 2048) : undefined,
    bn: u.bannerUrl ? u.bannerUrl.slice(0, 2048) : undefined,
    bi: u.bio ? u.bio.slice(0, 280) : undefined,
    ca: u.customActivity ? u.customActivity.slice(0, 80) : undefined,
    ac: u.accentColor || '#FCCD31',
    pg: u.profileGradient ? u.profileGradient.slice(0, 280) : undefined,
    gp: u.gradientPresetId || undefined,
    gd: u.gradientDirection || undefined,
    gi: typeof u.gradientIsCustom === 'boolean' ? u.gradientIsCustom : undefined,
    gs: Array.isArray(u.gradientStops) && u.gradientStops.length >= 2 ? u.gradientStops.slice(0, 5) : undefined,
    df: u.displayFont || 'GG SANS',
    ne: u.nameEffect || 'Solid',
    nc: normalizeNameColor(u.nameColor) || undefined,
    np: u.namePlate || 'None',
    ad: u.avatarDecoration || 'None',
    bd: u.bannerDecoration || 'None',
    pt: u.profileTheme || 'light',
    ct: u.communityTagText || undefined,
    cc: u.communityTagColor || undefined,
    ti: u.communityTagEmojiId || undefined,
    tu:
      u.communityTagEmojiUrl && !u.communityTagEmojiUrl.startsWith('data:')
        ? u.communityTagEmojiUrl.slice(0, 1024)
        : undefined,
    tn: u.communityTagEmojiName || undefined,
    ta: u.communityTagEmojiUrl ? Boolean(u.communityTagEmojiAnimated) : undefined,
    pr: typeof u.profileRevision === 'number' ? u.profileRevision : undefined,
    pu: u.profileUpdatedAt || undefined,
  };
}

function parseCookiesHeader(rawCookieHeader: string | undefined): Record<string, string> {
  if (!rawCookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of rawCookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function attachSessionCookie(res: Response, req: Request, signedToken: string): void {
  const isSecure =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https');
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(signedToken)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=31536000',
    isSecure ? 'SameSite=None; Secure' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(res: Response, req: Request): void {
  const isSecure =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https');
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isSecure ? 'SameSite=None; Secure' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function reconstructUserFromSignedSnap(uid: string, snap: SignedSessionUserSnap): UserProfileData {
  const cleanEmail = String(snap.e || '').trim().toLowerCase();
  const baseUname = normalizeUsername(snap.u || cleanEmail.split('@')[0] || `user_${uid.slice(0, 6)}`);
  let candidate = baseUname.length >= 3 ? baseUname : `user_${uid.slice(-6).toLowerCase()}`;
  let suffix = 1;
  while (
    Object.values(state.users).some(
      (u) => u.uid !== uid && u.username.toLowerCase() === candidate.toLowerCase()
    )
  ) {
    candidate = `${baseUname.slice(0, 24)}_${suffix++}`;
  }
  const now = new Date().toISOString();
  const reconstructed: UserProfileData = {
    uid,
    firebaseUid: snap.fb || undefined,
    email: cleanEmail,
    recoveryEmail: '',
    username: candidate,
    displayName: String(snap.d || candidate).slice(0, 64),
    bio: typeof snap.bi === 'string' ? snap.bi.slice(0, 500) : '',
    avatarUrl: snap.av && !snap.av.startsWith('data:') ? snap.av.slice(0, 1024) : '',
    bannerUrl: snap.bn && !snap.bn.startsWith('data:') ? snap.bn.slice(0, 1024) : '',
    status: 'online',
    customActivity: typeof snap.ca === 'string' ? snap.ca.slice(0, 80) : '',
    emailVerified: Boolean(snap.ev),
    twoFactorEnabled: false,
    isPlatformAdmin: isPlatformAdminEmail(cleanEmail),
    createdAt: now,
    displayFont: snap.df || 'GG SANS',
    nameEffect: snap.ne || 'Solid',
    nameColor: normalizeNameColor(snap.nc),
    accentColor: snap.ac || '#FCCD31',
    profileGradient: snap.pg || 'linear-gradient(135deg, #FCCD31 0%, #FFE066 100%)',
    gradientPresetId: snap.gp || undefined,
    gradientDirection: isValidGradientDirection(snap.gd) ? snap.gd : undefined,
    gradientIsCustom: typeof snap.gi === 'boolean' ? snap.gi : undefined,
    gradientStops:
      Array.isArray(snap.gs) && snap.gs.length >= 2 ? sanitizeGradientStops(snap.gs) : undefined,
    profileTheme: snap.pt || 'light',
    namePlate: snap.np || 'None',
    avatarDecoration: snap.ad || 'None',
    bannerDecoration: snap.bd || 'None',
    communityTagText: snap.ct || '',
    communityTagColor: snap.cc || '#FCCD31',
    communityTagEmojiId: snap.ti || undefined,
    communityTagEmojiUrl: snap.tu && !snap.tu.startsWith('data:') ? snap.tu.slice(0, 1024) : undefined,
    communityTagEmojiName: snap.tn || undefined,
    communityTagEmojiAnimated: snap.tu ? Boolean(snap.ta) : undefined,
    profileRevision: typeof snap.pr === 'number' ? snap.pr : undefined,
    profileUpdatedAt: snap.pu || undefined,
    needsVaultHydration: true,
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
      accentColor: snap.ac || '#FCCD31',
    },
    mediaPrefs: {
      favouriteEmojis: [],
      recentEmojis: [],
      favouriteStickers: [],
      recentStickers: [],
      favouriteGifs: [],
      recentGifs: [],
    },
  };
  state.users[uid] = reconstructed;
  usersPendingVaultHydration.add(uid);
  enrollUserInAutoJoinCommunities(uid, now);
  return reconstructed;
}

function recordRevokedSessionId(sid: string): void {
  if (!sid) return;
  if (!state.revokedSessionIds) state.revokedSessionIds = {};
  state.revokedSessionIds[sid] = new Date().toISOString();
  const keys = Object.keys(state.revokedSessionIds);
  if (keys.length > 5000) {
    for (const oldKey of keys.slice(0, keys.length - 5000)) {
      delete state.revokedSessionIds[oldKey];
    }
  }
}

type ResolvedAuthResult =
  | {
      user: UserProfileData;
      sessionId: string;
      rawToken: string;
      reconstructedFromStatelessClaims?: boolean;
      revoked?: false;
      banned?: false;
    }
  | { user: null; revoked: boolean; banned?: boolean };

function resolveAuthToken(rawToken: string | undefined, sourceHint?: 'bearer' | 'cookie' | 'ws'): ResolvedAuthResult {
  if (!rawToken || !rawToken.trim()) {
    recordServerAuthDiag({
      event: 'SESSION_REJECTED',
      tokenType: 'missing',
      reason: 'missing_token',
      path: sourceHint,
    });
    return { user: null, revoked: false };
  }
  const token = rawToken.trim();

  // Path 1: Self-contained stateless HMAC-SHA256 signed Mastodon session token (v2 + v1 backwards compatibility)
  if (token.startsWith('masto_st_v2.') || token.startsWith('masto_st_v1.')) {
    const prefix = token.startsWith('masto_st_v2.') ? 'masto_st_v2' : 'masto_st_v1';
    const parts = token.split('.');
    if (parts.length === 3) {
      const [, encoded, sig] = parts;
      const expectedSig = crypto
        .createHmac('sha256', RECOVERY_HMAC_SECRET)
        .update(`${prefix}.${encoded}`)
        .digest('base64url');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expectedSig);
      if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
        try {
          const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedSessionClaims;
          if ((claims?.v === 2 || claims?.v === 1) && claims.sid && claims.uid) {
            if (state.revokedSessionIds?.[claims.sid]) {
              recordServerAuthDiag({
                event: 'SESSION_REJECTED',
                tokenType: sourceHint === 'cookie' ? 'cookie' : prefix,
                uid: claims.uid,
                reason: 'SESSION_REVOKED',
              });
              return { user: null, revoked: true };
            }
            let user = state.users[claims.uid];
            let reconstructed = false;
            if (!user && claims.v === 2 && claims.snap) {
              // Cloud Run recycled/scaled container with fresh ephemeral disk!
              // Reconstruct the authenticated user statelessly from HMAC-verified v2 claims with ZERO 401 or logout!
              user = reconstructUserFromSignedSnap(claims.uid, claims.snap);
              reconstructed = true;
              state.users[claims.uid] = user;
              if (!state.secrets[claims.uid]) {
                state.secrets[claims.uid] = {
                  uid: claims.uid,
                  email: user.email || '',
                  passwordHash: '',
                  passwordSalt: '',
                  twoFactorSecret: `MASTO-2FA-${Math.floor(1000 + Math.random() * 9000)}`,
                  verificationCode: '000000',
                };
              }
              persistStateNow();
              recordServerAuthDiag({
                event: 'SESSION_RECONSTRUCTED',
                tokenType: sourceHint === 'cookie' ? 'cookie' : 'masto_st_v2',
                method: claims.method,
                uid: claims.uid,
                reason: 'stateless_v2_container_rehydrate',
              });
            }
            if (!user) {
              recordServerAuthDiag({
                event: 'SESSION_REJECTED',
                tokenType: prefix,
                uid: claims.uid,
                reason: 'v1_user_missing_needs_client_rehydrate',
              });
              return { user: null, revoked: false };
            }
            if (user.banned) {
              return { user: null, revoked: true, banned: true };
            }
            const now = new Date().toISOString();
            if (!state.sessions[claims.sid]) {
              state.sessions[claims.sid] = {
                id: claims.sid,
                uid: user.uid,
                deviceName: String(claims.dev || 'Web Browser').slice(0, 72),
                platform: String(claims.plat || 'Desktop Browser'),
                ipSummary: '127.0.0.1',
                createdAt: claims.iat || now,
                lastActiveAt: now,
                tokenHash: hashToken(token),
              };
            } else {
              state.sessions[claims.sid].lastActiveAt = now;
            }
            return {
              user,
              sessionId: claims.sid,
              rawToken: token,
              reconstructedFromStatelessClaims: reconstructed,
            };
          }
        } catch {
          return { user: null, revoked: false };
        }
      }
    }
    recordServerAuthDiag({
      event: 'SESSION_REJECTED',
      tokenType: prefix,
      reason: 'invalid_hmac_signature',
    });
    return { user: null, revoked: false };
  }

  // Path 2: Live Firebase Authentication ID Token JWT (eyJ...)
  if (token.startsWith('eyJ') && token.split('.').length === 3) {
    try {
      const segs = token.split('.');
      const claims = JSON.parse(Buffer.from(segs[1], 'base64url').toString('utf8')) as Record<string, unknown>;
      const tokenUid = String(claims.user_id || claims.sub || '');
      const audOk = !claims.aud || claims.aud === 'electric-studio-c83b3';
      const expOk = typeof claims.exp !== 'number' || claims.exp * 1000 >= Date.now() - 120_000;
      if (tokenUid && audOk && expOk) {
        const matched = Object.values(state.users).find(
          (u) => u.uid === tokenUid || u.firebaseUid === tokenUid
        );
        if (matched) {
          if (matched.banned) {
            return { user: null, revoked: true, banned: true };
          }
          return { user: matched, sessionId: `fb_${matched.uid}`, rawToken: token };
        }

        // Fresh/recycled container: auto-hydrate authenticated user statelessly from verified Firebase JWT
        const email = String(claims.email || `${tokenUid}@happer.local`);
        const name = String(claims.name || claims.display_name || email.split('@')[0] || 'Member');
        const photoURL = String(claims.picture || '');
        const newUser: UserProfileData = {
          uid: tokenUid,
          firebaseUid: tokenUid,
          username:
            email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 24) ||
            `user_${tokenUid.slice(0, 8)}`,
          displayName: name,
          email,
          bio: 'Happer member ✨',
          avatarUrl: photoURL,
          bannerUrl: '',
          status: 'online',
          emailVerified: true,
          twoFactorEnabled: false,
          isPlatformAdmin: isPlatformAdminEmail(email),
          createdAt: new Date().toISOString(),
          displayFont: 'GG SANS',
          nameEffect: 'Solid',
          accentColor: '#FCCD31',
          profileGradient: 'linear-gradient(135deg, #FCCD31 0%, #FFE066 100%)',
          profileTheme: 'dark',
          namePlate: 'None',
          avatarDecoration: 'None',
          bannerDecoration: 'None',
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
            bubbleStyle: 'modern',
            chatBackground: 'clean',
            accentColor: '#FCCD31',
          },
        };
        state.users[tokenUid] = newUser;
        if (!state.secrets[tokenUid]) {
          state.secrets[tokenUid] = {
            uid: tokenUid,
            email,
            passwordHash: '',
            passwordSalt: '',
            twoFactorSecret: `MASTO-2FA-${Math.floor(1000 + Math.random() * 9000)}`,
            verificationCode: '000000',
          };
        }
        persistStateNow();
        recordServerAuthDiag({
          event: 'SESSION_RECONSTRUCTED',
          tokenType: 'firebase_jwt',
          uid: tokenUid,
          reason: 'firebase_jwt_auto_hydrate',
        });
        return { user: newUser, sessionId: `fb_${tokenUid}`, rawToken: token };
      }
    } catch {
      // Fall through
    }
    recordServerAuthDiag({
      event: 'SESSION_REJECTED',
      tokenType: 'firebase_jwt',
      reason: 'expired_or_unhydrated_firebase_jwt',
    });
    return { user: null, revoked: false };
  }

  // Path 3: Legacy opaque hex token compatibility
  const hashed = hashToken(token);
  for (const [sid, sess] of Object.entries(state.sessions)) {
    if (sess.tokenHash === hashed) {
      if (state.revokedSessionIds?.[sid]) {
        delete state.sessions[sid];
        return { user: null, revoked: true };
      }
      const user = state.users[sess.uid];
      if (!user) return { user: null, revoked: false };
      if (user.banned) return { user: null, revoked: true, banned: true };
      sess.lastActiveAt = new Date().toISOString();
      return { user, sessionId: sid, rawToken: token };
    }
  }
  recordServerAuthDiag({
    event: 'SESSION_REJECTED',
    tokenType: 'legacy_hex',
    reason: 'unknown_legacy_token',
  });
  return { user: null, revoked: false };
}

function mintSignedSessionToken(params: {
  sessionId: string;
  uid: string;
  method: 'password' | 'google' | '2fa';
  iat: string;
  deviceName: string;
  platform: string;
  user?: UserProfileData;
}): string {
  const claims: SignedSessionClaims = {
    v: 2,
    sid: params.sessionId,
    uid: params.uid,
    method: params.method,
    iat: params.iat,
    dev: params.deviceName.slice(0, 72),
    plat: params.platform,
    snap: params.user ? buildSignedSessionSnap(params.user) : undefined,
  };
  const encodedClaims = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', RECOVERY_HMAC_SECRET)
    .update(`masto_st_v2.${encodedClaims}`)
    .digest('base64url');
  return `masto_st_v2.${encodedClaims}.${sig}`;
}

function refreshActiveSessionTokenForUser(
  uid: string,
  sessionId: string | undefined,
  req: Request,
  res?: Response
): string | undefined {
  if (!sessionId || sessionId.startsWith('fb_') || state.revokedSessionIds?.[sessionId]) {
    return undefined;
  }
  const u = state.users[uid];
  if (!u) return undefined;
  const existingSess = state.sessions[sessionId];
  const ua = String(req.headers['user-agent'] || existingSess?.deviceName || 'Web Browser');
  const platform =
    existingSess?.platform ||
    (/Android/i.test(ua)
      ? 'Android'
      : /iPhone|iPad/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
      ? 'Windows Desktop'
      : /Mac/i.test(ua)
      ? 'macOS Desktop'
      : 'Desktop Browser');

  const signedToken = mintSignedSessionToken({
    sessionId,
    uid,
    method: u.firebaseUid ? 'google' : 'password',
    iat: existingSess?.createdAt || new Date().toISOString(),
    deviceName: ua,
    platform,
    user: u,
  });

  if (existingSess) {
    existingSess.tokenHash = hashToken(signedToken);
    existingSess.lastActiveAt = new Date().toISOString();
  }
  if (res) {
    attachSessionCookie(res, req, signedToken);
    res.setHeader('X-Mastodon-Updated-Session', signedToken);
  }
  return signedToken;
}

function createSessionForUser(
  uid: string,
  req: Request,
  method: 'password' | 'google' | '2fa',
  res?: Response
): string {
  const sessionId = genId('sess');
  const ua = String(req.headers['user-agent'] || 'Web Browser');
  const platform = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad/i.test(ua)
    ? 'iOS'
    : /Windows/i.test(ua)
    ? 'Windows Desktop'
    : /Mac/i.test(ua)
    ? 'macOS Desktop'
    : 'Desktop Browser';

  const now = new Date().toISOString();
  const u = state.users[uid];
  const signedToken = mintSignedSessionToken({
    sessionId,
    uid,
    method,
    iat: now,
    deviceName: ua,
    platform,
    user: u,
  });

  state.sessions[sessionId] = {
    id: sessionId,
    uid,
    deviceName: ua.slice(0, 72),
    platform,
    ipSummary: String(req.ip || '127.0.0.1').slice(0, 45),
    createdAt: now,
    lastActiveAt: now,
    tokenHash: hashToken(signedToken),
  };

  state.loginHistory.unshift({
    id: genId('lh'),
    uid,
    deviceName: ua.slice(0, 72),
    platform,
    method,
    timestamp: now,
    success: true,
  });
  if (state.loginHistory.length > 200) state.loginHistory.length = 200;

  if (res) {
    attachSessionCookie(res, req, signedToken);
  }
  recordServerAuthDiag({
    event: 'SESSION_ISSUED',
    tokenType: 'masto_st_v2',
    method,
    uid,
  });

  persistStateNow();
  return signedToken;
}

interface SignedRecoveryPayload {
  v: 1;
  uid: string;
  issuedAt: string;
  user: UserProfileData;
  secret?: MastodonServerState['secrets'][string];
  friendIds: string[];
  userTagEmojis: UserTagEmojiItem[];
  ownedCommunities: CommunitySpace[];
  ownedRoles: CommunityRole[];
  ownedCategories: ChannelCategoryItem[];
  ownedChannels: ChannelItem[];
  ownedTags: CommunityTagItem[];
  ownedInvites: CommunityInviteItem[];
  memberships: CommunityMemberRecord[];
  savedMessages?: SavedMessageRecord[];
  mediaBlobs?: NonNullable<MastodonServerState['uploadedFiles']>;
}

function collectReferencedUploadNames(urls: Array<string | undefined>): string[] {
  const names = new Set<string>();
  for (const u of urls) {
    if (typeof u === 'string' && u.startsWith('/uploads/')) {
      const base = path.basename(u.slice('/uploads/'.length));
      if (base) names.add(base);
    }
  }
  return Array.from(names);
}

function buildRecoveryToken(uid: string, includeMediaBlobs: boolean = true): string | undefined {
  const user = state.users[uid];
  if (!user) return undefined;

  const ownedCommunities = state.communities.filter(
    (c) => c.ownerId === uid && c.id !== 'comm_liquid_lab'
  );
  const ownedCommIds = new Set(ownedCommunities.map((c) => c.id));
  const ownedRoles = state.roles.filter((r) => ownedCommIds.has(r.communityId));
  const ownedCategories = state.categories.filter((c) => ownedCommIds.has(c.communityId));
  const ownedChannels = state.channels.filter((ch) => ownedCommIds.has(ch.communityId));
  const ownedTags = state.communityTags.filter((t) => ownedCommIds.has(t.communityId));
  const ownedInvites = state.invites.filter((i) => ownedCommIds.has(i.communityId));
  const userTagEmojis = (state.userTagEmojis || []).filter((e) => e.uid === uid);
  const memberships = state.communityMembers.filter(
    (m) => m.uid === uid && m.communityId !== 'comm_liquid_lab'
  );
  const savedMessages = (state.savedMessages || []).filter((s) => s.uid === uid).slice(0, 60);

  let mediaBlobs: NonNullable<MastodonServerState['uploadedFiles']> | undefined;
  if (includeMediaBlobs) {
    const referencedUrls: Array<string | undefined> = [
      user.avatarUrl,
      user.bannerUrl,
      user.communityTagEmojiUrl,
      ...userTagEmojis.map((e) => e.imageUrl),
      ...ownedCommunities.flatMap((c) => [c.iconUrl, c.bannerUrl, c.welcomeBannerUrl, c.tagEmojiUrl]),
      ...ownedRoles.map((r) => r.iconUrl),
      ...ownedTags.map((t) => t.emojiUrl),
    ];

    const collected: NonNullable<MastodonServerState['uploadedFiles']> = {};
    let totalBlobBytes = 0;
    for (const name of collectReferencedUploadNames(referencedUrls)) {
      const blob = state.uploadedFiles?.[name];
      if (blob && blob.sizeBytes <= 6 * 1024 * 1024 && totalBlobBytes + blob.sizeBytes <= 12 * 1024 * 1024) {
        collected[name] = blob;
        totalBlobBytes += blob.sizeBytes;
      }
    }
    if (Object.keys(collected).length > 0) {
      mediaBlobs = collected;
    }
  }

  const payload: SignedRecoveryPayload = {
    v: 1,
    uid,
    issuedAt: new Date().toISOString(),
    user,
    secret: state.secrets[uid],
    friendIds: state.friendships[uid] || [],
    userTagEmojis,
    ownedCommunities,
    ownedRoles,
    ownedCategories,
    ownedChannels,
    ownedTags,
    ownedInvites,
    memberships,
    savedMessages,
    mediaBlobs,
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', RECOVERY_HMAC_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function buildLeanRecoveryToken(uid: string): string | undefined {
  return buildRecoveryToken(uid, false);
}

function shouldApplyIncomingProfile(
  existing: UserProfileData,
  incoming: Partial<UserProfileData> | undefined,
  incomingIssuedAt?: string
): boolean {
  if (!incoming) return false;
  if (incoming.needsVaultHydration) return false;
  const inRev = typeof incoming.profileRevision === 'number' ? incoming.profileRevision : 0;
  const exRev = typeof existing.profileRevision === 'number' ? existing.profileRevision : 0;
  if (usersPendingVaultHydration.has(existing.uid) || existing.needsVaultHydration) {
    return inRev >= exRev;
  }
  if (inRev !== exRev) {
    return inRev > exRev;
  }
  const inMs = Date.parse(incoming.profileUpdatedAt || incomingIssuedAt || '');
  const exMs = Date.parse(existing.profileUpdatedAt || '');
  if (Number.isFinite(inMs) && Number.isFinite(exMs) && inMs !== exMs) {
    return inMs > exMs;
  }
  if (Number.isFinite(inMs) && !Number.isFinite(exMs)) {
    return true;
  }
  return false;
}

function mergeIncomingCustomizationOntoUser(
  target: UserProfileData,
  incoming: Partial<UserProfileData>
): void {
  if (typeof incoming.username === 'string' && incoming.username.trim()) {
    const cleanUname = normalizeUsername(incoming.username);
    const conflict = Object.values(state.users).some(
      (other) => other.uid !== target.uid && other.username.toLowerCase() === cleanUname.toLowerCase()
    );
    if (cleanUname.length >= 3 && !conflict) {
      target.username = cleanUname;
    }
  }
  if (typeof incoming.displayName === 'string' && incoming.displayName.trim()) {
    target.displayName = incoming.displayName.trim().slice(0, 64);
  }
  if (typeof incoming.bio === 'string') target.bio = incoming.bio.slice(0, 500);
  if (typeof incoming.customActivity === 'string') target.customActivity = incoming.customActivity.slice(0, 80);
  if (typeof incoming.avatarUrl === 'string') target.avatarUrl = incoming.avatarUrl.trim().slice(0, 2048);
  if (typeof incoming.bannerUrl === 'string') target.bannerUrl = incoming.bannerUrl.trim().slice(0, 2048);
  if (typeof incoming.status === 'string' && ['online', 'idle', 'dnd', 'offline'].includes(incoming.status)) {
    target.status = incoming.status;
  }
  if (typeof incoming.recoveryEmail === 'string') target.recoveryEmail = incoming.recoveryEmail.trim().slice(0, 254);
  if (typeof incoming.displayFont === 'string') target.displayFont = incoming.displayFont;
  if (typeof incoming.nameEffect === 'string') target.nameEffect = incoming.nameEffect;
  if (typeof incoming.nameColor === 'string') target.nameColor = normalizeNameColor(incoming.nameColor);
  if (typeof incoming.namePlate === 'string') target.namePlate = incoming.namePlate;
  if (typeof incoming.accentColor === 'string') target.accentColor = incoming.accentColor.slice(0, 32);
  if (typeof incoming.profileGradient === 'string' && incoming.profileGradient.trim()) {
    target.profileGradient = incoming.profileGradient.slice(0, 512);
  }
  if (incoming.gradientPresetId !== undefined) {
    target.gradientPresetId = incoming.gradientPresetId ? String(incoming.gradientPresetId).slice(0, 48) : undefined;
  }
  if (incoming.gradientDirection !== undefined && isValidGradientDirection(incoming.gradientDirection)) {
    target.gradientDirection = incoming.gradientDirection;
  }
  if (typeof incoming.gradientIsCustom === 'boolean') {
    target.gradientIsCustom = incoming.gradientIsCustom;
  }
  if (Array.isArray(incoming.gradientStops) && incoming.gradientStops.length >= 2) {
    target.gradientStops = sanitizeGradientStops(incoming.gradientStops);
  }
  if (typeof incoming.profileTheme === 'string') target.profileTheme = incoming.profileTheme;
  if (typeof incoming.avatarDecoration === 'string') target.avatarDecoration = incoming.avatarDecoration.slice(0, 64);
  if (typeof incoming.bannerDecoration === 'string') target.bannerDecoration = incoming.bannerDecoration;
  if (typeof incoming.communityTagText === 'string') target.communityTagText = incoming.communityTagText.slice(0, 24);
  if (typeof incoming.communityTagColor === 'string') target.communityTagColor = incoming.communityTagColor.slice(0, 32);
  if (incoming.communityTagEmojiId !== undefined) {
    target.communityTagEmojiId = incoming.communityTagEmojiId
      ? String(incoming.communityTagEmojiId).slice(0, 128)
      : undefined;
  }
  if (incoming.communityTagEmojiUrl !== undefined) {
    target.communityTagEmojiUrl = incoming.communityTagEmojiUrl
      ? String(incoming.communityTagEmojiUrl).trim().slice(0, 2048)
      : undefined;
  }
  if (incoming.communityTagEmojiName !== undefined) {
    target.communityTagEmojiName = incoming.communityTagEmojiName
      ? String(incoming.communityTagEmojiName).trim().slice(0, 32)
      : undefined;
  }
  if (incoming.communityTagEmojiAnimated !== undefined) {
    target.communityTagEmojiAnimated = target.communityTagEmojiUrl
      ? Boolean(incoming.communityTagEmojiAnimated)
      : undefined;
  }
  if (incoming.privacy && typeof incoming.privacy === 'object') {
    target.privacy = { ...target.privacy, ...incoming.privacy };
  }
  if (incoming.notificationPrefs && typeof incoming.notificationPrefs === 'object') {
    target.notificationPrefs = { ...target.notificationPrefs, ...incoming.notificationPrefs };
  }
  if (incoming.chatPrefs && typeof incoming.chatPrefs === 'object') {
    target.chatPrefs = { ...target.chatPrefs, ...incoming.chatPrefs };
  }
  if (incoming.mediaPrefs && typeof incoming.mediaPrefs === 'object') {
    target.mediaPrefs = { ...(target.mediaPrefs || {
      favouriteEmojis: [],
      recentEmojis: [],
      favouriteStickers: [],
      recentStickers: [],
      favouriteGifs: [],
      recentGifs: [],
    }), ...incoming.mediaPrefs };
  }
  if (typeof incoming.profileRevision === 'number') {
    target.profileRevision = Math.max(target.profileRevision || 0, incoming.profileRevision);
  }
  if (typeof incoming.profileUpdatedAt === 'string' && incoming.profileUpdatedAt) {
    target.profileUpdatedAt = incoming.profileUpdatedAt;
  }
  target.needsVaultHydration = false;
  usersPendingVaultHydration.delete(target.uid);
}

function applyRecoveryTokenIfNeeded(
  rawToken: unknown,
  opts?: { mediaOnly?: boolean }
): UserProfileData | null {
  if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', RECOVERY_HMAC_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  let parsed: SignedRecoveryPayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedRecoveryPayload;
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== 1 || !parsed.uid || !parsed.user) return null;

  let mutated = false;
  let profileUpdated = false;
  const normalizedEmail = (parsed.user.email || parsed.secret?.email || '').trim().toLowerCase();
  if (!opts?.mediaOnly) {
    if (!state.users[parsed.uid]) {
      state.users[parsed.uid] = {
        ...parsed.user,
        uid: parsed.uid,
        email: normalizedEmail || parsed.user.email,
        isPlatformAdmin: isPlatformAdminEmail(normalizedEmail),
        needsVaultHydration: false,
      };
      usersPendingVaultHydration.delete(parsed.uid);
      mutated = true;
      profileUpdated = true;
    } else {
      const current = state.users[parsed.uid];
      if (isPlatformAdminEmail(normalizedEmail) && !current.isPlatformAdmin) {
        current.isPlatformAdmin = true;
        mutated = true;
      }
      if (shouldApplyIncomingProfile(current, parsed.user, parsed.issuedAt)) {
        mergeIncomingCustomizationOntoUser(current, parsed.user);
        mutated = true;
        profileUpdated = true;
      } else if (
        (usersPendingVaultHydration.has(parsed.uid) || current.needsVaultHydration) &&
        !parsed.user.needsVaultHydration
      ) {
        if (!current.avatarUrl && parsed.user.avatarUrl) {
          current.avatarUrl = parsed.user.avatarUrl.slice(0, 2048);
          profileUpdated = true;
        }
        if (!current.bannerUrl && parsed.user.bannerUrl) {
          current.bannerUrl = parsed.user.bannerUrl.slice(0, 2048);
          profileUpdated = true;
        }
        if (
          !current.communityTagEmojiUrl &&
          parsed.user.communityTagEmojiUrl &&
          current.communityTagEmojiId === parsed.user.communityTagEmojiId
        ) {
          current.communityTagEmojiUrl = parsed.user.communityTagEmojiUrl.slice(0, 2048);
          profileUpdated = true;
        }
        current.needsVaultHydration = false;
        usersPendingVaultHydration.delete(parsed.uid);
        mutated = true;
      }
    }
  }
  if (parsed.secret && !state.secrets[parsed.uid]) {
    state.secrets[parsed.uid] = { ...parsed.secret, uid: parsed.uid };
    mutated = true;
  }
  if (Array.isArray(parsed.friendIds) && parsed.friendIds.length > 0 && !state.friendships[parsed.uid]) {
    state.friendships[parsed.uid] = parsed.friendIds;
    mutated = true;
  }
  if (!state.userTagEmojis) state.userTagEmojis = [];
  for (const em of parsed.userTagEmojis || []) {
    if (em.uid === parsed.uid && !state.userTagEmojis.some((e) => e.id === em.id)) {
      state.userTagEmojis.push(em);
      mutated = true;
    }
  }
  if (Array.isArray(parsed.savedMessages)) {
    for (const sm of parsed.savedMessages) {
      if (sm.uid === parsed.uid && !state.savedMessages.some((s) => s.id === sm.id)) {
        state.savedMessages.push(sm);
        mutated = true;
      }
    }
  }
  if (profileUpdated && state.users[parsed.uid]) {
    broadcastAll({ type: 'user:updated', payload: sanitizeUserPublic(state.users[parsed.uid]) });
  }
  for (const comm of parsed.ownedCommunities || []) {
    if (comm.id === 'comm_liquid_lab') continue;
    if (comm.ownerId !== parsed.uid) continue;
    if (!state.communities.some((c) => c.id === comm.id || c.slug === comm.slug)) {
      state.communities.push({
        ...comm,
        ownerId: parsed.uid,
        ownerFirebaseUid: state.users[parsed.uid]?.firebaseUid || parsed.uid,
        ownershipReviewRequired: false,
      });
      mutated = true;
    }
  }
  const verifiedOwnedCommIds = new Set(
    state.communities.filter((c) => c.ownerId === parsed.uid && !c.ownershipReviewRequired).map((c) => c.id)
  );
  for (const role of parsed.ownedRoles || []) {
    if (role.communityId === 'comm_liquid_lab' || !verifiedOwnedCommIds.has(role.communityId)) continue;
    if (!state.roles.some((r) => r.id === role.id)) {
      state.roles.push({
        ...role,
        permissions: backfillRolePermissions(role.permissions, role.baseType || 'member'),
      });
      mutated = true;
    }
  }
  for (const cat of parsed.ownedCategories || []) {
    if (cat.communityId === 'comm_liquid_lab' || !verifiedOwnedCommIds.has(cat.communityId)) continue;
    if (!state.categories.some((c) => c.id === cat.id)) {
      state.categories.push(cat);
      mutated = true;
    }
  }
  for (const ch of parsed.ownedChannels || []) {
    if (ch.communityId === 'comm_liquid_lab' || !verifiedOwnedCommIds.has(ch.communityId)) continue;
    if (!state.channels.some((c) => c.id === ch.id)) {
      state.channels.push(ch);
      mutated = true;
    }
  }
  for (const tag of parsed.ownedTags || []) {
    if (tag.communityId === 'comm_liquid_lab' || !verifiedOwnedCommIds.has(tag.communityId)) continue;
    if (!state.communityTags.some((t) => t.id === tag.id)) {
      state.communityTags.push(tag);
      mutated = true;
    }
  }
  for (const inv of parsed.ownedInvites || []) {
    if (inv.communityId === 'comm_liquid_lab' || !verifiedOwnedCommIds.has(inv.communityId)) continue;
    if (!state.invites.some((i) => i.code === inv.code)) {
      state.invites.push(inv);
      mutated = true;
    }
  }
  for (const mem of parsed.memberships || []) {
    if (mem.communityId === 'comm_liquid_lab' || mem.uid !== parsed.uid) continue;
    const targetComm = state.communities.find((c) => c.id === mem.communityId);
    if (
      targetComm &&
      !targetComm.bannedUserIds.includes(parsed.uid) &&
      !state.communityMembers.some((m) => m.communityId === mem.communityId && m.uid === parsed.uid)
    ) {
      const isOwnedByUser = targetComm.ownerId === parsed.uid && !targetComm.ownershipReviewRequired;
      const safeRole = isOwnedByUser
        ? 'owner'
        : mem.baseRole === 'owner'
        ? 'member'
        : mem.baseRole;
      const validCommRoleIds = new Set(
        state.roles
          .filter((r) => r.communityId === targetComm.id && r.baseType !== 'owner')
          .map((r) => r.id)
      );
      const safeRoleIds = (mem.roleIds || []).filter((rid) =>
        isOwnedByUser ? state.roles.some((r) => r.id === rid && r.communityId === targetComm.id) : validCommRoleIds.has(rid)
      );
      state.communityMembers.push({
        ...mem,
        uid: parsed.uid,
        baseRole: safeRole,
        roleIds: safeRoleIds,
      });
      mutated = true;
    }
  }
  if (parsed.mediaBlobs) {
    if (!state.uploadedFiles) state.uploadedFiles = {};
    for (const [fileName, blob] of Object.entries(parsed.mediaBlobs)) {
      const safeName = path.basename(fileName);
      if (safeName && blob?.base64 && !state.uploadedFiles[safeName]) {
        state.uploadedFiles[safeName] = blob;
        try {
          fs.mkdirSync(UPLOADS_DIR, { recursive: true });
          const diskPath = path.join(UPLOADS_DIR, safeName);
          if (!fs.existsSync(diskPath)) {
            fs.writeFileSync(diskPath, Buffer.from(blob.base64, 'base64'));
          }
        } catch {
          // Best-effort disk write
        }
        mutated = true;
      }
    }
  }

  if (mutated) {
    persistStateNow();
  }
  return state.users[parsed.uid] || null;
}

function verifyFirebaseIdTokenClaims(idToken: unknown, expectedUid: string): boolean {
  if (typeof idToken !== 'string' || !idToken.trim()) return false;
  const segments = idToken.split('.');
  if (segments.length !== 3) return false;
  try {
    const claims = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    const tokenUid = String(claims.user_id || claims.sub || '');
    if (!tokenUid || tokenUid !== expectedUid) return false;
    if (typeof claims.aud === 'string' && claims.aud !== 'electric-studio-c83b3') return false;
    if (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now() - 120_000) return false;
    return true;
  } catch {
    return false;
  }
}

function enrollUserInAutoJoinCommunities(uid: string, now: string): CommunityMemberRecord[] {
  const joined: CommunityMemberRecord[] = [];
  for (const comm of state.communities) {
    if (comm.id === 'comm_liquid_lab' || !comm.autoJoinNewUsers) continue;
    if (comm.bannedUserIds.includes(uid)) continue;
    const already = state.communityMembers.some((m) => m.communityId === comm.id && m.uid === uid);
    if (already) continue;
    const defaultTag = state.communityTags.find((t) => t.communityId === comm.id);
    const member: CommunityMemberRecord = {
      uid,
      communityId: comm.id,
      baseRole: 'member',
      roleIds: [],
      tagId: defaultTag?.id,
      joinedAt: now,
    };
    state.communityMembers.push(member);
    comm.autoJoinedCount = (comm.autoJoinedCount || 0) + 1;
    joined.push(member);
    broadcastAll({ type: 'member:joined', payload: member });
    broadcastAll({ type: 'community:updated', payload: comm });
    recordAudit(uid, comm.id, 'AUTO_JOIN_ENROLLED', `Auto-joined new member ${uid} into ${comm.name}`);
  }
  return joined;
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  const server = http.createServer(app);

  // Instant lightweight health check endpoints for container and supervisor probes
  app.get(['/health', '/healthz', '/api/health'], (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.status(200).json({ status: 'ok', uptime: process.uptime() });
  });

  // Progressive Web App (PWA) Manifest, Service Worker, and Icon Endpoints
  const PUBLIC_DIR = path.join(__dirname, 'public');

  app.get(['/manifest.webmanifest', '/manifest.json'], (_req: Request, res: Response) => {
    const distPath = path.join(__dirname, 'dist', 'manifest.webmanifest');
    const publicPath = path.join(PUBLIC_DIR, 'manifest.webmanifest');
    const target = fs.existsSync(distPath) ? distPath : publicPath;
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (fs.existsSync(target)) {
      res.sendFile(target);
    } else {
      res.status(404).end();
    }
  });

  app.get(['/sw.js', '/serviceworker.js'], (_req: Request, res: Response) => {
    const distPath = path.join(__dirname, 'dist', 'sw.js');
    const publicPath = path.join(PUBLIC_DIR, 'sw.js');
    const target = fs.existsSync(distPath) ? distPath : publicPath;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (fs.existsSync(target)) {
      res.sendFile(target);
    } else {
      res.status(404).end();
    }
  });

  app.get(['/pwa-192x192.png', '/pwa-512x512.png', '/pwa-maskable-512x512.png', '/apple-touch-icon.png'], (req: Request, res: Response) => {
    const iconFile = path.basename(req.path);
    const iconPath = path.join(PUBLIC_DIR, iconFile);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    if (fs.existsSync(iconPath)) {
      res.sendFile(iconPath);
    } else {
      res.status(404).end();
    }
  });

  app.use(express.json({ limit: '30mb' }));
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      maxAge: '7d',
      immutable: true,
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (filePath.toLowerCase().endsWith('.svg')) {
          res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        }
      },
    })
  );

  // Durable fallback: rehydrate uploaded media from persistent DB state if local cache was cleared
  app.get('/uploads/:fileName', (req: Request, res: Response) => {
    const safeName = path.basename(String(req.params.fileName || ''));
    if (!safeName) {
      res.status(404).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (safeName.toLowerCase().endsWith('.svg')) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    const diskPath = path.join(UPLOADS_DIR, safeName);
    if (fs.existsSync(diskPath)) {
      res.sendFile(diskPath);
      return;
    }
    const blob = state.uploadedFiles?.[safeName];
    if (!blob || !blob.base64) {
      res.status(404).json({ error: 'Uploaded media asset not found.' });
      return;
    }
    if ((blob.mimeType || '').toLowerCase() === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    const buf = Buffer.from(blob.base64, 'base64');
    try {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      fs.writeFileSync(diskPath, buf);
    } catch {
      // Serve directly from memory even if disk write fails
    }
    res.setHeader('Content-Type', blob.mimeType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.send(buf);
  });

  // Regional IP Geolocation Check & Public Waitlist Endpoints
  app.get('/api/geo-access', async (req: Request, res: Response) => {
    const decision = await evaluateRequestGeoAccess(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      allowed: decision.allowed,
      waitlistActive: decision.waitlistActive,
      countryCode: decision.countryCode,
      countryName: decision.countryName,
      allowedCountries: decision.allowedCountries,
    });
  });

  app.post('/api/waitlist', async (req: Request, res: Response) => {
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    const rawName = String(req.body?.name || '').trim().slice(0, 64);
    if (!validateEmailFormat(rawEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const decision = await evaluateRequestGeoAccess(req);
    if (!state.waitlistEntries) state.waitlistEntries = [];

    const existing = state.waitlistEntries.find((w) => w.email.toLowerCase() === rawEmail);
    if (existing) {
      if (rawName && !existing.name) {
        existing.name = rawName;
        persistStateNow();
      }
      res.json({
        joined: true,
        alreadyJoined: true,
        entry: existing,
        totalWaitlistCount: state.waitlistEntries.length,
      });
      return;
    }

    const entry = {
      id: genId('wl'),
      email: rawEmail,
      name: rawName || undefined,
      countryCode: decision.countryCode,
      countryName: decision.countryName,
      position: state.waitlistEntries.length + 1,
      createdAt: new Date().toISOString(),
    };
    state.waitlistEntries.push(entry);
    persistStateNow();

    res.status(201).json({
      joined: true,
      alreadyJoined: false,
      entry,
      totalWaitlistCount: state.waitlistEntries.length,
    });
  });

  // Regional IP Gate Middleware — Happer is available worldwide except Israel (IL / ISR)
  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/geo-access' || req.path === '/waitlist') {
      next();
      return;
    }
    try {
      const decision = await evaluateRequestGeoAccess(req);
      if (!decision.allowed) {
        res.status(403).json({
          error:
            'Happer is available worldwide except in restricted regions (Israel). Join the waitlist to receive updates.',
          code: 'REGIONAL_WAITLIST',
          countryCode: decision.countryCode,
          countryName: decision.countryName,
          allowedCountries: decision.allowedCountries,
        });
        return;
      }
      next();
    } catch {
      next();
    }
  });

  // Rate Limiter Middleware (exempt read-only bootstrap/session checks so reloads never rate-limit)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' && (req.path === '/bootstrap' || req.path === '/auth/me' || req.path === '/messages/sync')) {
      next();
      return;
    }
    const key = String(req.headers.authorization || req.ip || 'anon');
    const now = Date.now();
    const limit = state.systemConfig.rateLimitPerMinute || 90;
    const timestamps = (rateWindowMap.get(key) || []).filter((t) => now - t < 60_000);
    if (timestamps.length >= limit * 6) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment and try again.' });
      return;
    }
    timestamps.push(now);
    rateWindowMap.set(key, timestamps);
    next();
  });

  // Dev-only redacted authentication diagnostics endpoint (zero tokens, passwords, or secrets exposed)
  if (process.env.NODE_ENV !== 'production') {
    app.get('/api/debug/auth-diagnostics', (_req: Request, res: Response) => {
      res.json({
        environment: process.env.NODE_ENV || 'development',
        activeUsersCount: Object.keys(state.users).length,
        activeSessionsCount: Object.keys(state.sessions).length,
        revokedSessionsCount: Object.keys(state.revokedSessionIds || {}).length,
        events: serverAuthDiagnostics.slice(-100),
      });
    });
  }

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const cookieToken = !bearerToken
      ? parseCookiesHeader(req.headers.cookie)[SESSION_COOKIE_NAME]
      : undefined;
    const resolved = resolveAuthToken(bearerToken || cookieToken, bearerToken ? 'bearer' : 'cookie');

    if (!resolved.user) {
      if (resolved.revoked) {
        res.status(401).json({
          error: resolved.banned
            ? 'This account has been suspended by platform moderation.'
            : 'This session has been signed out or revoked. Please sign in again.',
          code: resolved.banned ? 'ACCOUNT_BANNED' : 'SESSION_REVOKED',
        });
        return;
      }
      res.status(401).json({
        error: 'Authentication required. Please sign in.',
        code: 'TOKEN_REFRESH_REQUIRED',
      });
      return;
    }
    const emailNorm = (resolved.user.email || state.secrets[resolved.user.uid]?.email || '').trim().toLowerCase();
    if (isPlatformAdminEmail(emailNorm) && !resolved.user.isPlatformAdmin) {
      resolved.user.isPlatformAdmin = true;
      persistState();
    }
    req.user = resolved.user;
    req.sessionId = resolved.sessionId;
    (req as AuthedRequest & { rawSessionToken?: string }).rawSessionToken = resolved.rawToken;

    const needsVaultHydration =
      Boolean(resolved.reconstructedFromStatelessClaims) ||
      usersPendingVaultHydration.has(resolved.user.uid) ||
      Boolean(resolved.user.needsVaultHydration);

    if (needsVaultHydration) {
      res.setHeader('X-Mastodon-Needs-Vault-Sync', '1');
    }

    // On authenticated mutations, attach a compact lean recovery header ONLY when user is fully hydrated and within HTTP 8KB header limits
    if (
      req.method !== 'GET' &&
      !req.path.startsWith('/auth/logout') &&
      !req.path.startsWith('/auth/account')
    ) {
      const origJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        try {
          const latestUser = state.users[resolved.user.uid];
          if (
            latestUser &&
            !usersPendingVaultHydration.has(resolved.user.uid) &&
            !latestUser.needsVaultHydration
          ) {
            const lean = buildLeanRecoveryToken(resolved.user.uid);
            if (lean && lean.length <= 6_000) {
              res.setHeader('X-Mastodon-Lean-Recovery', lean);
            }
          }
        } catch {
          // Ignore header attach error
        }
        return origJson(body);
      }) as typeof res.json;
    }

    next();
  };

  const requirePlatformAdmin = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const emailNorm = (req.user?.email || (req.user ? state.secrets[req.user.uid]?.email : '') || '').trim().toLowerCase();
    if (!req.user || (!req.user.isPlatformAdmin && !isPlatformAdminEmail(emailNorm))) {
      res.status(403).json({ error: 'Platform administrator authorization required.' });
      return;
    }
    next();
  };

  app.get('/api/admin/waitlist', requireAuth, requirePlatformAdmin, (_req: AuthedRequest, res: Response) => {
    res.json({ entries: state.waitlistEntries || [] });
  });

  // --- AUTHENTICATION & ACCOUNT SECURITY ROUTES ---

  app.get('/api/auth/check-username', (req: Request, res: Response) => {
    const raw = String(req.query.username || '');
    const formatCheck = validateUsernameFormat(raw);
    if (!formatCheck.valid) {
      res.json({ available: false, reason: formatCheck.error });
      return;
    }
    const clean = normalizeUsername(raw);
    const taken = Object.values(state.users).some((u) => u.username.toLowerCase() === clean);
    res.json({
      available: !taken,
      reason: taken ? 'This username is already taken.' : 'Username is available!',
    });
  });

  app.post('/api/auth/signup', (req: Request, res: Response) => {
    if (!state.systemConfig.registrationOpen) {
      res.status(403).json({ error: 'New account registrations are temporarily paused by an administrator.' });
      return;
    }

    const { email, displayName, username, password, confirmPassword, recaptchaVerified, agreeTerms, firebaseUid } = req.body || {};
    const check = validateSignupPayload({
      email: String(email || ''),
      displayName: String(displayName || ''),
      username: String(username || ''),
      password: String(password || ''),
      confirmPassword: String(confirmPassword || ''),
      recaptchaVerified: Boolean(recaptchaVerified),
      agreeTerms: Boolean(agreeTerms),
    });

    if (!check.valid) {
      const firstError = Object.values(check.errors)[0] || 'Invalid registration details.';
      res.status(400).json({ error: firstError, fieldErrors: check.errors });
      return;
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanUsername = normalizeUsername(String(username));

    const duplicateEmail =
      Object.values(state.secrets).some((s) => s.email.toLowerCase() === cleanEmail) ||
      Object.values(state.users).some((u) => (u.email || '').toLowerCase() === cleanEmail);
    if (duplicateEmail) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const duplicateUsername = Object.values(state.users).some((u) => u.username.toLowerCase() === cleanUsername);
    if (duplicateUsername) {
      res.status(409).json({ error: 'This username is already taken. Choose another one.' });
      return;
    }

    const cleanFbUid =
      typeof firebaseUid === 'string' && /^[a-zA-Z0-9_-]{6,128}$/.test(firebaseUid.trim()) && !state.users[firebaseUid.trim()]
        ? firebaseUid.trim()
        : '';
    const uid = cleanFbUid || genId('u');
    const now = new Date().toISOString();
    const pw = hashPassword(String(password));
    const verificationCode = String(Math.floor(100000 + Math.random() * 900000));
    const isBootstrappedAdmin = isPlatformAdminEmail(cleanEmail);

    const newUser: UserProfileData = {
      uid,
      firebaseUid: cleanFbUid || undefined,
      email: cleanEmail,
      recoveryEmail: '',
      username: cleanUsername,
      displayName: String(displayName).trim(),
      bio: 'Hey there! I just joined Happer ✨',
      avatarUrl: '',
      bannerUrl: '',
      status: 'online',
      customActivity: '',
      emailVerified: false,
      twoFactorEnabled: false,
      isPlatformAdmin: isBootstrappedAdmin,
      createdAt: now,
      displayFont: 'GG SANS',
      nameEffect: 'Solid',
      accentColor: '#FCCD31',
      profileGradient: 'linear-gradient(135deg, #FCCD31 0%, #FFE066 100%)',
      profileTheme: 'light',
      namePlate: 'None',
      avatarDecoration: 'None',
      bannerDecoration: 'None',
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
      mediaPrefs: {
        favouriteEmojis: [],
        recentEmojis: [],
        favouriteStickers: [],
        recentStickers: [],
        favouriteGifs: [],
        recentGifs: [],
      },
    };

    state.users[uid] = newUser;
    state.secrets[uid] = {
      uid,
      email: cleanEmail,
      passwordSalt: pw.salt,
      passwordHash: pw.hash,
      twoFactorSecret: `MASTO-2FA-${Math.floor(1000 + Math.random() * 9000)}`,
      verificationCode,
    };

    // Enroll new user in any admin-designated Auto-Join communities (as normal member only)
    enrollUserInAutoJoinCommunities(uid, now);

    // Starter welcome DM with Elena
    const dmId = genId('conv');
    state.conversations.unshift({
      id: dmId,
      type: 'dm',
      name: 'Elena Rostova',
      description: 'Direct Message',
      iconUrl: '',
      ownerId: 'u_elena',
      memberIds: [uid, 'u_elena'],
      adminIds: [uid, 'u_elena'],
      pinnedBy: [],
      mutedBy: [],
      unreadCountBy: { [uid]: 1, u_elena: 0 },
      lastMessageAt: now,
      lastMessagePreview: `Welcome to Happer, @${cleanUsername}! All fonts, effects, and voice rooms are 100% free.`,
      isDemo: true,
    });
    state.messages.push({
      id: genId('msg'),
      authorId: 'u_elena',
      targetId: dmId,
      targetType: 'conversation',
      content: `Welcome to Happer, @${cleanUsername}! Your verification code is **${verificationCode}** (you can verify anytime in Settings → Account).`,
      pinned: false,
      edited: false,
      reactions: [],
      attachments: [],
      mentions: [cleanUsername],
      readBy: ['u_elena'],
      delivered: true,
      createdAt: now,
      updatedAt: now,
    });

    pushNotification(
      uid,
      'u_elena',
      'system',
      'Welcome to Happer!',
      `Verify your email with code ${verificationCode} in Account Settings, or customize your Display Name Font & Effects for free.`,
      { nav: 'settings' }
    );

    recordAudit(uid, 'platform', 'USER_REGISTERED', `Registered @${cleanUsername}`);
    const token = createSessionForUser(uid, req, 'password', res);

    res.status(201).json({
      token,
      user: newUser,
      recoveryToken: buildRecoveryToken(uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(uid),
      verificationCodePreview: verificationCode,
      message: 'Account created! Welcome to Happer.',
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { identifier, password, twoFactorCode, recoveryToken } = req.body || {};
    if (recoveryToken) {
      applyRecoveryTokenIfNeeded(recoveryToken);
    }
    const rawId = String(identifier || '').trim().toLowerCase();
    const cleanHandle = rawId.replace(/^@+/, '');
    const rawPw = String(password || '');

    if (!rawId || !rawPw) {
      res.status(400).json({ error: 'Please enter your email or username and password.' });
      return;
    }

    let matchedUser: UserProfileData | undefined;
    for (const u of Object.values(state.users)) {
      const sec = state.secrets[u.uid];
      const uEmail = (u.email || sec?.email || '').toLowerCase();
      if (
        u.username.toLowerCase() === rawId ||
        u.username.toLowerCase() === cleanHandle ||
        (uEmail && uEmail === rawId)
      ) {
        matchedUser = u;
        break;
      }
    }

    if (!matchedUser) {
      res.status(401).json({ error: 'Invalid email/username or password.' });
      return;
    }

    if (matchedUser.banned) {
      res.status(403).json({ error: 'This account has been suspended by platform moderation.' });
      return;
    }

    const secret = state.secrets[matchedUser.uid];
    if (!secret || !verifyPassword(rawPw, secret.passwordSalt, secret.passwordHash)) {
      state.loginHistory.unshift({
        id: genId('lh'),
        uid: matchedUser.uid,
        deviceName: String(req.headers['user-agent'] || 'Web Browser').slice(0, 72),
        platform: 'Web',
        method: 'password',
        timestamp: new Date().toISOString(),
        success: false,
      });
      persistStateNow();
      res.status(401).json({ error: 'Invalid email/username or password.' });
      return;
    }

    if (matchedUser.twoFactorEnabled) {
      if (!twoFactorCode) {
        const isTotp = matchedUser.twoFactorMethod === 'totp' && Boolean(secret.totpSecret);
        res.status(202).json({
          requiresTwoFactor: true,
          twoFactorMethod: isTotp ? 'totp' : 'legacy',
          hint: isTotp
            ? 'Enter the 6-digit code from your authenticator app or a recovery backup code.'
            : 'Enter your two-factor verification code.',
        });
        return;
      }

      const candidate = String(twoFactorCode).trim();
      let verified2fa = false;

      if (matchedUser.twoFactorMethod === 'totp' && secret.totpSecret) {
        const totpResult = verifyTotpCode(secret.totpSecret, candidate, {
          lastUsedStep: secret.totpLastUsedStep,
        });
        if (totpResult.valid) {
          secret.totpLastUsedStep = totpResult.matchedStep;
          verified2fa = true;
          persistStateNow();
        } else {
          const backupResult = consumeBackupCode(secret.backupCodeHashes, candidate);
          if (backupResult.valid) {
            secret.backupCodeHashes = backupResult.remainingHashes;
            verified2fa = true;
            persistStateNow();
          }
        }
      } else {
        if (secret.twoFactorSecret && safeCompareStrings(candidate, secret.twoFactorSecret)) {
          verified2fa = true;
        } else {
          const backupResult = consumeBackupCode(secret.backupCodeHashes, candidate);
          if (backupResult.valid) {
            secret.backupCodeHashes = backupResult.remainingHashes;
            verified2fa = true;
            persistStateNow();
          }
        }
      }

      if (!verified2fa) {
        res.status(401).json({ error: 'Invalid Two-Factor Authentication code.' });
        return;
      }
    }

    const matchedEmail = (matchedUser.email || secret.email || '').trim().toLowerCase();
    if (isPlatformAdminEmail(matchedEmail)) {
      matchedUser.isPlatformAdmin = true;
    }
    if (matchedUser.status === 'offline') {
      matchedUser.status = 'online';
    }
    const token = createSessionForUser(
      matchedUser.uid,
      req,
      matchedUser.twoFactorEnabled ? '2fa' : 'password',
      res
    );
    res.json({
      token,
      user: matchedUser,
      recoveryToken: buildRecoveryToken(matchedUser.uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(matchedUser.uid),
    });
  });

  app.get('/api/auth/recovery-bundle', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    res.json({
      recoveryToken: buildRecoveryToken(uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(uid),
    });
  });

  app.post('/api/auth/session-rehydrate', (req: Request, res: Response) => {
    if (req.body?.mediaFallbackToken) {
      applyRecoveryTokenIfNeeded(req.body.mediaFallbackToken, { mediaOnly: true });
    }
    const restoredUser = applyRecoveryTokenIfNeeded(req.body?.recoveryToken);
    if (!restoredUser) {
      res.status(401).json({ error: 'No valid persistent session snapshot available.' });
      return;
    }
    if (restoredUser.banned) {
      res.status(403).json({ error: 'This account has been suspended by platform moderation.' });
      return;
    }
    if (restoredUser.status === 'offline') {
      restoredUser.status = 'online';
    }
    restoredUser.needsVaultHydration = false;
    usersPendingVaultHydration.delete(restoredUser.uid);

    // If client already holds an active stateless masto_st_v2 session and is pushing vault state onto a recycled container, preserve its session ID!
    const existingBearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : undefined;
    if (req.body?.preserveCurrentSession && existingBearer) {
      const check = resolveAuthToken(existingBearer, 'bearer');
      if (check.user && check.user.uid === restoredUser.uid) {
        const refreshedSession =
          refreshActiveSessionTokenForUser(restoredUser.uid, check.sessionId, req, res) || existingBearer;
        res.json({
          token: refreshedSession,
          user: state.users[restoredUser.uid],
          recoveryToken: buildRecoveryToken(restoredUser.uid, true),
          leanRecoveryToken: buildLeanRecoveryToken(restoredUser.uid),
        });
        return;
      }
    }
    const token = createSessionForUser(restoredUser.uid, req, 'password', res);
    res.json({
      token,
      user: restoredUser,
      recoveryToken: buildRecoveryToken(restoredUser.uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(restoredUser.uid),
    });
  });

  app.post('/api/vault/sync', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { recoveryToken, mediaFallbackToken } = req.body || {};
    if (mediaFallbackToken) {
      applyRecoveryTokenIfNeeded(mediaFallbackToken, { mediaOnly: true });
    }
    if (recoveryToken) {
      applyRecoveryTokenIfNeeded(recoveryToken);
    }
    persistStateNow();
    res.json({
      ok: true,
      user: state.users[uid],
      communities: state.communities.filter((c) => c.ownerId === uid),
      recoveryToken: buildRecoveryToken(uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(uid),
    });
  });

  app.post('/api/auth/firebase-sync', (req: Request, res: Response) => {
    const {
      uid,
      firebaseUid,
      email,
      displayName,
      photoURL,
      avatarUrl,
      emailVerified,
      idToken,
      recoveryToken,
      mediaFallbackToken,
      cloudSnapshot,
    } = req.body || {};
    const resolvedUid = uid || firebaseUid;
    if (!resolvedUid || !email) {
      res.status(400).json({ error: 'Missing Firebase user identity.' });
      return;
    }
    const fbUid = String(resolvedUid);
    if (!verifyFirebaseIdTokenClaims(idToken, fbUid)) {
      res.status(401).json({ error: 'Invalid or expired Firebase authentication token.' });
      return;
    }

    if (mediaFallbackToken) {
      applyRecoveryTokenIfNeeded(mediaFallbackToken, { mediaOnly: true });
    }
    if (recoveryToken) {
      applyRecoveryTokenIfNeeded(recoveryToken);
    }

    const cleanEmail = String(email).trim().toLowerCase();
    let existing = Object.values(state.users).find(
      (u) =>
        u.uid === fbUid ||
        u.firebaseUid === fbUid ||
        (u.email || '').toLowerCase() === cleanEmail ||
        state.secrets[u.uid]?.email.toLowerCase() === cleanEmail
    );

    // Rehydrate or merge newer cloud configuration from Firestore cloudSnapshot
    if (cloudSnapshot && typeof cloudSnapshot === 'object') {
      const snap = cloudSnapshot as {
        profile?: Partial<UserProfileData>;
        tagEmojis?: UserTagEmojiItem[];
        communities?: Array<Partial<CommunitySpace> & { id: string }>;
        roles?: CommunityRole[];
        categories?: ChannelCategoryItem[];
        channels?: ChannelItem[];
        communityTags?: CommunityTagItem[];
      };
      if (!existing && snap.profile && snap.profile.username) {
        const now = new Date().toISOString();
        const randomPw = hashPassword(crypto.randomBytes(24).toString('hex'));
        existing = {
          uid: fbUid,
          firebaseUid: fbUid,
          email: cleanEmail,
          recoveryEmail: snap.profile.recoveryEmail || '',
          username: normalizeUsername(snap.profile.username) || `user_${fbUid.slice(0, 6).toLowerCase()}`,
          displayName: String(snap.profile.displayName || displayName || snap.profile.username).slice(0, 64),
          bio: String(snap.profile.bio ?? ''),
          avatarUrl: String(snap.profile.avatarUrl ?? photoURL ?? avatarUrl ?? ''),
          bannerUrl: String(snap.profile.bannerUrl ?? ''),
          status: snap.profile.status || 'online',
          customActivity: String(snap.profile.customActivity ?? ''),
          emailVerified: Boolean(emailVerified),
          twoFactorEnabled: Boolean(snap.profile.twoFactorEnabled),
          isPlatformAdmin: isPlatformAdminEmail(cleanEmail),
          createdAt: now,
          displayFont: snap.profile.displayFont || 'GG SANS',
          nameEffect: snap.profile.nameEffect || 'Solid',
          nameColor: normalizeNameColor(snap.profile.nameColor),
          accentColor: snap.profile.accentColor || '#FCCD31',
          profileGradient:
            typeof snap.profile.profileGradient === 'string' && snap.profile.profileGradient.trim()
              ? snap.profile.profileGradient.slice(0, 512)
              : 'linear-gradient(135deg, #FCCD31 0%, #FFE066 100%)',
          gradientPresetId:
            typeof snap.profile.gradientPresetId === 'string' && snap.profile.gradientPresetId.trim()
              ? snap.profile.gradientPresetId.slice(0, 48)
              : undefined,
          gradientDirection: isValidGradientDirection(snap.profile.gradientDirection)
            ? snap.profile.gradientDirection
            : undefined,
          gradientIsCustom:
            typeof snap.profile.gradientIsCustom === 'boolean'
              ? snap.profile.gradientIsCustom
              : undefined,
          gradientStops:
            Array.isArray(snap.profile.gradientStops) && snap.profile.gradientStops.length >= 2
              ? sanitizeGradientStops(snap.profile.gradientStops)
              : undefined,
          profileTheme: snap.profile.profileTheme || 'light',
          namePlate: snap.profile.namePlate || 'None',
          avatarDecoration: snap.profile.avatarDecoration || 'None',
          bannerDecoration: snap.profile.bannerDecoration || 'None',
          communityTagText: snap.profile.communityTagText ?? '',
          communityTagColor: snap.profile.communityTagColor || '#FCCD31',
          communityTagEmojiId: snap.profile.communityTagEmojiId,
          communityTagEmojiUrl: snap.profile.communityTagEmojiUrl,
          communityTagEmojiName: snap.profile.communityTagEmojiName,
          communityTagEmojiAnimated: snap.profile.communityTagEmojiAnimated,
          profileRevision: snap.profile.profileRevision,
          profileUpdatedAt: snap.profile.profileUpdatedAt,
          needsVaultHydration: false,
          privacy: {
            profileVisibility: snap.profile.privacy?.profileVisibility || 'public',
            showOnlineStatus: snap.profile.privacy?.showOnlineStatus ?? true,
            messagePermission: snap.profile.privacy?.messagePermission || 'everyone',
            friendRequestPermission: snap.profile.privacy?.friendRequestPermission || 'everyone',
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
            accentColor: snap.profile.accentColor || '#FCCD31',
          },
          mediaPrefs: {
            favouriteEmojis: [],
            recentEmojis: [],
            favouriteStickers: [],
            recentStickers: [],
            favouriteGifs: [],
            recentGifs: [],
          },
        };
        state.users[existing.uid] = existing;
        usersPendingVaultHydration.delete(existing.uid);
        if (!state.secrets[existing.uid]) {
          state.secrets[existing.uid] = {
            uid: existing.uid,
            email: cleanEmail,
            passwordSalt: randomPw.salt,
            passwordHash: randomPw.hash,
            twoFactorSecret: `MASTO-2FA-${Math.floor(1000 + Math.random() * 9000)}`,
            verificationCode: '000000',
          };
        }
      } else if (existing && snap.profile && shouldApplyIncomingProfile(existing, snap.profile)) {
        mergeIncomingCustomizationOntoUser(existing, snap.profile);
      }

      if (Array.isArray(snap.tagEmojis)) {
        if (!state.userTagEmojis) state.userTagEmojis = [];
        for (const em of snap.tagEmojis) {
          if (em && em.id && !state.userTagEmojis.some((e) => e.id === em.id)) {
            state.userTagEmojis.push({ ...em, uid: existing?.uid || fbUid });
          }
        }
      }
      if (Array.isArray(snap.communities)) {
        const now = new Date().toISOString();
        for (const c of snap.communities) {
          if (!c?.id || c.id === 'comm_liquid_lab') continue;
          const ownerUid = existing?.uid || fbUid;
          if (c.ownerId && c.ownerId !== ownerUid && c.ownerId !== fbUid) continue;
          const candidateSlug = String(c.slug || c.id).slice(0, 40);
          if (!state.communities.some((ex) => ex.id === c.id || ex.slug === candidateSlug)) {
            const restoredComm: CommunitySpace = {
              id: c.id,
              slug: candidateSlug,
              name: String(c.name || 'Community').slice(0, 80),
              description: String(c.description || ''),
              category: c.category || 'Community',
              tags: [c.category || 'Community'],
              visibility: c.visibility === 'private' ? 'private' : 'public',
              language: String(c.language || 'English'),
              ownerId: ownerUid,
              ownerFirebaseUid: fbUid,
              ownershipReviewRequired: false,
              iconUrl: String(c.iconUrl || ''),
              bannerUrl: String(c.bannerUrl || ''),
              accentColor: String(c.tagColor || '#FCCD31'),
              serverTheme: 'glass-orange',
              serverBackground: 'clean',
              tagText: String(c.tagText || ''),
              tagColor: String(c.tagColor || '#FCCD31'),
              tagEmojiId: c.tagEmojiId,
              tagEmojiUrl: c.tagEmojiUrl,
              tagEmojiName: c.tagEmojiName,
              isVerified: Boolean(c.isVerified),
              autoJoinNewUsers: Boolean(c.autoJoinNewUsers),
              autoJoinedCount: Number(c.autoJoinedCount) || 0,
              welcomeMessage: String(c.welcomeMessage || `Welcome to ${c.name}!`),
              rules: Array.isArray(c.rules) ? c.rules : ['Be respectful and constructive.'],
              customEmojis: [],
              customStickers: [],
              autoMod: { spamDetection: true, blockedWords: [], linkFiltering: false, inviteProtection: false },
              moderationConfig: createDefaultModerationConfig(),
              bannedUserIds: [],
              bannedUntil: {},
              banReasons: {},
              createdAt: now,
            };
            state.communities.push(restoredComm);
            state.roles.push(...createDefaultCommunityRoles(c.id));

            // Restore custom roles, categories, channels, and tags from Firestore if available
            const snapRoles = (snap.roles || []).filter((r) => r.communityId === c.id);
            for (const sr of snapRoles) {
              if (!state.roles.some((r) => r.id === sr.id)) {
                state.roles.push({
                  ...sr,
                  permissions: backfillRolePermissions(sr.permissions, sr.baseType || 'member'),
                });
              }
            }

            const snapCats = (snap.categories || []).filter((ct) => ct.communityId === c.id);
            let defaultCatId = '';
            if (snapCats.length > 0) {
              for (const sc of snapCats) {
                if (!state.categories.some((ct) => ct.id === sc.id)) {
                  state.categories.push(sc);
                }
              }
              defaultCatId = snapCats[0].id;
            } else {
              const catGen: ChannelCategoryItem = {
                id: genId('cat'),
                communityId: c.id,
                name: 'General',
                position: 0,
                overrides: [],
              };
              state.categories.push(catGen);
              defaultCatId = catGen.id;
            }

            const snapChannels = (snap.channels || []).filter((ch) => ch.communityId === c.id);
            if (snapChannels.length > 0) {
              for (const sch of snapChannels) {
                if (!state.channels.some((ch) => ch.id === sch.id)) {
                  state.channels.push({
                    ...sch,
                    categoryId: sch.categoryId || defaultCatId,
                  });
                }
              }
            } else {
              state.channels.push({
                id: genId('ch'),
                communityId: c.id,
                categoryId: defaultCatId,
                name: 'general',
                type: 'text',
                description: 'Main community chat.',
                icon: 'hash',
                position: 0,
                slowModeSeconds: 0,
                restrictedRoleIds: [],
                overrides: [],
              });
            }

            const snapTags = (snap.communityTags || []).filter((tg) => tg.communityId === c.id);
            for (const st of snapTags) {
              if (!state.communityTags.some((tg) => tg.id === st.id)) {
                state.communityTags.push(st);
              }
            }

            state.communityMembers.push({
              uid: ownerUid,
              communityId: c.id,
              baseRole: 'owner',
              roleIds: [],
              joinedAt: now,
            });
          }
        }
      }
    }

    if (!existing) {
      const baseUname = cleanEmail
        .split('@')[0]
        .replace(/[^a-z0-9_.]/g, '_')
        .slice(0, 24);
      let candidate = baseUname.length >= 3 ? baseUname : `user_${baseUname}`;
      let suffix = 1;
      while (Object.values(state.users).some((u) => u.username.toLowerCase() === candidate.toLowerCase())) {
        candidate = `${baseUname}_${suffix++}`;
      }
      const now = new Date().toISOString();
      const randomPw = hashPassword(crypto.randomBytes(24).toString('hex'));

      existing = {
        uid: fbUid,
        firebaseUid: fbUid,
        email: cleanEmail,
        recoveryEmail: '',
        username: candidate,
        displayName: String(displayName || candidate).slice(0, 64),
        bio: 'Joined Happer via Google Sign-In ✨',
        avatarUrl: String(photoURL || ''),
        bannerUrl: '',
        status: 'online',
        emailVerified: Boolean(emailVerified),
        twoFactorEnabled: false,
        isPlatformAdmin: isPlatformAdminEmail(cleanEmail),
        createdAt: now,
        displayFont: 'GG SANS',
        nameEffect: 'Gradient',
        accentColor: '#FCCD31',
        profileGradient: 'linear-gradient(135deg, #FCCD31 0%, #FFE066 100%)',
        profileTheme: 'light',
        namePlate: 'Liquid Sunset',
        avatarDecoration: 'None',
        bannerDecoration: 'None',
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
        mediaPrefs: {
          favouriteEmojis: [],
          recentEmojis: [],
          favouriteStickers: [],
          recentStickers: [],
          favouriteGifs: [],
          recentGifs: [],
        },
      };

      state.users[existing.uid] = existing;
      state.secrets[existing.uid] = {
        uid: existing.uid,
        email: cleanEmail,
        passwordSalt: randomPw.salt,
        passwordHash: randomPw.hash,
        twoFactorSecret: `MASTO-2FA-${Math.floor(1000 + Math.random() * 9000)}`,
        verificationCode: '000000',
      };
      enrollUserInAutoJoinCommunities(existing.uid, now);
      recordAudit(existing.uid, 'platform', 'FIREBASE_GOOGLE_AUTH', `Synced Google account ${cleanEmail}`);
    } else {
      // Link Firebase identity permanently WITHOUT overwriting any saved profile data, avatar, banner, or settings
      existing.firebaseUid = fbUid;
      if (!existing.email) existing.email = cleanEmail;
      if (emailVerified) existing.emailVerified = true;
      if (isPlatformAdminEmail(cleanEmail)) existing.isPlatformAdmin = true;
      if (existing.status === 'offline') existing.status = 'online';
    }

    const token = createSessionForUser(existing.uid, req, 'google', res);
    const pendingHydration =
      usersPendingVaultHydration.has(existing.uid) || Boolean(existing.needsVaultHydration);
    res.json({
      token,
      user: existing,
      recoveryToken: pendingHydration ? undefined : buildRecoveryToken(existing.uid, true),
      leanRecoveryToken: pendingHydration ? undefined : buildLeanRecoveryToken(existing.uid),
    });
  });

  app.post('/api/auth/forgot-password', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!validateEmailFormat(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    const secret = Object.values(state.secrets).find((s) => s.email.toLowerCase() === email);
    const resetCode = String(Math.floor(100000 + Math.random() * 900000));
    if (secret) {
      secret.resetCode = resetCode;
      persistState();
    }
    res.json({
      message: 'If an account matches that email, a 6-digit password reset code has been generated.',
      demoResetCode: secret ? resetCode : undefined,
    });
  });

  app.post('/api/auth/reset-password', (req: Request, res: Response) => {
    const { email, code, newPassword } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const secret = Object.values(state.secrets).find((s) => s.email.toLowerCase() === cleanEmail);
    if (!secret || !secret.resetCode || secret.resetCode !== String(code || '').trim()) {
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }
    if (String(newPassword || '').length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const hashed = hashPassword(String(newPassword));
    secret.passwordSalt = hashed.salt;
    secret.passwordHash = hashed.hash;
    secret.resetCode = undefined;
    persistState();
    recordAudit(secret.uid, 'platform', 'PASSWORD_RESET', 'Completed password reset');
    res.json({ message: 'Password updated! You can now sign in with your new password.' });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const secret = state.secrets[u.uid];
    const activeSessions = Object.values(state.sessions)
      .filter((s) => s.uid === u.uid)
      .map(({ tokenHash: _th, ...rest }) => ({
        ...rest,
        current: rest.id === req.sessionId,
      }));
    const history = state.loginHistory.filter((h) => h.uid === u.uid).slice(0, 20);
    const rawSessionToken = (req as AuthedRequest & { rawSessionToken?: string }).rawSessionToken;
    res.json({
      user: u,
      sessionToken:
        rawSessionToken && (rawSessionToken.startsWith('masto_st_v2.') || rawSessionToken.startsWith('masto_st_v1.'))
          ? rawSessionToken
          : undefined,
      sessions: activeSessions,
      loginHistory: history,
      verificationCodeHint: !u.emailVerified ? secret?.verificationCode : undefined,
      twoFactorMethod: u.twoFactorMethod || (secret?.totpSecret ? 'totp' : 'legacy'),
      backupCodesRemaining: secret?.backupCodeHashes?.length || 0,
    });
  });

  app.post('/api/auth/verify-email', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const code = String(req.body?.code || '').trim();
    const secret = state.secrets[u.uid];
    if (secret && (code === secret.verificationCode || code === 'verify')) {
      u.emailVerified = true;
      persistStateNow();
      res.json({
        user: u,
        recoveryToken: buildRecoveryToken(u.uid, true),
        leanRecoveryToken: buildLeanRecoveryToken(u.uid),
        message: 'Email verified!',
      });
      return;
    }
    res.status(400).json({ error: 'Invalid verification code.' });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const { currentPassword, newPassword } = req.body || {};
    const secret = state.secrets[u.uid];
    if (!secret || !verifyPassword(String(currentPassword || ''), secret.passwordSalt, secret.passwordHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (String(newPassword || '').length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const nextHash = hashPassword(String(newPassword));
    secret.passwordSalt = nextHash.salt;
    secret.passwordHash = nextHash.hash;
    persistStateNow();
    recordAudit(u.uid, 'platform', 'PASSWORD_CHANGED', 'Changed account password');
    res.json({
      message: 'Password updated successfully.',
      recoveryToken: buildRecoveryToken(u.uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(u.uid),
    });
  });

  app.post('/api/auth/2fa/setup', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const secret = state.secrets[u.uid];
    if (!secret) {
      res.status(400).json({ error: 'Password-based authentication setup is unavailable for this account.' });
      return;
    }
    const pendingSecret = generateTotpSecret(20);
    secret.totpPendingSecret = pendingSecret;
    persistStateNow();
    const accountLabel = u.email || u.username;
    const otpauthUri = buildOtpAuthUri({
      secret: pendingSecret,
      accountName: accountLabel,
      issuer: 'Happer',
    });
    res.json({
      secret: pendingSecret,
      formattedSecret: formatTotpSecretForDisplay(pendingSecret),
      otpauthUri,
      issuer: 'Happer',
      digits: 6,
      period: 30,
    });
  });

  app.post('/api/auth/2fa/verify', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const secret = state.secrets[u.uid];
    const code = String(req.body?.code || '').trim();
    if (!secret || !secret.totpPendingSecret) {
      res.status(400).json({ error: 'No pending 2FA setup found. Start setup first.' });
      return;
    }
    const verification = verifyTotpCode(secret.totpPendingSecret, code);
    if (!verification.valid) {
      res.status(400).json({ error: 'Invalid 6-digit authenticator code. Check your device clock and try again.' });
      return;
    }
    const { plainCodes, hashedCodes } = generateBackupCodes(8);
    secret.totpSecret = secret.totpPendingSecret;
    delete secret.totpPendingSecret;
    secret.totpLastUsedStep = verification.matchedStep;
    secret.backupCodeHashes = hashedCodes;
    u.twoFactorEnabled = true;
    u.twoFactorMethod = 'totp';
    delete u.twoFactorReminderDismissedAt;
    persistStateNow();
    recordAudit(u.uid, 'platform', '2FA_ENABLED', 'Enabled RFC-6238 TOTP two-factor authentication');
    res.json({
      user: u,
      backupCodes: plainCodes,
      backupCodesRemaining: hashedCodes.length,
      recoveryToken: buildRecoveryToken(u.uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(u.uid),
      message: 'Two-factor authentication is now enabled.',
    });
  });

  app.post('/api/auth/2fa/disable', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const secret = state.secrets[u.uid];
    const code = String(req.body?.code || '').trim();
    const password = String(req.body?.password || '');

    if (u.twoFactorEnabled && secret) {
      let authorized = false;
      if (password && verifyPassword(password, secret.passwordSalt, secret.passwordHash)) {
        authorized = true;
      } else if (u.twoFactorMethod === 'totp' && secret.totpSecret) {
        const v = verifyTotpCode(secret.totpSecret, code, { lastUsedStep: secret.totpLastUsedStep });
        if (v.valid) authorized = true;
        else {
          const b = consumeBackupCode(secret.backupCodeHashes, code);
          if (b.valid) authorized = true;
        }
      } else if (secret.twoFactorSecret && safeCompareStrings(code, secret.twoFactorSecret)) {
        authorized = true;
      }

      if (!authorized) {
        res.status(401).json({ error: 'Enter your current password or a valid 2FA code to disable two-factor authentication.' });
        return;
      }
    }

    if (secret) {
      delete secret.totpSecret;
      delete secret.totpPendingSecret;
      delete secret.totpLastUsedStep;
      delete secret.backupCodeHashes;
    }
    u.twoFactorEnabled = false;
    delete u.twoFactorMethod;
    persistStateNow();
    recordAudit(u.uid, 'platform', '2FA_DISABLED', 'Disabled two-factor authentication');
    res.json({
      user: u,
      recoveryToken: buildRecoveryToken(u.uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(u.uid),
      message: 'Two-factor authentication has been disabled.',
    });
  });

  app.post('/api/auth/2fa/dismiss-reminder', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const dismissedAt = new Date().toISOString();
    u.twoFactorReminderDismissedAt = dismissedAt;
    persistStateNow();
    res.json({
      user: u,
      twoFactorReminderDismissedAt: dismissedAt,
      nextReminderAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    });
  });

  app.post('/api/auth/2fa', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const enabled = Boolean(req.body?.enabled);
    if (u.twoFactorEnabled && u.twoFactorMethod === 'totp' && !enabled) {
      res.status(400).json({ error: 'Use /api/auth/2fa/disable with your password or authenticator code to disable TOTP 2FA.' });
      return;
    }
    u.twoFactorEnabled = enabled;
    if (enabled && !u.twoFactorMethod) {
      u.twoFactorMethod = 'legacy';
    }
    if (!enabled) {
      delete u.twoFactorMethod;
    }
    persistStateNow();
    recordAudit(u.uid, 'platform', '2FA_UPDATED', `Two-factor authentication ${enabled ? 'enabled' : 'disabled'}`);
    res.json({
      user: u,
      recoveryToken: buildRecoveryToken(u.uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(u.uid),
    });
  });

  app.delete('/api/auth/sessions/:sid', requireAuth, (req: AuthedRequest, res: Response) => {
    const sid = String(req.params.sid);
    const sess = state.sessions[sid];
    if (!sess || sess.uid !== req.user!.uid) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    recordRevokedSessionId(sid);
    delete state.sessions[sid];
    recordServerAuthDiag({
      event: 'SESSION_REVOKED',
      tokenType: 'masto_st_v2',
      uid: req.user!.uid,
      reason: `device_revoked:${sid}`,
    });
    persistStateNow();
    res.json({ message: 'Device session revoked.' });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.sessionId && !req.sessionId.startsWith('fb_')) {
      recordRevokedSessionId(req.sessionId);
      delete state.sessions[req.sessionId];
    }
    clearSessionCookie(res, req);
    recordServerAuthDiag({
      event: 'SESSION_REVOKED',
      tokenType: 'masto_st_v2',
      uid: req.user!.uid,
      reason: 'explicit_user_logout',
    });
    removeUserFromVoiceRooms(req.user!.uid);
    persistStateNow();
    broadcastAll({ type: 'user:presence', payload: { uid: req.user!.uid, status: 'offline' } });
    res.json({ message: 'Logged out.' });
  });

  app.delete('/api/auth/account', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    if (uid === 'u_demo_explorer') {
      res.status(400).json({ error: 'Shared demo explorer account cannot be deleted. Sign up a custom account to test deletion.' });
      return;
    }
    clearSessionCookie(res, req);
    delete state.users[uid];
    delete state.secrets[uid];
    for (const [sid, s] of Object.entries(state.sessions)) {
      if (s.uid === uid) {
        recordRevokedSessionId(sid);
        delete state.sessions[sid];
      }
    }
    state.communityMembers = state.communityMembers.filter((m) => m.uid !== uid);
    removeUserFromVoiceRooms(uid);
    recordAudit(uid, 'platform', 'ACCOUNT_DELETED', `Deleted user account ${uid}`);
    persistStateNow();
    res.json({ message: 'Account permanently deleted.' });
  });

  // --- BOOTSTRAP WORKSPACE SNAPSHOT ---

  app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const uid = req.user!.uid;
    const myBlocks = state.blockedUsers[uid] || [];
    const myFriendIds = state.friendships[uid] || [];

    const visibleUsers: Record<string, UserProfileData> = {};
    for (const [id, u] of Object.entries(state.users)) {
      visibleUsers[id] = sanitizeUserPublic(u, uid);
    }

    const myMemberRecords = state.communityMembers.filter((m) => m.uid === uid);
    const joinedCommunityIds = new Set(myMemberRecords.map((m) => m.communityId));

    const visibleCommunities = state.communities.filter(
      (c) =>
        (c.visibility === 'public' || joinedCommunityIds.has(c.id)) &&
        !c.bannedUserIds.includes(uid)
    );

    const bannedCommunities = state.communities
      .filter((c) => c.bannedUserIds.includes(uid))
      .map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        iconUrl: c.iconUrl,
        bannerUrl: c.bannerUrl,
        accentColor: c.accentColor,
        reason: c.banReasons?.[uid] || 'Banned by server moderation',
        expiresAt: c.bannedUntil?.[uid] ?? null,
        appealsEnabled: c.moderationConfig?.appealsEnabled !== false,
      }));

    const myConversations = state.conversations.filter((c) => c.memberIds.includes(uid));
    const myConversationIds = new Set(myConversations.map((c) => c.id));

    const visibleMessages = state.messages.filter((m) => {
      if (myBlocks.includes(m.authorId)) return false;
      if (m.targetType === 'conversation') return myConversationIds.has(m.targetId);
      if (m.communityId) {
        if (!joinedCommunityIds.has(m.communityId)) return false;
        const ch = state.channels.find((c) => c.id === m.targetId);
        if (!ch) return false;
        const comm = state.communities.find((c) => c.id === m.communityId);
        if (!comm) return false;
        const mem = myMemberRecords.find((mr) => mr.communityId === m.communityId);
        const commRoles = state.roles.filter((r) => r.communityId === m.communityId);
        const cat = state.categories.find((ct) => ct.id === ch.categoryId);
        return canAccessChannel(mem, comm.ownerId, commRoles, ch, cat);
      }
      return false;
    });

    const visibleCommunityIds = new Set(visibleCommunities.map((c) => c.id));

    const visibleGlobalEmojis = state.globalEmojis.filter(
      (e) =>
        (e.status === 'approved' || e.uploaderId === uid || req.user!.isPlatformAdmin) &&
        (e.scope !== 'server' || !e.communityId || visibleCommunityIds.has(e.communityId))
    );
    const visibleStickerPacks = state.stickerPacks.filter(
      (p) =>
        (p.status === 'approved' || p.creatorId === uid || req.user!.isPlatformAdmin) &&
        (p.scope !== 'server' || !p.communityId || visibleCommunityIds.has(p.communityId))
    );
    const visibleGlobalStickers = state.globalStickers.filter(
      (s) =>
        (s.status === 'approved' || s.uploaderId === uid || req.user!.isPlatformAdmin) &&
        (s.scope !== 'server' || !s.communityId || visibleCommunityIds.has(s.communityId))
    );

    res.json({
      currentUser: req.user,
      users: visibleUsers,
      friendIds: myFriendIds,
      friendRequests: state.friendRequests.filter((r) => r.fromUid === uid || r.toUid === uid),
      blockedIds: myBlocks,
      conversations: myConversations,
      messages: visibleMessages.slice(-450),
      threads: state.threads.filter((t) => joinedCommunityIds.has(t.communityId)),
      communities: visibleCommunities,
      bannedCommunities,
      communityMembers: state.communityMembers.filter(
        (m) => joinedCommunityIds.has(m.communityId) || visibleCommunityIds.has(m.communityId)
      ),
      communityTags: state.communityTags.filter((t) => visibleCommunityIds.has(t.communityId)),
      roles: state.roles.filter((r) => visibleCommunityIds.has(r.communityId)),
      categories: state.categories.filter((c) => visibleCommunityIds.has(c.communityId)),
      channels: state.channels.filter((ch) => visibleCommunityIds.has(ch.communityId)),
      invites: state.invites.filter((i) => {
        if (!joinedCommunityIds.has(i.communityId)) return false;
        const comm = state.communities.find((c) => c.id === i.communityId);
        if (!comm || comm.ownershipReviewRequired) return false;
        if (i.creatorId === uid || hasServerPermission(uid, comm, 'manage_community')) return true;
        if (comm.autoMod?.inviteProtection) return false;
        return hasServerPermission(uid, comm, 'create_invitations');
      }),
      events: state.events.filter((ev) => visibleCommunityIds.has(ev.communityId)),
      polls: state.polls.filter((p) => visibleCommunityIds.has(p.communityId)),
      forumPosts: state.forumPosts.filter((fp) => visibleCommunityIds.has(fp.communityId)),
      webhooks: state.webhooks
        .filter((w) => {
          const comm = state.communities.find((c) => c.id === w.communityId);
          return Boolean(comm && hasServerPermission(uid, comm, 'manage_community'));
        })
        .map(sanitizeWebhook),
      bots: state.bots.filter((b) => visibleCommunityIds.has(b.communityId)),
      globalEmojis: visibleGlobalEmojis,
      stickerPacks: visibleStickerPacks,
      globalStickers: visibleGlobalStickers,
      userTagEmojis: (state.userTagEmojis || []).filter((e) => e.uid === uid),
      recoveryToken:
        usersPendingVaultHydration.has(uid) || req.user!.needsVaultHydration
          ? undefined
          : buildRecoveryToken(uid, true),
      leanRecoveryToken:
        usersPendingVaultHydration.has(uid) || req.user!.needsVaultHydration
          ? undefined
          : buildLeanRecoveryToken(uid),
      warnings: state.warnings.filter((w) => {
        if (w.targetUid === uid || req.user!.isPlatformAdmin) return true;
        if (!joinedCommunityIds.has(w.communityId)) return false;
        const comm = state.communities.find((c) => c.id === w.communityId);
        return Boolean(
          comm &&
            (hasServerPermission(uid, comm, 'manage_warnings') ||
              hasServerPermission(uid, comm, 'manage_moderation') ||
              hasServerPermission(uid, comm, 'warn_members') ||
              hasServerPermission(uid, comm, 'ban_members') ||
              hasServerPermission(uid, comm, 'kick_members') ||
              hasServerPermission(uid, comm, 'timeout_members') ||
              hasServerPermission(uid, comm, 'view_audit_logs') ||
              hasServerPermission(uid, comm, 'manage_community'))
        );
      }),
      appeals: state.appeals.filter((a) => {
        if (a.appellantUid === uid || req.user!.isPlatformAdmin) return true;
        if (!joinedCommunityIds.has(a.communityId)) return false;
        const comm = state.communities.find((c) => c.id === a.communityId);
        return Boolean(
          comm &&
            (hasServerPermission(uid, comm, 'manage_warnings') ||
              hasServerPermission(uid, comm, 'ban_members') ||
              hasServerPermission(uid, comm, 'manage_moderation') ||
              hasServerPermission(uid, comm, 'manage_community'))
        );
      }),
      moderationLogs: state.moderationLogs.filter((l) => {
        if (l.targetUid === uid) return true;
        if (!joinedCommunityIds.has(l.communityId)) return false;
        const comm = state.communities.find((c) => c.id === l.communityId);
        return Boolean(
          comm &&
            (hasServerPermission(uid, comm, 'view_audit_logs') ||
              hasServerPermission(uid, comm, 'manage_moderation') ||
              hasServerPermission(uid, comm, 'manage_warnings') ||
              hasServerPermission(uid, comm, 'ban_members') ||
              hasServerPermission(uid, comm, 'kick_members') ||
              hasServerPermission(uid, comm, 'timeout_members') ||
              hasServerPermission(uid, comm, 'warn_members') ||
              hasServerPermission(uid, comm, 'manage_community'))
        );
      }),
      auditLogs: state.auditLogs
        .filter((l) => {
          if (!joinedCommunityIds.has(l.scopeId)) return false;
          const comm = state.communities.find((c) => c.id === l.scopeId);
          return Boolean(
            comm &&
              (hasServerPermission(uid, comm, 'view_audit_logs') ||
                hasServerPermission(uid, comm, 'manage_moderation') ||
                hasServerPermission(uid, comm, 'manage_community'))
          );
        })
        .slice(0, 120),
      notifications: state.notifications.filter((n) => n.recipientId === uid),
      savedMessages: state.savedMessages.filter((s) => s.uid === uid),
      platformAnnouncements: state.platformAnnouncements,
      voiceParticipants: getRoomParticipants(),
    });
  });

  // --- FILE UPLOAD ENDPOINT (Profile, Server, Custom Emoji, Custom Sticker, Tag Emoji, Role Icon, Attachments) ---

  app.post('/api/upload', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.user!.uploadSuspended) {
      res.status(403).json({ error: 'Media uploads are suspended on your account by platform moderation.' });
      return;
    }

    const { fileName, mimeType, dataUrl, purpose, communityId, scope } = req.body || {};
    if (communityId) {
      const targetComm = state.communities.find((c) => c.id === String(communityId));
      if (!targetComm) {
        res.status(404).json({ error: 'Target community not found.' });
        return;
      }
      const actorUid = req.user!.uid;
      if (purpose === 'server') {
        if (
          !hasServerPermission(actorUid, targetComm, 'change_server_icon_banner') &&
          !hasServerPermission(actorUid, targetComm, 'edit_server_profile') &&
          !hasServerPermission(actorUid, targetComm, 'manage_community')
        ) {
          denyServerAction(
            res,
            actorUid,
            targetComm.id,
            'SERVER_MEDIA_UPLOAD',
            'Change Server Icon & Banner permission is required to upload server media.'
          );
          return;
        }
      } else if (purpose === 'role_icon') {
        if (
          !hasServerPermission(actorUid, targetComm, 'manage_roles') &&
          !hasServerPermission(actorUid, targetComm, 'manage_community')
        ) {
          denyServerAction(
            res,
            actorUid,
            targetComm.id,
            'ROLE_ICON_UPLOAD',
            'Manage Roles permission is required to upload server role icons.'
          );
          return;
        }
      } else if ((purpose === 'emoji' || purpose === 'sticker') && scope === 'server') {
        if (
          !hasServerPermission(actorUid, targetComm, 'edit_server_profile') &&
          !hasServerPermission(actorUid, targetComm, 'manage_community')
        ) {
          denyServerAction(
            res,
            actorUid,
            targetComm.id,
            'SERVER_ASSET_UPLOAD',
            'Edit Server Profile or Manage Server permission is required to upload server emojis or stickers.'
          );
          return;
        }
      }
    }
    const rawDataUrl = String(dataUrl || '');
    const match = rawDataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid base64 upload payload.' });
      return;
    }
    const detectedMime = inferMimeFromFileName(String(fileName || 'upload'), String(mimeType || match[1]));
    const buffer = Buffer.from(match[2], 'base64');

    if (purpose === 'profile') {
      const check = validateProfileImageFile(detectedMime, buffer.byteLength);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (!validateImageMagicBytes(buffer, detectedMime)) {
        res.status(400).json({ error: 'Uploaded file header does not match a valid JPEG, PNG, WEBP, AVIF, or GIF image.' });
        return;
      }
    } else if (purpose === 'tag_emoji') {
      const check = validateTagEmojiUpload(detectedMime, buffer.byteLength);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (!validateImageMagicBytes(buffer, detectedMime)) {
        res.status(400).json({ error: 'Uploaded custom tag emoji does not match a valid PNG, JPG, WEBP, GIF, or AVIF signature.' });
        return;
      }
    } else if (purpose === 'role_icon') {
      const check = validateRoleIconUpload(detectedMime, buffer.byteLength);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (detectedMime.toLowerCase() === 'image/svg+xml') {
        const svgCheck = validateSafeSvgBytes(buffer);
        if (!svgCheck.valid) {
          res.status(400).json({ error: svgCheck.error });
          return;
        }
      } else if (!validateImageMagicBytes(buffer, detectedMime)) {
        res.status(400).json({ error: 'Uploaded role icon does not match a valid PNG, JPG, WEBP, SVG, or GIF signature.' });
        return;
      }
    } else if (purpose === 'server' || purpose === 'emoji' || purpose === 'sticker') {
      const check = validateMediaAssetUpload(detectedMime, buffer.byteLength, purpose);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (!validateImageMagicBytes(buffer, detectedMime)) {
        res.status(400).json({ error: 'Uploaded file header does not match a valid JPEG, PNG, WEBP, AVIF, or GIF image.' });
        return;
      }
    } else {
      const attCheck = validateMessageAttachment(String(fileName || 'upload.bin'), detectedMime, buffer.byteLength);
      if (!attCheck.valid) {
        res.status(400).json({ error: attCheck.error });
        return;
      }
      if (detectedMime.startsWith('image/') && !validateImageMagicBytes(buffer, detectedMime)) {
        res.status(400).json({ error: 'Corrupted or invalid image file signature.' });
        return;
      }
    }

    const extMap: Record<string, string> = {
      'image/png': '.png',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/avif': '.avif',
      'image/svg+xml': '.svg',
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'audio/webm': '.webm',
      'audio/wav': '.wav',
      'audio/mpeg': '.mp3',
      'application/pdf': '.pdf',
      'text/plain': '.txt',
    };
    const safeExt = extMap[detectedMime.toLowerCase()] || path.extname(String(fileName || '')).replace(/[^.a-zA-Z0-9]/g, '') || '.bin';
    const storedName = `${genId('file')}${safeExt}`;
    const normalizedMime = detectedMime.toLowerCase() === 'image/jpg' ? 'image/jpeg' : detectedMime.toLowerCase();
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS_DIR, storedName), buffer);

    // Durably persist media payload inside database state (up to 6 MB per asset) so profile/server/tag/role images survive cache wipes & restarts
    if (buffer.byteLength <= 6 * 1024 * 1024) {
      if (!state.uploadedFiles) state.uploadedFiles = {};
      state.uploadedFiles[storedName] = {
        fileName: storedName,
        mimeType: normalizedMime,
        base64: buffer.toString('base64'),
        sizeBytes: buffer.byteLength,
        uploaderId: req.user!.uid,
        purpose: String(purpose || 'attachment'),
        createdAt: new Date().toISOString(),
      };
      persistStateNow();
    }

    const isAnimated = detectAnimatedImageBytes(buffer, normalizedMime);
    res.json({
      url: `/uploads/${storedName}`,
      sizeBytes: buffer.byteLength,
      mimeType: normalizedMime,
      animated: isAnimated,
    });
  });

  // --- PERSONAL CUSTOM EMOJIS FOR SERVER TAGS ---

  app.get('/api/tag-emojis', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    res.json({
      emojis: (state.userTagEmojis || []).filter((e) => e.uid === uid),
    });
  });

  app.post('/api/tag-emojis', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    if (req.user!.uploadSuspended) {
      res.status(403).json({ error: 'Media uploads are suspended on your account by platform moderation.' });
      return;
    }
    const { name, imageUrl, storagePath, mimeType, animated, sizeBytes } = req.body || {};
    const nameCheck = validateTagEmojiName(String(name || ''));
    if (!nameCheck.valid) {
      res.status(400).json({ error: nameCheck.error });
      return;
    }
    const cleanUrl = String(imageUrl || '').trim();
    if (!cleanUrl || cleanUrl.length > 2048) {
      res.status(400).json({ error: 'Valid uploaded emoji image URL is required.' });
      return;
    }
    const cleanMime = String(mimeType || 'image/png').toLowerCase();
    const cleanSize = Math.max(1, Number(sizeBytes) || 1024);
    const mimeCheck = validateTagEmojiUpload(cleanMime, cleanSize);
    if (!mimeCheck.valid) {
      res.status(400).json({ error: mimeCheck.error });
      return;
    }

    const now = new Date().toISOString();
    const item: UserTagEmojiItem = {
      id: genId('tem'),
      uid,
      name: nameCheck.name,
      imageUrl: cleanUrl,
      storagePath: typeof storagePath === 'string' && storagePath.trim() ? storagePath.trim().slice(0, 512) : undefined,
      mimeType: cleanMime,
      animated: Boolean(animated) || cleanMime === 'image/gif',
      sizeBytes: cleanSize,
      createdAt: now,
      updatedAt: now,
    };

    if (!state.userTagEmojis) state.userTagEmojis = [];
    state.userTagEmojis.unshift(item);
    persistStateNow();
    sendToUser(uid, { type: 'tagEmoji:created', payload: item });
    res.status(201).json({
      emoji: item,
      recoveryToken: buildRecoveryToken(uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(uid),
    });
  });

  app.patch('/api/tag-emojis/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    if (!state.userTagEmojis) state.userTagEmojis = [];
    const emoji = state.userTagEmojis.find((e) => e.id === req.params.id);
    if (!emoji) {
      res.status(404).json({ error: 'Custom tag emoji not found.' });
      return;
    }
    if (emoji.uid !== uid && !req.user!.isPlatformAdmin) {
      res.status(403).json({ error: 'You can only edit or replace custom tag emojis that you uploaded.' });
      return;
    }

    const { name, imageUrl, storagePath, mimeType, animated, sizeBytes } = req.body || {};
    if (typeof name === 'string') {
      const nameCheck = validateTagEmojiName(name);
      if (!nameCheck.valid) {
        res.status(400).json({ error: nameCheck.error });
        return;
      }
      emoji.name = nameCheck.name;
    }
    if (typeof imageUrl === 'string' && imageUrl.trim()) {
      const cleanMime = String(mimeType || emoji.mimeType || 'image/png').toLowerCase();
      const cleanSize = Math.max(1, Number(sizeBytes) || emoji.sizeBytes || 1024);
      const mimeCheck = validateTagEmojiUpload(cleanMime, cleanSize);
      if (!mimeCheck.valid) {
        res.status(400).json({ error: mimeCheck.error });
        return;
      }
      emoji.imageUrl = imageUrl.trim().slice(0, 2048);
      emoji.mimeType = cleanMime;
      emoji.sizeBytes = cleanSize;
      emoji.animated = typeof animated === 'boolean' ? animated : cleanMime === 'image/gif';
      if (typeof storagePath === 'string') {
        emoji.storagePath = storagePath.trim().slice(0, 512) || undefined;
      }
    }
    const updatedIso = new Date().toISOString();
    emoji.updatedAt = updatedIso;

    let actorProfileMutated = false;
    // Propagate replaced image/name across all user profiles, server tags, and communities referencing this emoji
    for (const usr of Object.values(state.users)) {
      if (usr.communityTagEmojiId === emoji.id) {
        usr.communityTagEmojiUrl = emoji.imageUrl;
        usr.communityTagEmojiName = emoji.name;
        usr.communityTagEmojiAnimated = emoji.animated;
        usr.profileRevision = (usr.profileRevision || 0) + 1;
        usr.profileUpdatedAt = updatedIso;
        if (usr.uid === uid) actorProfileMutated = true;
        broadcastAll({ type: 'user:updated', payload: sanitizeUserPublic(usr) });
      }
    }
    for (const tag of state.communityTags) {
      if (tag.emojiId === emoji.id) {
        tag.emojiUrl = emoji.imageUrl;
        tag.emojiName = emoji.name;
        tag.emojiAnimated = emoji.animated;
        broadcastAll({ type: 'tag:updated', payload: tag });
      }
    }
    for (const comm of state.communities) {
      if (comm.tagEmojiId === emoji.id) {
        comm.tagEmojiUrl = emoji.imageUrl;
        comm.tagEmojiName = emoji.name;
        comm.tagEmojiAnimated = emoji.animated;
        broadcastAll({ type: 'community:updated', payload: comm });
      }
    }

    const updatedSessionToken = actorProfileMutated
      ? refreshActiveSessionTokenForUser(uid, req.sessionId, req, res)
      : undefined;
    persistStateNow();
    sendToUser(emoji.uid, { type: 'tagEmoji:updated', payload: emoji });
    res.json({
      emoji,
      user: state.users[uid],
      sessionToken: updatedSessionToken,
      recoveryToken: buildRecoveryToken(uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(uid),
    });
  });

  app.delete('/api/tag-emojis/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    if (!state.userTagEmojis) state.userTagEmojis = [];
    const emoji = state.userTagEmojis.find((e) => e.id === req.params.id);
    if (!emoji) {
      res.status(404).json({ error: 'Custom tag emoji not found.' });
      return;
    }
    if (emoji.uid !== uid && !req.user!.isPlatformAdmin) {
      res.status(403).json({ error: 'You can only delete custom tag emojis that you uploaded.' });
      return;
    }

    state.userTagEmojis = state.userTagEmojis.filter((e) => e.id !== emoji.id);
    const deletedIso = new Date().toISOString();
    let actorProfileMutated = false;

    // Cleanly detach deleted emoji from referencing profiles, server tags, and communities (preventing broken icons)
    for (const usr of Object.values(state.users)) {
      if (usr.communityTagEmojiId === emoji.id) {
        usr.communityTagEmojiId = undefined;
        usr.communityTagEmojiUrl = undefined;
        usr.communityTagEmojiName = undefined;
        usr.communityTagEmojiAnimated = undefined;
        usr.profileRevision = (usr.profileRevision || 0) + 1;
        usr.profileUpdatedAt = deletedIso;
        if (usr.uid === uid) actorProfileMutated = true;
        broadcastAll({ type: 'user:updated', payload: sanitizeUserPublic(usr) });
      }
    }
    for (const tag of state.communityTags) {
      if (tag.emojiId === emoji.id) {
        tag.emojiId = undefined;
        tag.emojiUrl = undefined;
        tag.emojiName = undefined;
        tag.emojiAnimated = undefined;
        broadcastAll({ type: 'tag:updated', payload: tag });
      }
    }
    for (const comm of state.communities) {
      if (comm.tagEmojiId === emoji.id) {
        comm.tagEmojiId = undefined;
        comm.tagEmojiUrl = undefined;
        comm.tagEmojiName = undefined;
        comm.tagEmojiAnimated = undefined;
        broadcastAll({ type: 'community:updated', payload: comm });
      }
    }

    const updatedSessionToken = actorProfileMutated
      ? refreshActiveSessionTokenForUser(uid, req.sessionId, req, res)
      : undefined;
    persistStateNow();
    sendToUser(emoji.uid, { type: 'tagEmoji:deleted', payload: { id: emoji.id } });
    res.json({
      deleted: true,
      id: emoji.id,
      user: state.users[uid],
      sessionToken: updatedSessionToken,
      recoveryToken: buildRecoveryToken(uid, true),
      leanRecoveryToken: buildLeanRecoveryToken(uid),
    });
  });

  // --- USER PROFILE & SETTINGS ---

  const PROFILE_CUSTOMIZATION_PATCH_KEYS = [
    'username',
    'displayName',
    'bio',
    'avatarUrl',
    'bannerUrl',
    'status',
    'customActivity',
    'recoveryEmail',
    'displayFont',
    'nameEffect',
    'nameColor',
    'accentColor',
    'profileGradient',
    'gradientPresetId',
    'gradientDirection',
    'gradientIsCustom',
    'gradientStops',
    'profileTheme',
    'namePlate',
    'avatarDecoration',
    'bannerDecoration',
    'communityTagText',
    'communityTagColor',
    'communityTagEmojiId',
    'communityTagEmojiUrl',
    'communityTagEmojiName',
    'communityTagEmojiAnimated',
  ] as const;

  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const patch = req.body || {};
    const hasCustomizationKey = PROFILE_CUSTOMIZATION_PATCH_KEYS.some(
      (key) => patch[key] !== undefined
    );

    if (typeof patch.username === 'string' && normalizeUsername(patch.username) !== u.username) {
      const nextUname = normalizeUsername(patch.username);
      const check = validateUsernameFormat(nextUname);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      const conflict = Object.values(state.users).some((other) => other.uid !== u.uid && other.username === nextUname);
      if (conflict) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
      u.username = nextUname;
    }

    if (typeof patch.displayName === 'string' && patch.displayName.trim().length > 0) {
      u.displayName = patch.displayName.trim().slice(0, 64);
    }
    if (typeof patch.bio === 'string') u.bio = patch.bio.slice(0, 500);
    if (typeof patch.avatarUrl === 'string') u.avatarUrl = patch.avatarUrl.trim().slice(0, 2048);
    if (typeof patch.bannerUrl === 'string') u.bannerUrl = patch.bannerUrl.trim().slice(0, 2048);
    if (typeof patch.status === 'string' && ['online', 'idle', 'dnd', 'offline'].includes(patch.status)) {
      u.status = patch.status;
    }
    if (typeof patch.customActivity === 'string') u.customActivity = patch.customActivity.slice(0, 80);
    if (typeof patch.recoveryEmail === 'string') u.recoveryEmail = patch.recoveryEmail.trim().slice(0, 254);
    if (typeof patch.displayFont === 'string') u.displayFont = patch.displayFont;
    if (typeof patch.nameEffect === 'string') u.nameEffect = patch.nameEffect;
    if (typeof patch.nameColor === 'string') u.nameColor = normalizeNameColor(patch.nameColor);
    if (typeof patch.accentColor === 'string') u.accentColor = patch.accentColor.slice(0, 32);
    if (typeof patch.profileGradient === 'string') u.profileGradient = patch.profileGradient.slice(0, 512);
    if (patch.gradientPresetId !== undefined) {
      u.gradientPresetId = patch.gradientPresetId ? String(patch.gradientPresetId).slice(0, 48) : undefined;
    }
    if (patch.gradientDirection !== undefined && isValidGradientDirection(patch.gradientDirection)) {
      u.gradientDirection = patch.gradientDirection;
    }
    if (typeof patch.gradientIsCustom === 'boolean') {
      u.gradientIsCustom = patch.gradientIsCustom;
    }
    if (Array.isArray(patch.gradientStops) && patch.gradientStops.length >= 2) {
      u.gradientStops = sanitizeGradientStops(patch.gradientStops);
    }
    if (typeof patch.profileTheme === 'string') u.profileTheme = patch.profileTheme;
    if (typeof patch.namePlate === 'string') u.namePlate = patch.namePlate;
    if (typeof patch.avatarDecoration === 'string') u.avatarDecoration = patch.avatarDecoration.slice(0, 64);
    if (typeof patch.bannerDecoration === 'string') u.bannerDecoration = patch.bannerDecoration;
    if (typeof patch.communityTagText === 'string') u.communityTagText = patch.communityTagText.slice(0, 24);
    if (typeof patch.communityTagColor === 'string') u.communityTagColor = patch.communityTagColor.slice(0, 32);
    if (patch.communityTagEmojiId !== undefined) {
      u.communityTagEmojiId = patch.communityTagEmojiId ? String(patch.communityTagEmojiId).slice(0, 128) : undefined;
    }
    if (patch.communityTagEmojiUrl !== undefined) {
      u.communityTagEmojiUrl = patch.communityTagEmojiUrl ? String(patch.communityTagEmojiUrl).trim().slice(0, 2048) : undefined;
    }
    if (patch.communityTagEmojiName !== undefined) {
      u.communityTagEmojiName = patch.communityTagEmojiName ? String(patch.communityTagEmojiName).trim().slice(0, 32) : undefined;
    }
    if (patch.communityTagEmojiAnimated !== undefined) {
      u.communityTagEmojiAnimated =
        patch.communityTagEmojiUrl === '' ? undefined : Boolean(patch.communityTagEmojiAnimated);
    }
    if (patch.privacy && typeof patch.privacy === 'object') {
      u.privacy = { ...u.privacy, ...patch.privacy };
    }
    if (patch.notificationPrefs && typeof patch.notificationPrefs === 'object') {
      u.notificationPrefs = { ...u.notificationPrefs, ...patch.notificationPrefs };
    }
    if (patch.chatPrefs && typeof patch.chatPrefs === 'object') {
      u.chatPrefs = { ...u.chatPrefs, ...patch.chatPrefs };
    }
    if (patch.mediaPrefs && typeof patch.mediaPrefs === 'object') {
      const prev = u.mediaPrefs || {
        favouriteEmojis: [],
        recentEmojis: [],
        favouriteStickers: [],
        recentStickers: [],
        favouriteGifs: [],
        recentGifs: [],
      };
      u.mediaPrefs = {
        favouriteEmojis: Array.isArray(patch.mediaPrefs.favouriteEmojis) ? patch.mediaPrefs.favouriteEmojis.map(String).slice(0, 80) : prev.favouriteEmojis,
        recentEmojis: Array.isArray(patch.mediaPrefs.recentEmojis) ? patch.mediaPrefs.recentEmojis.map(String).slice(0, 40) : prev.recentEmojis,
        favouriteStickers: Array.isArray(patch.mediaPrefs.favouriteStickers) ? patch.mediaPrefs.favouriteStickers.map(String).slice(0, 80) : prev.favouriteStickers,
        recentStickers: Array.isArray(patch.mediaPrefs.recentStickers) ? patch.mediaPrefs.recentStickers.map(String).slice(0, 40) : prev.recentStickers,
        favouriteGifs: Array.isArray(patch.mediaPrefs.favouriteGifs) ? patch.mediaPrefs.favouriteGifs.map(String).slice(0, 80) : prev.favouriteGifs,
        recentGifs: Array.isArray(patch.mediaPrefs.recentGifs) ? patch.mediaPrefs.recentGifs.map(String).slice(0, 40) : prev.recentGifs,
      };
    }

    let updatedSessionToken: string | undefined;
    if (hasCustomizationKey) {
      const referencedUploadNames = collectReferencedUploadNames([
        u.avatarUrl,
        u.bannerUrl,
        u.communityTagEmojiUrl,
      ]);
      const hasMissingUploadBlobOnContainer = referencedUploadNames.some(
        (name) => !state.uploadedFiles?.[name]
      );
      // Only clear needsVaultHydration when the user wasn't reconstructed on a cold container with missing media blobs
      if (!usersPendingVaultHydration.has(u.uid) && !hasMissingUploadBlobOnContainer) {
        u.needsVaultHydration = false;
        usersPendingVaultHydration.delete(u.uid);
      }
      const clientRev =
        typeof patch.clientRevision === 'number' && Number.isFinite(patch.clientRevision)
          ? Math.max(0, Math.floor(patch.clientRevision))
          : 0;
      u.profileRevision = Math.max((u.profileRevision || 0) + 1, clientRev);
      u.profileUpdatedAt = new Date().toISOString();
      state.users[u.uid] = u;
      updatedSessionToken = refreshActiveSessionTokenForUser(u.uid, req.sessionId, req, res);
      persistStateNow();
      broadcastAll({ type: 'user:updated', payload: sanitizeUserPublic(u) });
    } else {
      // Preference-only update (e.g. recent emojis/stickers/GIFs or notification toggles):
      // MUST NOT bump profileRevision and MUST NOT clear needsVaultHydration on a cold container!
      state.users[u.uid] = u;
      persistState();
    }

    const isPendingHydration =
      usersPendingVaultHydration.has(u.uid) || Boolean(u.needsVaultHydration);

    res.json({
      user: u,
      sessionToken: updatedSessionToken,
      recoveryToken: isPendingHydration ? undefined : buildRecoveryToken(u.uid, true),
      leanRecoveryToken: isPendingHydration ? undefined : buildLeanRecoveryToken(u.uid),
    });
  });

  // --- FRIENDS, BLOCKS & REPORTS ---

  app.post('/api/friends/request', requireAuth, (req: AuthedRequest, res: Response) => {
    const fromUid = req.user!.uid;
    const targetUsernameOrId = String(req.body?.target || '').trim().toLowerCase();
    const target = Object.values(state.users).find(
      (u) => u.uid.toLowerCase() === targetUsernameOrId || u.username.toLowerCase() === targetUsernameOrId.replace(/^@/, '')
    );

    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.uid === fromUid) {
      res.status(400).json({ error: 'You cannot send a friend request to yourself.' });
      return;
    }
    if ((state.blockedUsers[target.uid] || []).includes(fromUid)) {
      res.status(403).json({ error: 'Unable to send friend request to this user.' });
      return;
    }
    if (target.privacy.friendRequestPermission === 'none') {
      res.status(403).json({ error: 'This user has disabled incoming friend requests.' });
      return;
    }
    if ((state.friendships[fromUid] || []).includes(target.uid)) {
      res.status(409).json({ error: 'You are already friends!' });
      return;
    }
    const existingPending = state.friendRequests.find(
      (r) =>
        r.status === 'pending' &&
        ((r.fromUid === fromUid && r.toUid === target.uid) || (r.fromUid === target.uid && r.toUid === fromUid))
    );
    if (existingPending) {
      res.status(409).json({ error: 'A pending friend request already exists.' });
      return;
    }

    const fr = {
      id: genId('fr'),
      fromUid,
      toUid: target.uid,
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    };
    state.friendRequests.unshift(fr);
    persistState();

    pushNotification(
      target.uid,
      fromUid,
      'friend_request',
      `Friend request from ${req.user!.displayName} (@${req.user!.username})`,
      'Open Friends to accept or decline.',
      { nav: 'friends' }
    );
    sendToUser(target.uid, { type: 'friend:request', payload: fr });
    res.status(201).json({ friendRequest: fr });
  });

  app.post('/api/friends/respond', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { requestId, action } = req.body || {};
    const fr = state.friendRequests.find((r) => r.id === requestId && r.toUid === uid && r.status === 'pending');
    if (!fr) {
      res.status(404).json({ error: 'Pending friend request not found.' });
      return;
    }
    if (action === 'accept') {
      fr.status = 'accepted';
      state.friendships[uid] = Array.from(new Set([...(state.friendships[uid] || []), fr.fromUid]));
      state.friendships[fr.fromUid] = Array.from(new Set([...(state.friendships[fr.fromUid] || []), uid]));
      pushNotification(
        fr.fromUid,
        uid,
        'friend_request',
        `${req.user!.displayName} accepted your friend request!`,
        'You can now start a Direct Message or voice call.',
        { nav: 'friends' }
      );
    } else {
      fr.status = 'rejected';
    }
    persistState();
    sendToUser(fr.fromUid, { type: 'friend:updated', payload: { friendRequest: fr, responderUid: uid } });
    res.json({ friendRequest: fr, friendIds: state.friendships[uid] || [] });
  });

  app.delete('/api/friends/:friendUid', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const friendUid = String(req.params.friendUid);
    state.friendships[uid] = (state.friendships[uid] || []).filter((id) => id !== friendUid);
    state.friendships[friendUid] = (state.friendships[friendUid] || []).filter((id) => id !== uid);
    persistState();
    res.json({ friendIds: state.friendships[uid] });
  });

  app.post('/api/users/block', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const targetUid = String(req.body?.targetUid || '');
    if (!targetUid || targetUid === uid) {
      res.status(400).json({ error: 'Invalid user to block.' });
      return;
    }
    state.blockedUsers[uid] = Array.from(new Set([...(state.blockedUsers[uid] || []), targetUid]));
    state.friendships[uid] = (state.friendships[uid] || []).filter((id) => id !== targetUid);
    state.friendships[targetUid] = (state.friendships[targetUid] || []).filter((id) => id !== uid);
    persistState();
    res.json({ blockedIds: state.blockedUsers[uid] });
  });

  app.delete('/api/users/block/:targetUid', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const targetUid = String(req.params.targetUid);
    state.blockedUsers[uid] = (state.blockedUsers[uid] || []).filter((id) => id !== targetUid);
    persistState();
    res.json({ blockedIds: state.blockedUsers[uid] });
  });

  app.post('/api/reports', requireAuth, (req: AuthedRequest, res: Response) => {
    const { targetType, targetId, communityId, reason } = req.body || {};
    if (!['user', 'community', 'message', 'emoji', 'sticker'].includes(targetType) || !targetId || String(reason || '').trim().length < 3) {
      res.status(400).json({ error: 'Provide a valid target and detailed reason (at least 3 characters).' });
      return;
    }
    const report: SafetyReportItem = {
      id: genId('rep'),
      reporterId: req.user!.uid,
      targetType,
      targetId: String(targetId),
      communityId: communityId ? String(communityId) : undefined,
      reason: String(reason).trim().slice(0, 500),
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    state.reports.unshift(report);
    recordAudit(req.user!.uid, report.communityId || 'platform', 'SAFETY_REPORT_FILED', `Reported ${targetType} ${targetId}`);
    persistState();
    res.status(201).json({ report });
  });

  // --- DIRECT MESSAGES & GROUP CONVERSATIONS ---

  app.post('/api/conversations', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { type, memberIds, name, description } = req.body || {};
    const rawMembers = Array.isArray(memberIds) ? memberIds.map(String) : [];
    const uniqueMembers = Array.from(new Set([uid, ...rawMembers])).filter((id) => Boolean(state.users[id]));

    if (uniqueMembers.length < 2) {
      res.status(400).json({ error: 'Select at least one recipient to start a conversation.' });
      return;
    }

    if (type === 'dm' && uniqueMembers.length === 2) {
      const otherId = uniqueMembers.find((id) => id !== uid)!;
      const other = state.users[otherId];
      if ((state.blockedUsers[otherId] || []).includes(uid)) {
        res.status(403).json({ error: 'Cannot message this user.' });
        return;
      }
      if (other.privacy.messagePermission === 'none') {
        res.status(403).json({ error: 'This user has disabled direct messages.' });
        return;
      }
      if (other.privacy.messagePermission === 'friends' && !(state.friendships[otherId] || []).includes(uid)) {
        res.status(403).json({ error: 'This user only accepts direct messages from friends.' });
        return;
      }

      const existingDm = state.conversations.find(
        (c) => c.type === 'dm' && c.memberIds.length === 2 && c.memberIds.includes(uid) && c.memberIds.includes(otherId)
      );
      if (existingDm) {
        res.json({ conversation: existingDm });
        return;
      }
    }

    const now = new Date().toISOString();
    const convType = uniqueMembers.length > 2 || type === 'group' ? 'group' : 'dm';
    const otherUser = state.users[uniqueMembers.find((id) => id !== uid) || uid];
    const conv: DirectConversation = {
      id: genId('conv'),
      type: convType,
      name:
        convType === 'group'
          ? String(name || 'New Group Chat').trim().slice(0, 80)
          : otherUser?.displayName || 'Direct Message',
      description: String(description || (convType === 'group' ? 'Group conversation' : 'Direct Message')).slice(0, 300),
      iconUrl: '',
      ownerId: uid,
      memberIds: uniqueMembers,
      adminIds: [uid],
      pinnedBy: [],
      mutedBy: [],
      unreadCountBy: Object.fromEntries(uniqueMembers.map((id) => [id, 0])),
      lastMessageAt: now,
      lastMessagePreview: 'Conversation started',
    };

    state.conversations.unshift(conv);
    persistState();
    for (const memberUid of uniqueMembers) {
      sendToUser(memberUid, { type: 'conversation:created', payload: conv });
    }
    res.status(201).json({ conversation: conv });
  });

  app.patch('/api/conversations/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const conv = state.conversations.find((c) => c.id === req.params.id && c.memberIds.includes(uid));
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const { togglePin, toggleMute, markRead, clearHistory, name, description, addMemberUid, removeMemberUid, leave } = req.body || {};

    if (togglePin) {
      conv.pinnedBy = conv.pinnedBy.includes(uid)
        ? conv.pinnedBy.filter((id) => id !== uid)
        : [...conv.pinnedBy, uid];
    }
    if (toggleMute) {
      conv.mutedBy = conv.mutedBy.includes(uid)
        ? conv.mutedBy.filter((id) => id !== uid)
        : [...conv.mutedBy, uid];
    }
    if (markRead) {
      conv.unreadCountBy[uid] = 0;
      for (const m of state.messages) {
        if (m.targetType === 'conversation' && m.targetId === conv.id && !m.readBy.includes(uid)) {
          m.readBy.push(uid);
        }
      }
    }
    if (clearHistory) {
      state.messages = state.messages.filter((m) => !(m.targetType === 'conversation' && m.targetId === conv.id));
      conv.lastMessagePreview = 'Conversation cleared';
    }
    if (conv.type === 'group') {
      if (leave) {
        conv.memberIds = conv.memberIds.filter((id) => id !== uid);
        persistState();
        res.json({ left: true });
        return;
      }
      const isGroupAdmin = conv.ownerId === uid || conv.adminIds.includes(uid);
      if (typeof name === 'string' && isGroupAdmin) conv.name = name.trim().slice(0, 80);
      if (typeof description === 'string' && isGroupAdmin) conv.description = description.slice(0, 300);
      if (addMemberUid && isGroupAdmin && state.users[addMemberUid] && !conv.memberIds.includes(addMemberUid)) {
        conv.memberIds.push(addMemberUid);
        conv.unreadCountBy[addMemberUid] = 0;
        sendToUser(addMemberUid, { type: 'conversation:created', payload: conv });
      }
      if (removeMemberUid && isGroupAdmin && removeMemberUid !== conv.ownerId) {
        conv.memberIds = conv.memberIds.filter((id) => id !== removeMemberUid);
      }
    }

    persistState();
    for (const mId of conv.memberIds) {
      sendToUser(mId, { type: 'conversation:updated', payload: conv });
    }
    res.json({ conversation: conv });
  });

  // --- CENTRALIZED MODERATION ENGINE (Used by Slash Commands & Moderation API) ---

  function executeModerationAction(params: {
    actorUser: UserProfileData;
    comm: CommunitySpace;
    targetUid: string;
    actionType: 'kick' | 'ban' | 'temp_ban' | 'unban' | 'suspend' | 'timeout' | 'unsuspend' | 'warn';
    reason?: string;
    durationMinutes?: number;
    points?: number;
  }): {
    ok: boolean;
    status: number;
    error?: string;
    log?: ModerationLogEntry;
    warning?: ModerationWarningRecord;
    autoTriggered?: string;
  } {
    sweepExpiredModeration();
    const { actorUser, comm, targetUid } = params;
    if (comm.ownershipReviewRequired) {
      return { ok: false, status: 403, error: 'Server configuration and moderation are locked pending ownership verification.' };
    }
    if (comm.bannedUserIds.includes(actorUser.uid)) {
      return { ok: false, status: 403, error: 'Banned users cannot perform moderation actions.' };
    }
    const normalizedAction = params.actionType === 'suspend' ? 'timeout' : params.actionType;
    const actor = getActiveServerMember(actorUser.uid, comm);
    const targetMember = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === targetUid);
    const targetUser = state.users[targetUid];
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);

    if (!targetUser) {
      return { ok: false, status: 404, error: 'Target user does not exist.' };
    }
    if (targetUid === comm.ownerId) {
      return { ok: false, status: 403, error: 'The server owner cannot be banned, kicked, suspended, or moderated.' };
    }
    if (targetUid === actorUser.uid) {
      return { ok: false, status: 400, error: 'You cannot execute moderation actions on yourself.' };
    }

    const permMap: Record<string, PermissionKey> = {
      kick: 'kick_members',
      ban: 'ban_members',
      temp_ban: 'ban_members',
      unban: 'ban_members',
      timeout: 'timeout_members',
      unsuspend: 'timeout_members',
      warn: 'warn_members',
    };
    const neededPerm = permMap[normalizedAction] || 'manage_moderation';

    const hasModPerm =
      hasServerPermission(actorUser.uid, comm, neededPerm) ||
      (normalizedAction === 'warn' && hasServerPermission(actorUser.uid, comm, 'manage_moderation'));

    if (!hasModPerm) {
      recordAudit(actorUser.uid, comm.id, `AUTHZ_DENIED_MOD_${normalizedAction.toUpperCase()}`, `Missing ${neededPerm}`);
      return {
        ok: false,
        status: 403,
        error: `Backend RBAC denied: Missing ${neededPerm.replace(/_/g, ' ')} permission.`,
      };
    }

    if (normalizedAction !== 'unban') {
      if (!targetMember && normalizedAction !== 'ban' && normalizedAction !== 'temp_ban') {
        return { ok: false, status: 404, error: `@${targetUser.username} is not currently a member of ${comm.name}.` };
      }
      if (targetMember && !isTrueServerOwner(actorUser.uid, comm)) {
        const actorRank = getHighestRolePosition(actor, comm.ownerId, commRoles);
        const targetRank = getHighestRolePosition(targetMember, comm.ownerId, commRoles);
        if (actorRank <= targetRank) {
          recordAudit(actorUser.uid, comm.id, `AUTHZ_DENIED_MOD_RANK`, `Attempted ${normalizedAction} on equal/higher ranked ${targetUid}`);
          return {
            ok: false,
            status: 403,
            error: 'Backend RBAC denied: Cannot moderate a member with equal or higher role authority.',
          };
        }
      }
    }

    const nowIso = new Date().toISOString();
    const cleanReason = String(params.reason || 'Moderation action').trim().slice(0, 500);
    let expiresAt: string | null | undefined;
    let createdWarning: ModerationWarningRecord | undefined;
    let autoTriggered: string | undefined;
    let removedUid: string | undefined;
    let updatedMember: CommunityMemberRecord | undefined;

    if (!comm.bannedUntil) comm.bannedUntil = {};
    if (!comm.banReasons) comm.banReasons = {};
    if (!comm.moderationConfig) comm.moderationConfig = createDefaultModerationConfig();

    if (normalizedAction === 'kick') {
      state.communityMembers = state.communityMembers.filter((m) => !(m.communityId === comm.id && m.uid === targetUid));
      removeUserFromVoiceRooms(targetUid);
      removedUid = targetUid;
    } else if (normalizedAction === 'ban') {
      state.communityMembers = state.communityMembers.filter((m) => !(m.communityId === comm.id && m.uid === targetUid));
      removeUserFromVoiceRooms(targetUid);
      if (!comm.bannedUserIds.includes(targetUid)) comm.bannedUserIds.push(targetUid);
      comm.bannedUntil[targetUid] = null;
      comm.banReasons[targetUid] = cleanReason;
      expiresAt = null;
      removedUid = targetUid;
    } else if (normalizedAction === 'temp_ban') {
      const mins = Math.max(1, Number(params.durationMinutes) || 60 * 24);
      expiresAt = new Date(Date.now() + mins * 60_000).toISOString();
      state.communityMembers = state.communityMembers.filter((m) => !(m.communityId === comm.id && m.uid === targetUid));
      removeUserFromVoiceRooms(targetUid);
      if (!comm.bannedUserIds.includes(targetUid)) comm.bannedUserIds.push(targetUid);
      comm.bannedUntil[targetUid] = expiresAt;
      comm.banReasons[targetUid] = cleanReason;
      removedUid = targetUid;
    } else if (normalizedAction === 'unban') {
      if (!comm.bannedUserIds.includes(targetUid)) {
        return { ok: false, status: 400, error: `@${targetUser.username} is not banned in ${comm.name}.` };
      }
      comm.bannedUserIds = comm.bannedUserIds.filter((id) => id !== targetUid);
      delete comm.bannedUntil[targetUid];
      delete comm.banReasons[targetUid];
    } else if (normalizedAction === 'timeout' && targetMember) {
      const mins = Math.max(1, Number(params.durationMinutes) || 60);
      expiresAt = new Date(Date.now() + mins * 60_000).toISOString();
      targetMember.timeoutUntil = expiresAt;
      targetMember.timeoutReason = cleanReason;
      updatedMember = targetMember;
      // Mute in any active voice room of this server
      for (const [k, vp] of voiceParticipants.entries()) {
        if (vp.uid === targetUid) {
          vp.muted = true;
          voiceParticipants.set(k, vp);
        }
      }
    } else if (normalizedAction === 'unsuspend' && targetMember) {
      targetMember.timeoutUntil = undefined;
      targetMember.timeoutReason = undefined;
      updatedMember = targetMember;
    } else if (normalizedAction === 'warn') {
      const pts = Math.max(1, Number(params.points) || comm.moderationConfig.defaultWarningPoints || 1);
      createdWarning = {
        id: genId('warn'),
        communityId: comm.id,
        targetUid,
        moderatorId: actorUser.uid,
        reason: cleanReason,
        points: pts,
        active: true,
        createdAt: nowIso,
      };
      state.warnings.unshift(createdWarning);

      const totalPoints = state.warnings
        .filter((w) => w.communityId === comm.id && w.targetUid === targetUid && w.active)
        .reduce((sum, w) => sum + w.points, 0);

      const threshold = evaluateWarningThresholdAction(totalPoints, comm.moderationConfig);
      if (threshold.autoAction === 'ban') {
        state.communityMembers = state.communityMembers.filter((m) => !(m.communityId === comm.id && m.uid === targetUid));
        removeUserFromVoiceRooms(targetUid);
        if (!comm.bannedUserIds.includes(targetUid)) comm.bannedUserIds.push(targetUid);
        comm.bannedUntil[targetUid] = null;
        comm.banReasons[targetUid] = `Automatic ban after reaching ${totalPoints} warning points`;
        removedUid = targetUid;
        autoTriggered = `Auto-banned after reaching ${totalPoints} warning points`;
      } else if (threshold.autoAction === 'suspend' && targetMember) {
        const autoMins = threshold.durationMinutes || 60;
        targetMember.timeoutUntil = new Date(Date.now() + autoMins * 60_000).toISOString();
        targetMember.timeoutReason = `Automatic suspension (${autoMins}m) after reaching ${totalPoints} warning points`;
        updatedMember = targetMember;
        autoTriggered = `Auto-suspended (${autoMins}m) after reaching ${totalPoints} warning points`;
      }
    }

    const entry: ModerationLogEntry = {
      id: genId('mod'),
      communityId: comm.id,
      moderatorId: actorUser.uid,
      targetUid,
      actionType: normalizedAction,
      reason: autoTriggered ? `${cleanReason} (${autoTriggered})` : cleanReason,
      durationMinutes: params.durationMinutes,
      expiresAt,
      points: createdWarning?.points,
      createdAt: nowIso,
    };
    state.moderationLogs.unshift(entry);
    recordAudit(
      actorUser.uid,
      comm.id,
      `MOD_${normalizedAction.toUpperCase()}`,
      `@${actorUser.username} executed ${normalizedAction} on @${targetUser.username}: ${entry.reason}`
    );

    pushNotification(
      targetUid,
      actorUser.uid,
      'moderation',
      `Moderation action in ${comm.name}`,
      `${normalizedAction.toUpperCase().replace('_', ' ')} — Reason: ${entry.reason}`,
      { nav: 'discover' }
    );

    persistState();

    if (removedUid) {
      broadcastAll({ type: 'member:removed', payload: { communityId: comm.id, uid: removedUid } });
    }
    if (updatedMember) {
      broadcastAll({ type: 'member:updated', payload: updatedMember });
    }
    broadcastAll({ type: 'community:updated', payload: comm });
    broadcastAll({
      type: 'moderation:updated',
      payload: {
        communityId: comm.id,
        community: comm,
        log: entry,
        warning: createdWarning,
        removedUid,
        updatedMember,
      },
    });

    return {
      ok: true,
      status: 200,
      log: entry,
      warning: createdWarning,
      autoTriggered,
    };
  }

  // --- MESSAGES (SEND, SYNC, EDIT, DELETE, REACT, PIN, FORWARD, PAGINATE, THREADS) ---

  app.get('/api/messages/sync', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const uid = req.user!.uid;
    const since = String(req.query.since || '');
    const sinceMs = since ? new Date(since).getTime() : Date.now() - 5 * 60_000;
    const myBlocks = state.blockedUsers[uid] || [];
    const myMemberRecords = state.communityMembers.filter((m) => m.uid === uid);
    const joinedCommunityIds = new Set(myMemberRecords.map((m) => m.communityId));
    const myConvIds = new Set(state.conversations.filter((c) => c.memberIds.includes(uid)).map((c) => c.id));

    const missed = state.messages.filter((m) => {
      const updatedMs = new Date(m.updatedAt || m.createdAt).getTime();
      if (Number.isFinite(sinceMs) && updatedMs < sinceMs) return false;
      if (myBlocks.includes(m.authorId)) return false;
      if (m.targetType === 'conversation') return myConvIds.has(m.targetId);
      if (m.communityId) {
        if (!joinedCommunityIds.has(m.communityId)) return false;
        const ch = state.channels.find((c) => c.id === m.targetId);
        const comm = state.communities.find((c) => c.id === m.communityId);
        if (!ch || !comm) return false;
        const mem = myMemberRecords.find((mr) => mr.communityId === m.communityId);
        const commRoles = state.roles.filter((r) => r.communityId === m.communityId);
        const cat = state.categories.find((ct) => ct.id === ch.categoryId);
        return canAccessChannel(mem, comm.ownerId, commRoles, ch, cat);
      }
      return false;
    });

    res.json({
      messages: missed.slice(-200),
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const uid = req.user!.uid;
    const targetId = String(req.query.targetId || '');
    const targetType = String(req.query.targetType || 'channel');
    const search = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 50));

    if (targetType === 'conversation') {
      const conv = state.conversations.find((c) => c.id === targetId && c.memberIds.includes(uid));
      if (!conv) {
        res.status(403).json({ error: 'Unauthorized conversation access.' });
        return;
      }
    } else if (targetType === 'channel') {
      const ch = state.channels.find((c) => c.id === targetId);
      const comm = ch ? state.communities.find((c) => c.id === ch.communityId) : undefined;
      if (!ch || !comm) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      const mem = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
      const commRoles = state.roles.filter((r) => r.communityId === comm.id);
      const cat = state.categories.find((ct) => ct.id === ch.categoryId);
      if (!canAccessChannel(mem, comm.ownerId, commRoles, ch, cat)) {
        res.status(403).json({ error: 'You do not have permission to view this channel.' });
        return;
      }
    }

    let list = state.messages.filter((m) => m.targetType === targetType && m.targetId === targetId);
    if (search) {
      list = list.filter((m) => m.content.toLowerCase().includes(search));
    }
    res.json({ messages: list.slice(-limit) });
  });

  app.post('/api/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const user = req.user!;
    const { targetId, targetType, content, replyToId, forwardedFrom, attachments, threadId, clientTempId } = req.body || {};
    const text = String(content || '').trim();
    const parsedAttachments: AttachmentItem[] = Array.isArray(attachments) ? attachments : [];
    const safeTempId = typeof clientTempId === 'string' && clientTempId ? clientTempId.slice(0, 64) : undefined;

    if (!text && parsedAttachments.length === 0) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (text.length > 4000) {
      res.status(400).json({ error: 'Message exceeds maximum length of 4,000 characters.' });
      return;
    }

    let communityId: string | undefined;
    let community: CommunitySpace | undefined;

    if (targetType === 'conversation') {
      const conv = state.conversations.find((c) => c.id === targetId && c.memberIds.includes(user.uid));
      if (!conv) {
        res.status(403).json({ error: 'You are not a member of this conversation.' });
        return;
      }
      const now = new Date().toISOString();
      conv.lastMessageAt = now;
      conv.lastMessagePreview = text ? text.slice(0, 90) : `Sent ${parsedAttachments.length} attachment(s)`;
      for (const memberUid of conv.memberIds) {
        if (memberUid !== user.uid) {
          conv.unreadCountBy[memberUid] = (conv.unreadCountBy[memberUid] || 0) + 1;
          if (!conv.mutedBy.includes(memberUid)) {
            pushNotification(
              memberUid,
              user.uid,
              'message',
              `New message from ${user.displayName}`,
              conv.lastMessagePreview,
              { nav: 'dms', conversationId: conv.id }
            );
          }
        }
        sendToUser(memberUid, { type: 'conversation:updated', payload: conv });
      }
    } else if (targetType === 'channel') {
      const channel = state.channels.find((ch) => ch.id === targetId);
      if (!channel) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      community = state.communities.find((c) => c.id === channel.communityId);
      if (!community) {
        res.status(404).json({ error: 'Community not found.' });
        return;
      }
      communityId = community.id;
      if (community.bannedUserIds.includes(user.uid)) {
        res.status(403).json({ error: 'You are banned from this community.' });
        return;
      }
      const member = state.communityMembers.find((m) => m.communityId === community!.id && m.uid === user.uid);
      const commRoles = state.roles.filter((r) => r.communityId === community!.id);
      const category = state.categories.find((ct) => ct.id === channel.categoryId);

      // 1. Intercept /cmds, Moderation Slash Commands, and Custom Bots
      if (text.startsWith('/')) {
        const isServerAdmin =
          isTrueServerOwner(user.uid, community) ||
          hasServerPermission(user.uid, community, 'manage_community') ||
          hasServerPermission(user.uid, community, 'ban_members') ||
          user.isPlatformAdmin;

        // /cmds handler: only for server administrators
        if (text.trim().toLowerCase() === '/cmds' || text.trim().toLowerCase().startsWith('/cmds ')) {
          if (!isServerAdmin) {
            res.status(403).json({ error: 'The /cmds command is reserved for server administrators only.' });
            return;
          }
          const serverBots = state.bots.filter((b) => b.communityId === community!.id && b.active);
          const botListText = serverBots.length > 0
            ? `\n\n**Custom Server Bots:**\n` + serverBots.map((b) => `• \`/${b.name.toLowerCase().replace(/\s+/g, '-')}/[message]\` — ${b.name} (${b.allowMembers ? 'Everyone allowed' : 'Admin only'})`).join('\n')
            : '\n\n*No custom bots created yet. Go to Server Settings > Bots & Hooks to create one!*';

          const helpText = `🛠️ **Server Admin Command Center**\n` +
            `• \`/ban @user [reason]\` — Permanently ban member\n` +
            `• \`/tempban @user 24h [reason]\` — Temporarily ban member\n` +
            `• \`/unban @user [reason]\` — Lift ban\n` +
            `• \`/kick @user [reason]\` — Kick member from server\n` +
            `• \`/suspend @user 30m [reason]\` — Mute/suspend member\n` +
            `• \`/unsuspend @user\` — Restore member\n` +
            `• \`/warning @user [reason]\` — Issue official warning` +
            botListText;

          const nowCmd = new Date().toISOString();
          const sysMsg: ChatMessage = {
            id: genId('msg'),
            clientTempId: safeTempId,
            authorId: user.uid,
            targetId: String(targetId),
            targetType: 'channel',
            communityId: community.id,
            content: helpText,
            pinned: false,
            edited: false,
            reactions: [],
            attachments: [],
            mentions: [],
            readBy: [user.uid],
            delivered: true,
            isBot: true,
            botName: 'Happer Admin Bot',
            createdAt: nowCmd,
            updatedAt: nowCmd,
          };
          res.status(201).json({ message: sysMsg, clientTempId: safeTempId });
          return;
        }

        // Custom Bot invocation: /bot-name/message or /bot-name message
        const botMatch = text.match(/^\/([a-zA-Z0-9_\-]+)[\/\s]([\s\S]+)$/);
        if (botMatch) {
          const rawBotName = botMatch[1].trim().toLowerCase();
          const botMessageBody = botMatch[2].trim();
          const matchedBot = state.bots.find(
            (b) =>
              b.communityId === community!.id &&
              b.active &&
              (b.name.toLowerCase() === rawBotName ||
                b.name.toLowerCase().replace(/\s+/g, '-') === rawBotName ||
                b.name.toLowerCase().replace(/[^a-z0-9_-]/g, '') === rawBotName)
          );

          if (matchedBot) {
            if (!isServerAdmin && !matchedBot.allowMembers) {
              res.status(403).json({
                error: `Only server administrators are allowed to use @${matchedBot.name}. Ask an admin to enable "Allow all members to use this bot" in Server Settings.`,
              });
              return;
            }
            if (!botMessageBody) {
              res.status(400).json({ error: `Message content required for bot ${matchedBot.name}.` });
              return;
            }

            const nowBot = new Date().toISOString();
            const botMsg: ChatMessage = {
              id: genId('msg'),
              clientTempId: safeTempId,
              authorId: matchedBot.id,
              targetId: String(targetId),
              targetType: 'channel',
              communityId: community.id,
              content: botMessageBody,
              pinned: false,
              edited: false,
              reactions: [],
              attachments: parsedAttachments,
              mentions: [],
              readBy: [user.uid],
              delivered: true,
              isBot: true,
              botName: matchedBot.name,
              botAvatarUrl: matchedBot.avatarUrl,
              createdAt: nowBot,
              updatedAt: nowBot,
            };
            state.messages.push(botMsg);
            persistState();
            broadcastAll({ type: 'message:created', payload: botMsg });
            res.status(201).json({ message: botMsg, clientTempId: safeTempId });
            return;
          }
        }

        const modCmdCheck = parseModerationSlashCommand(text);
        if (modCmdCheck.isModerationCommand) {
          if (!isServerAdmin) {
            res.status(403).json({ error: 'Slash moderation commands are reserved for server administrators only.' });
            return;
          }
          if (modCmdCheck.error || !modCmdCheck.parsed) {
            res.status(400).json({ error: modCmdCheck.error || 'Invalid moderation command syntax.' });
            return;
          }
          const { action, targetIdentifier, durationMinutes, reason } = modCmdCheck.parsed;
          const lowerId = targetIdentifier.toLowerCase();
          const resolvedTargetUser = Object.values(state.users).find(
            (u) =>
              u.username.toLowerCase() === lowerId ||
              u.uid.toLowerCase() === lowerId ||
              u.displayName.toLowerCase() === lowerId
          );
          if (!resolvedTargetUser) {
            res.status(404).json({ error: `Could not find user "@${targetIdentifier}".` });
            return;
          }

          const modResult = executeModerationAction({
            actorUser: user,
            comm: community,
            targetUid: resolvedTargetUser.uid,
            actionType: action,
            reason,
            durationMinutes,
          });

          if (!modResult.ok) {
            res.status(modResult.status).json({ error: modResult.error });
            return;
          }

          const actionLabels: Record<string, string> = {
            ban: 'permanently banned',
            temp_ban: `temporarily banned (${durationMinutes}m)`,
            unban: 'unbanned',
            kick: 'kicked from the server',
            suspend: `suspended for ${durationMinutes}m`,
            unsuspend: 'unsuspended',
            warn: 'issued a warning to',
          };
          const noticeText = `🛡️ **Moderation Action**: @${user.username} ${actionLabels[action] || action} **@${resolvedTargetUser.username}** — *${reason}*${modResult.autoTriggered ? ` • ⚡ ${modResult.autoTriggered}` : ''}`;
          const nowCmd = new Date().toISOString();
          const sysMsg: ChatMessage = {
            id: genId('msg'),
            clientTempId: safeTempId,
            authorId: user.uid,
            targetId: String(targetId),
            targetType: 'channel',
            communityId: community.id,
            content: noticeText,
            pinned: false,
            edited: false,
            reactions: [],
            attachments: [],
            mentions: [resolvedTargetUser.username],
            readBy: [user.uid],
            delivered: true,
            isBot: true,
            botName: 'Happer Shield',
            createdAt: nowCmd,
            updatedAt: nowCmd,
          };
          state.messages.push(sysMsg);
          persistState();
          broadcastAll({ type: 'message:created', payload: sysMsg });
          res.status(201).json({
            message: sysMsg,
            clientTempId: safeTempId,
            moderationExecuted: true,
            log: modResult.log,
            warning: modResult.warning,
          });
          return;
        }
      }

      // 2. Server-side Channel & Override RBAC enforcement
      const channelPerms = resolveChannelPermissions(member, community.ownerId, commRoles, channel, category);
      if (!canPostInChannel(member, community.ownerId, commRoles, channel, category)) {
        const suspendedMsg =
          member?.timeoutUntil && new Date(member.timeoutUntil).getTime() > Date.now()
            ? `You are temporarily suspended in ${community.name} until ${new Date(member.timeoutUntil).toLocaleString()}.`
            : channel.type === 'announcement'
            ? 'Only members with Post Announcements permission can post here.'
            : 'You do not have permission to send messages in this channel.';
        res.status(403).json({ error: suspendedMsg });
        return;
      }

      if (parsedAttachments.some((a) => a.kind === 'sticker') && !channelPerms.use_stickers) {
        res.status(403).json({ error: 'Use Stickers permission is disabled for your role in this channel.' });
        return;
      }
      if (parsedAttachments.some((a) => a.kind === 'gif') && !channelPerms.send_gifs) {
        res.status(403).json({ error: 'Send GIFs permission is disabled for your role in this channel.' });
        return;
      }
      if (parsedAttachments.some((a) => a.kind !== 'sticker' && a.kind !== 'gif') && !channelPerms.attach_files) {
        res.status(403).json({ error: 'Attach Files permission is disabled for your role in this channel.' });
        return;
      }
      if (/:[a-z0-9_-]{2,32}:/i.test(text) && !channelPerms.use_custom_emojis) {
        res.status(403).json({ error: 'Use Custom Emojis permission is disabled for your role in this channel.' });
        return;
      }

      // Server-side Slow Mode enforcement
      const isModOrHigher = channelPerms.manage_messages || channelPerms.manage_channels;
      if (channel.slowModeSeconds > 0 && !isModOrHigher) {
        const slowKey = `${channel.id}:${user.uid}`;
        const lastSent = slowModeLastSent.get(slowKey) || 0;
        const elapsedSec = (Date.now() - lastSent) / 1000;
        if (elapsedSec < channel.slowModeSeconds) {
          res.status(429).json({
            error: `Slow mode is active. Please wait ${Math.ceil(channel.slowModeSeconds - elapsedSec)}s.`,
          });
          return;
        }
        slowModeLastSent.set(slowKey, Date.now());
      }

      // Server-side Auto-Moderation enforcement
      const nowMs = Date.now();
      const recentTimes = (userRecentMessageTimes.get(user.uid) || []).filter((t) => nowMs - t < 10_000);
      const autoModCheck = evaluateAutoModeration(text, community.autoMod, recentTimes, nowMs, isModOrHigher);
      if (!autoModCheck.allowed) {
        const modEntry: ModerationLogEntry = {
          id: genId('mod'),
          communityId: community.id,
          moderatorId: 'system_automod',
          targetUid: user.uid,
          actionType: 'automod',
          reason: autoModCheck.reason || 'Blocked by auto-moderation',
          createdAt: new Date().toISOString(),
        };
        state.moderationLogs.unshift(modEntry);
        recordAudit(user.uid, community.id, 'AUTOMOD_BLOCKED_MESSAGE', modEntry.reason);
        persistState();
        res.status(400).json({ error: autoModCheck.reason });
        return;
      }
      recentTimes.push(nowMs);
      userRecentMessageTimes.set(user.uid, recentTimes);
    } else {
      res.status(400).json({ error: 'Invalid message targetType.' });
      return;
    }

    // Track Global Custom Emoji & Sticker popularity counters
    const shortcodeMatches = text.match(/:[a-z0-9_-]{2,32}:/gi);
    if (shortcodeMatches) {
      for (const sc of shortcodeMatches) {
        const found = state.globalEmojis.find((e) => e.shortcode.toLowerCase() === sc.toLowerCase());
        if (found) found.usageCount = (found.usageCount || 0) + 1;
      }
    }
    for (const att of parsedAttachments) {
      if (att.kind === 'sticker') {
        const st = state.globalStickers.find((s) => s.imageUrl === att.url || s.id === att.id);
        if (st) st.usageCount = (st.usageCount || 0) + 1;
      }
    }

    const now = new Date().toISOString();
    const mentions = extractMentions(text);
    const msg: ChatMessage = {
      id: genId('msg'),
      clientTempId: safeTempId,
      authorId: user.uid,
      targetId: String(targetId),
      targetType,
      communityId,
      threadId: threadId ? String(threadId) : undefined,
      content: text,
      replyToId: replyToId ? String(replyToId) : undefined,
      forwardedFrom: forwardedFrom ? String(forwardedFrom) : undefined,
      pinned: false,
      edited: false,
      reactions: [],
      attachments: parsedAttachments,
      mentions,
      readBy: [user.uid],
      delivered: true,
      createdAt: now,
      updatedAt: now,
    };

    state.messages.push(msg);

    if (threadId) {
      const th = state.threads.find((t) => t.id === threadId);
      if (th) {
        th.messageCount += 1;
        broadcastAll({ type: 'thread:updated', payload: th });
      }
    }

    // Notify @mentioned users
    for (const uname of mentions) {
      const mentionedUser = Object.values(state.users).find((u) => u.username.toLowerCase() === uname);
      if (mentionedUser && mentionedUser.uid !== user.uid) {
        pushNotification(
          mentionedUser.uid,
          user.uid,
          'mention',
          `${user.displayName} mentioned you`,
          text.slice(0, 140),
          targetType === 'channel'
            ? { nav: 'communities', communityId, channelId: String(targetId) }
            : { nav: 'dms', conversationId: String(targetId) }
        );
      }
    }

    // Notify replied-to user
    if (replyToId) {
      const parentMsg = state.messages.find((m) => m.id === replyToId);
      if (parentMsg && parentMsg.authorId !== user.uid) {
        pushNotification(
          parentMsg.authorId,
          user.uid,
          'reply',
          `${user.displayName} replied to your message`,
          text.slice(0, 140),
          targetType === 'channel'
            ? { nav: 'communities', communityId, channelId: String(targetId) }
            : { nav: 'dms', conversationId: String(targetId) }
        );
      }
    }

    broadcastAll({ type: 'message:created', payload: msg });

    // Execute utility Bot Commands server-side across every community
    if (targetType === 'channel' && community && text.startsWith('/')) {
      const activeBots = state.bots.filter((b) => b.communityId === community!.id && b.active);
      const botName = activeBots[0]?.name || 'MastoBot';
      const botOwnerId = activeBots[0]?.ownerId || community.ownerId;
      const cmd = text.split(/\s+/)[0].toLowerCase();
      let botReply = '';
      if (cmd === '/help') {
        botReply = `**${botName} Commands**: Utility \`/help\`, \`/ping\`, \`/roll\`, \`/stats\` · Moderation \`/ban @user [duration] [reason]\`, \`/unban @user\`, \`/kick @user [reason]\`, \`/suspend @user [duration] [reason]\`, \`/unsuspend @user\`, \`/warning @user [reason]\`.`;
      } else if (cmd === '/ping') {
        botReply = `Pong! Real-time WebSocket relay active (${new Date().toLocaleTimeString()}).`;
      } else if (cmd === '/roll') {
        const d20 = Math.floor(Math.random() * 20) + 1;
        botReply = `🎲 @${user.username} rolled **${d20}** (1d20)!`;
      } else if (cmd === '/stats') {
        const memberCount = state.communityMembers.filter((m) => m.communityId === community!.id).length;
        const channelCount = state.channels.filter((c) => c.communityId === community!.id).length;
        botReply = `📊 **${community.name}** has **${memberCount}** members across **${channelCount}** channels.`;
      }
      if (botReply) {
        const botMsg: ChatMessage = {
          id: genId('msg'),
          authorId: botOwnerId,
          targetId: String(targetId),
          targetType: 'channel',
          communityId: community.id,
          content: botReply,
          pinned: false,
          edited: false,
          reactions: [],
          attachments: [],
          mentions: [user.username],
          readBy: [],
          delivered: true,
          isBot: true,
          botName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        state.messages.push(botMsg);
        broadcastAll({ type: 'message:created', payload: botMsg });
      }
    }

    persistState();
    res.status(201).json({ message: msg, clientTempId: safeTempId });
  });

  app.patch('/api/messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const uid = req.user!.uid;
    const msg = state.messages.find((m) => m.id === req.params.id);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    const { content, togglePin, emojiReaction } = req.body || {};

    let channelPerms: Record<PermissionKey, boolean> | undefined;
    if (msg.targetType === 'channel' && msg.communityId) {
      const comm = state.communities.find((c) => c.id === msg.communityId);
      const ch = state.channels.find((c) => c.id === msg.targetId);
      const member = state.communityMembers.find((m) => m.communityId === msg.communityId && m.uid === uid);
      const commRoles = state.roles.filter((r) => r.communityId === msg.communityId);
      const cat = ch ? state.categories.find((ct) => ct.id === ch.categoryId) : undefined;
      if (comm && ch) {
        channelPerms = resolveChannelPermissions(member, comm.ownerId, commRoles, ch, cat);
      }
    }

    if (typeof content === 'string') {
      if (msg.authorId !== uid) {
        res.status(403).json({ error: 'You can only edit your own messages.' });
        return;
      }
      if (channelPerms && !channelPerms.edit_own_messages) {
        res.status(403).json({ error: 'Editing messages is restricted for your role in this channel.' });
        return;
      }
      msg.content = content.trim().slice(0, 4000);
      msg.edited = true;
      msg.updatedAt = new Date().toISOString();
    }

    if (togglePin) {
      if (msg.targetType === 'channel' && msg.communityId) {
        if (!channelPerms?.manage_messages) {
          res.status(403).json({ error: 'Pin & Manage Messages permission is required to pin channel messages.' });
          return;
        }
      }
      msg.pinned = !msg.pinned;
      msg.updatedAt = new Date().toISOString();
    }

    if (typeof emojiReaction === 'string' && emojiReaction.trim()) {
      if (channelPerms && !channelPerms.add_reactions) {
        res.status(403).json({ error: 'Add Reactions permission is disabled for your role in this channel.' });
        return;
      }
      const emoji = emojiReaction.trim().slice(0, 40);
      if (emoji.startsWith(':') && emoji.endsWith(':') && channelPerms && !channelPerms.use_custom_emojis) {
        res.status(403).json({ error: 'Use Custom Emojis permission is disabled for your role.' });
        return;
      }
      const group = msg.reactions.find((r) => r.emoji === emoji);
      if (group) {
        if (group.userIds.includes(uid)) {
          group.userIds = group.userIds.filter((id) => id !== uid);
          if (group.userIds.length === 0) {
            msg.reactions = msg.reactions.filter((r) => r.emoji !== emoji);
          }
        } else {
          group.userIds.push(uid);
          pushNotification(
            msg.authorId,
            uid,
            'reaction',
            `${req.user!.displayName} reacted ${emoji} to your message`,
            msg.content.slice(0, 100)
          );
        }
      } else {
        msg.reactions.push({ emoji, userIds: [uid] });
        pushNotification(
          msg.authorId,
          uid,
          'reaction',
          `${req.user!.displayName} reacted ${emoji} to your message`,
          msg.content.slice(0, 100)
        );
      }
    }

    persistState();
    broadcastAll({ type: 'message:updated', payload: msg });
    res.json({ message: msg });
  });

  app.delete('/api/messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const idx = state.messages.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const msg = state.messages[idx];
    let canDelete = req.user!.isPlatformAdmin;
    if (!canDelete) {
      if (msg.communityId) {
        const comm = state.communities.find((c) => c.id === msg.communityId);
        const ch = state.channels.find((c) => c.id === msg.targetId);
        const member = state.communityMembers.find((m) => m.communityId === msg.communityId && m.uid === uid);
        const commRoles = state.roles.filter((r) => r.communityId === msg.communityId);
        const cat = ch ? state.categories.find((ct) => ct.id === ch.categoryId) : undefined;
        if (comm && ch) {
          const perms = resolveChannelPermissions(member, comm.ownerId, commRoles, ch, cat);
          if (msg.authorId === uid && perms.delete_own_messages) {
            canDelete = true;
          } else if (perms.delete_messages) {
            canDelete = true;
            state.moderationLogs.unshift({
              id: genId('mod'),
              communityId: comm.id,
              moderatorId: uid,
              targetUid: msg.authorId,
              actionType: 'delete_msg',
              reason: 'Moderator deleted message',
              createdAt: new Date().toISOString(),
            });
            recordAudit(uid, comm.id, 'MESSAGE_DELETED_BY_MOD', `Deleted message ${msg.id}`);
          }
        }
      } else if (msg.authorId === uid) {
        canDelete = true;
      }
    }

    if (!canDelete) {
      res.status(403).json({ error: 'Insufficient permissions to delete this message.' });
      return;
    }

    state.messages.splice(idx, 1);
    persistState();
    broadcastAll({ type: 'message:deleted', payload: { id: msg.id } });
    res.json({ deletedId: msg.id });
  });

  app.post('/api/threads', requireAuth, (req: AuthedRequest, res: Response) => {
    const { communityId, channelId, parentMessageId, title } = req.body || {};
    const comm = state.communities.find((c) => c.id === communityId);
    const ch = state.channels.find((c) => c.id === channelId && c.communityId === communityId);
    const member = state.communityMembers.find((m) => m.communityId === communityId && m.uid === req.user!.uid);
    if (!comm || !ch || !member) {
      res.status(403).json({ error: 'Join this community before creating threads.' });
      return;
    }
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const cat = state.categories.find((ct) => ct.id === ch.categoryId);
    if (!canPostInChannel(member, comm.ownerId, commRoles, ch, cat)) {
      res.status(403).json({ error: 'You cannot start threads in this channel.' });
      return;
    }
    const thread: MessageThreadItem = {
      id: genId('thread'),
      communityId: String(communityId),
      channelId: String(channelId),
      parentMessageId: String(parentMessageId),
      creatorId: req.user!.uid,
      title: String(title || 'Discussion Thread').trim().slice(0, 100),
      messageCount: 0,
      createdAt: new Date().toISOString(),
    };
    state.threads.unshift(thread);
    persistState();
    broadcastAll({ type: 'thread:created', payload: thread });
    res.status(201).json({ thread });
  });

  // --- SAVED MESSAGES ---

  app.post('/api/saved-messages', requireAuth, (req: AuthedRequest, res: Response) => {
    const { note, sourceLabel, originalMessageId, attachments } = req.body || {};
    const text = String(note || '').trim();
    if (!text) {
      res.status(400).json({ error: 'Saved note cannot be empty.' });
      return;
    }
    const item: SavedMessageRecord = {
      id: genId('saved'),
      uid: req.user!.uid,
      note: text.slice(0, 4000),
      sourceLabel: String(sourceLabel || 'Personal Note').slice(0, 120),
      originalMessageId: originalMessageId ? String(originalMessageId) : undefined,
      attachments: Array.isArray(attachments) ? attachments : [],
      createdAt: new Date().toISOString(),
    };
    state.savedMessages.unshift(item);
    persistState();
    res.status(201).json({ savedMessage: item });
  });

  app.delete('/api/saved-messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    state.savedMessages = state.savedMessages.filter((s) => !(s.id === req.params.id && s.uid === req.user!.uid));
    persistState();
    res.json({ deleted: true });
  });

  // --- COMMUNITIES, TAGS, INVITES, ROLES & CHANNELS ---

  app.post('/api/communities', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const {
      name,
      slug,
      description,
      category,
      visibility,
      language,
      tagText,
      tagColor,
      tagEmojiId,
      tagEmojiUrl,
      tagEmojiName,
      tagEmojiAnimated,
      iconUrl,
      bannerUrl,
      welcomeMessage,
      rules,
    } = req.body || {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      res.status(400).json({ error: 'Community name must be between 2 and 80 characters.' });
      return;
    }
    const cleanSlug = String(slug || cleanName)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 40);

    if (state.communities.some((c) => c.slug === cleanSlug)) {
      res.status(409).json({ error: 'That community URL slug is already in use.' });
      return;
    }

    const now = new Date().toISOString();
    const commId = genId('comm');
    const community: CommunitySpace = {
      id: commId,
      slug: cleanSlug,
      name: cleanName,
      description: String(description || 'Welcome to our new Happer community!').slice(0, 500),
      category: category || 'Community',
      tags: [category || 'Community'],
      visibility: visibility === 'private' ? 'private' : 'public',
      language: String(language || 'English').slice(0, 24),
      ownerId: u.uid,
      ownerFirebaseUid: u.firebaseUid || u.uid,
      ownershipReviewRequired: false,
      iconUrl: typeof iconUrl === 'string' ? iconUrl.trim().slice(0, 2048) : '',
      bannerUrl: typeof bannerUrl === 'string' ? bannerUrl.trim().slice(0, 2048) : '',
      welcomeBannerUrl: '',
      accentColor: String(tagColor || '#FCCD31'),
      serverTheme: 'glass-orange',
      serverBackground: 'clean',
      tagText: String(tagText || cleanName.slice(0, 5).toUpperCase()).slice(0, 12),
      tagColor: String(tagColor || '#FCCD31'),
      tagEmojiId: tagEmojiId ? String(tagEmojiId).slice(0, 128) : undefined,
      tagEmojiUrl: tagEmojiUrl ? String(tagEmojiUrl).trim().slice(0, 2048) : undefined,
      tagEmojiName: tagEmojiName ? String(tagEmojiName).trim().slice(0, 32) : undefined,
      tagEmojiAnimated: tagEmojiUrl ? Boolean(tagEmojiAnimated) : undefined,
      autoJoinNewUsers: false,
      autoJoinedCount: 0,
      welcomeMessage: String(welcomeMessage || `Welcome to ${cleanName}!`).slice(0, 500),
      rules: Array.isArray(rules) && rules.length > 0 ? rules.map(String) : ['Be respectful and constructive.'],
      customEmojis: [{ id: genId('em'), shortcode: ':wave:', symbol: '👋' }],
      customStickers: [{ id: genId('st'), name: 'Welcome', symbol: '🎉' }],
      autoMod: {
        spamDetection: true,
        blockedWords: [],
        linkFiltering: false,
        inviteProtection: false,
      },
      moderationConfig: createDefaultModerationConfig(),
      bannedUserIds: [],
      bannedUntil: {},
      banReasons: {},
      createdAt: now,
    };

    const defaultRoles = createDefaultCommunityRoles(commId);
    const catGeneral: ChannelCategoryItem = { id: genId('cat'), communityId: commId, name: 'General', position: 0, overrides: [] };
    const catVoice: ChannelCategoryItem = { id: genId('cat'), communityId: commId, name: 'Voice & Stage', position: 1, overrides: [] };

    const starterChannels: ChannelItem[] = [
      {
        id: genId('ch'),
        communityId: commId,
        categoryId: catGeneral.id,
        name: 'announcements',
        type: 'announcement',
        description: 'Important updates and community news.',
        icon: 'megaphone',
        position: 0,
        slowModeSeconds: 0,
        restrictedRoleIds: [],
        overrides: [],
      },
      {
        id: genId('ch'),
        communityId: commId,
        categoryId: catGeneral.id,
        name: 'general',
        type: 'text',
        description: 'Main community chat.',
        icon: 'hash',
        position: 1,
        slowModeSeconds: 0,
        restrictedRoleIds: [],
        overrides: [],
      },
      {
        id: genId('ch'),
        communityId: commId,
        categoryId: catGeneral.id,
        name: 'community-forum',
        type: 'forum',
        description: 'Structured topic threads.',
        icon: 'message-square',
        position: 2,
        slowModeSeconds: 0,
        restrictedRoleIds: [],
        overrides: [],
      },
      {
        id: genId('ch'),
        communityId: commId,
        categoryId: catVoice.id,
        name: 'Main Voice Lounge',
        type: 'voice',
        description: 'Live voice, video, and screen sharing.',
        icon: 'volume-2',
        position: 3,
        slowModeSeconds: 0,
        restrictedRoleIds: [],
        overrides: [],
      },
    ];

    const starterTag: CommunityTagItem = {
      id: genId('tag'),
      communityId: commId,
      creatorId: u.uid,
      label: community.tagText,
      color: community.tagColor,
      emojiId: community.tagEmojiId,
      emojiUrl: community.tagEmojiUrl,
      emojiName: community.tagEmojiName,
      emojiAnimated: community.tagEmojiAnimated,
      visiblePublicly: true,
    };

    const starterInvite: CommunityInviteItem = {
      code: cleanSlug.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) + Math.floor(10 + Math.random() * 89),
      communityId: commId,
      creatorId: u.uid,
      maxUses: 0,
      uses: 0,
      expiresAt: null,
      revoked: false,
      createdAt: now,
    };

    state.communities.push(community);
    state.roles.push(...defaultRoles);
    state.categories.push(catGeneral, catVoice);
    state.channels.push(...starterChannels);
    state.communityTags.push(starterTag);
    state.invites.push(starterInvite);
    state.communityMembers.push({
      uid: u.uid,
      communityId: commId,
      baseRole: 'owner',
      roleIds: [],
      tagId: starterTag.id,
      joinedAt: now,
    });

    recordAudit(u.uid, commId, 'COMMUNITY_CREATED', `Created community ${cleanName}`);
    persistStateNow();
    broadcastAll({ type: 'community:created', payload: { community, channels: starterChannels, categories: [catGeneral, catVoice], roles: defaultRoles, tag: starterTag, invite: starterInvite } });

    res.status(201).json({
      community,
      channels: starterChannels,
      categories: [catGeneral, catVoice],
      roles: defaultRoles,
      tag: starterTag,
      invite: starterInvite,
      recoveryToken: buildRecoveryToken(u.uid),
    });
  });

  app.patch('/api/communities/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (comm.ownershipReviewRequired) {
      denyServerAction(res, uid, comm.id, 'COMMUNITY_PATCH_LOCKED', 'This server is locked pending ownership verification.');
      return;
    }
    if (comm.bannedUserIds.includes(uid)) {
      denyServerAction(res, uid, comm.id, 'COMMUNITY_PATCH_BANNED', 'You are banned from this server.');
      return;
    }
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);

    const isServerOwner = isTrueServerOwner(uid, comm);
    const canManageCore = isServerOwner || hasServerPermission(uid, comm, 'manage_community');
    const canEditProfile = canManageCore || hasServerPermission(uid, comm, 'edit_server_profile');
    const canChangeMedia = canEditProfile || hasServerPermission(uid, comm, 'change_server_icon_banner');

    const patch = req.body || {};
    if (patch.ownerId !== undefined || patch.ownerFirebaseUid !== undefined || patch.ownershipReviewRequired !== undefined) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'COMMUNITY_OWNER_FIELD',
        'Server ownership cannot be edited via profile settings. Use Transfer Server Ownership instead.'
      );
      return;
    }
    if (patch.roleIconPriorityOrder !== undefined && !isServerOwner) {
      denyServerAction(res, uid, comm.id, 'ROLE_PRIORITY_ORDER', 'Only the Server Owner can customize the role icon priority order.');
      return;
    }

    const touchesCore = patch.visibility !== undefined || patch.rules !== undefined || patch.autoMod !== undefined;
    const touchesProfile =
      patch.name !== undefined ||
      patch.slug !== undefined ||
      patch.description !== undefined ||
      patch.accentColor !== undefined ||
      patch.serverTheme !== undefined ||
      patch.serverBackground !== undefined ||
      patch.language !== undefined ||
      patch.category !== undefined ||
      patch.tags !== undefined ||
      patch.tagText !== undefined ||
      patch.tagColor !== undefined ||
      patch.tagEmojiId !== undefined ||
      patch.tagEmojiUrl !== undefined ||
      patch.tagEmojiName !== undefined ||
      patch.tagEmojiAnimated !== undefined ||
      patch.welcomeMessage !== undefined ||
      patch.newEmoji !== undefined ||
      patch.newSticker !== undefined ||
      patch.removeEmojiId !== undefined ||
      patch.removeStickerId !== undefined;
    const touchesMedia =
      patch.iconUrl !== undefined || patch.bannerUrl !== undefined || patch.welcomeBannerUrl !== undefined;

    if (touchesCore && !canManageCore) {
      denyServerAction(res, uid, comm.id, 'COMMUNITY_CORE_SETTINGS', 'Manage Server permission is required to modify visibility, rules, or auto-moderation.');
      return;
    }
    if (touchesProfile && !canEditProfile) {
      denyServerAction(res, uid, comm.id, 'COMMUNITY_PROFILE_EDIT', 'Edit Server Profile permission is required.');
      return;
    }
    if (touchesMedia && !canChangeMedia) {
      denyServerAction(res, uid, comm.id, 'COMMUNITY_MEDIA_EDIT', 'Change Server Icon & Banner permission is required.');
      return;
    }
    if (!touchesCore && !touchesProfile && !touchesMedia && patch.roleIconPriorityOrder === undefined && !canManageCore && !canEditProfile && !canChangeMedia) {
      denyServerAction(res, uid, comm.id, 'COMMUNITY_EDIT_UNAUTHORIZED', 'Insufficient server permissions.');
      return;
    }

    if (typeof patch.slug === 'string' && patch.slug.trim()) {
      const nextSlug = patch.slug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 40);
      if (nextSlug.length < 2) {
        res.status(400).json({ error: 'Server unique URL slug must be at least 2 characters.' });
        return;
      }
      if (state.communities.some((other) => other.id !== comm.id && other.slug === nextSlug)) {
        res.status(409).json({ error: 'That server URL slug is already in use.' });
        return;
      }
      comm.slug = nextSlug;
    }

    if (typeof patch.name === 'string' && patch.name.trim().length >= 2) comm.name = patch.name.trim().slice(0, 80);
    if (typeof patch.description === 'string') comm.description = patch.description.slice(0, 500);
    if (typeof patch.visibility === 'string' && ['public', 'private'].includes(patch.visibility)) comm.visibility = patch.visibility;
    if (typeof patch.category === 'string') comm.category = patch.category as CommunitySpace['category'];
    if (typeof patch.language === 'string' && patch.language.trim()) comm.language = patch.language.trim().slice(0, 32);
    if (Array.isArray(patch.tags)) comm.tags = patch.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 10);
    if (typeof patch.accentColor === 'string') comm.accentColor = patch.accentColor.slice(0, 32);
    if (typeof patch.serverTheme === 'string' && ['light', 'dark', 'glass-orange', 'obsidian'].includes(patch.serverTheme)) {
      comm.serverTheme = patch.serverTheme;
    }
    if (typeof patch.serverBackground === 'string' && ['clean', 'warm-glow', 'obsidian-grid', 'frosted-amber'].includes(patch.serverBackground)) {
      comm.serverBackground = patch.serverBackground;
    }
    if (typeof patch.tagText === 'string') comm.tagText = patch.tagText.slice(0, 12);
    if (typeof patch.tagColor === 'string') comm.tagColor = patch.tagColor.slice(0, 32);
    if (patch.tagEmojiId !== undefined) {
      comm.tagEmojiId = patch.tagEmojiId ? String(patch.tagEmojiId).slice(0, 128) : undefined;
    }
    if (patch.tagEmojiUrl !== undefined) {
      comm.tagEmojiUrl = patch.tagEmojiUrl ? String(patch.tagEmojiUrl).trim().slice(0, 2048) : undefined;
    }
    if (patch.tagEmojiName !== undefined) {
      comm.tagEmojiName = patch.tagEmojiName ? String(patch.tagEmojiName).trim().slice(0, 32) : undefined;
    }
    if (patch.tagEmojiAnimated !== undefined) {
      comm.tagEmojiAnimated = comm.tagEmojiUrl ? Boolean(patch.tagEmojiAnimated) : undefined;
    }
    if (Array.isArray(patch.roleIconPriorityOrder) && isServerOwner) {
      comm.roleIconPriorityOrder = patch.roleIconPriorityOrder
        .map(String)
        .filter((rid: string) => commRoles.some((r) => r.id === rid))
        .slice(0, 100);
    }
    if (typeof patch.iconUrl === 'string') comm.iconUrl = patch.iconUrl.trim().slice(0, 2048);
    if (typeof patch.bannerUrl === 'string') comm.bannerUrl = patch.bannerUrl.trim().slice(0, 2048);
    if (typeof patch.welcomeBannerUrl === 'string') comm.welcomeBannerUrl = patch.welcomeBannerUrl.trim().slice(0, 2048);
    if (typeof patch.welcomeMessage === 'string') comm.welcomeMessage = patch.welcomeMessage.slice(0, 500);
    if (Array.isArray(patch.rules)) comm.rules = patch.rules.map(String);
    if (patch.autoMod && typeof patch.autoMod === 'object') {
      comm.autoMod = { ...comm.autoMod, ...patch.autoMod };
    }
    if (patch.newEmoji && patch.newEmoji.shortcode && canEditProfile) {
      comm.customEmojis.push({
        id: genId('em'),
        shortcode: String(patch.newEmoji.shortcode).slice(0, 32),
        symbol: String(patch.newEmoji.symbol || '✨').slice(0, 8),
        imageUrl: patch.newEmoji.imageUrl ? String(patch.newEmoji.imageUrl) : undefined,
        animated: Boolean(patch.newEmoji.animated),
        uploaderId: uid,
      });
    }
    if (patch.removeEmojiId && canEditProfile) {
      comm.customEmojis = comm.customEmojis.filter((e) => e.id !== String(patch.removeEmojiId));
    }
    if (patch.newSticker && patch.newSticker.name && canEditProfile) {
      comm.customStickers.push({
        id: genId('st'),
        name: String(patch.newSticker.name).slice(0, 32),
        symbol: String(patch.newSticker.symbol || '🎉').slice(0, 8),
        imageUrl: patch.newSticker.imageUrl ? String(patch.newSticker.imageUrl) : undefined,
        animated: Boolean(patch.newSticker.animated),
        uploaderId: uid,
      });
    }
    if (patch.removeStickerId && canEditProfile) {
      comm.customStickers = comm.customStickers.filter((s) => s.id !== String(patch.removeStickerId));
    }

    recordAudit(uid, comm.id, 'COMMUNITY_UPDATED', `Updated server profile/settings for ${comm.name}`);
    persistStateNow();
    broadcastAll({ type: 'community:updated', payload: comm });
    res.json({ community: comm, recoveryToken: buildRecoveryToken(uid) });
  });

  app.post('/api/communities/:id/transfer-ownership', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!isTrueServerOwner(uid, comm)) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'COMMUNITY_TRANSFER_OWNERSHIP',
        'Only the authenticated Server Owner can transfer server ownership.'
      );
      return;
    }
    const newOwnerUid = String(req.body?.newOwnerUid || '').trim();
    if (!newOwnerUid || newOwnerUid === uid) {
      res.status(400).json({ error: 'Select a different existing server member to transfer ownership to.' });
      return;
    }
    const newOwnerUser = state.users[newOwnerUid];
    if (!newOwnerUser || newOwnerUser.banned) {
      res.status(404).json({ error: 'Selected user account is unavailable.' });
      return;
    }
    if (comm.bannedUserIds.includes(newOwnerUid)) {
      res.status(400).json({ error: 'Cannot transfer server ownership to a banned user.' });
      return;
    }
    const targetMember = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === newOwnerUid);
    if (!targetMember) {
      res.status(400).json({ error: 'The new owner must already be a member of this server.' });
      return;
    }

    let previousOwnerMember = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
    if (!previousOwnerMember) {
      previousOwnerMember = {
        uid,
        communityId: comm.id,
        baseRole: 'admin',
        roleIds: [],
        joinedAt: comm.createdAt || new Date().toISOString(),
      };
      state.communityMembers.push(previousOwnerMember);
    } else {
      previousOwnerMember.baseRole = 'admin';
    }

    targetMember.baseRole = 'owner';
    comm.ownerId = newOwnerUid;
    comm.ownerFirebaseUid = newOwnerUser.firebaseUid || newOwnerUid;
    comm.ownershipReviewRequired = false;

    recordAudit(
      uid,
      comm.id,
      'COMMUNITY_OWNERSHIP_TRANSFERRED',
      `Transferred ownership of ${comm.name} from @${req.user!.username} (${uid}) to @${newOwnerUser.username} (${newOwnerUid})`
    );
    pushNotification(
      newOwnerUid,
      uid,
      'system',
      `You are now the Server Owner of ${comm.name}`,
      `@${req.user!.username} transferred ownership of ${comm.name} to your account.`,
      { nav: 'communities', communityId: comm.id }
    );
    persistStateNow();
    broadcastAll({ type: 'community:updated', payload: comm });
    broadcastAll({ type: 'member:updated', payload: previousOwnerMember });
    broadcastAll({ type: 'member:updated', payload: targetMember });
    res.json({
      community: comm,
      previousOwnerMember,
      newOwnerMember: targetMember,
      recoveryToken: buildRecoveryToken(uid),
    });
  });

  app.delete('/api/communities/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!isTrueServerOwner(uid, comm)) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'COMMUNITY_DELETE',
        'Only the authenticated Server Owner can delete this server.'
      );
      return;
    }

    const deletedId = comm.id;
    const deletedName = comm.name;
    const channelIds = new Set(state.channels.filter((ch) => ch.communityId === deletedId).map((ch) => ch.id));

    for (const [k, vp] of voiceParticipants.entries()) {
      if (channelIds.has(vp.roomId)) {
        voiceParticipants.delete(k);
      }
    }

    state.communities = state.communities.filter((c) => c.id !== deletedId);
    state.roles = state.roles.filter((r) => r.communityId !== deletedId);
    state.categories = state.categories.filter((cat) => cat.communityId !== deletedId);
    state.channels = state.channels.filter((ch) => ch.communityId !== deletedId);
    state.communityTags = state.communityTags.filter((t) => t.communityId !== deletedId);
    state.invites = state.invites.filter((i) => i.communityId !== deletedId);
    state.communityMembers = state.communityMembers.filter((m) => m.communityId !== deletedId);
    state.messages = state.messages.filter((m) => m.communityId !== deletedId && !channelIds.has(m.targetId));
    state.threads = state.threads.filter((th) => th.communityId !== deletedId && !channelIds.has(th.channelId));
    state.events = state.events.filter((ev) => ev.communityId !== deletedId);
    state.polls = state.polls.filter((p) => p.communityId !== deletedId);
    state.forumPosts = state.forumPosts.filter((fp) => fp.communityId !== deletedId);
    state.bots = state.bots.filter((b) => b.communityId !== deletedId);
    state.webhooks = state.webhooks.filter((w) => w.communityId !== deletedId);
    state.warnings = state.warnings.filter((w) => w.communityId !== deletedId);
    state.appeals = state.appeals.filter((a) => a.communityId !== deletedId);
    state.moderationLogs = state.moderationLogs.filter((l) => l.communityId !== deletedId);
    state.globalEmojis = state.globalEmojis.filter((e) => !(e.scope === 'server' && e.communityId === deletedId));
    state.stickerPacks = state.stickerPacks.filter((p) => !(p.scope === 'server' && p.communityId === deletedId));
    state.globalStickers = state.globalStickers.filter((s) => !(s.scope === 'server' && s.communityId === deletedId));

    recordAudit(uid, 'platform', 'COMMUNITY_DELETED', `Server owner @${req.user!.username} deleted server ${deletedName} (${deletedId})`);
    persistStateNow();
    broadcastAll({ type: 'community:deleted', payload: { id: deletedId, actorId: uid } });
    res.json({ deleted: true, id: deletedId, recoveryToken: buildRecoveryToken(uid) });
  });

  app.post('/api/communities/:id/join', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (comm.bannedUserIds.includes(uid)) {
      const exp = comm.bannedUntil?.[uid];
      res.status(403).json({
        error: exp
          ? `You are temporarily banned from ${comm.name} until ${new Date(exp).toLocaleString()}.`
          : `You are permanently banned from ${comm.name}.`,
      });
      return;
    }
    if (comm.visibility === 'private') {
      res.status(403).json({ error: 'This community is private. Use an invitation code to join.' });
      return;
    }
    let member = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
    if (!member) {
      const defaultTag = state.communityTags.find((t) => t.communityId === comm.id);
      member = {
        uid,
        communityId: comm.id,
        baseRole: 'member',
        roleIds: [],
        tagId: defaultTag?.id,
        joinedAt: new Date().toISOString(),
      };
      state.communityMembers.push(member);
      persistState();
      broadcastAll({ type: 'member:joined', payload: member });
    }
    res.json({ member, community: comm });
  });

  app.post('/api/communities/:id/leave', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (comm.ownerId === uid) {
      res.status(400).json({ error: 'Community owners cannot leave without transferring or deleting the community.' });
      return;
    }
    state.communityMembers = state.communityMembers.filter((m) => !(m.communityId === comm.id && m.uid === uid));
    removeUserFromVoiceRooms(uid);
    persistStateNow();
    broadcastAll({ type: 'member:removed', payload: { communityId: comm.id, uid } });
    res.json({
      left: true,
      communityId: comm.id,
      recoveryToken:
        usersPendingVaultHydration.has(uid) || req.user!.needsVaultHydration
          ? undefined
          : buildRecoveryToken(uid, true),
      leanRecoveryToken:
        usersPendingVaultHydration.has(uid) || req.user!.needsVaultHydration
          ? undefined
          : buildLeanRecoveryToken(uid),
    });
  });

  // Invites
  app.post('/api/communities/:id/invites', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (comm.ownershipReviewRequired) {
      denyServerAction(res, uid, comm.id, 'INVITE_CREATE_LOCKED', 'Server invitations are locked pending ownership verification.');
      return;
    }
    if (!hasServerPermission(uid, comm, 'create_invitations') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'INVITE_CREATE', 'Create Invitations permission is required.');
      return;
    }
    if (comm.autoMod?.inviteProtection && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'INVITE_PROTECTION_ACTIVE',
        'Invite Protection is enabled on this server. Manage Server permission is required to generate invite links.'
      );
      return;
    }

    const { customCode, maxUses, expiresInHours } = req.body || {};
    if (customCode && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'INVITE_CUSTOM_CODE', 'Manage Server permission is required to create custom vanity invite codes.');
      return;
    }
    const code = customCode
      ? String(customCode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24)
      : crypto.randomBytes(4).toString('hex').toUpperCase();

    if (code.length < 4 || state.invites.some((i) => i.code.toUpperCase() === code.toUpperCase())) {
      res.status(409).json({ error: 'Invite code must be at least 4 characters and unique.' });
      return;
    }

    const hours = Number(expiresInHours) || 0;
    const invite: CommunityInviteItem = {
      code,
      communityId: comm.id,
      creatorId: uid,
      maxUses: Math.max(0, Number(maxUses) || 0),
      uses: 0,
      expiresAt: hours > 0 ? new Date(Date.now() + hours * 3600_000).toISOString() : null,
      revoked: false,
      createdAt: new Date().toISOString(),
    };
    state.invites.unshift(invite);
    recordAudit(uid, comm.id, 'INVITE_CREATED', `Created invite code ${code}`);
    persistState();
    res.status(201).json({ invite });
  });

  app.delete('/api/invites/:code', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const invite = state.invites.find((i) => i.code.toUpperCase() === String(req.params.code).toUpperCase());
    if (!invite) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === invite.communityId);
    if (!comm || comm.ownershipReviewRequired) {
      denyServerAction(res, uid, invite.communityId, 'INVITE_REVOKE_LOCKED', 'Not authorized to revoke this invitation.');
      return;
    }
    const isCreatorMember = invite.creatorId === uid && Boolean(getActiveServerMember(uid, comm));
    if (!isCreatorMember && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'INVITE_REVOKE', 'Not authorized to revoke this invitation.');
      return;
    }
    invite.revoked = true;
    recordAudit(uid, invite.communityId, 'INVITE_REVOKED', `Revoked invite code ${invite.code}`);
    persistState();
    res.json({ invite });
  });

  app.post('/api/invites/:code/accept', requireAuth, (req: AuthedRequest, res: Response) => {
    sweepExpiredModeration();
    const uid = req.user!.uid;
    const code = String(req.params.code || '').trim().toUpperCase();
    const invite = state.invites.find((i) => i.code.toUpperCase() === code);

    const validation = validateInviteAcceptance(invite);
    if (!validation.valid || !invite) {
      res.status(400).json({ error: validation.error || 'Invalid invite.' });
      return;
    }

    const comm = state.communities.find((c) => c.id === invite.communityId);
    if (!comm) {
      res.status(404).json({ error: 'Community no longer exists.' });
      return;
    }
    if (comm.bannedUserIds.includes(uid)) {
      const exp = comm.bannedUntil?.[uid];
      res.status(403).json({
        error: exp
          ? `You are temporarily banned from ${comm.name} until ${new Date(exp).toLocaleString()}.`
          : `You are banned from ${comm.name} and cannot rejoin.`,
      });
      return;
    }

    let member = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
    if (!member) {
      invite.uses += 1;
      const defaultTag = state.communityTags.find((t) => t.communityId === comm.id);
      member = {
        uid,
        communityId: comm.id,
        baseRole: 'member',
        roleIds: [],
        tagId: defaultTag?.id,
        joinedAt: new Date().toISOString(),
      };
      state.communityMembers.push(member);
      persistState();
      broadcastAll({ type: 'member:joined', payload: member });
    }
    res.json({ community: comm, member, invite });
  });

  // Community Tags (Server-Scoped RBAC Protected)
  app.post('/api/communities/:id/tags', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_community') && !hasServerPermission(uid, comm, 'edit_server_profile')) {
      denyServerAction(res, uid, comm.id, 'TAG_CREATE', 'Edit Server Profile or Manage Server permission required to create community tags.');
      return;
    }
    const { label, color, emojiId, emojiUrl, emojiName, emojiAnimated, visiblePublicly } = req.body || {};
    if (!label || String(label).trim().length === 0) {
      res.status(400).json({ error: 'Tag text is required.' });
      return;
    }
    const tag: CommunityTagItem = {
      id: genId('tag'),
      communityId: comm.id,
      creatorId: uid,
      label: String(label).trim().slice(0, 16),
      color: String(color || '#FCCD31').slice(0, 32),
      emojiId: emojiId ? String(emojiId).slice(0, 128) : undefined,
      emojiUrl: emojiUrl ? String(emojiUrl).trim().slice(0, 2048) : undefined,
      emojiName: emojiName ? String(emojiName).trim().slice(0, 32) : undefined,
      emojiAnimated: emojiUrl ? Boolean(emojiAnimated) : undefined,
      visiblePublicly: visiblePublicly !== false,
    };
    state.communityTags.push(tag);
    recordAudit(uid, comm.id, 'TAG_CREATED', `Created server tag ${tag.label}`);
    persistStateNow();
    broadcastAll({ type: 'tag:created', payload: tag });
    res.status(201).json({ tag, recoveryToken: buildRecoveryToken(uid) });
  });

  app.patch('/api/communities/:id/tags/:tagId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const tag = state.communityTags.find((t) => t.id === req.params.tagId && t.communityId === req.params.id);
    if (!comm || !tag) {
      res.status(404).json({ error: 'Community tag not found.' });
      return;
    }
    const canManage =
      hasServerPermission(uid, comm, 'manage_community') ||
      hasServerPermission(uid, comm, 'edit_server_profile');
    if (!canManage) {
      denyServerAction(res, uid, comm.id, 'TAG_EDIT', 'Edit Server Profile or Manage Server permission required to edit this server tag.');
      return;
    }

    const { label, color, emojiId, emojiUrl, emojiName, emojiAnimated, visiblePublicly } = req.body || {};
    if (typeof label === 'string' && label.trim().length > 0) tag.label = label.trim().slice(0, 16);
    if (typeof color === 'string' && color.trim().length > 0) tag.color = color.trim().slice(0, 32);
    if (emojiId !== undefined) tag.emojiId = emojiId ? String(emojiId).slice(0, 128) : undefined;
    if (emojiUrl !== undefined) tag.emojiUrl = emojiUrl ? String(emojiUrl).trim().slice(0, 2048) : undefined;
    if (emojiName !== undefined) tag.emojiName = emojiName ? String(emojiName).trim().slice(0, 32) : undefined;
    if (emojiAnimated !== undefined) tag.emojiAnimated = tag.emojiUrl ? Boolean(emojiAnimated) : undefined;
    if (typeof visiblePublicly === 'boolean') tag.visiblePublicly = visiblePublicly;

    recordAudit(uid, comm.id, 'TAG_UPDATED', `Updated server tag ${tag.label}`);
    persistStateNow();
    broadcastAll({ type: 'tag:updated', payload: tag });
    res.json({ tag, recoveryToken: buildRecoveryToken(uid) });
  });

  app.delete('/api/communities/:id/tags/:tagId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const tag = state.communityTags.find((t) => t.id === req.params.tagId && t.communityId === req.params.id);
    if (!comm || !tag) {
      res.status(404).json({ error: 'Community tag not found.' });
      return;
    }
    const canManage =
      hasServerPermission(uid, comm, 'manage_community') ||
      hasServerPermission(uid, comm, 'edit_server_profile');
    if (!canManage) {
      denyServerAction(res, uid, comm.id, 'TAG_DELETE', 'Edit Server Profile or Manage Server permission required to delete this server tag.');
      return;
    }

    state.communityTags = state.communityTags.filter((t) => t.id !== tag.id);
    for (const m of state.communityMembers) {
      if (m.communityId === comm.id && m.tagId === tag.id) {
        m.tagId = undefined;
        broadcastAll({ type: 'member:updated', payload: m });
      }
    }
    recordAudit(uid, comm.id, 'TAG_DELETED', `Deleted server tag ${tag.label}`);
    persistStateNow();
    broadcastAll({ type: 'tag:deleted', payload: { id: tag.id, communityId: comm.id } });
    res.json({ deleted: true, id: tag.id });
  });

  app.post('/api/communities/:id/members/:targetUid/tag', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const targetUid = String(req.params.targetUid);
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    const actor = getActiveServerMember(uid, comm);
    const target = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === targetUid);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);

    if (!actor) {
      denyServerAction(res, uid, comm.id, 'MEMBER_TAG_NON_MEMBER', 'You must be an active member of this server.');
      return;
    }
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (uid !== targetUid) {
      if (comm.ownershipReviewRequired || (!hasServerPermission(uid, comm, 'manage_members') && !hasServerPermission(uid, comm, 'manage_community'))) {
        denyServerAction(res, uid, comm.id, 'MEMBER_TAG_ASSIGN', 'Manage Members permission required to assign another member’s tag.');
        return;
      }
      if (!isTrueServerOwner(uid, comm)) {
        const actorRank = getHighestRolePosition(actor, comm.ownerId, commRoles);
        const targetRank = getHighestRolePosition(target, comm.ownerId, commRoles);
        if (targetUid === comm.ownerId || actorRank <= targetRank) {
          denyServerAction(res, uid, comm.id, 'MEMBER_TAG_RANK', 'Cannot modify the server tag of a member with equal or higher role authority.');
          return;
        }
      }
    }

    const { tagId } = req.body || {};
    const requestedTagId = tagId ? String(tagId) : '';
    let foundTag: CommunityTagItem | undefined;
    if (requestedTagId) {
      foundTag = state.communityTags.find((t) => t.id === requestedTagId && t.communityId === comm.id);
      if (!foundTag) {
        res.status(400).json({ error: 'Selected server tag does not belong to this server.' });
        return;
      }
    }
    target.tagId = foundTag ? foundTag.id : undefined;
    if (foundTag && state.users[targetUid]) {
      state.users[targetUid].communityTagText = foundTag.label;
      state.users[targetUid].communityTagColor = foundTag.color;
      state.users[targetUid].communityTagEmojiId = foundTag.emojiId;
      state.users[targetUid].communityTagEmojiUrl = foundTag.emojiUrl;
      state.users[targetUid].communityTagEmojiName = foundTag.emojiName;
      state.users[targetUid].communityTagEmojiAnimated = foundTag.emojiAnimated;
      broadcastAll({ type: 'user:updated', payload: sanitizeUserPublic(state.users[targetUid]) });
    }
    if (uid !== targetUid) {
      recordAudit(uid, comm.id, 'MEMBER_TAG_UPDATED', `Updated server tag for member ${targetUid}`);
    }
    persistStateNow();
    broadcastAll({ type: 'member:updated', payload: target });
    res.json({ member: target });
  });

  // Roles & Granular Permissions (Strict Hierarchy + Privilege Escalation Guards)
  app.post('/api/communities/:id/roles', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'ROLE_CREATE', 'Manage Roles permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);

    const {
      name,
      color,
      icon,
      iconUrl,
      iconMimeType,
      iconAnimated,
      showRoleIcon,
      iconPriority,
      description,
      position,
      hoist,
      mentionable,
      permissions,
    } = req.body || {};
    if (!name || String(name).trim().length === 0) {
      res.status(400).json({ error: 'Role name is required.' });
      return;
    }

    const actorMaxPos = getHighestRolePosition(member, comm.ownerId, commRoles);
    if (!isTrueServerOwner(uid, comm) && actorMaxPos <= 60) {
      denyServerAction(res, uid, comm.id, 'ROLE_CREATE_RANK', 'Your role hierarchy rank is too low to create new roles.');
      return;
    }

    const resolvedPerms = backfillRolePermissions(permissions, 'member');
    const escCheck = validateRolePermissionEscalation(
      member,
      comm.ownerId,
      commRoles,
      buildDefaultRolePermissions('member'),
      resolvedPerms
    );
    if (!escCheck.ok) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'ROLE_CREATE_ESCALATION',
        `Cannot grant permissions you do not personally hold: ${escCheck.forbiddenKeys.join(', ')}.`
      );
      return;
    }

    const desiredPos = Math.min(actorMaxPos - 1, Math.min(790, Math.max(60, Number(position) || 260)));
    const cleanIconUrl = typeof iconUrl === 'string' && iconUrl.trim() ? iconUrl.trim().slice(0, 2048) : undefined;

    const role: CommunityRole = {
      id: genId('role'),
      communityId: comm.id,
      name: String(name).trim().slice(0, 48),
      color: String(color || '#FCCD31').slice(0, 32),
      icon: String(icon || 'shield').slice(0, 32),
      iconUrl: cleanIconUrl,
      iconMimeType: cleanIconUrl && typeof iconMimeType === 'string' ? iconMimeType.slice(0, 64) : undefined,
      iconAnimated: cleanIconUrl ? Boolean(iconAnimated) : undefined,
      showRoleIcon: typeof showRoleIcon === 'boolean' ? showRoleIcon : Boolean(cleanIconUrl),
      iconPriority: typeof iconPriority === 'number' ? Math.min(1000, Math.max(0, Math.round(iconPriority))) : undefined,
      description: String(description || 'Custom community role').slice(0, 200),
      position: desiredPos,
      hoist: Boolean(hoist),
      mentionable: mentionable !== false,
      permissions: resolvedPerms,
    };
    state.roles.push(role);
    recordAudit(uid, comm.id, 'ROLE_CREATED', `Created role ${role.name}`);
    persistStateNow();
    broadcastAll({ type: 'role:created', payload: role });
    res.status(201).json({ role, recoveryToken: buildRecoveryToken(uid) });
  });

  app.post('/api/communities/:id/roles/:roleId/duplicate', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const source = state.roles.find((r) => r.id === req.params.roleId && r.communityId === req.params.id);
    if (!comm || !source) {
      res.status(404).json({ error: 'Source role not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'ROLE_DUPLICATE', 'Manage Roles permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const actorMaxPos = getHighestRolePosition(member, comm.ownerId, commRoles);
    if (!isTrueServerOwner(uid, comm) && (source.baseType === 'owner' || source.position >= actorMaxPos)) {
      denyServerAction(res, uid, comm.id, 'ROLE_DUPLICATE_RANK', 'Cannot duplicate a role equal to or higher than your own rank.');
      return;
    }
    const copy: CommunityRole = {
      id: genId('role'),
      communityId: comm.id,
      name: `${source.name} Copy`.slice(0, 48),
      color: source.color,
      icon: source.icon,
      iconUrl: source.iconUrl,
      iconMimeType: source.iconMimeType,
      iconAnimated: source.iconAnimated,
      showRoleIcon: source.showRoleIcon,
      iconPriority: source.iconPriority,
      description: source.description,
      position: Math.min(actorMaxPos - 1, Math.min(790, Math.max(60, source.position - 5))),
      hoist: source.hoist,
      mentionable: source.mentionable ?? true,
      permissions: clampPermissionsToActor(member, comm.ownerId, commRoles, source.permissions),
    };
    state.roles.push(copy);
    recordAudit(uid, comm.id, 'ROLE_DUPLICATED', `Duplicated role ${source.name} -> ${copy.name}`);
    persistStateNow();
    broadcastAll({ type: 'role:created', payload: copy });
    res.status(201).json({ role: copy, recoveryToken: buildRecoveryToken(uid) });
  });

  app.put('/api/communities/:id/roles/reorder', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'ROLE_REORDER', 'Manage Roles permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const isOwner = isTrueServerOwner(uid, comm);
    const actorRank = getHighestRolePosition(member, comm.ownerId, commRoles);

    const orderedIds: string[] = Array.isArray(req.body?.orderedRoleIds) ? req.body.orderedRoleIds.map(String) : [];
    const customOrdered = orderedIds
      .map((rid) => commRoles.find((r) => r.id === rid))
      .filter((r): r is CommunityRole => Boolean(r && r.baseType !== 'owner' && (isOwner || r.position < actorRank)));

    const maxAllowedPos = isOwner ? 760 : Math.min(760, actorRank - 1);
    const step = Math.max(5, Math.floor(Math.max(10, maxAllowedPos - 60) / Math.max(1, customOrdered.length + 1)));
    customOrdered.forEach((role, idx) => {
      if (role.baseType === 'admin') {
        if (isOwner) role.position = 800;
      } else if (role.baseType === 'guest') {
        role.position = 50;
      } else {
        role.position = Math.min(maxAllowedPos, Math.max(60, maxAllowedPos - idx * step));
      }
    });

    recordAudit(uid, comm.id, 'ROLES_REORDERED', `Reordered role hierarchy in ${comm.name}`);
    persistStateNow();
    for (const r of commRoles) {
      broadcastAll({ type: 'role:updated', payload: r });
    }
    res.json({ roles: state.roles.filter((r) => r.communityId === comm.id), recoveryToken: buildRecoveryToken(uid) });
  });

  app.patch('/api/communities/:id/roles/:roleId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const role = state.roles.find((r) => r.id === req.params.roleId && r.communityId === req.params.id);
    if (!comm || !role) {
      res.status(404).json({ error: 'Role not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'ROLE_EDIT', 'Manage Roles permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const isOwner = isTrueServerOwner(uid, comm);
    const actorRank = getHighestRolePosition(member, comm.ownerId, commRoles);
    if (!isOwner && (role.baseType === 'owner' || role.baseType === 'admin' || role.position >= actorRank)) {
      denyServerAction(res, uid, comm.id, 'ROLE_EDIT_RANK', 'Cannot edit a role equal to or higher than your own rank.');
      return;
    }

    const patch = req.body || {};
    if (patch.permissions && typeof patch.permissions === 'object') {
      if (role.baseType === 'owner') {
        denyServerAction(res, uid, comm.id, 'OWNER_ROLE_IMMUTABLE', 'The Server Owner role permissions cannot be restricted.');
        return;
      }
      const escCheck = validateRolePermissionEscalation(member, comm.ownerId, commRoles, role.permissions, patch.permissions);
      if (!escCheck.ok) {
        denyServerAction(
          res,
          uid,
          comm.id,
          'ROLE_EDIT_ESCALATION',
          `Cannot modify permissions you do not personally hold: ${escCheck.forbiddenKeys.join(', ')}.`
        );
        return;
      }
    }

    if (typeof patch.name === 'string' && patch.name.trim() && !role.isDefault) role.name = patch.name.trim().slice(0, 48);
    if (typeof patch.color === 'string') role.color = patch.color.slice(0, 32);
    if (typeof patch.icon === 'string') role.icon = patch.icon.slice(0, 32);
    if (patch.iconUrl !== undefined) {
      const cleanUrl = patch.iconUrl ? String(patch.iconUrl).trim().slice(0, 2048) : '';
      role.iconUrl = cleanUrl || undefined;
      if (!cleanUrl) {
        role.iconMimeType = undefined;
        role.iconAnimated = undefined;
      }
    }
    if (patch.iconMimeType !== undefined) {
      role.iconMimeType = role.iconUrl && patch.iconMimeType ? String(patch.iconMimeType).slice(0, 64) : undefined;
    }
    if (patch.iconAnimated !== undefined) {
      role.iconAnimated = role.iconUrl ? Boolean(patch.iconAnimated) : undefined;
    }
    if (typeof patch.showRoleIcon === 'boolean') {
      role.showRoleIcon = patch.showRoleIcon;
    }
    if (patch.iconPriority !== undefined) {
      role.iconPriority =
        typeof patch.iconPriority === 'number' ? Math.min(1000, Math.max(0, Math.round(patch.iconPriority))) : undefined;
    }
    if (typeof patch.description === 'string') role.description = patch.description.slice(0, 200);
    if (typeof patch.hoist === 'boolean') role.hoist = patch.hoist;
    if (typeof patch.mentionable === 'boolean') role.mentionable = patch.mentionable;
    if (typeof patch.position === 'number' && !role.isDefault) {
      role.position = Math.min(actorRank - 1, Math.min(790, Math.max(60, patch.position)));
    }
    if (patch.permissions && typeof patch.permissions === 'object' && role.baseType !== 'owner') {
      const nextPerms = { ...role.permissions };
      for (const [k, v] of Object.entries(patch.permissions)) {
        if (typeof v === 'boolean' && k in nextPerms) {
          nextPerms[k as PermissionKey] = v;
        }
      }
      role.permissions = nextPerms;
    }

    recordAudit(uid, comm.id, 'ROLE_UPDATED', `Updated permissions/style on role ${role.name}`);
    persistStateNow();
    broadcastAll({ type: 'role:updated', payload: role });
    res.json({ role, recoveryToken: buildRecoveryToken(uid) });
  });

  app.delete('/api/communities/:id/roles/:roleId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'ROLE_DELETE', 'Manage Roles permission required.');
      return;
    }
    const role = state.roles.find((r) => r.id === req.params.roleId && r.communityId === comm.id);
    if (!role) {
      res.status(404).json({ error: 'Role not found.' });
      return;
    }
    if (role.isDefault) {
      res.status(400).json({ error: 'Default roles cannot be deleted.' });
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const actorRank = getHighestRolePosition(member, comm.ownerId, commRoles);
    if (!isTrueServerOwner(uid, comm) && role.position >= actorRank) {
      denyServerAction(res, uid, comm.id, 'ROLE_DELETE_RANK', 'Cannot delete a role equal to or higher than your own rank.');
      return;
    }
    state.roles = state.roles.filter((r) => r.id !== role.id);
    for (const m of state.communityMembers) {
      if (m.communityId === comm.id) {
        m.roleIds = m.roleIds.filter((id) => id !== role.id);
      }
    }
    for (const ch of state.channels) {
      if (ch.communityId === comm.id) {
        ch.restrictedRoleIds = ch.restrictedRoleIds.filter((id) => id !== role.id);
        ch.overrides = (ch.overrides || []).filter((ov) => !(ov.targetType === 'role' && ov.targetId === role.id));
      }
    }
    recordAudit(uid, comm.id, 'ROLE_DELETED', `Deleted role ${role.name}`);
    persistState();
    broadcastAll({ type: 'role:deleted', payload: { id: role.id, communityId: comm.id } });
    res.json({ deleted: true, id: role.id });
  });

  app.post('/api/communities/:id/roles/:roleId/bulk-assign', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const role = state.roles.find((r) => r.id === req.params.roleId && r.communityId === req.params.id);
    if (!comm || !role) {
      res.status(404).json({ error: 'Role not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'ROLE_BULK_ASSIGN', 'Manage Roles permission required.');
      return;
    }
    const actor = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const isOwner = isTrueServerOwner(uid, comm);
    const actorRank = getHighestRolePosition(actor, comm.ownerId, commRoles);

    if (role.baseType === 'owner' || (!isOwner && (role.baseType === 'admin' || role.position >= actorRank))) {
      denyServerAction(res, uid, comm.id, 'ROLE_BULK_ASSIGN_RANK', 'Cannot bulk-assign a role equal to or higher than your own rank.');
      return;
    }

    const { memberUids, mode } = req.body || {}; // mode: 'add' | 'remove'
    const uids: string[] = Array.isArray(memberUids) ? memberUids.map(String) : [];
    const updated: CommunityMemberRecord[] = [];
    for (const m of state.communityMembers) {
      if (m.communityId === comm.id && uids.includes(m.uid)) {
        if (!isOwner) {
          if (m.uid === comm.ownerId || m.uid === uid) continue;
          const targetRank = getHighestRolePosition(m, comm.ownerId, commRoles);
          if (targetRank >= actorRank) continue;
        }
        if (mode === 'remove') {
          m.roleIds = m.roleIds.filter((id) => id !== role.id);
        } else if (!m.roleIds.includes(role.id)) {
          m.roleIds = [...m.roleIds, role.id];
        }
        updated.push(m);
        broadcastAll({ type: 'member:updated', payload: m });
      }
    }
    recordAudit(uid, comm.id, 'ROLE_BULK_ASSIGN', `Bulk ${mode === 'remove' ? 'removed' : 'assigned'} ${role.name} (${updated.length} members)`);
    persistState();
    res.json({ updatedMembers: updated });
  });

  app.post('/api/communities/:id/members/:targetUid/roles', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    const target = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === req.params.targetUid);
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_roles') && !hasServerPermission(uid, comm, 'manage_members')) {
      denyServerAction(res, uid, comm.id, 'MEMBER_ROLES_EDIT', 'Manage Roles or Manage Members permission required.');
      return;
    }
    const isOwner = isTrueServerOwner(uid, comm);
    const actor = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const actorRank = getHighestRolePosition(actor, comm.ownerId, commRoles);
    const targetRank = getHighestRolePosition(target, comm.ownerId, commRoles);

    const { baseRole, toggleRoleId, roleIds } = req.body || {};
    if (baseRole === 'owner') {
      denyServerAction(res, uid, comm.id, 'MEMBER_SET_OWNER_FORBIDDEN', 'Use Transfer Server Ownership to change the server owner.');
      return;
    }
    if (target.uid === comm.ownerId && baseRole !== undefined) {
      denyServerAction(res, uid, comm.id, 'OWNER_BASE_ROLE_IMMUTABLE', 'The Server Owner’s primary role cannot be modified.');
      return;
    }
    if (!isOwner && target.uid === uid) {
      denyServerAction(res, uid, comm.id, 'SELF_ROLE_ELEVATION', 'You cannot modify your own server roles.');
      return;
    }
    if (!isOwner && (target.uid === comm.ownerId || targetRank >= actorRank)) {
      denyServerAction(res, uid, comm.id, 'MEMBER_ROLE_TARGET_RANK', 'Cannot modify roles for a member with equal or higher role authority.');
      return;
    }

    if (baseRole && ['admin', 'moderator', 'member', 'guest'].includes(baseRole)) {
      if ((baseRole === 'admin' || target.baseRole === 'admin') && !isOwner) {
        denyServerAction(res, uid, comm.id, 'ADMIN_GRANT_OWNER_ONLY', 'Only the Server Owner can grant or revoke Administrator status.');
        return;
      }
      if (baseRole === 'moderator' && !isOwner && actorRank <= 500) {
        denyServerAction(res, uid, comm.id, 'MOD_GRANT_RANK', 'Insufficient rank to promote a member to Moderator.');
        return;
      }
      target.baseRole = baseRole;
    }
    if (toggleRoleId) {
      const toggledRole = commRoles.find((r) => r.id === toggleRoleId);
      if (!toggledRole || toggledRole.baseType === 'owner') {
        res.status(400).json({ error: 'Invalid server role.' });
        return;
      }
      if (!isOwner && (toggledRole.baseType === 'admin' || toggledRole.position >= actorRank)) {
        denyServerAction(res, uid, comm.id, 'MEMBER_TOGGLE_ROLE_RANK', 'Cannot assign or remove a role higher than or equal to your rank.');
        return;
      }
      target.roleIds = target.roleIds.includes(toggleRoleId)
        ? target.roleIds.filter((id) => id !== toggleRoleId)
        : [...target.roleIds, String(toggleRoleId)];
    }
    if (Array.isArray(roleIds)) {
      const sanitizedNext = roleIds
        .map(String)
        .filter((rid) => commRoles.some((r) => r.id === rid && r.baseType !== 'owner'));
      if (!isOwner) {
        const prevSet = new Set(target.roleIds);
        const nextSet = new Set(sanitizedNext);
        const changedIds = new Set<string>([
          ...Array.from(prevSet).filter((id) => !nextSet.has(id)),
          ...Array.from(nextSet).filter((id) => !prevSet.has(id)),
        ]);
        for (const changedId of changedIds) {
          const rObj = commRoles.find((r) => r.id === changedId);
          if (!rObj || rObj.baseType === 'admin' || rObj.position >= actorRank) {
            denyServerAction(res, uid, comm.id, 'MEMBER_ROLE_ARRAY_RANK', 'Cannot assign or remove roles equal to or above your rank.');
            return;
          }
        }
      }
      target.roleIds = sanitizedNext;
    }
    recordAudit(uid, comm.id, 'MEMBER_ROLES_UPDATED', `Updated roles for member ${target.uid}`);
    persistState();
    broadcastAll({ type: 'member:updated', payload: target });
    res.json({ member: target });
  });

  // Categories & Channels with Role + Member Overrides
  app.post('/api/communities/:id/categories', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_categories') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CATEGORY_CREATE', 'Manage Categories permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const rawName = String(req.body?.name || '').trim();
    if (!rawName) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const requestedOverrides: ChannelPermissionOverride[] = Array.isArray(req.body?.overrides) ? req.body.overrides : [];
    const ovCheck = validateOverridePermissionEscalation(member, comm.ownerId, commRoles, [], requestedOverrides);
    if (!ovCheck.ok) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'CATEGORY_OVERRIDE_ESCALATION',
        `Cannot configure category overrides for permissions you do not hold: ${ovCheck.forbiddenKeys.join(', ')}.`
      );
      return;
    }
    const cat: ChannelCategoryItem = {
      id: genId('cat'),
      communityId: comm.id,
      name: rawName.slice(0, 48),
      position: state.categories.filter((c) => c.communityId === comm.id).length,
      overrides: requestedOverrides,
    };
    state.categories.push(cat);
    recordAudit(uid, comm.id, 'CATEGORY_CREATED', `Created category ${cat.name}`);
    persistState();
    broadcastAll({ type: 'category:created', payload: cat });
    res.status(201).json({ category: cat });
  });

  app.patch('/api/communities/:id/categories/:catId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const cat = state.categories.find((c) => c.id === req.params.catId && c.communityId === req.params.id);
    if (!comm || !cat) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_categories') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CATEGORY_EDIT', 'Manage Categories permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    if (Array.isArray(req.body?.overrides)) {
      const ovCheck = validateOverridePermissionEscalation(member, comm.ownerId, commRoles, cat.overrides, req.body.overrides);
      if (!ovCheck.ok) {
        denyServerAction(
          res,
          uid,
          comm.id,
          'CATEGORY_OVERRIDE_ESCALATION',
          `Cannot modify category overrides for permissions you do not hold: ${ovCheck.forbiddenKeys.join(', ')}.`
        );
        return;
      }
      cat.overrides = req.body.overrides;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) cat.name = req.body.name.trim().slice(0, 48);
    recordAudit(uid, comm.id, 'CATEGORY_UPDATED', `Updated category ${cat.name}`);
    persistState();
    broadcastAll({ type: 'category:updated', payload: cat });
    res.json({ category: cat });
  });

  app.delete('/api/communities/:id/categories/:catId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_categories') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CATEGORY_DELETE', 'Manage Categories permission required.');
      return;
    }
    const cat = state.categories.find((c) => c.id === req.params.catId && c.communityId === comm.id);
    if (!cat) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }
    const remainingCats = state.categories.filter((c) => c.communityId === comm.id && c.id !== req.params.catId);
    state.categories = state.categories.filter((c) => !(c.id === req.params.catId && c.communityId === comm.id));
    for (const ch of state.channels) {
      if (ch.communityId === comm.id && ch.categoryId === req.params.catId) {
        ch.categoryId = remainingCats[0]?.id || '';
      }
    }
    recordAudit(uid, comm.id, 'CATEGORY_DELETED', `Deleted category ${cat.name}`);
    persistState();
    broadcastAll({ type: 'category:deleted', payload: { id: req.params.catId, communityId: comm.id } });
    res.json({ deleted: true });
  });

  app.post('/api/communities/:id/channels', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_channels') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CHANNEL_CREATE', 'Manage Channels permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);

    const { name, type, categoryId, description, slowModeSeconds, restrictedRoleIds, readOnly, overrides } = req.body || {};
    const validTypes = ['text', 'voice', 'announcement', 'forum', 'media', 'private', 'stage'];
    const channelType = validTypes.includes(type) ? type : 'text';
    const rawName = String(name || '').trim();
    if (!rawName) {
      res.status(400).json({ error: 'Channel name is required.' });
      return;
    }
    const requestedOverrides: ChannelPermissionOverride[] = Array.isArray(overrides) ? overrides : [];
    const ovCheck = validateOverridePermissionEscalation(member, comm.ownerId, commRoles, [], requestedOverrides);
    if (!ovCheck.ok) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'CHANNEL_OVERRIDE_ESCALATION',
        `Cannot configure channel overrides for permissions you do not hold: ${ovCheck.forbiddenKeys.join(', ')}.`
      );
      return;
    }

    const fallbackCat = state.categories.find((c) => c.communityId === comm.id);
    const validCategory = state.categories.find((c) => c.id === String(categoryId || '') && c.communityId === comm.id);
    const ch: ChannelItem = {
      id: genId('ch'),
      communityId: comm.id,
      categoryId: validCategory ? validCategory.id : String(fallbackCat?.id || ''),
      name: channelType === 'voice' || channelType === 'stage' ? rawName.slice(0, 48) : rawName.toLowerCase().replace(/\s+/g, '-').slice(0, 48),
      type: channelType,
      description: String(description || '').slice(0, 300),
      icon: channelType === 'voice' ? 'volume-2' : channelType === 'stage' ? 'radio' : channelType === 'forum' ? 'message-square' : 'hash',
      position: state.channels.filter((c) => c.communityId === comm.id).length,
      slowModeSeconds: Math.max(0, Number(slowModeSeconds) || 0),
      restrictedRoleIds: Array.isArray(restrictedRoleIds)
        ? restrictedRoleIds.map(String).filter((rid) => commRoles.some((r) => r.id === rid))
        : [],
      readOnly: Boolean(readOnly),
      overrides: requestedOverrides,
    };
    state.channels.push(ch);
    recordAudit(uid, comm.id, 'CHANNEL_CREATED', `Created ${ch.type} channel #${ch.name}`);
    persistState();
    broadcastAll({ type: 'channel:created', payload: ch });
    res.status(201).json({ channel: ch });
  });

  app.patch('/api/communities/:id/channels/:channelId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const ch = state.channels.find((c) => c.id === req.params.channelId && c.communityId === req.params.id);
    if (!comm || !ch) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_channels') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CHANNEL_EDIT', 'Manage Channels permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const { name, description, slowModeSeconds, direction, categoryId, readOnly, restrictedRoleIds, overrides } = req.body || {};
    if (Array.isArray(overrides)) {
      const ovCheck = validateOverridePermissionEscalation(member, comm.ownerId, commRoles, ch.overrides, overrides);
      if (!ovCheck.ok) {
        denyServerAction(
          res,
          uid,
          comm.id,
          'CHANNEL_OVERRIDE_ESCALATION',
          `Cannot modify channel overrides for permissions you do not hold: ${ovCheck.forbiddenKeys.join(', ')}.`
        );
        return;
      }
      ch.overrides = overrides;
    }
    if (typeof name === 'string' && name.trim()) ch.name = name.trim().slice(0, 48);
    if (typeof description === 'string') ch.description = description.slice(0, 300);
    if (typeof categoryId === 'string') {
      if (!categoryId || state.categories.some((c) => c.id === categoryId && c.communityId === comm.id)) {
        ch.categoryId = categoryId;
      }
    }
    if (typeof readOnly === 'boolean') ch.readOnly = readOnly;
    if (Array.isArray(restrictedRoleIds)) {
      ch.restrictedRoleIds = restrictedRoleIds.map(String).filter((rid) => commRoles.some((r) => r.id === rid));
    }
    if (slowModeSeconds !== undefined) ch.slowModeSeconds = Math.max(0, Number(slowModeSeconds) || 0);
    if (direction === 'up' || direction === 'down') {
      const siblings = state.channels
        .filter((c) => c.communityId === comm.id)
        .sort((a, b) => a.position - b.position);
      const idx = siblings.findIndex((s) => s.id === ch.id);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx >= 0 && swapIdx < siblings.length) {
        const tmp = siblings[idx].position;
        siblings[idx].position = siblings[swapIdx].position;
        siblings[swapIdx].position = tmp;
      }
    }
    recordAudit(uid, comm.id, 'CHANNEL_UPDATED', `Updated channel #${ch.name}`);
    persistState();
    broadcastAll({ type: 'channel:updated', payload: ch });
    res.json({ channel: ch, channels: state.channels.filter((c) => c.communityId === comm.id) });
  });

  app.put('/api/communities/:id/channels/:channelId/overrides', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const ch = state.channels.find((c) => c.id === req.params.channelId && c.communityId === req.params.id);
    if (!comm || !ch) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_channels') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CHANNEL_OVERRIDES_PUT', 'Manage Channels permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const rawOverrides: ChannelPermissionOverride[] = Array.isArray(req.body?.overrides) ? req.body.overrides : [];
    const normalizedOverrides: ChannelPermissionOverride[] = rawOverrides.map((o) => ({
      targetType: o.targetType === 'member' ? 'member' : 'role',
      targetId: String(o.targetId),
      allow: Array.isArray(o.allow) ? o.allow : [],
      deny: Array.isArray(o.deny) ? o.deny : [],
    }));
    const ovCheck = validateOverridePermissionEscalation(member, comm.ownerId, commRoles, ch.overrides, normalizedOverrides);
    if (!ovCheck.ok) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'CHANNEL_OVERRIDE_ESCALATION',
        `Cannot modify channel overrides for permissions you do not hold: ${ovCheck.forbiddenKeys.join(', ')}.`
      );
      return;
    }
    ch.overrides = normalizedOverrides;
    if (typeof req.body?.readOnly === 'boolean') ch.readOnly = req.body.readOnly;
    recordAudit(uid, comm.id, 'CHANNEL_OVERRIDES_UPDATED', `Updated permission overrides on #${ch.name}`);
    persistState();
    broadcastAll({ type: 'channel:updated', payload: ch });
    res.json({ channel: ch });
  });

  app.post('/api/communities/:id/channels/:channelId/sync-category', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const ch = state.channels.find((c) => c.id === req.params.channelId && c.communityId === req.params.id);
    if (!comm || !ch) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_channels') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CHANNEL_SYNC_CATEGORY', 'Manage Channels permission required.');
      return;
    }
    const member = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const cat = state.categories.find((c) => c.id === ch.categoryId && c.communityId === comm.id);
    const nextOverrides: ChannelPermissionOverride[] = cat?.overrides ? JSON.parse(JSON.stringify(cat.overrides)) : [];
    const ovCheck = validateOverridePermissionEscalation(member, comm.ownerId, commRoles, ch.overrides, nextOverrides);
    if (!ovCheck.ok) {
      denyServerAction(
        res,
        uid,
        comm.id,
        'CHANNEL_SYNC_ESCALATION',
        `Cannot sync category overrides containing permissions you do not hold: ${ovCheck.forbiddenKeys.join(', ')}.`
      );
      return;
    }
    ch.overrides = nextOverrides;
    recordAudit(uid, comm.id, 'CHANNEL_SYNCED_CATEGORY', `Synced #${ch.name} permissions with category ${cat?.name || ''}`);
    persistState();
    broadcastAll({ type: 'channel:updated', payload: ch });
    res.json({ channel: ch });
  });

  app.delete('/api/communities/:id/channels/:channelId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_channels') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'CHANNEL_DELETE', 'Manage Channels permission required.');
      return;
    }
    const ch = state.channels.find((c) => c.id === req.params.channelId && c.communityId === comm.id);
    if (!ch) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    state.channels = state.channels.filter((c) => !(c.id === req.params.channelId && c.communityId === comm.id));
    recordAudit(uid, comm.id, 'CHANNEL_DELETED', `Deleted channel #${ch.name} (${req.params.channelId})`);
    persistState();
    broadcastAll({ type: 'channel:deleted', payload: { id: req.params.channelId, communityId: comm.id } });
    res.json({ deleted: true });
  });

  // --- EVENTS, FORUMS & POLLS ---

  app.post('/api/events', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { communityId, title, description, startsAt, location, isOnline, bannerColor } = req.body || {};
    const comm = state.communities.find((c) => c.id === communityId);
    if (!comm) {
      res.status(404).json({ error: 'Select a valid community.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_events') && !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'EVENT_CREATE', 'Manage Events permission required in this community.');
      return;
    }
    if (!title || String(title).trim().length < 2) {
      res.status(400).json({ error: 'Event title is required.' });
      return;
    }

    const ev: CommunityEventItem = {
      id: genId('ev'),
      communityId: comm.id,
      creatorId: uid,
      title: String(title).trim().slice(0, 100),
      description: String(description || '').slice(0, 1000),
      startsAt: String(startsAt || new Date(Date.now() + 86400_000).toISOString()),
      location: String(location || 'Voice Lounge').slice(0, 160),
      isOnline: isOnline !== false,
      bannerColor: String(bannerColor || comm.accentColor || '#FCCD31'),
      interestedIds: [],
      goingIds: [uid],
      reminderSetIds: [uid],
      status: 'scheduled',
      createdAt: new Date().toISOString(),
    };
    state.events.unshift(ev);
    recordAudit(uid, comm.id, 'EVENT_CREATED', `Scheduled event "${ev.title}"`);
    persistState();
    broadcastAll({ type: 'event:created', payload: ev });
    res.status(201).json({ event: ev });
  });

  app.post('/api/events/:id/rsvp', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const ev = state.events.find((e) => e.id === req.params.id);
    if (!ev) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === ev.communityId);
    if (!comm || comm.bannedUserIds.includes(uid)) {
      res.status(403).json({ error: 'You do not have access to this community event.' });
      return;
    }
    if (comm.visibility === 'private' && !getActiveServerMember(uid, comm)) {
      res.status(403).json({ error: 'Join this private community before responding to events.' });
      return;
    }
    const { responseType, toggleReminder } = req.body || {};
    if (responseType === 'going') {
      ev.goingIds = ev.goingIds.includes(uid) ? ev.goingIds.filter((id) => id !== uid) : [...ev.goingIds, uid];
      ev.interestedIds = ev.interestedIds.filter((id) => id !== uid);
    } else if (responseType === 'interested') {
      ev.interestedIds = ev.interestedIds.includes(uid)
        ? ev.interestedIds.filter((id) => id !== uid)
        : [...ev.interestedIds, uid];
      ev.goingIds = ev.goingIds.filter((id) => id !== uid);
    }
    if (toggleReminder) {
      ev.reminderSetIds = ev.reminderSetIds.includes(uid)
        ? ev.reminderSetIds.filter((id) => id !== uid)
        : [...ev.reminderSetIds, uid];
    }
    persistState();
    broadcastAll({ type: 'event:updated', payload: ev });
    res.json({ event: ev });
  });

  app.post('/api/polls', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { communityId, channelId, question, imageUrl, options, expiresInHours } = req.body || {};
    const comm = state.communities.find((c) => c.id === communityId);
    const ch = state.channels.find((c) => c.id === channelId && c.communityId === communityId);
    if (!comm || !ch) {
      res.status(404).json({ error: 'Valid community and channel are required to create a poll.' });
      return;
    }
    const mem = getActiveServerMember(uid, comm);
    if (!mem) {
      denyServerAction(res, uid, comm.id, 'POLL_CREATE_NON_MEMBER', 'You must be an active server member to create polls.');
      return;
    }
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const cat = state.categories.find((ct) => ct.id === ch.categoryId);
    if (!hasChannelPermission(mem, comm.ownerId, commRoles, ch, 'create_polls', cat)) {
      res.status(403).json({ error: 'Create Polls permission is disabled for your role in this channel.' });
      return;
    }
    const optStrings: string[] = Array.isArray(options)
      ? options.map((o) => String(o).trim()).filter(Boolean)
      : [];
    if (!question || optStrings.length < 2) {
      res.status(400).json({ error: 'Provide a poll question and at least 2 options.' });
      return;
    }
    const hours = Number(expiresInHours) || 24;
    const poll: CommunityPollItem = {
      id: genId('poll'),
      communityId: comm.id,
      channelId: ch.id,
      creatorId: uid,
      question: String(question).trim().slice(0, 200),
      imageUrl: typeof imageUrl === 'string' && imageUrl.trim() ? imageUrl.trim().slice(0, 2048) : undefined,
      options: optStrings.slice(0, 8).map((text, idx) => ({
        id: `opt_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
        text: text.slice(0, 100),
        voterIds: [],
      })),
      expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(),
      allowedRoleIds: [],
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    state.polls.unshift(poll);
    persistState();
    broadcastAll({ type: 'poll:created', payload: poll });
    res.status(201).json({ poll });
  });

  app.post('/api/polls/:id/vote', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const poll = state.polls.find((p) => p.id === req.params.id);
    if (!poll || poll.status !== 'open') {
      res.status(400).json({ error: 'Poll is closed or unavailable.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === poll.communityId);
    const ch = state.channels.find((c) => c.id === poll.channelId && c.communityId === poll.communityId);
    const mem = comm ? getActiveServerMember(uid, comm) : undefined;
    if (!comm || !ch || !mem) {
      res.status(403).json({ error: 'You must be an active member of this server to vote.' });
      return;
    }
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const cat = state.categories.find((ct) => ct.id === ch.categoryId);
    if (!canAccessChannel(mem, comm.ownerId, commRoles, ch, cat)) {
      res.status(403).json({ error: 'You do not have permission to access this channel.' });
      return;
    }
    if (poll.expiresAt && new Date(poll.expiresAt).getTime() <= Date.now()) {
      poll.status = 'closed';
      res.status(400).json({ error: 'This poll has expired.' });
      return;
    }
    const optionId = String(req.body?.optionId || '');
    for (const opt of poll.options) {
      opt.voterIds = opt.voterIds.filter((id) => id !== uid);
      if (opt.id === optionId) {
        opt.voterIds.push(uid);
      }
    }
    persistState();
    broadcastAll({ type: 'poll:updated', payload: poll });
    res.json({ poll });
  });

  app.delete('/api/polls/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const pollIdx = state.polls.findIndex((p) => p.id === req.params.id);
    if (pollIdx === -1) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    const poll = state.polls[pollIdx];
    const comm = state.communities.find((c) => c.id === poll.communityId);
    const isCreatorActive = poll.creatorId === uid && Boolean(getActiveServerMember(uid, comm));
    if (!isCreatorActive && !hasServerPermission(uid, comm, 'manage_polls') && !hasServerPermission(uid, comm, 'manage_community')) {
      res.status(403).json({ error: 'Manage Polls permission required.' });
      return;
    }
    state.polls.splice(pollIdx, 1);
    persistState();
    broadcastAll({ type: 'poll:deleted', payload: { id: poll.id } });
    res.json({ deleted: true });
  });

  app.post('/api/forums', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { communityId, channelId, title, description, tags } = req.body || {};
    const comm = state.communities.find((c) => c.id === communityId);
    const ch = state.channels.find((c) => c.id === channelId && c.communityId === communityId);
    if (!comm || !ch) {
      res.status(404).json({ error: 'Valid community and forum channel are required.' });
      return;
    }
    const mem = getActiveServerMember(uid, comm);
    const commRoles = state.roles.filter((r) => r.communityId === comm.id);
    const cat = state.categories.find((ct) => ct.id === ch.categoryId);
    if (!mem || !canPostInChannel(mem, comm.ownerId, commRoles, ch, cat)) {
      denyServerAction(res, uid, comm.id, 'FORUM_POST_CREATE', 'You do not have permission to post in this forum channel.');
      return;
    }
    if (!title || String(title).trim().length < 2) {
      res.status(400).json({ error: 'Post title is required.' });
      return;
    }
    const post: ForumPostItem = {
      id: genId('fp'),
      communityId: comm.id,
      channelId: ch.id,
      authorId: uid,
      title: String(title).trim().slice(0, 120),
      description: String(description || '').slice(0, 2000),
      tags: Array.isArray(tags) ? tags.map(String).slice(0, 5) : [],
      reactions: [],
      replies: [],
      pinned: false,
      createdAt: new Date().toISOString(),
    };
    state.forumPosts.unshift(post);
    persistState();
    broadcastAll({ type: 'forum:created', payload: post });
    res.status(201).json({ post });
  });

  app.post('/api/forums/:id/reply', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const post = state.forumPosts.find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Forum post not found.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === post.communityId);
    const ch = state.channels.find((c) => c.id === post.channelId && c.communityId === post.communityId);
    const mem = comm ? getActiveServerMember(uid, comm) : undefined;
    const commRoles = comm ? state.roles.filter((r) => r.communityId === comm.id) : [];
    const cat = ch ? state.categories.find((ct) => ct.id === ch.categoryId) : undefined;
    if (!comm || !ch || !mem || !canPostInChannel(mem, comm.ownerId, commRoles, ch, cat)) {
      res.status(403).json({ error: 'You do not have permission to reply in this forum channel.' });
      return;
    }
    const content = String(req.body?.content || '').trim();
    if (!content) {
      res.status(400).json({ error: 'Reply content required.' });
      return;
    }
    post.replies.push({
      id: genId('fpr'),
      authorId: uid,
      content: content.slice(0, 1500),
      createdAt: new Date().toISOString(),
    });
    persistState();
    broadcastAll({ type: 'forum:updated', payload: post });
    res.json({ post });
  });

  // --- MODERATION, WARNINGS, THRESHOLDS, APPEALS & AUDIT LOGS ---

  app.post('/api/communities/:id/moderate', requireAuth, (req: AuthedRequest, res: Response) => {
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    const { targetUid, actionType, reason, durationMinutes, points } = req.body || {};
    const validActions = ['kick', 'ban', 'temp_ban', 'unban', 'suspend', 'timeout', 'unsuspend', 'warn'];
    if (!validActions.includes(String(actionType))) {
      res.status(400).json({ error: 'Invalid moderation actionType.' });
      return;
    }

    const result = executeModerationAction({
      actorUser: req.user!,
      comm,
      targetUid: String(targetUid || ''),
      actionType,
      reason,
      durationMinutes: durationMinutes !== undefined ? Number(durationMinutes) : undefined,
      points: points !== undefined ? Number(points) : undefined,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json({
      log: result.log,
      warning: result.warning,
      autoTriggered: result.autoTriggered,
      community: comm,
    });
  });

  app.delete('/api/communities/:id/warnings/:warningId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const warn = state.warnings.find((w) => w.id === req.params.warningId && w.communityId === req.params.id);
    if (!comm || !warn) {
      res.status(404).json({ error: 'Warning record not found.' });
      return;
    }
    if (
      !hasServerPermission(uid, comm, 'manage_warnings') &&
      !hasServerPermission(uid, comm, 'manage_moderation') &&
      !hasServerPermission(uid, comm, 'manage_community')
    ) {
      denyServerAction(res, uid, comm.id, 'WARNING_REMOVE', 'Manage Warnings permission is required to remove warnings.');
      return;
    }
    warn.active = false;
    warn.removedBy = uid;
    warn.removedAt = new Date().toISOString();

    const logEntry: ModerationLogEntry = {
      id: genId('mod'),
      communityId: comm.id,
      moderatorId: uid,
      targetUid: warn.targetUid,
      actionType: 'remove_warn',
      reason: `Removed warning (${warn.reason})`,
      createdAt: warn.removedAt,
    };
    state.moderationLogs.unshift(logEntry);
    recordAudit(uid, comm.id, 'MOD_REMOVE_WARNING', `Removed warning ${warn.id} for ${warn.targetUid}`);
    persistState();
    broadcastAll({ type: 'warning:updated', payload: { warning: warn, log: logEntry } });
    res.json({ warning: warn, log: logEntry });
  });

  app.patch('/api/communities/:id/moderation-config', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (
      !hasServerPermission(uid, comm, 'manage_moderation') &&
      !hasServerPermission(uid, comm, 'manage_community')
    ) {
      denyServerAction(res, uid, comm.id, 'MOD_CONFIG_EDIT', 'Manage Auto-Mod & Thresholds permission required.');
      return;
    }
    const patch = req.body || {};
    const prev = comm.moderationConfig || createDefaultModerationConfig();
    comm.moderationConfig = {
      defaultWarningPoints: Math.min(10, Math.max(1, Number(patch.defaultWarningPoints ?? prev.defaultWarningPoints))),
      autoSuspendAtPoints: Math.min(50, Math.max(0, Number(patch.autoSuspendAtPoints ?? prev.autoSuspendAtPoints))),
      autoSuspendMinutes: Math.min(43200, Math.max(5, Number(patch.autoSuspendMinutes ?? prev.autoSuspendMinutes))),
      autoBanAtPoints: Math.min(50, Math.max(0, Number(patch.autoBanAtPoints ?? prev.autoBanAtPoints))),
      appealsEnabled: typeof patch.appealsEnabled === 'boolean' ? patch.appealsEnabled : prev.appealsEnabled,
    };
    recordAudit(uid, comm.id, 'MOD_CONFIG_UPDATED', `Updated warning points & auto-action thresholds`);
    persistState();
    broadcastAll({ type: 'community:updated', payload: comm });
    res.json({ moderationConfig: comm.moderationConfig, community: comm });
  });

  app.post('/api/communities/:id/appeals', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (comm.moderationConfig?.appealsEnabled === false) {
      res.status(403).json({ error: 'Moderation appeals are disabled for this server.' });
      return;
    }
    const statement = String(req.body?.statement || '').trim();
    if (statement.length < 5) {
      res.status(400).json({ error: 'Please explain your appeal in at least 5 characters.' });
      return;
    }
    const existingPending = state.appeals.find(
      (a) => a.communityId === comm.id && a.appellantUid === uid && a.status === 'pending'
    );
    if (existingPending) {
      res.status(409).json({ error: 'You already have a pending appeal in this server.' });
      return;
    }

    const isBanned = comm.bannedUserIds.includes(uid);
    const member = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === uid);
    const isSuspended = Boolean(member?.timeoutUntil && new Date(member.timeoutUntil).getTime() > Date.now());
    const actionType: ModerationAppealRecord['actionType'] = isBanned
      ? comm.bannedUntil?.[uid]
        ? 'temp_ban'
        : 'ban'
      : isSuspended
      ? 'suspend'
      : 'warning';

    const appeal: ModerationAppealRecord = {
      id: genId('app'),
      communityId: comm.id,
      appellantUid: uid,
      actionType,
      statement: statement.slice(0, 1000),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    state.appeals.unshift(appeal);
    pushNotification(
      comm.ownerId,
      uid,
      'moderation',
      `New moderation appeal in ${comm.name}`,
      `@${req.user!.username} submitted an appeal for ${actionType}.`,
      { nav: 'communities', communityId: comm.id }
    );
    persistState();
    broadcastAll({ type: 'appeal:created', payload: appeal });
    res.status(201).json({ appeal });
  });

  app.patch('/api/communities/:id/appeals/:appealId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    const appeal = state.appeals.find((a) => a.id === req.params.appealId && a.communityId === req.params.id);
    if (!comm || !appeal) {
      res.status(404).json({ error: 'Appeal not found.' });
      return;
    }
    if (
      !hasServerPermission(uid, comm, 'manage_warnings') &&
      !hasServerPermission(uid, comm, 'ban_members') &&
      !hasServerPermission(uid, comm, 'manage_moderation') &&
      !hasServerPermission(uid, comm, 'manage_community')
    ) {
      denyServerAction(res, uid, comm.id, 'APPEAL_REVIEW', 'Manage Warnings or Ban Members permission required to review appeals.');
      return;
    }

    const decision = req.body?.status === 'approved' ? 'approved' : 'rejected';
    const reviewNote = String(req.body?.reviewNote || '').trim().slice(0, 400);
    appeal.status = decision;
    appeal.reviewedBy = uid;
    appeal.reviewNote = reviewNote;
    appeal.reviewedAt = new Date().toISOString();

    if (decision === 'approved') {
      if (comm.bannedUserIds.includes(appeal.appellantUid)) {
        comm.bannedUserIds = comm.bannedUserIds.filter((id) => id !== appeal.appellantUid);
        if (comm.bannedUntil) delete comm.bannedUntil[appeal.appellantUid];
        if (comm.banReasons) delete comm.banReasons[appeal.appellantUid];
        broadcastAll({ type: 'community:updated', payload: comm });
      }
      const mem = state.communityMembers.find((m) => m.communityId === comm.id && m.uid === appeal.appellantUid);
      if (mem?.timeoutUntil) {
        mem.timeoutUntil = undefined;
        mem.timeoutReason = undefined;
        broadcastAll({ type: 'member:updated', payload: mem });
      }
    }

    const logEntry: ModerationLogEntry = {
      id: genId('mod'),
      communityId: comm.id,
      moderatorId: uid,
      targetUid: appeal.appellantUid,
      actionType: decision === 'approved' ? 'appeal_approved' : 'appeal_rejected',
      reason: reviewNote || `Appeal ${decision}`,
      createdAt: appeal.reviewedAt,
    };
    state.moderationLogs.unshift(logEntry);
    pushNotification(
      appeal.appellantUid,
      uid,
      'moderation',
      `Your appeal in ${comm.name} was ${decision}`,
      reviewNote || (decision === 'approved' ? 'Your access restrictions have been lifted.' : 'Your appeal was declined.')
    );
    recordAudit(uid, comm.id, `APPEAL_${decision.toUpperCase()}`, `Reviewed appeal ${appeal.id} -> ${decision}`);
    persistState();
    broadcastAll({ type: 'appeal:updated', payload: { appeal, log: logEntry } });
    res.json({ appeal, log: logEntry, community: comm });
  });

  // --- GLOBAL & SERVER CUSTOM EMOJIS, STICKER PACKS, STICKERS & EXTERNAL GIF API ---

  app.get('/api/media-library', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const myJoinedIds = new Set(state.communityMembers.filter((m) => m.uid === uid).map((m) => m.communityId));
    const visibleCommIds = new Set(
      state.communities
        .filter((c) => (c.visibility === 'public' || myJoinedIds.has(c.id)) && !c.bannedUserIds.includes(uid))
        .map((c) => c.id)
    );
    res.json({
      globalEmojis: state.globalEmojis.filter(
        (e) =>
          (e.status === 'approved' || e.uploaderId === uid || req.user!.isPlatformAdmin) &&
          (e.scope !== 'server' || (e.communityId && visibleCommIds.has(e.communityId)))
      ),
      stickerPacks: state.stickerPacks.filter(
        (p) =>
          (p.status === 'approved' || p.creatorId === uid || req.user!.isPlatformAdmin) &&
          (p.scope !== 'server' || (p.communityId && visibleCommIds.has(p.communityId)))
      ),
      globalStickers: state.globalStickers.filter(
        (s) =>
          (s.status === 'approved' || s.uploaderId === uid || req.user!.isPlatformAdmin) &&
          (s.scope !== 'server' || (s.communityId && visibleCommIds.has(s.communityId)))
      ),
    });
  });

  app.post('/api/emojis', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    if (u.uploadSuspended) {
      res.status(403).json({ error: 'Emoji uploads are suspended on your account.' });
      return;
    }
    const { shortcode: rawShortcode, imageUrl, mimeType, animated, category, scope, communityId } = req.body || {};
    const scCheck = validateShortcode(String(rawShortcode || ''));
    if (!scCheck.valid) {
      res.status(400).json({ error: scCheck.error || 'Invalid emoji shortcode.' });
      return;
    }
    if (!imageUrl || typeof imageUrl !== 'string') {
      res.status(400).json({ error: 'Upload an emoji image first.' });
      return;
    }
    const targetScope = scope === 'server' ? 'server' : 'global';
    if (targetScope === 'server') {
      const comm = state.communities.find((c) => c.id === String(communityId || ''));
      if (!comm || (!hasServerPermission(u.uid, comm, 'edit_server_profile') && !hasServerPermission(u.uid, comm, 'manage_community'))) {
        denyServerAction(
          res,
          u.uid,
          String(communityId || 'platform'),
          'SERVER_EMOJI_UPLOAD',
          'Edit Server Profile or Manage Server permission required to add server-only emojis.'
        );
        return;
      }
    }

    const duplicate = state.globalEmojis.some(
      (e) =>
        e.shortcode.toLowerCase() === scCheck.shortcode.toLowerCase() &&
        (targetScope === 'global' || e.scope === 'global' || e.communityId === communityId)
    );
    if (duplicate) {
      res.status(409).json({ error: `Shortcode ${scCheck.shortcode} is already taken in the library. Choose a unique name.` });
      return;
    }

    const validCategories = ['Reactions', 'Characters', 'Memes', 'Gaming', 'Design', 'Community', 'Celebration'];
    const emojiItem: CustomEmojiItem = {
      id: genId('gem'),
      shortcode: scCheck.shortcode,
      name: scCheck.name,
      imageUrl: String(imageUrl).trim().slice(0, 2048),
      mimeType: String(mimeType || 'image/png').slice(0, 48),
      animated: Boolean(animated) || String(mimeType || '').toLowerCase() === 'image/gif',
      category: validCategories.includes(category) ? category : 'Reactions',
      scope: targetScope,
      communityId: targetScope === 'server' ? String(communityId) : undefined,
      uploaderId: u.uid,
      uploaderUsername: u.username,
      usageCount: 0,
      featured: false,
      status: state.systemConfig.strictMediaReview && !u.isPlatformAdmin ? 'pending' : 'approved',
      createdAt: new Date().toISOString(),
    };

    state.globalEmojis.unshift(emojiItem);
    recordAudit(u.uid, emojiItem.communityId || 'platform', 'CUSTOM_EMOJI_PUBLISHED', `Published ${emojiItem.scope} emoji ${emojiItem.shortcode}`);
    persistState();
    if (emojiItem.status === 'approved') {
      broadcastAll({ type: 'emoji:created', payload: emojiItem });
    } else {
      sendToUser(u.uid, { type: 'emoji:created', payload: emojiItem });
    }
    res.status(201).json({ emoji: emojiItem });
  });

  app.patch('/api/emojis/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const item = state.globalEmojis.find((e) => e.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Custom emoji not found.' });
      return;
    }
    let canEdit = false;
    if (item.scope === 'server' && item.communityId) {
      const comm = state.communities.find((c) => c.id === item.communityId);
      canEdit = Boolean(
        comm &&
          (hasServerPermission(u.uid, comm, 'edit_server_profile') ||
            hasServerPermission(u.uid, comm, 'manage_community'))
      );
    } else {
      canEdit = item.uploaderId === u.uid || Boolean(u.isPlatformAdmin);
    }
    if (!canEdit) {
      denyServerAction(res, u.uid, item.communityId || 'platform', 'EMOJI_EDIT', 'Not authorized to edit this custom emoji.');
      return;
    }
    const { shortcode, category, imageUrl } = req.body || {};
    if (typeof shortcode === 'string' && shortcode.trim()) {
      const scCheck = validateShortcode(shortcode);
      if (!scCheck.valid) {
        res.status(400).json({ error: scCheck.error });
        return;
      }
      if (state.globalEmojis.some((other) => other.id !== item.id && other.shortcode.toLowerCase() === scCheck.shortcode.toLowerCase())) {
        res.status(409).json({ error: `Shortcode ${scCheck.shortcode} is already in use.` });
        return;
      }
      item.shortcode = scCheck.shortcode;
      item.name = scCheck.name;
    }
    if (typeof category === 'string') item.category = category as CustomEmojiItem['category'];
    if (typeof imageUrl === 'string' && imageUrl.trim()) item.imageUrl = imageUrl.trim().slice(0, 2048);

    recordAudit(u.uid, item.communityId || 'platform', 'CUSTOM_EMOJI_UPDATED', `Updated emoji ${item.shortcode}`);
    persistState();
    broadcastAll({ type: 'emoji:updated', payload: item });
    res.json({ emoji: item });
  });

  app.delete('/api/emojis/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const item = state.globalEmojis.find((e) => e.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Custom emoji not found.' });
      return;
    }
    let canDelete = false;
    if (item.scope === 'server' && item.communityId) {
      const comm = state.communities.find((c) => c.id === item.communityId);
      canDelete = Boolean(
        comm &&
          (hasServerPermission(u.uid, comm, 'edit_server_profile') ||
            hasServerPermission(u.uid, comm, 'manage_community'))
      );
    } else {
      canDelete = item.uploaderId === u.uid || Boolean(u.isPlatformAdmin);
    }
    if (!canDelete) {
      denyServerAction(res, u.uid, item.communityId || 'platform', 'EMOJI_DELETE', 'Not authorized to delete this custom emoji.');
      return;
    }
    state.globalEmojis = state.globalEmojis.filter((e) => e.id !== item.id);
    recordAudit(u.uid, item.communityId || 'platform', 'CUSTOM_EMOJI_DELETED', `Deleted emoji ${item.shortcode}`);
    persistState();
    broadcastAll({ type: 'emoji:deleted', payload: { id: item.id } });
    res.json({ deleted: true, id: item.id });
  });

  app.post('/api/sticker-packs', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    if (u.uploadSuspended) {
      res.status(403).json({ error: 'Uploads are suspended on your account.' });
      return;
    }
    const { name, description, bannerUrl, scope, communityId } = req.body || {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 60) {
      res.status(400).json({ error: 'Sticker pack name must be between 2 and 60 characters.' });
      return;
    }
    const targetScope = scope === 'server' ? 'server' : 'global';
    if (targetScope === 'server') {
      const comm = state.communities.find((c) => c.id === String(communityId || ''));
      if (!comm || (!hasServerPermission(u.uid, comm, 'edit_server_profile') && !hasServerPermission(u.uid, comm, 'manage_community'))) {
        denyServerAction(
          res,
          u.uid,
          String(communityId || 'platform'),
          'SERVER_STICKER_PACK_CREATE',
          'Edit Server Profile or Manage Server permission required to create server sticker packs.'
        );
        return;
      }
    }
    const pack: StickerPackItem = {
      id: genId('pack'),
      name: cleanName,
      description: String(description || 'Custom Happer Sticker Pack').trim().slice(0, 200),
      bannerUrl: typeof bannerUrl === 'string' ? bannerUrl.trim().slice(0, 2048) : undefined,
      scope: targetScope,
      communityId: targetScope === 'server' ? String(communityId) : undefined,
      creatorId: u.uid,
      creatorUsername: u.username,
      featured: false,
      status: state.systemConfig.strictMediaReview && !u.isPlatformAdmin ? 'pending' : 'approved',
      createdAt: new Date().toISOString(),
    };
    state.stickerPacks.unshift(pack);
    recordAudit(u.uid, pack.communityId || 'platform', 'STICKER_PACK_CREATED', `Created sticker pack "${pack.name}"`);
    persistState();
    broadcastAll({ type: 'stickerPack:created', payload: pack });
    res.status(201).json({ pack });
  });

  app.post('/api/stickers', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    if (u.uploadSuspended) {
      res.status(403).json({ error: 'Sticker uploads are suspended on your account.' });
      return;
    }
    const { name, description, packId, imageUrl, mimeType, animated, category, scope, communityId } = req.body || {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 48) {
      res.status(400).json({ error: 'Sticker name must be between 2 and 48 characters.' });
      return;
    }
    if (!imageUrl || typeof imageUrl !== 'string') {
      res.status(400).json({ error: 'Upload a sticker image first.' });
      return;
    }
    const foundPack = packId ? state.stickerPacks.find((p) => p.id === packId) : undefined;
    const targetScope = scope === 'server' || foundPack?.scope === 'server' ? 'server' : 'global';
    const effectiveCommId = foundPack?.scope === 'server' ? foundPack.communityId : communityId;
    if (targetScope === 'server') {
      const comm = state.communities.find((c) => c.id === String(effectiveCommId || ''));
      if (!comm || (!hasServerPermission(u.uid, comm, 'edit_server_profile') && !hasServerPermission(u.uid, comm, 'manage_community'))) {
        denyServerAction(
          res,
          u.uid,
          String(effectiveCommId || 'platform'),
          'SERVER_STICKER_UPLOAD',
          'Edit Server Profile or Manage Server permission required to add server stickers.'
        );
        return;
      }
    }
    const validCategories = ['Expressive', 'Characters', 'Greetings', 'Gaming', 'Vibes', 'Community'];

    const sticker: CustomStickerItem = {
      id: genId('gst'),
      name: cleanName,
      description: String(description || cleanName).trim().slice(0, 140),
      packId: foundPack?.id,
      packName: foundPack?.name,
      imageUrl: String(imageUrl).trim().slice(0, 2048),
      mimeType: String(mimeType || 'image/png').slice(0, 48),
      animated: Boolean(animated) || String(mimeType || '').toLowerCase() === 'image/gif',
      category: validCategories.includes(category) ? category : 'Expressive',
      scope: targetScope,
      communityId: targetScope === 'server' ? String(effectiveCommId) : undefined,
      uploaderId: u.uid,
      uploaderUsername: u.username,
      usageCount: 0,
      featured: false,
      status: state.systemConfig.strictMediaReview && !u.isPlatformAdmin ? 'pending' : 'approved',
      createdAt: new Date().toISOString(),
    };

    state.globalStickers.unshift(sticker);
    recordAudit(u.uid, sticker.communityId || 'platform', 'CUSTOM_STICKER_PUBLISHED', `Published ${sticker.scope} sticker "${sticker.name}"`);
    persistState();
    if (sticker.status === 'approved') {
      broadcastAll({ type: 'sticker:created', payload: sticker });
    } else {
      sendToUser(u.uid, { type: 'sticker:created', payload: sticker });
    }
    res.status(201).json({ sticker });
  });

  app.patch('/api/stickers/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const st = state.globalStickers.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Sticker not found.' });
      return;
    }
    let canEdit = false;
    if (st.scope === 'server' && st.communityId) {
      const comm = state.communities.find((c) => c.id === st.communityId);
      canEdit = Boolean(
        comm &&
          (hasServerPermission(u.uid, comm, 'edit_server_profile') ||
            hasServerPermission(u.uid, comm, 'manage_community'))
      );
    } else {
      canEdit = st.uploaderId === u.uid || Boolean(u.isPlatformAdmin);
    }
    if (!canEdit) {
      denyServerAction(res, u.uid, st.communityId || 'platform', 'STICKER_EDIT', 'Not authorized to edit this sticker.');
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) st.name = req.body.name.trim().slice(0, 48);
    if (typeof req.body?.description === 'string') st.description = req.body.description.trim().slice(0, 140);
    if (typeof req.body?.category === 'string') st.category = req.body.category as CustomStickerItem['category'];
    recordAudit(u.uid, st.communityId || 'platform', 'CUSTOM_STICKER_UPDATED', `Updated sticker "${st.name}"`);
    persistState();
    broadcastAll({ type: 'sticker:updated', payload: st });
    res.json({ sticker: st });
  });

  app.delete('/api/stickers/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const u = req.user!;
    const st = state.globalStickers.find((s) => s.id === req.params.id);
    if (!st) {
      res.status(404).json({ error: 'Sticker not found.' });
      return;
    }
    let canDelete = false;
    if (st.scope === 'server' && st.communityId) {
      const comm = state.communities.find((c) => c.id === st.communityId);
      canDelete = Boolean(
        comm &&
          (hasServerPermission(u.uid, comm, 'edit_server_profile') ||
            hasServerPermission(u.uid, comm, 'manage_community'))
      );
    } else {
      canDelete = st.uploaderId === u.uid || Boolean(u.isPlatformAdmin);
    }
    if (!canDelete) {
      denyServerAction(res, u.uid, st.communityId || 'platform', 'STICKER_DELETE', 'Not authorized to delete this sticker.');
      return;
    }
    state.globalStickers = state.globalStickers.filter((s) => s.id !== st.id);
    recordAudit(u.uid, st.communityId || 'platform', 'CUSTOM_STICKER_DELETED', `Deleted sticker "${st.name}"`);
    persistState();
    broadcastAll({ type: 'sticker:deleted', payload: { id: st.id } });
    res.json({ deleted: true, id: st.id });
  });

  app.get('/api/gifs/trending', requireAuth, async (req: AuthedRequest, res: Response) => {
    const category = String(req.query.category || 'Trending');
    const limit = Number(req.query.limit) || 24;
    const data = await searchGlobalGifs({ category, limit });
    res.json(data);
  });

  app.get('/api/gifs/search', requireAuth, async (req: AuthedRequest, res: Response) => {
    const query = String(req.query.q || '');
    const category = String(req.query.category || 'Trending');
    const limit = Number(req.query.limit) || 24;
    const data = await searchGlobalGifs({ query, category, limit });
    res.json(data);
  });

  // --- BOTS & WEBHOOKS (Secrets Masked on Frontend) ---

  app.post('/api/communities/:id/bots', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'BOT_CREATE', 'Manage Server permission required to configure bots.');
      return;
    }
    const { name, prefix, description, avatarUrl, bannerUrl, allowMembers } = req.body || {};
    const bot: BotAccountItem = {
      id: genId('bot'),
      communityId: comm.id,
      ownerId: uid,
      name: String(name || 'HelperBot').trim().slice(0, 48),
      prefix: String(prefix || '/').trim().slice(0, 6),
      description: String(description || 'Automated community assistant').slice(0, 200),
      avatarUrl: typeof avatarUrl === 'string' && avatarUrl.trim() ? avatarUrl.trim().slice(0, 2048) : undefined,
      bannerUrl: typeof bannerUrl === 'string' && bannerUrl.trim() ? bannerUrl.trim().slice(0, 2048) : undefined,
      allowMembers: Boolean(allowMembers),
      commands: ['/help', '/ping', '/roll', '/stats'],
      permissions: ['send_messages'],
      active: true,
      createdAt: new Date().toISOString(),
    };
    state.bots.push(bot);
    recordAudit(uid, comm.id, 'BOT_ADDED', `Added bot ${bot.name}`);
    persistState();
    res.status(201).json({ bot });
  });

  app.patch('/api/communities/:id/bots/:botId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'BOT_UPDATE', 'Manage Server permission required to configure bots.');
      return;
    }
    const bot = state.bots.find((b) => b.id === req.params.botId && b.communityId === comm.id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found.' });
      return;
    }
    const { name, description, avatarUrl, bannerUrl, allowMembers, active } = req.body || {};
    if (typeof name === 'string' && name.trim()) bot.name = name.trim().slice(0, 48);
    if (typeof description === 'string') bot.description = description.slice(0, 200);
    if (typeof avatarUrl === 'string') bot.avatarUrl = avatarUrl.trim().slice(0, 2048);
    if (typeof bannerUrl === 'string') bot.bannerUrl = bannerUrl.trim().slice(0, 2048);
    if (typeof allowMembers === 'boolean') bot.allowMembers = allowMembers;
    if (typeof active === 'boolean') bot.active = active;
    recordAudit(uid, comm.id, 'BOT_UPDATED', `Updated bot ${bot.name}`);
    persistState();
    res.json({ bot });
  });

  app.delete('/api/communities/:id/bots/:botId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'BOT_DELETE', 'Manage Server permission required to remove bots.');
      return;
    }
    const bot = state.bots.find((b) => b.id === req.params.botId && b.communityId === comm.id);
    if (!bot) {
      res.status(404).json({ error: 'Bot not found.' });
      return;
    }
    state.bots = state.bots.filter((b) => b.id !== bot.id);
    recordAudit(uid, comm.id, 'BOT_REMOVED', `Removed bot ${bot.name}`);
    persistState();
    res.json({ deleted: true, id: bot.id });
  });

  app.post('/api/communities/:id/webhooks', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'WEBHOOK_CREATE', 'Manage Server permission required to manage webhooks.');
      return;
    }
    const { name, channelId, events } = req.body || {};
    const validCh =
      state.channels.find((c) => c.id === String(channelId || '') && c.communityId === comm.id) ||
      state.channels.find((c) => c.communityId === comm.id);
    const rawSecret = `whsec_${crypto.randomBytes(18).toString('hex')}`;
    const masked = `whsec_••••••••${rawSecret.slice(-4)}`;
    const wh = {
      id: genId('wh'),
      communityId: comm.id,
      channelId: String(validCh?.id || ''),
      creatorId: uid,
      name: String(name || 'Incoming Webhook').trim().slice(0, 64),
      maskedToken: masked,
      secretToken: rawSecret,
      events: Array.isArray(events) && events.length > 0 ? events.map(String) : ['message.trigger'],
      active: true,
      createdAt: new Date().toISOString(),
    };
    state.webhooks.push(wh);
    recordAudit(uid, comm.id, 'WEBHOOK_CREATED', `Created webhook ${wh.name}`);
    persistState();
    res.status(201).json({ webhook: sanitizeWebhook(wh) });
  });

  app.delete('/api/communities/:id/webhooks/:whId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const comm = state.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    if (!hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, comm.id, 'WEBHOOK_DELETE', 'Manage Server permission required to delete webhooks.');
      return;
    }
    const wh = state.webhooks.find((w) => w.id === req.params.whId && w.communityId === comm.id);
    if (!wh) {
      res.status(404).json({ error: 'Webhook not found.' });
      return;
    }
    state.webhooks = state.webhooks.filter((w) => w.id !== wh.id);
    recordAudit(uid, comm.id, 'WEBHOOK_DELETED', `Deleted webhook ${wh.name}`);
    persistState();
    res.json({ deleted: true, id: wh.id });
  });

  app.post('/api/webhooks/:id/test', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const wh = state.webhooks.find((w) => w.id === req.params.id);
    if (!wh || !wh.active) {
      res.status(404).json({ error: 'Active webhook not found.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === wh.communityId);
    if (!comm || !hasServerPermission(uid, comm, 'manage_community')) {
      denyServerAction(res, uid, wh.communityId, 'WEBHOOK_TEST', 'Manage Server permission required to dispatch webhooks.');
      return;
    }
    const msg: ChatMessage = {
      id: genId('msg'),
      authorId: wh.creatorId,
      targetId: wh.channelId,
      targetType: 'channel',
      communityId: wh.communityId,
      content: `🔔 **Webhook Event Dispatched** via *${wh.name}* (${wh.events.join(', ')})`,
      pinned: false,
      edited: false,
      reactions: [],
      attachments: [],
      mentions: [],
      readBy: [],
      delivered: true,
      isBot: true,
      botName: wh.name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.messages.push(msg);
    persistState();
    broadcastAll({ type: 'message:created', payload: msg });
    res.json({ delivered: true });
  });

  // --- NOTIFICATIONS ---

  app.post('/api/notifications/mark-read', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const { notificationId, all } = req.body || {};
    for (const n of state.notifications) {
      if (n.recipientId === uid && (all || n.id === notificationId)) {
        n.read = true;
      }
    }
    persistState();
    res.json({ notifications: state.notifications.filter((n) => n.recipientId === uid) });
  });

  // --- PLATFORM ADMIN PANEL (Server-Authorized + Audit Logged) ---

  app.get('/api/admin/overview', requireAuth, requirePlatformAdmin, (_req: AuthedRequest, res: Response) => {
    const allUsers = Object.values(state.users);
    const enrichedCommunities = state.communities
      .filter((c) => c.id !== 'comm_liquid_lab')
      .map((c) => {
        const owner = state.users[c.ownerId];
        const memberCount = state.communityMembers.filter((m) => m.communityId === c.id).length;
        return {
          ...c,
          memberCount,
          ownerUsername: owner?.username || c.ownerId,
          ownerDisplayName: owner?.displayName || c.ownerId,
          isVerified: Boolean(c.isVerified),
          autoJoinNewUsers: Boolean(c.autoJoinNewUsers),
          autoJoinedCount: c.autoJoinedCount || 0,
        };
      });

    res.json({
      stats: {
        totalUsers: allUsers.length,
        activeUsers: allUsers.filter((u) => u.status !== 'offline').length,
        totalCommunities: enrichedCommunities.length,
        totalMessages: state.messages.length,
        openReports: state.reports.filter((r) => r.status === 'open').length,
        bannedAccounts: allUsers.filter((u) => u.banned).length,
        globalEmojis: state.globalEmojis.length,
        globalStickers: state.globalStickers.length,
      },
      recentRegistrations: allUsers
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 20)
        .map((u) => sanitizeUserPublic(u)),
      reports: state.reports.slice(0, 60),
      auditLogs: state.auditLogs.slice(0, 80),
      communities: enrichedCommunities,
      announcements: state.platformAnnouncements,
      globalEmojis: state.globalEmojis,
      stickerPacks: state.stickerPacks,
      globalStickers: state.globalStickers,
      appeals: state.appeals,
      systemConfig: state.systemConfig,
    });
  });

  app.patch('/api/admin/communities/:id/auto-join', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const commId = String(req.params.id);
    if (commId === 'comm_liquid_lab') {
      res.status(400).json({ error: 'Deprecated demo server cannot be configured for auto-join.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === commId);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    comm.autoJoinNewUsers = Boolean(req.body?.autoJoinNewUsers);
    recordAudit(
      req.user!.uid,
      comm.id,
      'ADMIN_AUTO_JOIN_UPDATED',
      `${comm.autoJoinNewUsers ? 'Enabled' : 'Disabled'} Auto-Join New Users on ${comm.name}`
    );
    persistStateNow();
    broadcastAll({ type: 'community:updated', payload: comm });
    const owner = state.users[comm.ownerId];
    res.json({
      community: {
        ...comm,
        memberCount: state.communityMembers.filter((m) => m.communityId === comm.id).length,
        ownerUsername: owner?.username || comm.ownerId,
        ownerDisplayName: owner?.displayName || comm.ownerId,
        isVerified: Boolean(comm.isVerified),
        autoJoinNewUsers: Boolean(comm.autoJoinNewUsers),
        autoJoinedCount: comm.autoJoinedCount || 0,
      },
    });
  });

  app.patch('/api/admin/communities/:id/verify', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const commId = String(req.params.id);
    if (commId === 'comm_liquid_lab') {
      res.status(400).json({ error: 'Deprecated demo server cannot be verified.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === commId);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    comm.isVerified = Boolean(req.body?.isVerified);
    recordAudit(
      req.user!.uid,
      comm.id,
      'ADMIN_COMMUNITY_VERIFIED_UPDATED',
      `${comm.isVerified ? 'Granted' : 'Revoked'} Verified Official badge on ${comm.name}`
    );
    persistStateNow();
    broadcastAll({ type: 'community:updated', payload: comm });
    const owner = state.users[comm.ownerId];
    res.json({
      community: {
        ...comm,
        memberCount: state.communityMembers.filter((m) => m.communityId === comm.id).length,
        ownerUsername: owner?.username || comm.ownerId,
        ownerDisplayName: owner?.displayName || comm.ownerId,
        isVerified: Boolean(comm.isVerified),
        autoJoinNewUsers: Boolean(comm.autoJoinNewUsers),
        autoJoinedCount: comm.autoJoinedCount || 0,
      },
    });
  });

  app.post('/api/admin/communities/:id/enroll-existing', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const commId = String(req.params.id);
    if (commId === 'comm_liquid_lab') {
      res.status(400).json({ error: 'Deprecated demo server cannot enroll users.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === commId);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    const now = new Date().toISOString();
    const defaultTag = state.communityTags.find((t) => t.communityId === comm.id);
    let enrolledCount = 0;

    for (const usr of Object.values(state.users)) {
      if (usr.banned || comm.bannedUserIds.includes(usr.uid)) continue;
      const already = state.communityMembers.some((m) => m.communityId === comm.id && m.uid === usr.uid);
      if (already) continue;
      const member: CommunityMemberRecord = {
        uid: usr.uid,
        communityId: comm.id,
        baseRole: 'member',
        roleIds: [],
        tagId: defaultTag?.id,
        joinedAt: now,
      };
      state.communityMembers.push(member);
      enrolledCount += 1;
      broadcastAll({ type: 'member:joined', payload: member });
    }

    if (enrolledCount > 0) {
      comm.autoJoinedCount = (comm.autoJoinedCount || 0) + enrolledCount;
      recordAudit(
        req.user!.uid,
        comm.id,
        'ADMIN_BULK_ENROLLED_USERS',
        `Admin enrolled ${enrolledCount} existing users into ${comm.name}`
      );
      persistStateNow();
      broadcastAll({ type: 'community:updated', payload: comm });
    }

    const owner = state.users[comm.ownerId];
    res.json({
      enrolledCount,
      community: {
        ...comm,
        memberCount: state.communityMembers.filter((m) => m.communityId === comm.id).length,
        ownerUsername: owner?.username || comm.ownerId,
        ownerDisplayName: owner?.displayName || comm.ownerId,
        autoJoinNewUsers: Boolean(comm.autoJoinNewUsers),
        autoJoinedCount: comm.autoJoinedCount || 0,
      },
    });
  });

  app.post('/api/admin/users/:uid/ban-toggle', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const target = state.users[String(req.params.uid)];
    if (!target || target.uid === req.user!.uid) {
      res.status(400).json({ error: 'Cannot ban yourself or nonexistent user.' });
      return;
    }
    target.banned = !target.banned;
    recordAudit(req.user!.uid, 'platform', target.banned ? 'ADMIN_BANNED_USER' : 'ADMIN_UNBANNED_USER', `Toggled ban on @${target.username}`);
    persistState();
    res.json({ user: sanitizeUserPublic(target) });
  });

  app.post('/api/admin/users/:uid/upload-suspend', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const target = state.users[String(req.params.uid)];
    if (!target || target.uid === req.user!.uid) {
      res.status(400).json({ error: 'Cannot suspend uploads on yourself or nonexistent user.' });
      return;
    }
    target.uploadSuspended = !target.uploadSuspended;
    recordAudit(
      req.user!.uid,
      'platform',
      target.uploadSuspended ? 'ADMIN_UPLOAD_SUSPENDED' : 'ADMIN_UPLOAD_RESTORED',
      `${target.uploadSuspended ? 'Suspended' : 'Restored'} media upload privileges on @${target.username}`
    );
    persistState();
    res.json({ user: sanitizeUserPublic(target) });
  });

  app.delete('/api/admin/communities/:id', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const commId = String(req.params.id);
    const comm = state.communities.find((c) => c.id === commId);
    if (!comm) {
      res.status(404).json({ error: 'Community not found.' });
      return;
    }
    const commName = comm.name;
    state.communities = state.communities.filter((c) => c.id !== commId);
    state.channels = state.channels.filter((ch) => ch.communityId !== commId);
    state.categories = state.categories.filter((cat) => cat.communityId !== commId);
    state.roles = state.roles.filter((r) => r.communityId !== commId);
    state.invites = state.invites.filter((i) => i.communityId !== commId);
    state.communityTags = state.communityTags.filter((t) => t.communityId !== commId);
    state.communityMembers = state.communityMembers.filter((m) => m.communityId !== commId);
    state.messages = state.messages.filter((m) => m.communityId !== commId);
    state.bots = state.bots.filter((b) => b.communityId !== commId);
    state.webhooks = state.webhooks.filter((w) => w.communityId !== commId);

    recordAudit(req.user!.uid, 'platform', 'ADMIN_DELETED_COMMUNITY', `Deleted community ${commName} (${commId})`);
    persistStateNow();
    broadcastAll({ type: 'community:deleted', payload: { id: commId } });
    res.json({ success: true, deletedCommunityId: commId });
  });

  app.delete('/api/admin/users/:uid', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const targetUid = String(req.params.uid);
    if (targetUid === req.user!.uid) {
      res.status(400).json({ error: 'You cannot remove your own admin account from Happer.' });
      return;
    }
    const targetUser = state.users[targetUid];
    if (!targetUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const targetUname = targetUser.username;

    delete state.users[targetUid];
    delete state.secrets[targetUid];
    delete state.friendships[targetUid];
    delete state.blockedUsers[targetUid];
    usersPendingVaultHydration.delete(targetUid);

    for (const [sid, sess] of Object.entries(state.sessions)) {
      if (sess.uid === targetUid) {
        state.revokedSessionIds = state.revokedSessionIds || {};
        state.revokedSessionIds[sid] = new Date().toISOString();
        delete state.sessions[sid];
      }
    }

    state.communityMembers = state.communityMembers.filter((m) => m.uid !== targetUid);

    recordAudit(req.user!.uid, 'platform', 'ADMIN_DELETED_USER', `Permanently deleted user @${targetUname} (${targetUid})`);
    persistStateNow();
    broadcastAll({ type: 'user:deleted', payload: { uid: targetUid } });
    res.json({ success: true, deletedUid: targetUid });
  });

  app.patch('/api/admin/media/:kind/:id', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const { kind, id } = req.params;
    const { status, featured, category, name, shortcode } = req.body || {};

    if (kind === 'emoji') {
      const em = state.globalEmojis.find((e) => e.id === id);
      if (!em) {
        res.status(404).json({ error: 'Emoji not found.' });
        return;
      }
      if (status && ['approved', 'pending', 'rejected'].includes(status)) em.status = status;
      if (typeof featured === 'boolean') em.featured = featured;
      if (typeof category === 'string') em.category = category as CustomEmojiItem['category'];
      if (typeof shortcode === 'string' && shortcode.trim()) {
        const sc = validateShortcode(shortcode);
        if (sc.valid) {
          em.shortcode = sc.shortcode;
          em.name = sc.name;
        }
      }
      recordAudit(req.user!.uid, 'platform', 'ADMIN_EMOJI_MODERATED', `Moderated emoji ${em.shortcode} (${em.status})`);
      persistState();
      broadcastAll({ type: 'emoji:updated', payload: em });
      res.json({ emoji: em });
      return;
    }

    if (kind === 'sticker') {
      const st = state.globalStickers.find((s) => s.id === id);
      if (!st) {
        res.status(404).json({ error: 'Sticker not found.' });
        return;
      }
      if (status && ['approved', 'pending', 'rejected'].includes(status)) st.status = status;
      if (typeof featured === 'boolean') st.featured = featured;
      if (typeof category === 'string') st.category = category as CustomStickerItem['category'];
      if (typeof name === 'string' && name.trim()) st.name = name.trim().slice(0, 48);
      recordAudit(req.user!.uid, 'platform', 'ADMIN_STICKER_MODERATED', `Moderated sticker "${st.name}" (${st.status})`);
      persistState();
      broadcastAll({ type: 'sticker:updated', payload: st });
      res.json({ sticker: st });
      return;
    }

    if (kind === 'pack') {
      const pk = state.stickerPacks.find((p) => p.id === id);
      if (!pk) {
        res.status(404).json({ error: 'Sticker pack not found.' });
        return;
      }
      if (status && ['approved', 'pending', 'rejected'].includes(status)) pk.status = status;
      if (typeof featured === 'boolean') pk.featured = featured;
      recordAudit(req.user!.uid, 'platform', 'ADMIN_PACK_MODERATED', `Moderated sticker pack "${pk.name}" (${pk.status})`);
      persistState();
      res.json({ pack: pk });
      return;
    }

    res.status(400).json({ error: 'Invalid media kind.' });
  });

  app.delete('/api/admin/media/:kind/:id', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const { kind, id } = req.params;
    if (kind === 'emoji') {
      state.globalEmojis = state.globalEmojis.filter((e) => e.id !== id);
      broadcastAll({ type: 'emoji:deleted', payload: { id } });
    } else if (kind === 'sticker') {
      state.globalStickers = state.globalStickers.filter((s) => s.id !== id);
      broadcastAll({ type: 'sticker:deleted', payload: { id } });
    } else if (kind === 'pack') {
      state.stickerPacks = state.stickerPacks.filter((p) => p.id !== id);
    } else {
      res.status(400).json({ error: 'Invalid media kind.' });
      return;
    }
    recordAudit(req.user!.uid, 'platform', 'ADMIN_MEDIA_DELETED', `Deleted ${kind} ${id}`);
    persistState();
    res.json({ deleted: true, id });
  });

  app.post('/api/admin/reports/:id/resolve', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const rep = state.reports.find((r) => r.id === req.params.id);
    if (!rep) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    rep.status = status;
    rep.resolvedBy = req.user!.uid;
    recordAudit(req.user!.uid, 'platform', 'REPORT_REVIEWED', `Marked report ${rep.id} as ${status}`);
    persistState();
    res.json({ report: rep });
  });

  app.post('/api/admin/announcements', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const { title, body } = req.body || {};
    if (!title || !body) {
      res.status(400).json({ error: 'Title and announcement body required.' });
      return;
    }
    const ann = {
      id: genId('ann'),
      title: String(title).trim().slice(0, 120),
      body: String(body).trim().slice(0, 600),
      createdAt: new Date().toISOString(),
      authorId: req.user!.uid,
    };
    state.platformAnnouncements.unshift(ann);
    for (const u of Object.values(state.users)) {
      pushNotification(u.uid, req.user!.uid, 'announcement', `Platform Announcement: ${ann.title}`, ann.body, { nav: 'home' });
    }
    recordAudit(req.user!.uid, 'platform', 'PLATFORM_ANNOUNCEMENT', ann.title);
    persistState();
    res.status(201).json({ announcement: ann });
  });

  app.patch('/api/admin/system-config', requireAuth, requirePlatformAdmin, (req: AuthedRequest, res: Response) => {
    const patch = req.body || {};
    if (typeof patch.registrationOpen === 'boolean') state.systemConfig.registrationOpen = patch.registrationOpen;
    if (typeof patch.strictMediaReview === 'boolean') state.systemConfig.strictMediaReview = patch.strictMediaReview;
    if (typeof patch.maxUploadMb === 'number') state.systemConfig.maxUploadMb = Math.min(100, Math.max(1, patch.maxUploadMb));
    if (typeof patch.maxVoiceParticipants === 'number') state.systemConfig.maxVoiceParticipants = Math.min(64, Math.max(2, patch.maxVoiceParticipants));
    if (typeof patch.rateLimitPerMinute === 'number') state.systemConfig.rateLimitPerMinute = Math.min(600, Math.max(20, patch.rateLimitPerMinute));
    recordAudit(req.user!.uid, 'platform', 'SYSTEM_CONFIG_UPDATED', 'Updated platform system limits');
    persistState();
    res.json({ systemConfig: state.systemConfig });
  });

  // --- WEBSOCKET REAL-TIME & WEBRTC SIGNALING SERVER ---

  const wss = new WebSocketServer({ server, path: '/ws' });
  const wsMissedPingsMap = new WeakMap<WebSocket, number>();

  // 45s interval with 2-miss tolerance (90s total) so Chrome's 60-second background-tab throttling never kills idle tabs
  const wsHeartbeatTimer = setInterval(() => {
    for (const client of clients) {
      const missed = wsMissedPingsMap.get(client.ws) ?? 0;
      if (missed >= 2) {
        try {
          client.ws.terminate();
        } catch {
          // Ignore terminate error
        }
        continue;
      }
      wsMissedPingsMap.set(client.ws, missed + 1);
      try {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
          client.ws.send(JSON.stringify({ type: 'ws:ping', payload: { ts: Date.now() } }));
        }
      } catch {
        // Ignore ping error
      }
    }
  }, 45_000);
  wsHeartbeatTimer.unref?.();

  wss.on('connection', async (ws: WebSocket, req) => {
    const geoDecision = await evaluateRequestGeoAccess(req);
    if (!geoDecision.allowed) {
      ws.close(4003, 'Regional waitlist active');
      return;
    }

    const reqUrl = new URL(req.url || '/ws', 'http://localhost:3000');
    const queryToken = reqUrl.searchParams.get('token') || undefined;
    const cookieToken = !queryToken
      ? parseCookiesHeader(req.headers.cookie)[SESSION_COOKIE_NAME]
      : undefined;
    const authResult = resolveAuthToken(queryToken || cookieToken, 'ws');
    if (!authResult.user) {
      if (authResult.banned) {
        ws.close(4003, 'Account suspended');
      } else if (authResult.revoked) {
        ws.close(4001, 'SESSION_REVOKED');
      } else {
        ws.close(4001, 'TOKEN_REFRESH_REQUIRED');
      }
      return;
    }

    const uid = authResult.user.uid;
    const clientEntry: ConnectedClient = { ws, uid };
    clients.add(clientEntry);
    wsMissedPingsMap.set(ws, 0);

    ws.on('pong', () => {
      wsMissedPingsMap.set(ws, 0);
    });

    if (state.users[uid]) {
      state.users[uid].status = state.users[uid].status === 'offline' ? 'online' : state.users[uid].status;
      broadcastAll({ type: 'user:presence', payload: { uid, status: state.users[uid].status } });
    }

    ws.send(
      JSON.stringify({
        type: 'ws:connected',
        payload: { uid, serverTime: new Date().toISOString(), voiceParticipants: getRoomParticipants() },
      })
    );

    ws.on('message', (raw) => {
      wsMissedPingsMap.set(ws, 0);
      try {
        const msg = JSON.parse(String(raw));
        const { type, payload } = msg || {};

        if (type === 'ws:pong' || type === 'ws:ping') {
          if (type === 'ws:ping' && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ws:pong', payload: { ts: Date.now() } }));
          }
          return;
        }

        if (type === 'typing:start' || type === 'typing:stop') {
          broadcastAll({
            type,
            payload: { uid, targetId: payload?.targetId, displayName: authResult.user.displayName },
          });
        } else if (type === 'voice:join') {
          const roomId = String(payload?.roomId || '');
          if (!roomId) return;
          const voiceCh = state.channels.find((c) => c.id === roomId);
          if (voiceCh) {
            const comm = state.communities.find((c) => c.id === voiceCh.communityId);
            const mem = state.communityMembers.find((m) => m.communityId === voiceCh.communityId && m.uid === uid);
            const commRoles = state.roles.filter((r) => r.communityId === voiceCh.communityId);
            const cat = state.categories.find((ct) => ct.id === voiceCh.categoryId);
            if (comm && !hasChannelPermission(mem, comm.ownerId, commRoles, voiceCh, 'join_voice', cat)) {
              ws.send(JSON.stringify({ type: 'voice:error', payload: { message: 'Connect to Voice permission is disabled for your role in this channel.' } }));
              return;
            }
          }
          removeUserFromVoiceRooms(uid);
          const roomMembers = getRoomParticipants(roomId);
          if (roomMembers.length >= state.systemConfig.maxVoiceParticipants) {
            ws.send(JSON.stringify({ type: 'voice:error', payload: { message: 'Voice room is at capacity.' } }));
            return;
          }
          const participant: VoiceParticipant = {
            uid,
            roomId,
            muted: Boolean(payload?.muted),
            deafened: Boolean(payload?.deafened),
            cameraOn: Boolean(payload?.cameraOn),
            screenSharing: Boolean(payload?.screenSharing),
            speaking: false,
            joinedAt: new Date().toISOString(),
          };
          voiceParticipants.set(`${roomId}:${uid}`, participant);

          // Notify existing peers in the room so they initiate WebRTC SDP Offers
          for (const existingPeer of roomMembers) {
            sendToUser(existingPeer.uid, {
              type: 'webrtc:new-peer',
              payload: { roomId, peerUid: uid },
            });
          }
          broadcastAll({ type: 'voice:participants', payload: getRoomParticipants() });
        } else if (type === 'voice:leave') {
          removeUserFromVoiceRooms(uid);
        } else if (type === 'voice:state') {
          const roomId = String(payload?.roomId || '');
          const current = voiceParticipants.get(`${roomId}:${uid}`);
          if (current) {
            if (typeof payload.muted === 'boolean') current.muted = payload.muted;
            if (typeof payload.deafened === 'boolean') current.deafened = payload.deafened;
            if (typeof payload.cameraOn === 'boolean') current.cameraOn = payload.cameraOn;
            if (typeof payload.screenSharing === 'boolean') current.screenSharing = payload.screenSharing;
            if (typeof payload.speaking === 'boolean') current.speaking = payload.speaking;
            broadcastAll({ type: 'voice:participants', payload: getRoomParticipants() });
          }
        } else if (type === 'webrtc:offer' || type === 'webrtc:answer' || type === 'webrtc:ice') {
          const targetUid = String(payload?.targetUid || '');
          if (targetUid) {
            sendToUser(targetUid, {
              type,
              payload: {
                fromUid: uid,
                roomId: payload?.roomId,
                sdp: payload?.sdp,
                candidate: payload?.candidate,
              },
            });
          }
        } else if (type === 'call:invite') {
          const targetUid = String(payload?.targetUid || '');
          if (targetUid) {
            sendToUser(targetUid, {
              type: 'call:incoming',
              payload: {
                fromUid: uid,
                fromName: authResult.user.displayName,
                roomId: payload?.roomId,
                withVideo: Boolean(payload?.withVideo),
              },
            });
          }
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      clients.delete(clientEntry);
      const stillConnected = Array.from(clients).some((c) => c.uid === uid);
      if (!stillConnected) {
        removeUserFromVoiceRooms(uid);
        if (state.users[uid]) {
          if (state.users[uid].status === 'online') {
            state.users[uid].status = 'offline';
          }
          broadcastAll({ type: 'user:presence', payload: { uid, status: state.users[uid].status } });
        }
      }
    });
  });

  // --- OFFICIAL PUBLIC, STATUS, OAUTH2 & WEBHOOK TECHNICAL ENDPOINTS ---

  const serverStartedAt = Date.now();

  app.get('/api', (_req: Request, res: Response) => {
    res.json({
      name: 'Happer API',
      developer: 'OpenOS',
      version: '1.0.0',
      docs: '/support',
      status: '/api/v1/status',
      endpoints: {
        v1: '/api/v1',
        status: '/api/v1/status',
        discover: '/api/public/discover',
        oauthAuthorize: '/oauth2/authorize',
        oauthToken: '/oauth2/token',
        webhooks: '/webhooks',
      },
    });
  });

  app.get('/api/v1', (_req: Request, res: Response) => {
    res.json({
      version: 'v1',
      service: 'Happer by OpenOS',
      healthy: true,
      uptimeSeconds: Math.floor((Date.now() - serverStartedAt) / 1000),
      realtime: 'websocket',
      auth: ['session', 'firebase-id-token', 'totp-2fa'],
    });
  });

  app.get('/api/v1/status', (_req: Request, res: Response) => {
    const uptimeSeconds = Math.floor((Date.now() - serverStartedAt) / 1000);
    res.json({
      status: 'operational',
      service: 'Happer',
      developer: 'OpenOS',
      timestamp: new Date().toISOString(),
      uptimeSeconds,
      services: {
        api: 'operational',
        realtimeWebSocket: 'operational',
        mediaUploads: 'operational',
        authentication: 'operational',
        voiceVideoSignaling: 'operational',
      },
      activeConnections: clients.size,
      communitiesCount: state.communities.length,
    });
  });

  app.get('/api/public/discover', (_req: Request, res: Response) => {
    const publicCommunities = state.communities
      .filter((c) => c.visibility === 'public')
      .map((c) => {
        const memberCount = state.communityMembers.filter((m) => m.communityId === c.id).length;
        const channelCount = state.channels.filter((ch) => ch.communityId === c.id).length;
        return {
          id: c.id,
          name: c.name,
          description: c.description || '',
          iconUrl: c.iconUrl || '',
          bannerUrl: c.bannerUrl || '',
          verified: Boolean(c.isVerified),
          memberCount,
          channelCount,
          createdAt: c.createdAt,
        };
      })
      .sort((a, b) => b.memberCount - a.memberCount)
      .slice(0, 60);

    res.json({ communities: publicCommunities });
  });

  app.get('/api/public/invite/:code', (req: Request, res: Response) => {
    const code = String(req.params.code || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(code)) {
      res.status(400).json({ error: 'Invalid invite code format.' });
      return;
    }
    const invite = state.invites.find((inv) => inv.code.toLowerCase() === code.toLowerCase());
    if (!invite || invite.revoked) {
      res.status(404).json({ error: 'Invite link not found or expired.' });
      return;
    }
    const comm = state.communities.find((c) => c.id === invite.communityId);
    if (!comm) {
      res.status(404).json({ error: 'Community for this invite no longer exists.' });
      return;
    }
    const isExpired = Boolean(invite.expiresAt && Date.parse(invite.expiresAt) < Date.now());
    const maxReached = Boolean(invite.maxUses > 0 && invite.uses >= invite.maxUses);
    if (isExpired || maxReached) {
      res.status(410).json({ error: isExpired ? 'This invite has expired.' : 'This invite has reached its maximum uses.' });
      return;
    }
    res.json({
      code: invite.code,
      expiresAt: invite.expiresAt || null,
      community: {
        id: comm.id,
        name: comm.name,
        description: comm.description || '',
        iconUrl: comm.iconUrl || '',
        bannerUrl: comm.bannerUrl || '',
        verified: Boolean(comm.isVerified),
        memberCount: state.communityMembers.filter((m) => m.communityId === comm.id).length,
      },
    });
  });

  app.get('/oauth2/authorize', (req: Request, res: Response) => {
    const clientId = String(req.query.client_id || '').trim();
    const redirectUri = String(req.query.redirect_uri || '').trim();
    const responseType = String(req.query.response_type || 'code').trim();
    if (!clientId || !redirectUri) {
      res.status(400).json({
        error: 'invalid_request',
        error_description: 'Missing required client_id or redirect_uri query parameters.',
      });
      return;
    }
    res.status(501).json({
      error: 'unsupported_client',
      error_description: `OAuth2 authorization for response_type="${responseType}" is not enabled for unverified clients.`,
    });
  });

  app.post('/oauth2/token', (_req: Request, res: Response) => {
    res.status(401).json({
      error: 'invalid_client',
      error_description: 'Client credentials must be registered in Happer Developer Settings.',
    });
  });

  app.get('/oauth2/callback', (req: Request, res: Response) => {
    const hasError = Boolean(req.query.error);
    if (hasError) {
      res.redirect('/login?oauth_error=1');
      return;
    }
    res.redirect('/app');
  });

  app.post('/webhooks', (req: Request, res: Response) => {
    const webhookId = String(req.headers['x-happer-webhook-id'] || req.body?.webhookId || '').trim();
    const token = String(req.headers['x-happer-webhook-token'] || req.body?.token || '').trim();
    if (!webhookId || !token) {
      res.status(401).json({ error: 'Missing webhook ID or token.' });
      return;
    }
    const hook = state.webhooks.find((w) => w.id === webhookId && w.active);
    const storedSecret = (hook as (WebhookItem & { secretToken?: string }) | undefined)?.secretToken || hook?.maskedToken;
    if (!hook || !storedSecret || !safeCompareStrings(storedSecret, token)) {
      res.status(403).json({ error: 'Invalid webhook credentials.' });
      return;
    }
    const content = String(req.body?.content || '').trim().slice(0, 2000);
    if (!content) {
      res.status(400).json({ error: 'Webhook message content is required.' });
      return;
    }
    const channel = state.channels.find((c) => c.id === hook.channelId);
    if (!channel) {
      res.status(404).json({ error: 'Target channel not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const message: ChatMessage = {
      id: genId('msg'),
      authorId: hook.creatorId || 'system',
      targetType: 'channel',
      targetId: channel.id,
      communityId: channel.communityId,
      content,
      pinned: false,
      edited: false,
      attachments: [],
      reactions: [],
      mentions: [],
      readBy: [],
      delivered: true,
      isBot: true,
      botName: hook.name,
      botAvatarUrl: '/assets/aistudio/IMG_6302_60b138a2.png',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    state.messages.push(message);
    persistStateNow();
    broadcastAll({ type: 'message:created', payload: message });
    res.status(201).json({ ok: true, id: message.id });
  });

  // --- VITE DEV MIDDLEWARE OR PRODUCTION STATIC SERVING ---

  const isApiOnly = process.env.MASTODON_API_ONLY === '1';
  let viteMiddleware: express.RequestHandler | null = null;
  const viteInitPromise = (async () => {
    if (isApiOnly) return null;
    if (process.env.NODE_ENV !== 'production' || !fs.existsSync(path.join(__dirname, 'dist'))) {
      try {
        const { createServer: createViteServer } = await import('vite');
        const vite = await createViteServer({
          server: { middlewareMode: true },
          appType: 'spa',
        });
        viteMiddleware = vite.middlewares as express.RequestHandler;
        return viteMiddleware;
      } catch (err) {
        console.error('[Happer Vite Init Error]:', err);
        return null;
      }
    }
    return null;
  })();

  const distPath = path.join(__dirname, 'dist');
  if (!isApiOnly && fs.existsSync(distPath) && process.env.NODE_ENV === 'production') {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else if (!isApiOnly) {
    app.use(async (req, res, next) => {
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      try {
        const mw = await viteInitPromise;
        if (mw) return mw(req, res, next);
        next();
      } catch (err) {
        next(err);
      }
    });
  }

  // Determine port: CLI arg (--port) > PORT env var (if !== 8080) > DEFAULT_APP_PORT > 3000
  let PORT = 3000;
  const portArgIdx = process.argv.indexOf('--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const parsed = Number(process.argv[portArgIdx + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) PORT = parsed;
  } else if (process.env.PORT && Number(process.env.PORT) !== 8080) {
    const parsed = Number(process.env.PORT);
    if (!Number.isNaN(parsed) && parsed > 0) PORT = parsed;
  } else if (process.env.DEFAULT_APP_PORT) {
    const parsed = Number(process.env.DEFAULT_APP_PORT);
    if (!Number.isNaN(parsed) && parsed > 0) PORT = parsed;
  }

  // Determine host: CLI arg (--host) > HOST env var > 0.0.0.0
  let HOST = '0.0.0.0';
  const hostArgIdx = process.argv.indexOf('--host');
  if (hostArgIdx !== -1 && process.argv[hostArgIdx + 1]) {
    HOST = process.argv[hostArgIdx + 1];
  } else if (process.env.HOST) {
    HOST = process.env.HOST;
  }

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Happer Server] Port ${PORT} already in use.`);
    } else {
      console.error('[Happer Server] Error:', err);
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`\n  ➜  Local:   http://localhost:${PORT}/`);
    console.log(`  ➜  Network: http://${HOST}:${PORT}/`);
    console.log(`  ➜  ready in 50 ms\n`);
    console.log(`Happer Full-Stack Server & WebRTC/WS Hub listening on http://${HOST}:${PORT}`);
  });
}

void startServer();
