import React, { useEffect, useState } from 'react';
import {
  Hash,
  LayoutGrid,
  MessageSquarePlus,
  Search,
  Users,
  X,
} from 'lucide-react';
import { UserAvatar } from './BrandMark';
import type {
  ChannelItem,
  CommunitySpace,
  DirectConversation,
  UserProfileData,
} from '../types/mastodon';

export interface RecentTargetEntry {
  targetType: 'dm' | 'channel';
  targetId: string;
  communityId?: string;
  label: string;
  subtitle?: string;
  openedAt: number;
}

interface MessagesContextMenuProps {
  open: boolean;
  anchor: { x: number; y: number } | null;
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  dms: DirectConversation[];
  channels: ChannelItem[];
  communities: CommunitySpace[];
  unreadByTarget: Record<string, number>;
  recentEntries: RecentTargetEntry[];
  onClose: () => void;
  onOpenDm: (dmId: string) => void;
  onOpenChannel: (communityId: string, channelId: string) => void;
  onOpenHapping: () => void;
  onStartNewConversation: () => void;
}

export function MessagesContextMenu({
  open,
  anchor,
  currentUser,
  users,
  dms,
  channels,
  communities,
  unreadByTarget,
  recentEntries,
  onClose,
  onOpenDm,
  onOpenChannel,
  onOpenHapping,
  onStartNewConversation,
}: MessagesContextMenuProps) {
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (!open) {
      setFilter('');
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const q = filter.trim().toLowerCase();

  const dmEntries = dms
    .map((dm) => {
      const otherIds = dm.memberIds.filter((id) => id !== currentUser.uid);
      const otherUsers = otherIds.map((id) => users[id]).filter(Boolean);
      const title = dm.name || (otherUsers.length > 0 ? otherUsers.map((u) => u.displayName).join(', ') : 'Conversation');
      const unread = unreadByTarget[dm.id] || 0;
      return { dm, title, otherUser: otherUsers[0], unread };
    })
    .filter((entry) => !q || entry.title.toLowerCase().includes(q))
    .sort((a, b) => b.unread - a.unread);

  const unreadDms = dmEntries.filter((e) => e.unread > 0).slice(0, 5);
  const recentDms = dmEntries.slice(0, 5);

  const recentChannels = recentEntries
    .filter((e) => e.targetType === 'channel' && e.communityId)
    .filter((e) => !q || e.label.toLowerCase().includes(q) || (e.subtitle || '').toLowerCase().includes(q))
    .slice(0, 4);

  const quickMatchChannels = q
    ? channels
        .filter((c) => c.type === 'text' && c.name.toLowerCase().includes(q))
        .slice(0, 4)
    : [];

  const isMobileSheet = typeof window !== 'undefined' && window.innerWidth < 640;

  const menuStyle: React.CSSProperties | undefined = !isMobileSheet && anchor
    ? {
        position: 'fixed',
        left: Math.min(Math.max(12, anchor.x), Math.max(12, window.innerWidth - 312)),
        top: Math.min(Math.max(12, anchor.y), Math.max(12, window.innerHeight - 460)),
        width: 296,
      }
    : undefined;

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/35 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none flex items-end sm:block"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Messages quick switcher"
    >
      <div
        style={menuStyle}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:w-[296px] max-h-[82vh] rounded-t-3xl sm:rounded-2xl border border-black/[0.1] dark:border-white/[0.12] bg-white dark:bg-[#17171C] shadow-2xl overflow-hidden flex flex-col animate-happer-pop"
      >
        {/* Header & Quick Switcher */}
        <div className="p-3 border-b border-black/[0.06] dark:border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-neutral-500">
              Messages Menu
            </span>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Quick switch…"
              className="w-full h-9 pl-8 pr-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.05] text-xs text-[#141413] dark:text-white focus:outline-none focus:border-[#FCCD31]"
            />
          </div>
        </div>

        {/* Menu Sections */}
        <div className="flex-1 overflow-y-auto p-2 space-y-3">
          {/* Primary Actions */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenHapping();
              }}
              className="w-full h-10 px-3 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4" />
              <span>Open Happing (Split Messaging)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartNewConversation();
              }}
              className="w-full h-9 px-3 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.07] text-[#141413] dark:text-neutral-100 text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer"
            >
              <MessageSquarePlus className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
              <span>Start new conversation</span>
            </button>
          </div>

          {/* Unread / Currently Messaging You */}
          {unreadDms.length > 0 && (
            <div className="space-y-1">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-[#8F6300] dark:text-[#FCCD31]">
                Unread Messages
              </div>
              {unreadDms.map(({ dm, title, otherUser, unread }) => (
                <button
                  key={`unread-${dm.id}`}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDm(dm.id);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.07] flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {otherUser ? (
                      <UserAvatar user={otherUser} size="xs" />
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-[#FCCD31]/25 flex items-center justify-center shrink-0">
                        <Users className="w-3.5 h-3.5" />
                      </div>
                    )}
                    <span className="text-xs font-semibold truncate">{title}</span>
                  </div>
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#FCCD31] text-[#141413] text-[10px] font-bold flex items-center justify-center shrink-0">
                    {unread > 99 ? '99+' : unread}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Recent Conversations */}
          <div className="space-y-1">
            <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
              Recent Conversations
            </div>
            {recentDms.length === 0 ? (
              <p className="px-2.5 py-1.5 text-[11px] text-neutral-400">No recent conversations yet.</p>
            ) : (
              recentDms.map(({ dm, title, otherUser }) => (
                <button
                  key={dm.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDm(dm.id);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.07] flex items-center gap-2 text-left cursor-pointer"
                >
                  {otherUser ? (
                    <UserAvatar user={otherUser} size="xs" />
                  ) : (
                    <div className="w-6 h-6 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center shrink-0">
                      <Users className="w-3.5 h-3.5" />
                    </div>
                  )}
                  <span className="text-xs font-medium truncate">{title}</span>
                </button>
              ))
            )}
          </div>

          {/* Recently Opened Channels / Search Matches */}
          {(recentChannels.length > 0 || quickMatchChannels.length > 0) && (
            <div className="space-y-1">
              <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                {q ? 'Matching Channels' : 'Recently Opened'}
              </div>
              {q
                ? quickMatchChannels.map((ch) => {
                    const comm = communities.find((c) => c.id === ch.communityId);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenChannel(ch.communityId, ch.id);
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.07] flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Hash className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">#{ch.name}</div>
                          {comm && <div className="text-[10px] text-neutral-400 truncate">{comm.name}</div>}
                        </div>
                      </button>
                    );
                  })
                : recentChannels.map((entry) => (
                    <button
                      key={`${entry.targetType}:${entry.targetId}`}
                      type="button"
                      onClick={() => {
                        if (!entry.communityId) return;
                        onClose();
                        onOpenChannel(entry.communityId, entry.targetId);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.07] flex items-center gap-2 text-left cursor-pointer"
                    >
                      <Hash className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{entry.label}</div>
                        {entry.subtitle && <div className="text-[10px] text-neutral-400 truncate">{entry.subtitle}</div>}
                      </div>
                    </button>
                  ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
