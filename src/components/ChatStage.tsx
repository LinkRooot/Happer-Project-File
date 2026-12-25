import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Bookmark,
  Check,
  CheckCheck,
  Clock,
  Copy,
  CornerUpLeft,
  Download,
  Edit3,
  FileText,
  Film,
  Flag,
  Forward,
  Hash,
  Image as ImageIcon,
  ImageOff,
  Link2,
  Lock,
  Megaphone,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Phone,
  Pin,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Smile,
  SmilePlus,
  Square,
  Sticker,
  Trash2,
  Users,
  Video,
  VolumeX,
  X,
} from 'lucide-react';
import { StyledDisplayName, UserAvatar } from './BrandMark';
import { UniversalPicker, type PickerTab } from './UniversalPicker';
import { apiRequest, uploadMediaFile } from '../lib/api';
import { tryUploadToFirebaseStorage } from '../lib/firebase';
import { compressImageForUpload } from '../lib/imageOptimization';
import {
  canAccessServerSettings,
  canModerateTarget,
  canPostInChannel,
  hasChannelPermission,
  isMemberTimedOut,
  resolveMemberRoleIcon,
} from '../utils/permissions';
import { RichMessageText, ReactionEmojiBadge } from '../utils/renderRichContent';
import { validateMessageAttachment } from '../utils/validation';
import type {
  AttachmentItem,
  BotAccountItem,
  ChannelCategoryItem,
  ChannelItem,
  ChatMessage,
  CommunityMemberRecord,
  CommunityPollItem,
  CommunityRole,
  CommunitySpace,
  CommunityTagItem,
  CustomEmojiItem,
  CustomStickerItem,
  DirectConversation,
  ExternalGifItem,
  MessageThreadItem,
  ModerationLogEntry,
  ModerationWarningRecord,
  StickerPackItem,
  UserProfileData,
} from '../types/mastodon';

export interface BannedCommunitySummary {
  id: string;
  name: string;
  slug: string;
  iconUrl: string;
  bannerUrl: string;
  accentColor?: string;
  reason: string;
  expiresAt: string | null;
  appealsEnabled: boolean;
}

interface ChatStageProps {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  targetId: string;
  targetType: 'conversation' | 'channel';
  title: string;
  subtitle?: string;
  channelType?: string;
  slowModeSeconds?: number;
  community?: CommunitySpace;
  bots?: BotAccountItem[];
  activeChannelObj?: ChannelItem;
  activeCategoryObj?: ChannelCategoryItem;
  communityRoles?: CommunityRole[];
  communityMembers?: CommunityMemberRecord[];
  communityTags?: CommunityTagItem[];
  conversation?: DirectConversation;
  messages: ChatMessage[];
  polls: CommunityPollItem[];
  threads: MessageThreadItem[];
  globalEmojis?: CustomEmojiItem[];
  stickerPacks?: StickerPackItem[];
  globalStickers?: CustomStickerItem[];
  typingNames: string[];
  allDestinations: { id: string; type: 'conversation' | 'channel'; label: string }[];
  onOptimisticSend: (msg: ChatMessage) => void;
  onReconcileMessage: (clientTempId: string, serverMsg: ChatMessage | null) => void;
  onFailMessage: (clientTempId: string) => void;
  onUpdateUserPrefs: (user: UserProfileData) => void;
  onSendWsEvent: (type: string, payload: Record<string, unknown>) => void;
  onStartCall: (roomId: string, withVideo: boolean, inviteTargetUid?: string) => void;
  onOpenUserProfile: (uid: string) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
  onRefreshBootstrap: () => void;
}

interface OutboundMessagePayload {
  clientTempId: string;
  targetId: string;
  targetType: 'conversation' | 'channel';
  content: string;
  replyToId?: string;
  attachments: AttachmentItem[];
  threadId?: string;
}

interface PendingModConfirm {
  targetUid: string;
  targetName: string;
  actionType: 'warn' | 'suspend' | 'kick' | 'ban' | 'temp_ban';
  reason: string;
  durationMinutes: number;
  points: number;
}

const QUICK_EMOJIS = ['🔥', '💛', '✨', '👍', '🚀', '😂', '💎', '🎉'];

const SLASH_COMMAND_HINTS = [
  { cmd: '/ban', usage: '/ban @username [duration e.g. 24h] [reason]', desc: 'Permanently or temporarily ban a member from the server' },
  { cmd: '/tempban', usage: '/tempban @username 24h [reason]', desc: 'Temporarily ban a member for a set duration' },
  { cmd: '/unban', usage: '/unban @username [reason]', desc: 'Remove an active ban so a member can rejoin' },
  { cmd: '/kick', usage: '/kick @username [reason]', desc: 'Remove a member from the server (can rejoin via invite)' },
  { cmd: '/suspend', usage: '/suspend @username 30m [reason]', desc: 'Temporarily suspend a member from posting or speaking' },
  { cmd: '/unsuspend', usage: '/unsuspend @username [reason]', desc: 'Restore access to a suspended member immediately' },
  { cmd: '/warning', usage: '/warning @username [reason]', desc: 'Issue an official warning with warning points' },
  { cmd: '/help', usage: '/help', desc: 'Show built-in bot & moderation slash commands' },
  { cmd: '/ping', usage: '/ping', desc: 'Check bot responsiveness' },
  { cmd: '/roll', usage: '/roll', desc: 'Roll a 1–100 random number' },
  { cmd: '/stats', usage: '/stats', desc: 'Display community member & message totals' },
];

const ResilientAttachmentImage: React.FC<{
  url: string;
  alt: string;
  className?: string;
}> = ({ url, alt, className = 'max-h-60 w-auto object-cover' }) => {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <div className="w-48 h-28 rounded-xl bg-neutral-100 dark:bg-neutral-800/80 flex flex-col items-center justify-center gap-1 text-neutral-400 p-3 text-center">
        <ImageOff className="w-5 h-5 text-[#8F6300] dark:text-[#FCCD31]/70" />
        <span className="text-[11px] truncate max-w-full">{alt || 'Media unavailable'}</span>
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

export const ChatStage: React.FC<ChatStageProps> = ({
  currentUser,
  users,
  targetId,
  targetType,
  title,
  subtitle,
  channelType = 'text',
  slowModeSeconds = 0,
  community,
  bots = [],
  activeChannelObj,
  activeCategoryObj,
  communityRoles = [],
  communityMembers = [],
  communityTags = [],
  conversation,
  messages,
  polls,
  threads,
  globalEmojis = [],
  stickerPacks = [],
  globalStickers = [],
  typingNames,
  allDestinations,
  onOptimisticSend,
  onReconcileMessage,
  onFailMessage,
  onUpdateUserPrefs,
  onSendWsEvent,
  onStartCall,
  onOpenUserProfile,
  onToast,
  onRefreshBootstrap,
}) => {
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPinnedDrawer, setShowPinnedDrawer] = useState(false);
  const [showThreadsDrawer, setShowThreadsDrawer] = useState(false);
  const [activeThread, setActiveThread] = useState<MessageThreadItem | null>(null);
  const [showGroupPanel, setShowGroupPanel] = useState(false);

  // Universal 4-Tab Media Picker State + Reaction Picker Target
  const [pickerOpenTab, setPickerOpenTab] = useState<PickerTab | null>(null);
  const [reactionTargetMsgId, setReactionTargetMsgId] = useState<string | null>(null);

  // Poll Creator State (with optional poll image)
  const [showPollCreator, setShowPollCreator] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollImageUrl, setPollImageUrl] = useState('');
  const [pollOpts, setPollOpts] = useState(['', '']);
  const pollImageInputRef = useRef<HTMLInputElement | null>(null);

  // Forward & Report modals
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [reportingMsg, setReportingMsg] = useState<ChatMessage | null>(null);
  const [reportReason, setReportReason] = useState('');

  // Quick Moderator Menu & Confirmation Dialog
  const [openModMenuMsgId, setOpenModMenuMsgId] = useState<string | null>(null);
  const [modConfirm, setModConfirm] = useState<PendingModConfirm | null>(null);
  const [modExecuting, setModExecuting] = useState(false);

  // Suspended Member Appeal Inline State
  const [showAppealBox, setShowAppealBox] = useState(false);
  const [appealStatement, setAppealStatement] = useState('');
  const [submittingAppeal, setSubmittingAppeal] = useState(false);

  // Attachments & Upload Progress
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentItem[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Outbound Retry Queue for Failed / Offline Messages
  const failedPayloadsRef = useRef<Map<string, OutboundMessagePayload>>(new Map());

  // Voice message recorder
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Group management states
  const [groupNameInput, setGroupNameInput] = useState(conversation?.name || '');
  const [addMemberSelect, setAddMemberSelect] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastTypingEmitRef = useRef<number>(0);

  useEffect(() => {
    setGroupNameInput(conversation?.name || '');
  }, [conversation?.id, conversation?.name]);

  useEffect(() => {
    setActiveThread(null);
    setReplyTo(null);
    setEditingMsg(null);
    setPickerOpenTab(null);
    setReactionTargetMsgId(null);
    setOpenModMenuMsgId(null);
    if (targetType === 'conversation') {
      void apiRequest(`/api/conversations/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ markRead: true }),
      }).catch(() => {});
    }
  }, [targetId, targetType]);

  // Membership & Granular Channel Permission Resolution
  const myMember = useMemo(
    () => (community ? communityMembers.find((m) => m.communityId === community.id && m.uid === currentUser.uid) : undefined),
    [community, communityMembers, currentUser.uid]
  );

  const amISuspended = useMemo(() => isMemberTimedOut(myMember), [myMember]);

  const canSendInCurrentView = useMemo(() => {
    if (targetType === 'conversation') return true;
    if (!community || !activeChannelObj) return true;
    return canPostInChannel(myMember, community.ownerId, communityRoles, activeChannelObj, activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canAttachFiles = useMemo(() => {
    if (targetType === 'conversation' || !community || !activeChannelObj) return true;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'attach_files', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canUseCustomEmojis = useMemo(() => {
    if (targetType === 'conversation' || !community || !activeChannelObj) return true;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'use_custom_emojis', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canUseStickers = useMemo(() => {
    if (targetType === 'conversation' || !community || !activeChannelObj) return true;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'use_stickers', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canSendGifs = useMemo(() => {
    if (targetType === 'conversation' || !community || !activeChannelObj) return true;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'send_gifs', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canCreatePolls = useMemo(() => {
    if (targetType === 'conversation' || !community || !activeChannelObj) return false;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'create_polls', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canManagePolls = useMemo(() => {
    if (!community || !activeChannelObj) return false;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'manage_polls', activeCategoryObj);
  }, [community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canPinMessages = useMemo(() => {
    if (targetType === 'conversation') return true;
    if (!community || !activeChannelObj) return false;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'manage_messages', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const canDeleteOthersMessages = useMemo(() => {
    if (targetType === 'conversation') return false;
    if (!community || !activeChannelObj) return false;
    return hasChannelPermission(myMember, community.ownerId, communityRoles, activeChannelObj, 'delete_messages', activeCategoryObj);
  }, [targetType, community, activeChannelObj, activeCategoryObj, myMember, communityRoles]);

  const channelMessages = useMemo(() => {
    const scoped = messages.filter(
      (m) =>
        m.targetType === targetType &&
        m.targetId === targetId &&
        (activeThread ? m.threadId === activeThread.id : !m.threadId)
    );
    if (!searchQuery.trim()) return scoped;
    const q = searchQuery.trim().toLowerCase();
    return scoped.filter((m) => m.content.toLowerCase().includes(q));
  }, [messages, targetType, targetId, activeThread, searchQuery]);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.targetType === targetType && m.targetId === targetId && m.pinned),
    [messages, targetType, targetId]
  );

  const channelPolls = useMemo(
    () => polls.filter((p) => p.channelId === targetId),
    [polls, targetId]
  );

  const channelThreads = useMemo(
    () => threads.filter((t) => t.channelId === targetId),
    [threads, targetId]
  );

  const isServerAdmin = useMemo(() => {
    if (!community) return false;
    if (community.ownerId === currentUser.uid) return true;
    if (currentUser.isPlatformAdmin) return true;
    if (myMember?.baseRole === 'owner') return true;
    return canAccessServerSettings(currentUser.uid, myMember, community, communityRoles);
  }, [community, currentUser.uid, currentUser.isPlatformAdmin, myMember, communityRoles]);

  const matchingSlashHints = useMemo(() => {
    const trimmed = draft.trimStart();
    if (!trimmed.startsWith('/')) return [];
    const firstToken = trimmed.split(/[\s/]+/)[0].toLowerCase();
    const queryCmd = `/${firstToken.replace(/^\/+/, '')}`;

    const baseHints = [
      { cmd: '/help', usage: '/help', desc: 'Show built-in bot & utilities' },
      { cmd: '/ping', usage: '/ping', desc: 'Check bot responsiveness' },
      { cmd: '/roll', usage: '/roll', desc: 'Roll a 1–100 random number' },
      { cmd: '/stats', usage: '/stats', desc: 'Display community member & message totals' },
    ];

    const adminHints = isServerAdmin
      ? [
          { cmd: '/cmds', usage: '/cmds', desc: 'Display all administrative and server commands' },
          { cmd: '/ban', usage: '/ban @username [duration e.g. 24h] [reason]', desc: 'Permanently or temporarily ban a member from the server' },
          { cmd: '/tempban', usage: '/tempban @username 24h [reason]', desc: 'Temporarily ban a member for a set duration' },
          { cmd: '/unban', usage: '/unban @username [reason]', desc: 'Remove an active ban so a member can rejoin' },
          { cmd: '/kick', usage: '/kick @username [reason]', desc: 'Remove a member from the server (can rejoin via invite)' },
          { cmd: '/suspend', usage: '/suspend @username 30m [reason]', desc: 'Temporarily suspend a member from posting or speaking' },
          { cmd: '/unsuspend', usage: '/unsuspend @username [reason]', desc: 'Restore access to a suspended member immediately' },
          { cmd: '/warning', usage: '/warning @username [reason]', desc: 'Issue an official warning with warning points' },
        ]
      : [];

    const botHints = (bots || [])
      .filter((b) => isServerAdmin || b.allowMembers !== false)
      .map((b) => {
        const slug = b.slug || b.name.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
        return {
          cmd: `/${slug}`,
          usage: `/${slug}/<message>`,
          desc: `${b.name}: ${b.description || 'Send custom bot message'}`,
        };
      });

    const allHints = [...baseHints, ...adminHints, ...botHints];

    if (trimmed.includes(' ') || trimmed.includes('/')) {
      const match = allHints.find((h) => h.cmd === queryCmd);
      return match ? [match] : [];
    }
    return allHints.filter((h) => h.cmd.startsWith(queryCmd) || h.cmd === queryCmd);
  }, [draft, isServerAdmin, bots]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [channelMessages.length, targetId]);

  useEffect(() => {
    if (!recordingVoice) return;
    const interval = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => clearInterval(interval);
  }, [recordingVoice]);

  const resolveMemberTag = (
    uid: string
  ): { label?: string; color?: string; emojiUrl?: string; emojiName?: string } => {
    if (community) {
      const mem = communityMembers.find((m) => m.communityId === community.id && m.uid === uid);
      if (mem?.tagId) {
        const tag = communityTags.find((t) => t.id === mem.tagId);
        if (tag) {
          return {
            label: tag.label,
            color: tag.color,
            emojiUrl: tag.emojiUrl || (tag.label === community.tagText ? community.tagEmojiUrl : undefined),
            emojiName: tag.emojiName || community.tagEmojiName,
          };
        }
      }
    }
    const u = users[uid];
    if (u?.communityTagText || u?.communityTagEmojiUrl) {
      return {
        label: u.communityTagText,
        color: u.communityTagColor || '#FCCD31',
        emojiUrl: u.communityTagEmojiUrl,
        emojiName: u.communityTagEmojiName,
      };
    }
    return {};
  };

  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const emitTypingStop = useCallback(() => {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (lastTypingEmitRef.current > 0) {
      lastTypingEmitRef.current = 0;
      onSendWsEvent('typing:stop', { targetId });
    }
  }, [onSendWsEvent, targetId]);

  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = composerTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!val.trim() || val.startsWith('/')) {
      emitTypingStop();
      return;
    }
    const now = Date.now();
    if (now - lastTypingEmitRef.current > 2000) {
      lastTypingEmitRef.current = now;
      onSendWsEvent('typing:start', { targetId });
    }
    if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = setTimeout(() => {
      emitTypingStop();
    }, 2800);
  };

  const dispatchOutboundPayload = useCallback(
    async (payload: OutboundMessagePayload) => {
      try {
        const res = await apiRequest<{
          message?: ChatMessage;
          clientTempId?: string;
          moderationExecuted?: boolean;
          actionType?: string;
          log?: ModerationLogEntry;
          warning?: ModerationWarningRecord;
        }>('/api/messages', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        failedPayloadsRef.current.delete(payload.clientTempId);

        if (res.moderationExecuted) {
          onReconcileMessage(payload.clientTempId, null);
          const targetName = res.log ? users[res.log.targetUid]?.username || res.log.targetUid : 'member';
          onToast(
            `Moderation action (${res.actionType || 'action'}) executed for @${targetName}.`,
            'success'
          );
          onRefreshBootstrap();
          return;
        }

        onReconcileMessage(payload.clientTempId, res.message || null);
      } catch (err: unknown) {
        // Check if this was a hard validation/permission rejection vs transient network error
        const errText = err instanceof Error ? err.message : 'Failed to send message.';
        const isHardRejection =
          /permission|suspended|banned|slow mode|blocked|usage:|cannot|specify|not found|read-only|disabled/i.test(
            errText
          );
        if (isHardRejection) {
          failedPayloadsRef.current.delete(payload.clientTempId);
          onReconcileMessage(payload.clientTempId, null);
        } else {
          failedPayloadsRef.current.set(payload.clientTempId, payload);
          onFailMessage(payload.clientTempId);
        }
        onToast(errText, 'error');
      }
    },
    [onFailMessage, onReconcileMessage, onRefreshBootstrap, onToast, users]
  );

  // Automatically flush queued failed messages when browser regains network connectivity
  useEffect(() => {
    const handleOnline = () => {
      const entries = Array.from(failedPayloadsRef.current.values());
      if (entries.length === 0) return;
      for (const item of entries) {
        void dispatchOutboundPayload(item);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [dispatchOutboundPayload]);

  const handleSendMessage = async (
    e?: React.FormEvent,
    overrideOptions?: { content?: string; attachments?: AttachmentItem[] }
  ) => {
    e?.preventDefault();
    const contentToSend = (overrideOptions?.content !== undefined ? overrideOptions.content : draft).trim();
    const attachmentsToSend = overrideOptions?.attachments ?? pendingAttachments;

    if (!contentToSend && attachmentsToSend.length === 0) return;
    emitTypingStop();

    const isSlashMod = contentToSend.startsWith('/');
    const clientTempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();

    if (!isSlashMod) {
      const optimisticMsg: ChatMessage = {
        id: clientTempId,
        clientTempId,
        deliveryStatus: 'sending',
        authorId: currentUser.uid,
        targetId,
        targetType,
        communityId: community?.id,
        threadId: activeThread?.id,
        content: contentToSend || (attachmentsToSend[0]?.kind === 'sticker' ? '' : attachmentsToSend[0]?.fileName || 'Attachment'),
        replyToId: replyTo?.id,
        pinned: false,
        edited: false,
        reactions: [],
        attachments: attachmentsToSend,
        mentions: [],
        readBy: [currentUser.uid],
        delivered: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      onOptimisticSend(optimisticMsg);
    }

    const payload: OutboundMessagePayload = {
      clientTempId,
      targetId,
      targetType,
      content:
        contentToSend ||
        (attachmentsToSend[0]?.kind === 'sticker'
          ? `[Sticker: ${attachmentsToSend[0].fileName}]`
          : attachmentsToSend[0]?.kind === 'gif'
          ? `[GIF: ${attachmentsToSend[0].fileName}]`
          : 'Attachment'),
      replyToId: replyTo?.id,
      attachments: attachmentsToSend,
      threadId: activeThread?.id,
    };

    if (overrideOptions === undefined) {
      setDraft('');
      setPendingAttachments([]);
    }
    setReplyTo(null);
    setPickerOpenTab(null);
    onSendWsEvent('typing:stop', { targetId });

    await dispatchOutboundPayload(payload);
  };

  const handleRetryFailedMessage = async (msg: ChatMessage) => {
    const key = msg.clientTempId || msg.id;
    const stored = failedPayloadsRef.current.get(key) || {
      clientTempId: key,
      targetId: msg.targetId,
      targetType: msg.targetType,
      content: msg.content,
      replyToId: msg.replyToId,
      attachments: msg.attachments,
      threadId: msg.threadId,
    };
    onOptimisticSend({ ...msg, deliveryStatus: 'sending' });
    await dispatchOutboundPayload(stored);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateMessageAttachment(file.name, file.type || 'application/octet-stream', file.size);
    if (!validation.valid) {
      onToast(validation.error || 'Unsupported file.', 'error');
      return;
    }

    setUploadProgress(20);
    try {
      let fileToUpload = file;
      if (file.type.startsWith('image/') && !file.type.includes('gif')) {
        try {
          const compressed = await compressImageForUpload(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
          fileToUpload = compressed.file;
        } catch {
          fileToUpload = file;
        }
      }

      setUploadProgress(40);
      const fbUrl = await tryUploadToFirebaseStorage(fileToUpload, 'attachments');
      const uploaded = fbUrl
        ? { url: fbUrl, sizeBytes: fileToUpload.size, mimeType: fileToUpload.type || 'application/octet-stream' }
        : await uploadMediaFile(fileToUpload, 'attachment', (pct) => setUploadProgress(Math.max(40, pct)));
      setUploadProgress(100);

      const item: AttachmentItem = {
        id: `att_${Date.now()}`,
        kind: validation.kind,
        fileName: file.name,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        url: uploaded.url,
      };
      setPendingAttachments((prev) => [...prev, item]);
      setTimeout(() => setUploadProgress(null), 300);
    } catch (err: unknown) {
      setUploadProgress(null);
      onToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    }
  };

  const handleChatPaste = async (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.indexOf('image') !== -1) {
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        setUploadProgress(20);
        try {
          const { file: optimized } = await compressImageForUpload(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
          setUploadProgress(50);
          const uploaded = await uploadMediaFile(optimized, 'attachment', (pct) => setUploadProgress(Math.max(50, pct)));
          setUploadProgress(100);
          const att: AttachmentItem = {
            id: `att_pasted_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'image',
            fileName: file.name || `pasted-image-${Date.now()}.png`,
            mimeType: uploaded.mimeType || 'image/webp',
            sizeBytes: uploaded.sizeBytes,
            url: uploaded.url,
          };
          setPendingAttachments((prev) => [...prev, att]);
          onToast('Pasted image attached!', 'success');
          setTimeout(() => setUploadProgress(null), 300);
        } catch (err: unknown) {
          setUploadProgress(null);
          onToast(err instanceof Error ? err.message : 'Failed to paste image.', 'error');
        }
      }
    }
  };

  const handlePollImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      let fileToUpload = file;
      if (file.type.startsWith('image/') && !file.type.includes('gif')) {
        try {
          const compressed = await compressImageForUpload(file, { maxWidth: 1200, maxHeight: 1200, quality: 0.85 });
          fileToUpload = compressed.file;
        } catch {
          fileToUpload = file;
        }
      }
      const uploaded = await uploadMediaFile(fileToUpload, 'attachment');
      setPollImageUrl(uploaded.url);
      onToast('Poll image attached.', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to upload poll image.', 'error');
    }
  };

  const handleToggleVoiceRecord = async () => {
    if (recordingVoice) {
      mediaRecorderRef.current?.stop();
      setRecordingVoice(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast('Microphone recording is not supported in this browser environment.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const voiceFile = new File([blob], `voice-note-${Date.now()}.webm`, {
          type: blob.type || 'audio/webm',
        });
        setUploadProgress(40);
        try {
          const uploaded = await uploadMediaFile(voiceFile, 'attachment');
          setPendingAttachments((prev) => [
            ...prev,
            {
              id: `att_voice_${Date.now()}`,
              kind: 'voice',
              fileName: voiceFile.name,
              mimeType: uploaded.mimeType,
              sizeBytes: uploaded.sizeBytes,
              url: uploaded.url,
              durationSec: recordSeconds || 1,
            },
          ]);
        } catch (err: unknown) {
          onToast(err instanceof Error ? err.message : 'Failed to upload voice clip.', 'error');
        } finally {
          setUploadProgress(null);
          setRecordSeconds(0);
        }
      };
      mediaRecorderRef.current = recorder;
      setRecordSeconds(0);
      setRecordingVoice(true);
      recorder.start();
    } catch {
      onToast('Microphone permission denied or no audio input available.', 'error');
    }
  };

  const handleSaveEdit = async (msgId: string) => {
    if (!editDraft.trim()) return;
    try {
      await apiRequest(`/api/messages/${msgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: editDraft.trim() }),
      });
      setEditingMsg(null);
      setEditDraft('');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Edit failed.', 'error');
    }
  };

  const handleToggleReaction = async (msgId: string, emoji: string) => {
    try {
      await apiRequest(`/api/messages/${msgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ emojiReaction: emoji }),
      });
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Reaction failed.', 'error');
    }
  };

  const handleTogglePin = async (msgId: string) => {
    try {
      await apiRequest(`/api/messages/${msgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ togglePin: true }),
      });
      onToast('Updated pinned message state.', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Unable to pin message.', 'error');
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    try {
      await apiRequest(`/api/messages/${msgId}`, { method: 'DELETE' });
      onToast('Message deleted.', 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Unable to delete message.', 'error');
    }
  };

  const handleBookmarkMessage = async (msg: ChatMessage) => {
    try {
      const author = users[msg.authorId];
      await apiRequest('/api/saved-messages', {
        method: 'POST',
        body: JSON.stringify({
          note: msg.content,
          sourceLabel: `${author?.displayName || 'User'} in ${title}`,
          originalMessageId: msg.id,
          attachments: msg.attachments,
        }),
      });
      onToast('Saved to your personal Saved Messages!', 'success');
      onRefreshBootstrap();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to save message.', 'error');
    }
  };

  const handleCreateThread = async (msg: ChatMessage) => {
    if (!community) return;
    try {
      const res = await apiRequest<{ thread: MessageThreadItem }>('/api/threads', {
        method: 'POST',
        body: JSON.stringify({
          communityId: community.id,
          channelId: targetId,
          parentMessageId: msg.id,
          title: msg.content.slice(0, 48) || 'Thread Discussion',
        }),
      });
      setActiveThread(res.thread);
      onToast('Thread started!', 'success');
      onRefreshBootstrap();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create thread.', 'error');
    }
  };

  const handleForwardSubmit = async (dest: { id: string; type: 'conversation' | 'channel'; label: string }) => {
    if (!forwardingMsg) return;
    try {
      const origAuthor = users[forwardingMsg.authorId]?.displayName || 'Member';
      await apiRequest('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          targetId: dest.id,
          targetType: dest.type,
          content: forwardingMsg.content,
          forwardedFrom: origAuthor,
          attachments: forwardingMsg.attachments,
        }),
      });
      setForwardingMsg(null);
      onToast(`Forwarded to ${dest.label}`, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Forward failed.', 'error');
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingMsg) return;
    try {
      await apiRequest('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'message',
          targetId: reportingMsg.id,
          communityId: community?.id,
          reason: reportReason,
        }),
      });
      setReportingMsg(null);
      setReportReason('');
      onToast('Report submitted to Trust & Safety moderators.', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Report failed.', 'error');
    }
  };

  const handleExecuteModConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!community || !modConfirm) return;
    setModExecuting(true);
    try {
      await apiRequest(`/api/communities/${community.id}/moderate`, {
        method: 'POST',
        body: JSON.stringify({
          targetUid: modConfirm.targetUid,
          actionType: modConfirm.actionType,
          reason: modConfirm.reason.trim() || `Action (${modConfirm.actionType}) issued in #${title}`,
          durationMinutes: modConfirm.durationMinutes,
          points: modConfirm.points,
        }),
      });
      onToast(`Executed ${modConfirm.actionType} on ${modConfirm.targetName}.`, 'success');
      setModConfirm(null);
      setOpenModMenuMsgId(null);
      onRefreshBootstrap();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Moderation action failed.', 'error');
    } finally {
      setModExecuting(false);
    }
  };

  const handleSubmitSuspensionAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!community || !appealStatement.trim()) return;
    setSubmittingAppeal(true);
    try {
      await apiRequest(`/api/communities/${community.id}/appeals`, {
        method: 'POST',
        body: JSON.stringify({ statement: appealStatement.trim() }),
      });
      setAppealStatement('');
      setShowAppealBox(false);
      onToast('Your suspension appeal has been submitted to server moderators.', 'success');
      onRefreshBootstrap();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to submit appeal.', 'error');
    } finally {
      setSubmittingAppeal(false);
    }
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!community) return;
    try {
      await apiRequest('/api/polls', {
        method: 'POST',
        body: JSON.stringify({
          communityId: community.id,
          channelId: targetId,
          question: pollQuestion,
          imageUrl: pollImageUrl || undefined,
          options: pollOpts.filter((o) => o.trim()),
          expiresInHours: 48,
        }),
      });
      setPollQuestion('');
      setPollImageUrl('');
      setPollOpts(['', '']);
      setShowPollCreator(false);
      onToast('Poll published to channel!', 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create poll.', 'error');
    }
  };

  const handleVotePoll = async (pollId: string, optionId: string) => {
    try {
      await apiRequest(`/api/polls/${pollId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      });
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Vote failed.', 'error');
    }
  };

  const handleDeletePoll = async (pollId: string) => {
    try {
      await apiRequest(`/api/polls/${pollId}`, { method: 'DELETE' });
      onToast('Poll removed.', 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to remove poll.', 'error');
    }
  };

  // Universal Picker Selection Handlers
  const handleSelectStandardEmoji = (symbol: string) => {
    if (reactionTargetMsgId) {
      void handleToggleReaction(reactionTargetMsgId, symbol);
      setReactionTargetMsgId(null);
      setPickerOpenTab(null);
      return;
    }
    setDraft((prev) => `${prev}${symbol}`);
  };

  const handleSelectCustomEmoji = (emoji: CustomEmojiItem) => {
    if (reactionTargetMsgId) {
      void handleToggleReaction(reactionTargetMsgId, emoji.shortcode);
      setReactionTargetMsgId(null);
      setPickerOpenTab(null);
      return;
    }
    setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${emoji.shortcode} `);
  };

  const handleSelectSticker = (sticker: CustomStickerItem) => {
    const att: AttachmentItem = {
      id: `att_stk_${Date.now()}`,
      kind: 'sticker',
      fileName: sticker.name,
      mimeType: sticker.mimeType || 'image/png',
      sizeBytes: 1024,
      url: sticker.imageUrl,
      attribution: `@${sticker.uploaderUsername}`,
    };
    void handleSendMessage(undefined, { content: '', attachments: [att] });
  };

  const handleSelectGif = (gif: ExternalGifItem) => {
    const att: AttachmentItem = {
      id: `att_gif_${Date.now()}`,
      kind: 'gif',
      fileName: gif.title || 'Animated GIF',
      mimeType: 'image/gif',
      sizeBytes: 2048,
      url: gif.url,
      provider: gif.provider,
      attribution: gif.attribution,
    };
    void handleSendMessage(undefined, { content: '', attachments: [att] });
  };

  const chatBgClasses: Record<string, string> = {
    clean: 'bg-neutral-50/60 dark:bg-neutral-950/60',
    'warm-glow': 'bg-gradient-to-b from-[#FCCD31]/12 via-white to-yellow-50/40 dark:from-[#1B180E] dark:via-neutral-950 dark:to-neutral-950',
    'obsidian-grid': 'bg-neutral-100/70 dark:bg-[#0D0F14]',
    'frosted-amber': 'bg-[#FCCD31]/8 dark:bg-[#17150E]',
  };

  const effectiveBgKey =
    targetType === 'channel' && community?.serverBackground
      ? community.serverBackground
      : currentUser.chatPrefs.chatBackground;

  const otherDmUserId =
    conversation?.type === 'dm' ? conversation.memberIds.find((id) => id !== currentUser.uid) : undefined;

  const cleanChannelTitle = title.replace(/^#+/, '');
  const formattedHeading = targetType === 'channel' ? `#${cleanChannelTitle}` : title;
  const welcomeHeroBanner = targetType === 'channel' ? community?.welcomeBannerUrl || community?.bannerUrl : undefined;

  return (
    <div className={`flex flex-col h-full min-h-0 ${chatBgClasses[effectiveBgKey] || chatBgClasses.clean}`}>
      {/* Contextual Top Header */}
      <header className="h-11 lg:h-14 px-4 sm:px-5 border-b border-neutral-200/80 dark:border-white/10 liquid-glass-subtle flex items-center justify-between gap-3 shrink-0">
        <div className="hidden lg:flex items-center gap-2.5 min-w-0">
          {targetType === 'channel' ? (
            channelType === 'announcement' ? (
              <Megaphone className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
            ) : channelType === 'media' ? (
              <ImageIcon className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
            ) : channelType === 'private' ? (
              <Lock className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
            ) : (
              <Hash className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
            )
          ) : otherDmUserId && users[otherDmUserId] ? (
            <UserAvatar user={users[otherDmUserId]} size="sm" />
          ) : (
            <Users className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate">
                {activeThread ? `${formattedHeading} / ${activeThread.title}` : formattedHeading}
              </h2>
              {slowModeSeconds > 0 && (
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap tabular-nums">
                  · Slow mode {slowModeSeconds}s
                </span>
              )}
              {activeChannelObj?.readOnly && (
                <span className="text-[11px] text-amber-600 dark:text-amber-400 whitespace-nowrap">
                  · Read-only
                </span>
              )}
              {(community?.isDemo || conversation?.isDemo) && (
                <span className="text-[11px] text-neutral-400 dark:text-neutral-500 whitespace-nowrap">
                  · Demo
                </span>
              )}
            </div>
            {subtitle && (
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate hidden sm:block">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <span className="lg:hidden text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
          {subtitle || formattedHeading}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeThread && (
            <button
              type="button"
              onClick={() => setActiveThread(null)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-neutral-200/70 dark:bg-white/10 text-neutral-800 dark:text-neutral-200 whitespace-nowrap cursor-pointer"
            >
              Back to Channel
            </button>
          )}

          <div className="relative hidden md:block">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-2.5" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search messages..."
              aria-label="Search messages in view"
              className="h-8 w-40 lg:w-48 pl-8 pr-2.5 rounded-lg bg-white/80 dark:bg-neutral-900/80 border border-neutral-200/80 dark:border-white/10 text-xs text-neutral-800 dark:text-neutral-200 focus:outline-none focus:border-[#FCCD31]"
            />
          </div>

          {targetType === 'conversation' && (
            <>
              <button
                type="button"
                onClick={() => onStartCall(targetId, false, otherDmUserId)}
                aria-label="Start voice call"
                title="Start Voice Call"
                className="p-2 rounded-lg hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
              >
                <Phone className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onStartCall(targetId, true, otherDmUserId)}
                aria-label="Start video call"
                title="Start Video Call"
                className="p-2 rounded-lg hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
              >
                <Video className="w-4 h-4" />
              </button>
              {conversation?.type === 'group' && (
                <button
                  type="button"
                  onClick={() => setShowGroupPanel((v) => !v)}
                  aria-label="Manage group members"
                  title="Group Settings & Members"
                  className="p-2 rounded-lg hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                </button>
              )}
            </>
          )}

          {targetType === 'channel' && (
            <>
              {canCreatePolls && (
                <button
                  type="button"
                  onClick={() => setShowPollCreator((v) => !v)}
                  aria-label="Create poll"
                  title="Create Poll"
                  className="p-2 rounded-lg hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                >
                  <BarChart2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowThreadsDrawer((v) => !v)}
                aria-label="View channel threads"
                title="Threads"
                className="p-2 rounded-lg hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 relative cursor-pointer"
              >
                <MessageSquarePlus className="w-4 h-4" />
                {channelThreads.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 text-[9px] font-bold text-[#8F6300] dark:text-[#FCCD31] tabular-nums">
                    {channelThreads.length}
                  </span>
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowPinnedDrawer((v) => !v)}
            aria-label="View pinned messages"
            title="Pinned Messages"
            className="p-2 rounded-lg hover:bg-neutral-200/60 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 relative cursor-pointer"
          >
            <Pin className="w-4 h-4" />
            {pinnedMessages.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 text-[9px] font-bold text-[#8F6300] dark:text-[#FCCD31] tabular-nums">
                {pinnedMessages.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Pinned Drawer */}
      {showPinnedDrawer && (
        <div className="px-5 py-3 border-b border-neutral-200/80 dark:border-white/10 bg-white/90 dark:bg-neutral-900/90 space-y-2 max-h-48 overflow-y-auto">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 tabular-nums">
              Pinned Messages ({pinnedMessages.length})
            </span>
            <button
              type="button"
              onClick={() => setShowPinnedDrawer(false)}
              aria-label="Close pinned messages"
              className="text-xs text-neutral-500 hover:text-neutral-800 cursor-pointer"
            >
              Close
            </button>
          </div>
          {pinnedMessages.length === 0 ? (
            <p className="text-xs text-neutral-500">No pinned messages in this conversation yet.</p>
          ) : (
            pinnedMessages.map((pm) => (
              <div key={pm.id} className="text-xs py-1.5 border-t border-neutral-100 dark:border-white/5">
                <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {users[pm.authorId]?.displayName || 'Member'}:{' '}
                </span>
                <span className="text-neutral-600 dark:text-neutral-300">
                  <RichMessageText content={pm.content} globalEmojis={globalEmojis} community={community} />
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Threads Drawer */}
      {showThreadsDrawer && (
        <div className="px-5 py-3 border-b border-neutral-200/80 dark:border-white/10 bg-white/90 dark:bg-neutral-900/90 space-y-2 max-h-48 overflow-y-auto">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 tabular-nums">
              Channel Threads ({channelThreads.length})
            </span>
            <button
              type="button"
              onClick={() => setShowThreadsDrawer(false)}
              className="text-xs text-neutral-500 cursor-pointer"
            >
              Close
            </button>
          </div>
          {channelThreads.length === 0 ? (
            <p className="text-xs text-neutral-500">
              Hover any message and click the Thread icon to spin off a focused discussion.
            </p>
          ) : (
            channelThreads.map((th) => (
              <button
                key={th.id}
                type="button"
                onClick={() => {
                  setActiveThread(th);
                  setShowThreadsDrawer(false);
                }}
                className="w-full text-left py-1.5 px-2.5 rounded-lg hover:bg-amber-50 dark:hover:bg-white/5 flex items-center justify-between text-xs cursor-pointer"
              >
                <span className="font-semibold text-neutral-800 dark:text-neutral-100">{th.title}</span>
                <span className="text-neutral-500 tabular-nums">{th.messageCount} replies</span>
              </button>
            ))
          )}
        </div>
      )}

      {/* Poll Creator with Optional Poll Image */}
      {showPollCreator && (
        <form
          onSubmit={handleCreatePoll}
          className="px-5 py-4 border-b border-neutral-200/80 dark:border-white/10 bg-white/95 dark:bg-neutral-900/95 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100">Create Community Poll</span>
            <button
              type="button"
              onClick={() => setShowPollCreator(false)}
              className="text-xs text-neutral-500 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              required
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder="Ask a question..."
              aria-label="Poll question"
              className="flex-1 h-9 px-3 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
            />
            <input
              ref={pollImageInputRef}
              type="file"
              accept="image/*"
              onChange={handlePollImageUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => pollImageInputRef.current?.click()}
              className="h-9 px-3 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-medium text-neutral-700 dark:text-neutral-300 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
              <span>{pollImageUrl ? 'Change Poll Image' : 'Add Poll Image'}</span>
            </button>
          </div>
          {pollImageUrl && (
            <div className="relative inline-block">
              <img
                src={pollImageUrl}
                alt="Poll attachment preview"
                referrerPolicy="no-referrer"
                className="h-20 rounded-lg object-cover border border-neutral-200 dark:border-white/10"
              />
              <button
                type="button"
                aria-label="Remove poll image"
                onClick={() => setPollImageUrl('')}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-neutral-900 text-white flex items-center justify-center text-[10px] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {pollOpts.map((opt, idx) => (
              <input
                key={idx}
                type="text"
                required={idx < 2}
                value={opt}
                onChange={(e) => {
                  const next = [...pollOpts];
                  next[idx] = e.target.value;
                  setPollOpts(next);
                }}
                placeholder={`Option ${idx + 1}`}
                aria-label={`Poll option ${idx + 1}`}
                className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
            ))}
          </div>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => pollOpts.length < 6 && setPollOpts([...pollOpts, ''])}
              className="text-xs font-medium text-[#8F6300] dark:text-[#FCCD31] cursor-pointer"
            >
              + Add Option
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
            >
              Publish Poll
            </button>
          </div>
        </form>
      )}

      {showGroupPanel && conversation?.type === 'group' && (
        <div className="px-5 py-3.5 border-b border-neutral-200/80 dark:border-white/10 bg-white/95 dark:bg-neutral-900/95 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100 tabular-nums">
              Group Conversation Settings ({conversation.memberIds.length} members)
            </span>
            <button
              type="button"
              onClick={() => setShowGroupPanel(false)}
              className="text-xs text-neutral-500 cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={groupNameInput}
              onChange={(e) => setGroupNameInput(e.target.value)}
              aria-label="Group name"
              className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
            />
            <button
              type="button"
              onClick={async () => {
                await apiRequest(`/api/conversations/${conversation.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ name: groupNameInput }),
                });
                onRefreshBootstrap();
                onToast('Group name updated.', 'success');
              }}
              className="px-3 py-1.5 rounded-lg bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
            >
              Rename
            </button>

            <select
              value={addMemberSelect}
              onChange={(e) => setAddMemberSelect(e.target.value)}
              aria-label="Select user to add to group"
              className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="">Add member...</option>
              {Object.values(users)
                .filter((u) => !conversation.memberIds.includes(u.uid))
                .map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName} (@{u.username})
                  </option>
                ))}
            </select>
            {addMemberSelect && (
              <button
                type="button"
                onClick={async () => {
                  await apiRequest(`/api/conversations/${conversation.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ addMemberUid: addMemberSelect }),
                  });
                  setAddMemberSelect('');
                  onRefreshBootstrap();
                  onToast('Member added to group.', 'success');
                }}
                className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold cursor-pointer"
              >
                Add
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                await apiRequest(`/api/conversations/${conversation.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ toggleMute: true }),
                });
                onRefreshBootstrap();
              }}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs flex items-center gap-1 cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>{conversation.mutedBy.includes(currentUser.uid) ? 'Unmute' : 'Mute'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await apiRequest(`/api/conversations/${conversation.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ clearHistory: true }),
                });
                onRefreshBootstrap();
                onToast('Conversation history cleared.', 'info');
              }}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs cursor-pointer"
            >
              Clear Chat
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Message & Poll Feed */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-4 min-h-0">
        {/* Welcome Banner at Top of Stream */}
        <div className="pb-4 border-b border-neutral-200/70 dark:border-white/10 space-y-3">
          {welcomeHeroBanner && (
            <div className="relative h-28 sm:h-36 rounded-2xl overflow-hidden border border-neutral-200/80 dark:border-white/10">
              <img
                src={welcomeHeroBanner}
                alt={`${community?.name || 'Community'} welcome banner`}
                referrerPolicy="no-referrer"
                onError={(ev) => {
                  (ev.currentTarget as HTMLImageElement).style.display = 'none';
                }}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent flex items-end p-4">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate">{community?.name}</p>
                  {community?.welcomeMessage && (
                    <p className="text-xs text-white/85 truncate">{community.welcomeMessage}</p>
                  )}
                </div>
              </div>
            </div>
          )}
          <div>
            <h3 className="text-lg font-bold text-neutral-900 dark:text-neutral-100">
              {targetType === 'channel' ? `Welcome to #${cleanChannelTitle}` : title}
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {subtitle ||
                'Start of real-time history. Supports custom :shortcodes:, stickers, GIFs, replies, threads, attachments, and moderation slash commands.'}
            </p>
          </div>
        </div>

        {/* Active Polls in Channel */}
        {channelPolls.map((poll) => {
          const totalVotes = poll.options.reduce((acc, o) => acc + o.voterIds.length, 0);
          return (
            <div key={poll.id} className="p-4 rounded-2xl liquid-glass space-y-3 max-w-xl">
              <div className="flex items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <span>Community Poll · Created by {users[poll.creatorId]?.displayName || 'Member'}</span>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">{totalVotes} votes</span>
                  {(poll.creatorId === currentUser.uid || canManagePolls) && (
                    <button
                      type="button"
                      onClick={() => handleDeletePoll(poll.id)}
                      aria-label="Delete poll"
                      className="text-rose-500 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">{poll.question}</p>
              {poll.imageUrl && (
                <ResilientAttachmentImage
                  url={poll.imageUrl}
                  alt={poll.question}
                  className="max-h-48 w-full object-cover rounded-xl"
                />
              )}
              <div className="space-y-2">
                {poll.options.map((opt) => {
                  const pct = totalVotes > 0 ? Math.round((opt.voterIds.length / totalVotes) * 100) : 0;
                  const voted = opt.voterIds.includes(currentUser.uid);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleVotePoll(poll.id, opt.id)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-colors relative overflow-hidden cursor-pointer ${
                        voted
                          ? 'border-[#FCCD31] bg-[#FCCD31]/10'
                          : 'border-neutral-200/80 dark:border-white/10 hover:border-[#FCCD31]/50'
                      }`}
                    >
                      <div
                        aria-hidden="true"
                        className="absolute inset-y-0 left-0 bg-[#FCCD31]/15 transition-opacity"
                        style={{ width: `${pct}%` }}
                      />
                      <div className="relative flex items-center justify-between text-xs font-medium text-neutral-900 dark:text-neutral-100">
                        <span>{opt.text}</span>
                        <span className="tabular-nums text-neutral-600 dark:text-neutral-300">
                          {pct}% ({opt.voterIds.length})
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {/* Message List */}
        {channelMessages.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
              {searchQuery ? 'No messages match your search query.' : 'No messages yet — say hello!'}
            </p>
          </div>
        ) : (
          channelMessages.map((msg) => {
            const author = users[msg.authorId];
            const parent = msg.replyToId ? messages.find((m) => m.id === msg.replyToId) : undefined;
            const tagInfo = resolveMemberTag(msg.authorId);
            const isMine = msg.authorId === currentUser.uid;
            const bubbleMode = currentUser.chatPrefs.bubbleStyle;
            const authorMember = community
              ? communityMembers.find((m) => m.communityId === community.id && m.uid === msg.authorId)
              : undefined;
            const authorRoleBadge =
              targetType === 'channel' && community && !msg.isBot
                ? resolveMemberRoleIcon(authorMember, community.ownerId, communityRoles, community)
                : undefined;

            const canModThisAuthor =
              targetType === 'channel' &&
              Boolean(community) &&
              !isMine &&
              !msg.isBot &&
              (canModerateTarget(myMember, authorMember, community!.ownerId, communityRoles, 'warn_members') ||
                canModerateTarget(myMember, authorMember, community!.ownerId, communityRoles, 'timeout_members') ||
                canModerateTarget(myMember, authorMember, community!.ownerId, communityRoles, 'kick_members') ||
                canModerateTarget(myMember, authorMember, community!.ownerId, communityRoles, 'ban_members'));

            const hideRedundantPlaceholderText =
              msg.attachments.length > 0 &&
              (/^\[(Sticker|GIF):/i.test(msg.content.trim()) || msg.content.trim() === 'Attachment');

            return (
              <article
                key={msg.id}
                id={`msg-${msg.id}`}
                className={`group relative flex items-start gap-3 rounded-2xl transition-colors ${
                  msg.deliveryStatus === 'sending' ? 'opacity-75' : ''
                } ${
                  msg.deliveryStatus === 'failed'
                    ? 'border border-rose-400/50 bg-rose-50/40 dark:bg-rose-950/20 p-3'
                    : bubbleMode === 'compact'
                    ? 'py-1 px-2 hover:bg-black/[0.03] dark:hover:bg-white/[0.03]'
                    : bubbleMode === 'glass'
                    ? 'p-3 liquid-glass-subtle hover:border-[#FCCD31]/30'
                    : 'py-2 px-3 hover:bg-black/[0.03] dark:hover:bg-white/[0.03]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => !msg.isBot && onOpenUserProfile(msg.authorId)}
                  aria-label={`Open profile for ${msg.isBot ? msg.botName || 'Bot' : author?.displayName || 'member'}`}
                  className="mt-0.5 cursor-pointer shrink-0"
                >
                  {msg.isBot && msg.botAvatarUrl ? (
                    <img
                      src={msg.botAvatarUrl}
                      alt={msg.botName || 'Bot'}
                      className="w-10 h-10 rounded-2xl object-cover ring-2 ring-[#FCCD31]/40 shadow-sm"
                    />
                  ) : (
                    <UserAvatar user={author} size="md" />
                  )}
                </button>

                <div className="flex-1 min-w-0 space-y-1">
                  {parent && (
                    <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                      <CornerUpLeft className="w-3 h-3 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                      <span className="font-semibold">@{users[parent.authorId]?.username || 'member'}</span>
                      <span className="truncate">{parent.content}</span>
                    </div>
                  )}

                  {msg.forwardedFrom && (
                    <div className="text-[11px] italic text-neutral-500 dark:text-neutral-400">
                      Forwarded from {msg.forwardedFrom}
                    </div>
                  )}

                  {/* Author & Timestamp & Delivery Status */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(msg.authorId)}
                      className="text-sm text-neutral-900 dark:text-neutral-100 hover:underline cursor-pointer"
                    >
                      <StyledDisplayName
                        name={msg.isBot ? msg.botName || 'Bot' : author?.displayName || 'Member'}
                        font={msg.isBot ? 'Mainframe' : author?.displayFont}
                        effect={msg.isBot ? 'Solid' : author?.nameEffect}
                        nameColor={msg.isBot ? undefined : author?.nameColor}
                        namePlate={msg.isBot ? 'None' : author?.namePlate}
                        tagText={tagInfo.label}
                        tagColor={tagInfo.color}
                        tagEmojiUrl={tagInfo.emojiUrl}
                        tagEmojiName={tagInfo.emojiName}
                        roleBadge={authorRoleBadge}
                        isBot={msg.isBot}
                      />
                    </button>
                    <span className="text-[11px] text-neutral-400 dark:text-neutral-500 tabular-nums">
                      {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      {msg.edited ? ' · edited' : ''}
                      {msg.pinned ? ' · pinned' : ''}
                    </span>
                    {msg.deliveryStatus === 'sending' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-neutral-400">
                        <Clock className="w-3 h-3" />
                        <span>Sending...</span>
                      </span>
                    )}
                    {msg.deliveryStatus === 'failed' && (
                      <span className="inline-flex items-center gap-2 text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
                        <span>Delivery failed</span>
                        <button
                          type="button"
                          onClick={() => handleRetryFailedMessage(msg)}
                          className="inline-flex items-center gap-1 underline hover:text-rose-700 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      </span>
                    )}
                    {isMine && msg.deliveryStatus !== 'sending' && msg.deliveryStatus !== 'failed' && targetType === 'conversation' && (
                      <span
                        title={msg.readBy.length > 1 ? 'Read' : 'Delivered'}
                        className="text-neutral-400 dark:text-neutral-500 inline-flex items-center"
                      >
                        {msg.readBy.length > 1 ? (
                          <CheckCheck className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </span>
                    )}
                  </div>

                  {/* Body or Inline Editor */}
                  {editingMsg?.id === msg.id ? (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        aria-label="Edit message content"
                        className="flex-1 h-9 px-3 rounded-lg border border-[#FCCD31] bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-neutral-100"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(msg.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingMsg(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    !hideRedundantPlaceholderText &&
                    msg.content && (
                      <div className="text-sm text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap break-words leading-relaxed">
                        <RichMessageText
                          content={msg.content}
                          globalEmojis={globalEmojis}
                          community={community}
                        />
                      </div>
                    )
                  )}

                  {/* Attachments Render (Stickers, GIFs with attribution, Images, Video, Voice, Docs) */}
                  {msg.attachments.length > 0 && (
                    <div className="pt-1.5 flex flex-wrap gap-2.5">
                      {msg.attachments.map((att) => {
                        if (att.kind === 'sticker') {
                          return (
                            <div key={att.id} className="inline-flex flex-col items-start gap-1">
                              <ResilientAttachmentImage
                                url={att.url}
                                alt={att.fileName}
                                className="w-32 h-32 object-contain select-none drop-shadow-xs"
                              />
                              <span className="text-[10px] text-neutral-400">
                                {att.fileName}
                                {att.attribution ? ` · ${att.attribution}` : ''}
                              </span>
                            </div>
                          );
                        }

                        if (att.kind === 'gif') {
                          return (
                            <div
                              key={att.id}
                              className="rounded-xl overflow-hidden border border-neutral-200/80 dark:border-white/10 bg-white/80 dark:bg-neutral-900/80 max-w-xs"
                            >
                              <ResilientAttachmentImage
                                url={att.url}
                                alt={att.fileName}
                                className="max-h-60 w-auto object-cover"
                              />
                              <div className="px-2.5 py-1 flex items-center justify-between gap-2 text-[10px] text-neutral-500">
                                <span className="truncate">
                                  GIF{att.provider ? ` · via ${att.provider}` : ''}
                                </span>
                                <span className="truncate">{att.fileName}</span>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={att.id}
                            className="rounded-xl overflow-hidden border border-neutral-200/80 dark:border-white/10 bg-white/80 dark:bg-neutral-900/80 max-w-xs"
                          >
                            {att.kind === 'image' ? (
                              <div className="space-y-1">
                                <ResilientAttachmentImage
                                  url={att.url}
                                  alt={att.fileName}
                                  className="max-h-56 w-auto object-cover"
                                />
                                <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-neutral-500">
                                  <span className="truncate">{att.fileName}</span>
                                  <a
                                    href={att.url}
                                    download={att.fileName}
                                    aria-label={`Download ${att.fileName}`}
                                    className="text-[#8F6300] dark:text-[#FCCD31] hover:underline shrink-0"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </a>
                                </div>
                              </div>
                            ) : att.kind === 'video' ? (
                              <video src={att.url} controls className="max-h-56 w-full" />
                            ) : att.kind === 'voice' ? (
                              <div className="p-2.5 flex items-center gap-2 min-w-[230px]">
                                <Mic className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                                <audio src={att.url} controls className="h-8 w-48" />
                              </div>
                            ) : (
                              <a
                                href={att.url}
                                download={att.fileName}
                                className="p-3 flex items-center gap-2.5 text-xs hover:bg-amber-50/50 dark:hover:bg-white/5"
                              >
                                <FileText className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
                                <span className="truncate font-medium text-neutral-800 dark:text-neutral-200">
                                  {att.fileName}
                                </span>
                                <Download className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                              </a>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Reactions Row (Standard + Custom :shortcode: Emojis) */}
                  {msg.reactions.length > 0 && (
                    <div className="pt-1.5 flex flex-wrap gap-1.5">
                      {msg.reactions.map((rg) => {
                        const mine = rg.userIds.includes(currentUser.uid);
                        return (
                          <button
                            key={rg.emoji}
                            type="button"
                            onClick={() => handleToggleReaction(msg.id, rg.emoji)}
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-xs border transition-colors tabular-nums cursor-pointer ${
                              mine
                                ? 'bg-[#FCCD31]/20 border-[#FCCD31]/60 text-[#8F6300] dark:text-[#FCCD31] font-semibold'
                                : 'bg-white/70 dark:bg-neutral-900/70 border-neutral-200/80 dark:border-white/10 text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            <ReactionEmojiBadge
                              emoji={rg.emoji}
                              globalEmojis={globalEmojis}
                              community={community}
                            />
                            <span>{rg.userIds.length}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Hover Action Toolbar */}
                {msg.deliveryStatus !== 'sending' && msg.deliveryStatus !== 'failed' && (
                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity absolute -top-3 right-3 z-10 flex items-center gap-0.5 px-1.5 py-1 rounded-xl liquid-glass shadow-sm">
                    {QUICK_EMOJIS.slice(0, 3).map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => handleToggleReaction(msg.id, em)}
                        aria-label={`React with ${em}`}
                        className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 text-xs cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setReactionTargetMsgId(msg.id);
                        setPickerOpenTab('custom_emoji');
                      }}
                      aria-label="Add custom reaction"
                      title="React with Custom Emoji"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                    >
                      <SmilePlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyTo(msg)}
                      aria-label="Reply to message"
                      title="Reply"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                    >
                      <CornerUpLeft className="w-3.5 h-3.5" />
                    </button>
                    {targetType === 'channel' && !activeThread && (
                      <button
                        type="button"
                        onClick={() => handleCreateThread(msg)}
                        aria-label="Start thread from message"
                        title="Start Thread"
                        className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setForwardingMsg(msg)}
                      aria-label="Forward message"
                      title="Forward"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                    >
                      <Forward className="w-3.5 h-3.5" />
                    </button>
                    {canPinMessages && (
                      <button
                        type="button"
                        onClick={() => handleTogglePin(msg.id)}
                        aria-label={msg.pinned ? 'Unpin message' : 'Pin message'}
                        title={msg.pinned ? 'Unpin' : 'Pin'}
                        className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleBookmarkMessage(msg)}
                      aria-label="Save message"
                      title="Save to Saved Messages"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(msg.content);
                        onToast('Message text copied.', 'info');
                      }}
                      aria-label="Copy message text"
                      title="Copy Text"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(`${window.location.origin}/#msg-${msg.id}`);
                        onToast('Message link copied.', 'info');
                      }}
                      aria-label="Copy message link"
                      title="Copy Link"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                    </button>
                    {isMine && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMsg(msg);
                          setEditDraft(msg.content);
                        }}
                        aria-label="Edit message"
                        title="Edit"
                        className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Moderator Quick Actions Menu */}
                    {canModThisAuthor && community && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenModMenuMsgId((prev) => (prev === msg.id ? null : msg.id))}
                          aria-label={`Moderate ${author?.displayName || 'member'}`}
                          title="Moderate Member"
                          className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#8F6300] dark:text-[#FCCD31] cursor-pointer"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                        </button>
                        {openModMenuMsgId === msg.id && (
                          <div className="absolute right-0 top-8 w-44 rounded-xl liquid-glass bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 shadow-lg py-1 z-30 text-xs">
                            {canModerateTarget(myMember, authorMember, community.ownerId, communityRoles, 'warn_members') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenModMenuMsgId(null);
                                  setModConfirm({
                                    targetUid: msg.authorId,
                                    targetName: author?.displayName || 'Member',
                                    actionType: 'warn',
                                    reason: '',
                                    durationMinutes: 60,
                                    points: community.moderationConfig?.defaultWarningPoints || 1,
                                  });
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-[#FCCD31]/15 dark:hover:bg-white/10 text-[#8F6300] dark:text-[#FCCD31] font-medium cursor-pointer"
                              >
                                Issue Warning
                              </button>
                            )}
                            {canModerateTarget(myMember, authorMember, community.ownerId, communityRoles, 'timeout_members') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenModMenuMsgId(null);
                                  setModConfirm({
                                    targetUid: msg.authorId,
                                    targetName: author?.displayName || 'Member',
                                    actionType: 'suspend',
                                    reason: '',
                                    durationMinutes: 30,
                                    points: 1,
                                  });
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-[#FCCD31]/15 dark:hover:bg-white/10 text-[#8F6300] dark:text-[#FCCD31] font-medium cursor-pointer"
                              >
                                Suspend Member...
                              </button>
                            )}
                            {canModerateTarget(myMember, authorMember, community.ownerId, communityRoles, 'kick_members') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenModMenuMsgId(null);
                                  setModConfirm({
                                    targetUid: msg.authorId,
                                    targetName: author?.displayName || 'Member',
                                    actionType: 'kick',
                                    reason: '',
                                    durationMinutes: 0,
                                    points: 1,
                                  });
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-amber-50 dark:hover:bg-white/10 text-rose-600 font-medium cursor-pointer"
                              >
                                Kick from Server...
                              </button>
                            )}
                            {canModerateTarget(myMember, authorMember, community.ownerId, communityRoles, 'ban_members') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenModMenuMsgId(null);
                                  setModConfirm({
                                    targetUid: msg.authorId,
                                    targetName: author?.displayName || 'Member',
                                    actionType: 'ban',
                                    reason: '',
                                    durationMinutes: 0,
                                    points: 1,
                                  });
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-rose-50 dark:hover:bg-rose-500/15 text-rose-600 font-bold cursor-pointer"
                              >
                                Ban Member...
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setReportingMsg(msg)}
                      aria-label="Report message"
                      title="Report"
                      className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-amber-600 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                    {(isMine || canDeleteOthersMessages) && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg.id)}
                        aria-label="Delete message"
                        title="Delete"
                        className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}

        <div ref={bottomRef} />
      </div>

      {/* Live Animated Typing Indicator */}
      {typingNames.length > 0 && (
        <div
          aria-live="polite"
          className="px-5 sm:px-6 pt-1 pb-0.5 flex items-center gap-2 text-[12px] font-medium text-neutral-600 dark:text-neutral-300 animate-happer-fade"
        >
          <span className="inline-flex items-center gap-1 h-4" aria-hidden="true">
            <span className="typing-dot bg-[#8F6300] dark:bg-[#FCCD31]" />
            <span className="typing-dot bg-[#8F6300] dark:bg-[#FCCD31]" />
            <span className="typing-dot bg-[#8F6300] dark:bg-[#FCCD31]" />
          </span>
          <span className="truncate">
            <span className="font-semibold text-[#141413] dark:text-white">
              {typingNames.length === 1
                ? typingNames[0]
                : typingNames.length === 2
                ? `${typingNames[0]} and ${typingNames[1]}`
                : `${typingNames.length} people`}
            </span>{' '}
            {typingNames.length === 1 ? 'is' : 'are'} typing
          </span>
        </div>
      )}

      {/* Composer Area / Suspended Appeal Banner / Read-Only Notice */}
      <div className="px-4 sm:px-6 pb-4 pt-2 shrink-0 relative">
        {/* Universal 4-Tab Emoji / Custom Emoji / Sticker / GIF Picker */}
        {pickerOpenTab && (
          <UniversalPicker
            initialTab={pickerOpenTab}
            currentUser={currentUser}
            activeCommunity={community}
            globalEmojis={globalEmojis}
            stickerPacks={stickerPacks}
            globalStickers={globalStickers}
            canUseCustomEmojis={canUseCustomEmojis}
            canUseStickers={canUseStickers && !reactionTargetMsgId}
            canSendGifs={canSendGifs && !reactionTargetMsgId}
            onClose={() => {
              setPickerOpenTab(null);
              setReactionTargetMsgId(null);
            }}
            onSelectStandardEmoji={handleSelectStandardEmoji}
            onSelectCustomEmoji={handleSelectCustomEmoji}
            onSelectSticker={handleSelectSticker}
            onSelectGif={handleSelectGif}
            onUpdateUserPrefs={onUpdateUserPrefs}
            onRefreshMedia={onRefreshBootstrap}
            onToast={onToast}
          />
        )}

        {/* Slash Command Helper Bar */}
        {matchingSlashHints.length > 0 && canSendInCurrentView && !amISuspended && (
          <div className="mb-2 rounded-2xl liquid-glass border border-neutral-200/80 dark:border-white/15 p-2 space-y-1 max-h-48 overflow-y-auto shadow-md">
            <p className="px-2 py-0.5 text-[10px] font-semibold text-neutral-500">
              Slash Commands · Click to insert
            </p>
            {matchingSlashHints.map((hint) => (
              <button
                key={hint.cmd}
                type="button"
                onClick={() => setDraft(`${hint.cmd} `)}
                className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[#FCCD31]/10 flex items-center justify-between gap-3 text-xs cursor-pointer"
              >
                <span className="font-mono font-semibold text-[#8F6300] dark:text-[#FCCD31] whitespace-nowrap">
                  {hint.usage}
                </span>
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {hint.desc}
                </span>
              </button>
            ))}
          </div>
        )}

        {replyTo && (
          <div className="mb-2 px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-white/5 border border-[#FCCD31]/30 flex items-center justify-between text-xs">
            <span className="truncate text-neutral-700 dark:text-neutral-300">
              Replying to <strong>@{users[replyTo.authorId]?.username || 'member'}</strong>: {replyTo.content}
            </span>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              aria-label="Cancel reply"
              className="p-1 text-neutral-500 hover:text-neutral-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {uploadProgress !== null && (
          <div className="mb-2 px-3 py-2 rounded-xl liquid-glass-subtle space-y-1">
            <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-300 tabular-nums">
              <span>Uploading attachment...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-white/10 overflow-hidden">
              <div className="h-full bg-[#FCCD31] transition-all" style={{ width: `${uploadProgress}%` }} />
            </div>
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {pendingAttachments.map((att) => (
              <div
                key={att.id}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl liquid-glass-subtle text-xs text-neutral-800 dark:text-neutral-200"
              >
                <span className="truncate max-w-[160px]">{att.fileName}</span>
                <button
                  type="button"
                  onClick={() => setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label={`Remove attachment ${att.fileName}`}
                  className="text-rose-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {amISuspended && myMember?.timeoutUntil ? (
          <div className="p-3.5 rounded-2xl border border-amber-400/50 bg-amber-50/90 dark:bg-amber-950/30 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  You are temporarily suspended until{' '}
                  <span className="tabular-nums">{new Date(myMember.timeoutUntil).toLocaleString()}</span>
                  {myMember.timeoutReason ? ` · Reason: ${myMember.timeoutReason}` : ''}
                </span>
              </div>
              {community?.moderationConfig?.appealsEnabled !== false && (
                <button
                  type="button"
                  onClick={() => setShowAppealBox((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-[#FCCD31] text-[#141413] text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  {showAppealBox ? 'Cancel Appeal' : 'Submit Appeal'}
                </button>
              )}
            </div>
            {showAppealBox && (
              <form onSubmit={handleSubmitSuspensionAppeal} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  value={appealStatement}
                  onChange={(e) => setAppealStatement(e.target.value)}
                  placeholder="Explain why your suspension should be lifted..."
                  aria-label="Suspension appeal statement"
                  className="flex-1 h-9 px-3 rounded-lg border border-amber-300 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="submit"
                  disabled={submittingAppeal}
                  className="h-9 px-4 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  {submittingAppeal ? 'Sending...' : 'Send Appeal'}
                </button>
              </form>
            )}
          </div>
        ) : !canSendInCurrentView ? (
          <div className="px-4 py-3 rounded-2xl liquid-glass-subtle text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31] shrink-0" />
            <span>You do not have permission to send messages in {formattedHeading}.</span>
          </div>
        ) : (
          <form
            onSubmit={handleSendMessage}
            onPaste={handleChatPaste}
            className="flex items-end gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-2xl bg-white/95 dark:bg-[#1A1A1F]/95 border border-black/[0.1] dark:border-white/[0.12] shadow-sm focus-within:border-[#FCCD31] focus-within:ring-2 focus-within:ring-[#FCCD31]/25 transition-all"
          >
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileSelect}
              className="hidden"
              accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx,.zip"
            />
            {canAttachFiles && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach file, image, GIF, or video"
                title="Attach File / Image / GIF / Video"
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/[0.09] text-neutral-600 dark:text-neutral-300 shrink-0 cursor-pointer transition-colors"
              >
                <Paperclip className="w-[18px] h-[18px]" />
              </button>
            )}

            <textarea
              ref={composerTextareaRef}
              rows={1}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onBlur={emitTypingStop}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendMessage();
                }
              }}
              onPaste={handleChatPaste}
              placeholder={
                recordingVoice
                  ? `Recording voice message (${recordSeconds}s)...`
                  : `Message ${formattedHeading} (Shift+Enter for new line)`
              }
              aria-label={`Message ${title}`}
              className="flex-1 bg-transparent text-[14.5px] leading-relaxed text-[#141413] dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none min-w-0 resize-none max-h-40 py-1.5"
            />

            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 pb-0.5">
              <button
                type="button"
                onClick={handleToggleVoiceRecord}
                aria-label={recordingVoice ? 'Stop voice recording' : 'Record voice message'}
                title={recordingVoice ? 'Stop Voice Recording' : 'Record Voice Note'}
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  recordingVoice
                    ? 'bg-rose-500 text-white'
                    : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.09] text-neutral-600 dark:text-neutral-300'
                }`}
              >
                {recordingVoice ? <Square className="w-4 h-4" /> : <Mic className="w-[18px] h-[18px]" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  setReactionTargetMsgId(null);
                  setPickerOpenTab((cur) => (cur === 'custom_emoji' ? null : 'custom_emoji'));
                }}
                aria-label="Open emojis"
                title="Standard & Custom Emojis"
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  pickerOpenTab === 'standard' || pickerOpenTab === 'custom_emoji'
                    ? 'bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31]'
                    : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.09] text-neutral-600 dark:text-neutral-300'
                }`}
              >
                <Smile className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setReactionTargetMsgId(null);
                  setPickerOpenTab((cur) => (cur === 'stickers' ? null : 'stickers'));
                }}
                aria-label="Open stickers"
                title="Stickers & Sticker Packs"
                className={`hidden sm:flex w-9 h-9 rounded-xl items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  pickerOpenTab === 'stickers'
                    ? 'bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31]'
                    : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.09] text-neutral-600 dark:text-neutral-300'
                }`}
              >
                <Sticker className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setReactionTargetMsgId(null);
                  setPickerOpenTab((cur) => (cur === 'gifs' ? null : 'gifs'));
                }}
                aria-label="Open GIF picker"
                title="Search Animated GIFs"
                className={`hidden sm:flex w-9 h-9 rounded-xl items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  pickerOpenTab === 'gifs'
                    ? 'bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31]'
                    : 'hover:bg-black/[0.06] dark:hover:bg-white/[0.09] text-neutral-600 dark:text-neutral-300'
                }`}
              >
                <Film className="w-[18px] h-[18px]" />
              </button>

              <button
                type="submit"
                aria-label="Send message"
                className="h-9 px-3.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ml-1"
              >
                <Send className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Moderator Confirmation Dialog */}
      {modConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm moderation action"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleExecuteModConfirm}
            className="w-full max-w-md rounded-2xl liquid-glass bg-white dark:bg-neutral-900 p-5 space-y-4 border border-neutral-200 dark:border-white/15"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Confirm {modConfirm.actionType.replace('_', ' ').toUpperCase()} · {modConfirm.targetName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModConfirm(null)}
                aria-label="Close moderation dialog"
                className="text-neutral-400 hover:text-neutral-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modConfirm.actionType === 'ban' || modConfirm.actionType === 'temp_ban' ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">Ban Type</label>
                <select
                  value={modConfirm.actionType === 'ban' ? '0' : String(modConfirm.durationMinutes)}
                  onChange={(e) => {
                    const mins = Number(e.target.value);
                    setModConfirm((prev) =>
                      prev
                        ? {
                            ...prev,
                            actionType: mins === 0 ? 'ban' : 'temp_ban',
                            durationMinutes: mins,
                          }
                        : prev
                    );
                  }}
                  className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                >
                  <option value="0">Permanent Ban</option>
                  <option value="60">Temporary Ban · 1 Hour</option>
                  <option value="1440">Temporary Ban · 24 Hours</option>
                  <option value="10080">Temporary Ban · 7 Days</option>
                </select>
              </div>
            ) : null}

            {modConfirm.actionType === 'suspend' && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Suspension Duration
                </label>
                <select
                  value={String(modConfirm.durationMinutes)}
                  onChange={(e) =>
                    setModConfirm((prev) => (prev ? { ...prev, durationMinutes: Number(e.target.value) } : prev))
                  }
                  className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                >
                  <option value="10">10 Minutes</option>
                  <option value="30">30 Minutes</option>
                  <option value="60">1 Hour</option>
                  <option value="360">6 Hours</option>
                  <option value="1440">24 Hours</option>
                  <option value="10080">7 Days</option>
                </select>
              </div>
            )}

            {modConfirm.actionType === 'warn' && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Warning Points
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={modConfirm.points}
                  onChange={(e) =>
                    setModConfirm((prev) => (prev ? { ...prev, points: Math.max(1, Number(e.target.value)) } : prev))
                  }
                  className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100 tabular-nums"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Moderation Reason
              </label>
              <textarea
                required
                rows={3}
                value={modConfirm.reason}
                onChange={(e) => setModConfirm((prev) => (prev ? { ...prev, reason: e.target.value } : prev))}
                placeholder="Provide a clear reason recorded in the audit log..."
                className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModConfirm(null)}
                className="px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modExecuting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                {modExecuting ? 'Executing...' : 'Confirm Action'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Forward Modal */}
      {forwardingMsg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Forward message"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl liquid-glass bg-white dark:bg-neutral-900 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Forward Message</h3>
              <button
                type="button"
                onClick={() => setForwardingMsg(null)}
                aria-label="Close forward modal"
                className="cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1.5">
              {allDestinations.map((dest) => (
                <button
                  key={`${dest.type}-${dest.id}`}
                  type="button"
                  onClick={() => handleForwardSubmit(dest)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-amber-50 dark:hover:bg-white/10 text-xs font-medium text-neutral-800 dark:text-neutral-200 flex items-center justify-between cursor-pointer"
                >
                  <span>{dest.label}</span>
                  <Forward className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportingMsg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Report message"
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleReportSubmit}
            className="w-full max-w-md rounded-2xl liquid-glass bg-white dark:bg-neutral-900 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                Report Message to Moderators
              </h3>
              <button
                type="button"
                onClick={() => setReportingMsg(null)}
                aria-label="Close report modal"
                className="cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              required
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Explain why this message violates safety guidelines..."
              aria-label="Report reason"
              className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportingMsg(null)}
                className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold cursor-pointer"
              >
                Submit Report
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
