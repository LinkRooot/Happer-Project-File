import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  Bookmark,
  Calendar,
  Check,
  Compass,
  Flag,
  Globe,
  Hash,
  KeyRound,
  Lock,
  MapPin,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  Send,
  ShieldBan,
  Sparkles,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { BrandMark, RoleBadgeIcon, StyledDisplayName, UserAvatar, VerifiedServerBadge } from './BrandMark';
import { ProfileCardDisplay } from './ProfileView';
import { TagEmojiPickerEditor, type SelectedTagEmojiValue } from './TagEmojiPickerEditor';
import { apiRequest, setStoredRecoveryToken } from '../lib/api';
import { syncCommunityToFirestore } from '../lib/firebase';
import { resolveAllMemberRoleIcons } from '../utils/permissions';
import type {
  ChannelItem,
  CommunityEventItem,
  CommunityMemberRecord,
  CommunityRole,
  CommunitySpace,
  CommunityTagItem,
  CustomEmojiItem,
  DirectConversation,
  ForumPostItem,
  FriendRequestRecord,
  NavigationSection,
  NotificationItem,
  SavedMessageRecord,
  UserProfileData,
  UserTagEmojiItem,
} from '../types/mastodon';

/* ============================================================================
 * 1. HOME VIEW
 * ============================================================================ */

interface HomeViewProps {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  friendIds: string[];
  conversations: DirectConversation[];
  communities: CommunitySpace[];
  communityMembers: CommunityMemberRecord[];
  events: CommunityEventItem[];
  announcements: { id: string; title: string; body: string; createdAt: string; authorId: string }[];
  onNavigate: (
    nav: NavigationSection,
    opts?: { communityId?: string; channelId?: string; conversationId?: string }
  ) => void;
  onOpenCreateCommunity: () => void;
  onStartDmWithUser: (uid: string) => void;
  onOpenUserProfile: (uid: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  currentUser,
  users,
  friendIds,
  conversations,
  communities,
  communityMembers,
  events,
  announcements,
  onNavigate,
  onOpenCreateCommunity,
  onStartDmWithUser,
  onOpenUserProfile,
}) => {
  const joinedIds = useMemo(
    () => new Set(communityMembers.filter((m) => m.uid === currentUser.uid).map((m) => m.communityId)),
    [communityMembers, currentUser.uid]
  );

  const myCommunities = useMemo(
    () => communities.filter((c) => joinedIds.has(c.id)),
    [communities, joinedIds]
  );

  const onlineFriends = useMemo(
    () =>
      friendIds
        .map((id) => users[id])
        .filter((u): u is UserProfileData => Boolean(u && u.status !== 'offline')),
    [friendIds, users]
  );

  const upcomingEvents = useMemo(
    () =>
      events
        .filter((e) => e.status !== 'completed')
        .slice(0, 4),
    [events]
  );

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Welcome Hero Banner */}
        <section className="rounded-3xl p-6 sm:p-8 liquid-glass relative overflow-hidden">
          <div
            className="absolute -right-16 -top-16 w-64 h-64 rounded-full pointer-events-none opacity-20 blur-3xl"
            style={{ background: 'radial-gradient(circle, #FCCD31 0%, transparent 70%)' }}
          />
          <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-medium text-[#8F6300] dark:text-[#FCCD31]">
                <BrandMark size="sm" showWordmark={false} />
                <span>Happer Workspace · All Customization &amp; Voice Features 100% Free</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
                Welcome back,{' '}
                <StyledDisplayName
                  name={currentUser.displayName}
                  font={currentUser.displayFont}
                  effect={currentUser.nameEffect}
                  nameColor={currentUser.nameColor}
                  namePlate={currentUser.namePlate}
                  tagText={currentUser.communityTagText}
                  tagColor={currentUser.communityTagColor}
                  tagEmojiUrl={currentUser.communityTagEmojiUrl}
                  tagEmojiName={currentUser.communityTagEmojiName}
                />
              </h1>
              <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                Jump into real-time communities, start WebRTC voice &amp; screen-sharing sessions, or personalize your
                profile fonts and iridescent effects without subscriptions.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onOpenCreateCommunity}
                className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-2 shadow-xs cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Create Community</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('discover')}
                className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 bg-white/80 dark:bg-neutral-900/80 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Compass className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Explore Public Spaces</span>
              </button>
            </div>
          </div>

          <div className="mt-6 pt-5 border-t border-neutral-200/70 dark:border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Joined Communities</p>
              <p className="text-xl font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">
                {myCommunities.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Online Friends</p>
              <p className="text-xl font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">
                {onlineFriends.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Direct Conversations</p>
              <p className="text-xl font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">
                {conversations.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Scheduled Events</p>
              <p className="text-xl font-bold text-neutral-900 dark:text-neutral-100 tabular-nums mt-0.5">
                {upcomingEvents.length}
              </p>
            </div>
          </div>
        </section>

        {/* Platform Announcements */}
        {announcements.length > 0 && (
          <section className="rounded-2xl p-5 liquid-glass space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#8F6300] dark:text-[#FCCD31]" />
                <span>Platform Updates &amp; Starter Workspace Notice</span>
              </h2>
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                Sample communities are marked Demo
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {announcements.slice(0, 2).map((ann) => (
                <div
                  key={ann.id}
                  className="p-4 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{ann.title}</h3>
                    <span className="text-[11px] text-neutral-400 tabular-nums">
                      {new Date(ann.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1.5 leading-relaxed">{ann.body}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 7 cols: My Communities & Recent DMs */}
          <div className="lg:col-span-7 space-y-6">
            <section className="rounded-2xl p-5 liquid-glass space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Your Communities</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('discover')}
                  className="text-xs font-semibold text-[#8F6300] dark:text-[#FCCD31] hover:underline cursor-pointer"
                >
                  Browse directory
                </button>
              </div>

              {myCommunities.length === 0 ? (
                <div className="p-6 text-center rounded-xl border border-dashed border-neutral-300 dark:border-white/15">
                  <p className="text-sm font-medium text-neutral-700 dark:text-neutral-200">
                    You have not joined any communities yet.
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                    Create your own space or explore public communities in Discover.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {myCommunities.map((comm) => {
                    const count = communityMembers.filter((m) => m.communityId === comm.id).length;
                    return (
                      <button
                        key={comm.id}
                        type="button"
                        onClick={() => onNavigate('communities', { communityId: comm.id })}
                        className="text-left p-4 rounded-xl bg-white/75 dark:bg-neutral-900/65 hover:bg-amber-50/60 dark:hover:bg-neutral-800/80 border border-neutral-200/80 dark:border-white/10 transition-colors cursor-pointer group"
                      >
                        <div className="flex items-center gap-3">
                          {comm.iconUrl ? (
                            <img
                              src={comm.iconUrl}
                              alt={comm.name}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-xl object-cover shrink-0"
                            />
                          ) : (
                            <div
                              className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                              style={{ backgroundColor: comm.accentColor || '#FCCD31' }}
                            >
                              {comm.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center min-w-0 group-hover:text-[#8F6300] dark:hover:text-[#FCCD31] transition-colors">
                              <span className="truncate">{comm.name}</span>
                              {comm.isVerified && <VerifiedServerBadge />}
                            </p>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                              {count} members · {comm.category}
                              {comm.isDemo ? ' · Demo' : ''}
                            </p>
                          </div>
                        </div>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-2.5 line-clamp-2">
                          {comm.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-2xl p-5 liquid-glass space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Recent Direct Messages</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('dms')}
                  className="text-xs font-semibold text-[#8F6300] dark:text-[#FCCD31] hover:underline cursor-pointer"
                >
                  Open all DMs
                </button>
              </div>
              {conversations.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">No direct conversations yet.</p>
              ) : (
                <div className="space-y-2">
                  {conversations.slice(0, 4).map((conv) => {
                    const otherUid = conv.memberIds.find((id) => id !== currentUser.uid) || currentUser.uid;
                    const otherUser = users[otherUid];
                    const title = conv.type === 'group' ? conv.name : otherUser?.displayName || conv.name;
                    const unread = conv.unreadCountBy[currentUser.uid] || 0;
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => onNavigate('dms', { conversationId: conv.id })}
                        className="w-full text-left p-3 rounded-xl bg-white/70 dark:bg-neutral-900/60 hover:bg-neutral-100/80 dark:hover:bg-neutral-800/70 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <UserAvatar user={otherUser} size="sm" showStatus={conv.type === 'dm'} />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                              {title}
                              {conv.type === 'group' ? ` · ${conv.memberIds.length} members` : ''}
                            </p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {conv.lastMessagePreview}
                            </p>
                          </div>
                        </div>
                        {unread > 0 && (
                          <span className="text-xs font-bold text-[#8F6300] dark:text-[#FCCD31] tabular-nums shrink-0">
                            {unread} new
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right 5 cols: Active Friends & Upcoming Events */}
          <div className="lg:col-span-5 space-y-6">
            <section className="rounded-2xl p-5 liquid-glass space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Active Friends</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('friends')}
                  className="text-xs font-semibold text-[#8F6300] dark:text-[#FCCD31] hover:underline cursor-pointer"
                >
                  Manage friends
                </button>
              </div>
              {onlineFriends.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  No friends are currently online. Visit Friends to connect by @username.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {onlineFriends.map((friend) => (
                    <div
                      key={friend.uid}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenUserProfile(friend.uid)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <UserAvatar user={friend} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs truncate">
                            <StyledDisplayName
                              name={friend.displayName}
                              font={friend.displayFont}
                              effect={friend.nameEffect}
                              nameColor={friend.nameColor}
                              tagText={friend.communityTagText}
                              tagColor={friend.communityTagColor}
                              tagEmojiUrl={friend.communityTagEmojiUrl}
                              tagEmojiName={friend.communityTagEmojiName}
                            />
                          </div>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                            @{friend.username}
                            {friend.customActivity ? ` · ${friend.customActivity}` : ` · ${friend.status}`}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Message ${friend.displayName}`}
                        onClick={() => onStartDmWithUser(friend.uid)}
                        className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer shrink-0"
                      >
                        Message
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl p-5 liquid-glass space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Upcoming Events</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('events')}
                  className="text-xs font-semibold text-[#8F6300] dark:text-[#FCCD31] hover:underline cursor-pointer"
                >
                  All events
                </button>
              </div>
              {upcomingEvents.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">No upcoming events scheduled.</p>
              ) : (
                <div className="space-y-3">
                  {upcomingEvents.map((ev) => {
                    const comm = communities.find((c) => c.id === ev.communityId);
                    return (
                      <div
                        key={ev.id}
                        className="p-3.5 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 space-y-1.5"
                      >
                        <p className="text-[11px] font-medium text-[#8F6300] dark:text-[#FCCD31] tabular-nums">
                          {new Date(ev.startsAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {comm ? ` · ${comm.name}` : ''}
                        </p>
                        <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{ev.title}</h3>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">
                          {ev.location} · <span className="tabular-nums">{ev.goingIds.length}</span> going
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. FRIENDS VIEW
 * ============================================================================ */

interface FriendsViewProps {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  friendIds: string[];
  friendRequests: FriendRequestRecord[];
  blockedIds: string[];
  communities: CommunitySpace[];
  communityMembers: CommunityMemberRecord[];
  onStartDmWithUser: (uid: string) => void;
  onStartCallWithUser: (uid: string, withVideo: boolean) => void;
  onOpenUserProfile: (uid: string) => void;
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const FriendsView: React.FC<FriendsViewProps> = ({
  currentUser,
  users,
  friendIds,
  friendRequests,
  blockedIds,
  communities,
  communityMembers,
  onStartDmWithUser,
  onStartCallWithUser,
  onOpenUserProfile,
  onRefresh,
  onToast,
}) => {
  const [tab, setTab] = useState<'online' | 'all' | 'pending' | 'blocked' | 'add'>('online');
  const [searchQuery, setSearchQuery] = useState('');
  const [addTarget, setAddTarget] = useState('');
  const [sending, setSending] = useState(false);

  const pendingIncoming = friendRequests.filter((r) => r.toUid === currentUser.uid && r.status === 'pending');
  const pendingOutgoing = friendRequests.filter((r) => r.fromUid === currentUser.uid && r.status === 'pending');

  const myCommIds = useMemo(
    () => new Set(communityMembers.filter((m) => m.uid === currentUser.uid).map((m) => m.communityId)),
    [communityMembers, currentUser.uid]
  );

  const getMutualCount = (otherUid: string): number => {
    return communityMembers.filter((m) => m.uid === otherUid && myCommIds.has(m.communityId) && communities.some((c) => c.id === m.communityId)).length;
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addTarget.trim()) return;
    setSending(true);
    try {
      await apiRequest('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ target: addTarget.trim() }),
      });
      setAddTarget('');
      onToast('Friend request sent!', 'success');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to send friend request.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleRespond = async (requestId: string, action: 'accept' | 'reject') => {
    try {
      await apiRequest('/api/friends/respond', {
        method: 'POST',
        body: JSON.stringify({ requestId, action }),
      });
      onToast(action === 'accept' ? 'Friend request accepted!' : 'Friend request declined.', 'info');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

  const handleRemoveFriend = async (uid: string) => {
    try {
      await apiRequest(`/api/friends/${uid}`, { method: 'DELETE' });
      onToast('Removed from friends list.', 'info');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to remove friend.', 'error');
    }
  };

  const handleUnblock = async (uid: string) => {
    try {
      await apiRequest(`/api/users/block/${uid}`, { method: 'DELETE' });
      onToast('User unblocked.', 'success');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to unblock user.', 'error');
    }
  };

  const displayedFriends = useMemo(() => {
    const base = friendIds
      .map((id) => users[id])
      .filter((u): u is UserProfileData => Boolean(u));
    const filtered = tab === 'online' ? base.filter((u) => u.status !== 'offline') : base;
    if (!searchQuery.trim()) return filtered;
    const q = searchQuery.toLowerCase();
    return filtered.filter(
      (u) => u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)
    );
  }, [friendIds, users, tab, searchQuery]);

  const directorySuggestions = useMemo(() => {
    return Object.values(users).filter(
      (u) =>
        u.uid !== currentUser.uid &&
        !friendIds.includes(u.uid) &&
        !blockedIds.includes(u.uid)
    );
  }, [users, currentUser.uid, friendIds, blockedIds]);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">Friends</h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Connect with friends, check mutual communities, and launch 1-on-1 messages or voice/video calls.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Friends filter tabs">
            {(
              [
                { id: 'online', label: 'Online' },
                { id: 'all', label: `All (${friendIds.length})` },
                { id: 'pending', label: `Pending (${pendingIncoming.length + pendingOutgoing.length})` },
                { id: 'blocked', label: `Blocked (${blockedIds.length})` },
                { id: 'add', label: 'Add Friend' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  tab === t.id
                    ? 'bg-[#FCCD31] text-[#141413]'
                    : 'bg-white/75 dark:bg-neutral-900/75 text-neutral-700 dark:text-neutral-300 border border-neutral-200/80 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'add' && (
          <section className="rounded-2xl p-6 liquid-glass space-y-5">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Add Friend by Username</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                Enter a Happer @username (for example: <span className="font-mono">@elena</span> or{' '}
                <span className="font-mono">@kai_zen</span>).
              </p>
            </div>
            <form onSubmit={handleSendRequest} className="flex flex-col sm:flex-row gap-2.5">
              <label htmlFor="add-friend-input" className="sr-only">
                Friend username
              </label>
              <input
                id="add-friend-input"
                type="text"
                value={addTarget}
                onChange={(e) => setAddTarget(e.target.value)}
                placeholder="Enter @username..."
                className="flex-1 h-11 px-4 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
              <button
                type="submit"
                disabled={sending || !addTarget.trim()}
                className="h-11 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-4 h-4" />
                <span>{sending ? 'Sending...' : 'Send Friend Request'}</span>
              </button>
            </form>

            {directorySuggestions.length > 0 && (
              <div className="pt-4 border-t border-neutral-200/70 dark:border-white/10 space-y-3">
                <h3 className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                  People in Your Communities
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {directorySuggestions.slice(0, 6).map((person) => (
                    <div
                      key={person.uid}
                      className="p-3 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenUserProfile(person.uid)}
                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                      >
                        <UserAvatar user={person} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                            {person.displayName}
                          </p>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                            @{person.username} · {getMutualCount(person.uid)} mutual spaces
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRequest('/api/friends/request', {
                              method: 'POST',
                              body: JSON.stringify({ target: person.username }),
                            });
                            onToast(`Sent friend request to @${person.username}`, 'success');
                            onRefresh();
                          } catch (err: unknown) {
                            onToast(err instanceof Error ? err.message : 'Request failed.', 'error');
                          }
                        }}
                        className="h-8 px-3 rounded-lg bg-[#FCCD31]/10 hover:bg-[#FCCD31] text-[#8F6300] dark:text-[#FCCD31] hover:text-[#141413] text-xs font-semibold cursor-pointer transition-colors shrink-0"
                      >
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {(tab === 'online' || tab === 'all') && (
          <section className="rounded-2xl p-5 liquid-glass space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <label htmlFor="friends-search" className="sr-only">
                Search friends
              </label>
              <input
                id="friends-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search friends by name or @username..."
                className="w-full h-10 pl-10 pr-4 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>

            {displayedFriends.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 py-6 text-center">
                No friends match this view right now.
              </p>
            ) : (
              <div className="divide-y divide-neutral-200/70 dark:divide-white/10">
                {displayedFriends.map((friend) => (
                  <div key={friend.uid} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(friend.uid)}
                      className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                    >
                      <UserAvatar user={friend} size="md" />
                      <div className="min-w-0">
                        <StyledDisplayName
                          name={friend.displayName}
                          font={friend.displayFont}
                          effect={friend.nameEffect}
                          nameColor={friend.nameColor}
                          namePlate={friend.namePlate}
                          tagText={friend.communityTagText}
                          tagColor={friend.communityTagColor}
                          tagEmojiUrl={friend.communityTagEmojiUrl}
                          tagEmojiName={friend.communityTagEmojiName}
                        />
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">
                          @{friend.username} · {friend.status} · {getMutualCount(friend.uid)} mutual communities
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Direct message ${friend.displayName}`}
                        onClick={() => onStartDmWithUser(friend.uid)}
                        className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-xs font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                        <span>Message</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Video call ${friend.displayName}`}
                        onClick={() => onStartCallWithUser(friend.uid, true)}
                        className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-xs font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Video className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                        <span>Call</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${friend.displayName} from friends`}
                        onClick={() => handleRemoveFriend(friend.uid)}
                        className="h-9 w-9 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-rose-500 text-neutral-500 hover:text-rose-500 inline-flex items-center justify-center cursor-pointer"
                      >
                        <UserMinus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'pending' && (
          <section className="rounded-2xl p-5 liquid-glass space-y-5">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 mb-3">
                Incoming Requests ({pendingIncoming.length})
              </h2>
              {pendingIncoming.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">No incoming friend requests.</p>
              ) : (
                <div className="space-y-2.5">
                  {pendingIncoming.map((req) => {
                    const sender = users[req.fromUid];
                    return (
                      <div
                        key={req.id}
                        className="p-3 rounded-xl bg-white/75 dark:bg-neutral-900/65 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3">
                          <UserAvatar user={sender} size="sm" />
                          <div>
                            <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                              {sender?.displayName || req.fromUid}
                            </p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                              @{sender?.username || 'user'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleRespond(req.id, 'accept')}
                            className="h-8 px-3 rounded-lg bg-[#FCCD31] text-[#141413] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRespond(req.id, 'reject')}
                            className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-medium text-neutral-600 dark:text-neutral-300 cursor-pointer"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-neutral-200/70 dark:border-white/10">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 mb-3">
                Outgoing Requests ({pendingOutgoing.length})
              </h2>
              {pendingOutgoing.length === 0 ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">No outgoing pending requests.</p>
              ) : (
                <div className="space-y-2">
                  {pendingOutgoing.map((req) => {
                    const recipient = users[req.toUid];
                    return (
                      <div
                        key={req.id}
                        className="p-3 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between"
                      >
                        <span className="text-xs font-medium text-neutral-800 dark:text-neutral-200">
                          Sent to {recipient?.displayName || req.toUid} (@{recipient?.username || 'user'})
                        </span>
                        <span className="text-xs text-neutral-400">Awaiting response</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'blocked' && (
          <section className="rounded-2xl p-5 liquid-glass space-y-3">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Blocked Users</h2>
            {blockedIds.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">You have not blocked any accounts.</p>
            ) : (
              <div className="space-y-2">
                {blockedIds.map((id) => {
                  const u = users[id];
                  return (
                    <div
                      key={id}
                      className="p-3 rounded-xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-white/10 flex items-center justify-between"
                    >
                      <span className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
                        {u ? `${u.displayName} (@${u.username})` : id}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleUnblock(id)}
                        className="h-8 px-3 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:border-[#FCCD31] cursor-pointer"
                      >
                        Unblock
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. DISCOVER VIEW (Public Communities, Invite Code Join, Categories & Sort)
 * ============================================================================ */

export interface BannedCommunitySummary {
  id: string;
  name: string;
  slug: string;
  iconUrl: string;
  bannerUrl: string;
  reason: string;
  expiresAt: string | null;
  appealsEnabled: boolean;
}

interface DiscoverViewProps {
  currentUser: UserProfileData;
  communities: CommunitySpace[];
  communityMembers: CommunityMemberRecord[];
  events: CommunityEventItem[];
  bannedCommunities?: BannedCommunitySummary[];
  onOpenCommunity: (communityId: string) => void;
  onOpenCreateCommunity: () => void;
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const DISCOVER_CATEGORIES = [
  'All',
  'Technology',
  'Design',
  'Music',
  'Gaming',
  'Science',
  'Community',
  'Education',
] as const;

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  currentUser,
  communities,
  communityMembers,
  events,
  bannedCommunities = [],
  onOpenCommunity,
  onOpenCreateCommunity,
  onRefresh,
  onToast,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'popular' | 'newest'>('popular');
  const [inviteCode, setInviteCode] = useState('');
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});

  const joinedSet = useMemo(
    () => new Set(communityMembers.filter((m) => m.uid === currentUser.uid).map((m) => m.communityId)),
    [communityMembers, currentUser.uid]
  );

  const publicSpaces = useMemo(() => {
    let list = communities.filter((c) => c.visibility === 'public');
    if (category !== 'All') {
      list = list.filter((c) => c.category === category);
    }
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          c.tagText.toLowerCase().includes(q)
      );
    }
    return list.slice().sort((a, b) => {
      if (sortBy === 'newest') return b.createdAt.localeCompare(a.createdAt);
      const countA = communityMembers.filter((m) => m.communityId === a.id).length;
      const countB = communityMembers.filter((m) => m.communityId === b.id).length;
      return countB - countA;
    });
  }, [communities, category, query, sortBy, communityMembers]);

  const handleJoinPublic = async (comm: CommunitySpace) => {
    if (joinedSet.has(comm.id)) {
      onOpenCommunity(comm.id);
      return;
    }
    setJoiningId(comm.id);
    try {
      await apiRequest(`/api/communities/${comm.id}/join`, { method: 'POST' });
      onToast(`Joined ${comm.name}!`, 'success');
      await onRefresh();
      onOpenCommunity(comm.id);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not join community.', 'error');
    } finally {
      setJoiningId(null);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    try {
      const res = await apiRequest<{ community: CommunitySpace }>(
        `/api/invites/${encodeURIComponent(inviteCode.trim())}/accept`,
        { method: 'POST' }
      );
      setInviteCode('');
      onToast(`Invite accepted! Welcome to ${res.community.name}.`, 'success');
      await onRefresh();
      onOpenCommunity(res.community.id);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Invalid or expired invite code.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header & Invite Bar */}
        <section className="rounded-3xl p-6 sm:p-8 liquid-glass space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">Discover Communities</h1>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                Explore public Happer spaces by topic, or redeem a private community invitation code.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCreateCommunity}
              className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer self-start md:self-auto"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Space</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-7 relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <label htmlFor="discover-search" className="sr-only">
                Search communities
              </label>
              <input
                id="discover-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search public communities, tags, or topics..."
                className="w-full h-11 pl-10 pr-4 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <form onSubmit={handleAcceptInvite} className="lg:col-span-5 flex gap-2">
              <label htmlFor="invite-code-input" className="sr-only">
                Invitation code
              </label>
              <input
                id="invite-code-input"
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Have an invite code? (e.g. HAPPER)"
                className="flex-1 h-11 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
              <button
                type="submit"
                className="h-11 px-4 rounded-xl border border-[#FCCD31] text-[#8F6300] dark:text-[#FCCD31] hover:bg-[#FCCD31] hover:text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Join Code</span>
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {DISCOVER_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    category === cat
                      ? 'bg-[#FCCD31] text-[#141413]'
                      : 'bg-white/70 dark:bg-neutral-900/60 text-neutral-600 dark:text-neutral-300 border border-neutral-200/70 dark:border-white/10 hover:border-[#FCCD31]/50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="discover-sort" className="text-xs text-neutral-500 dark:text-neutral-400">
                Sort:
              </label>
              <select
                id="discover-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'popular' | 'newest')}
                className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs text-neutral-800 dark:text-neutral-200"
              >
                <option value="popular">Most Members</option>
                <option value="newest">Newest Created</option>
              </select>
            </div>
          </div>
        </section>

        {/* Server Ban Appeals Section */}
        {bannedCommunities.length > 0 && (
          <section className="rounded-2xl p-5 liquid-glass border border-rose-300/50 dark:border-rose-500/30 space-y-3">
            <h2 className="text-sm font-bold text-rose-600 dark:text-rose-400">
              Restricted Server Access &amp; Appeals ({bannedCommunities.length})
            </h2>
            <div className="space-y-2.5">
              {bannedCommunities.map((bc) => (
                <div
                  key={bc.id}
                  className="p-3.5 rounded-xl bg-white/80 dark:bg-neutral-900/70 border border-neutral-200/80 dark:border-white/10 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-neutral-900 dark:text-neutral-100">{bc.name}</span>
                    <span className="text-neutral-500 tabular-nums">
                      {bc.expiresAt ? `Temporary until ${new Date(bc.expiresAt).toLocaleString()}` : 'Permanent Ban'} · {bc.reason}
                    </span>
                  </div>
                  {bc.appealsEnabled && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={appealDrafts[bc.id] || ''}
                        onChange={(e) => setAppealDrafts((prev) => ({ ...prev, [bc.id]: e.target.value }))}
                        placeholder="Submit an appeal statement to server moderators..."
                        aria-label={`Appeal statement for ${bc.name}`}
                        className="flex-1 h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const text = (appealDrafts[bc.id] || '').trim();
                          if (text.length < 5) {
                            onToast('Please enter a brief appeal explanation.', 'error');
                            return;
                          }
                          try {
                            await apiRequest(`/api/communities/${bc.id}/appeals`, {
                              method: 'POST',
                              body: JSON.stringify({ statement: text }),
                            });
                            setAppealDrafts((prev) => ({ ...prev, [bc.id]: '' }));
                            onToast('Appeal submitted to server moderators.', 'success');
                          } catch (err: unknown) {
                            onToast(err instanceof Error ? err.message : 'Appeal submission failed.', 'error');
                          }
                        }}
                        className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] font-semibold cursor-pointer"
                      >
                        Submit Appeal
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Community Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {publicSpaces.map((comm) => {
            const memberCount = communityMembers.filter((m) => m.communityId === comm.id).length;
            const isJoined = joinedSet.has(comm.id);
            const commEvents = events.filter((e) => e.communityId === comm.id).length;

            return (
              <article
                key={comm.id}
                className="rounded-2xl overflow-hidden liquid-glass flex flex-col justify-between border border-neutral-200/80 dark:border-white/10"
              >
                <div>
                  <div
                    className="h-24 w-full relative bg-cover bg-center"
                    style={
                      comm.bannerUrl
                        ? { backgroundImage: `url(${comm.bannerUrl})` }
                        : {
                            background: `linear-gradient(135deg, ${comm.accentColor || '#FCCD31'} 0%, #FFE066 100%)`,
                          }
                    }
                  >
                    {comm.bannerUrl && (
                      <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-transparent" />
                    )}
                    <div className="absolute bottom-3 right-3 text-[11px] font-semibold px-2 py-0.5 rounded bg-black/45 text-white backdrop-blur-xs">
                      {comm.tagText}
                    </div>
                  </div>
                  <div className="p-5 -mt-8 relative space-y-3">
                    {comm.iconUrl ? (
                      <img
                        src={comm.iconUrl}
                        alt={comm.name}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-2xl object-cover shadow-md border-2 border-white dark:border-neutral-900 bg-neutral-900"
                      />
                    ) : (
                      <div
                        className="w-12 h-12 rounded-2xl flex items-center justify-center text-white font-bold text-base shadow-md border-2 border-white dark:border-neutral-900"
                        style={{ backgroundColor: comm.accentColor || '#FCCD31' }}
                      >
                        {comm.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100 flex items-center min-w-0">
                        <span className="truncate">{comm.name}</span>
                        {comm.isVerified && <VerifiedServerBadge />}
                      </h2>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5">
                        {memberCount} members · {comm.category} · {comm.language}
                        {commEvents > 0 ? ` · ${commEvents} events` : ''}
                        {comm.isDemo ? ' · Demo' : ''}
                      </p>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed line-clamp-3">
                      {comm.description}
                    </p>
                  </div>
                </div>

                <div className="px-5 pb-5 pt-2">
                  <button
                    type="button"
                    disabled={joiningId === comm.id}
                    onClick={() => handleJoinPublic(comm)}
                    className={`w-full h-10 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                      isJoined
                        ? 'border border-neutral-200 dark:border-white/15 bg-white/80 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 hover:border-[#FCCD31]'
                        : 'bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413]'
                    }`}
                  >
                    {joiningId === comm.id ? 'Joining...' : isJoined ? 'Open Community' : 'Join Community'}
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. EVENTS VIEW (Schedule, RSVP Interested / Going, Reminders)
 * ============================================================================ */

interface EventsViewProps {
  currentUser: UserProfileData;
  communities: CommunitySpace[];
  communityMembers: CommunityMemberRecord[];
  events: CommunityEventItem[];
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const EventsView: React.FC<EventsViewProps> = ({
  currentUser,
  communities,
  communityMembers,
  events,
  onRefresh,
  onToast,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const myCommIds = useMemo(
    () => new Set(communityMembers.filter((m) => m.uid === currentUser.uid).map((m) => m.communityId)),
    [communityMembers, currentUser.uid]
  );
  const joinedCommunities = communities.filter((c) => myCommIds.has(c.id));

  const [communityId, setCommunityId] = useState(joinedCommunities[0]?.id || communities[0]?.id || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState(() => {
    const tomorrow = new Date(Date.now() + 86400_000);
    return tomorrow.toISOString().slice(0, 16);
  });
  const [location, setLocation] = useState('Main Voice Lounge');
  const [isOnline, setIsOnline] = useState(true);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !communityId) return;
    try {
      await apiRequest('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          communityId,
          title: title.trim(),
          description: description.trim(),
          startsAt: new Date(startsAt).toISOString(),
          location: location.trim(),
          isOnline,
        }),
      });
      setTitle('');
      setDescription('');
      setShowCreate(false);
      onToast('Community event scheduled!', 'success');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not schedule event.', 'error');
    }
  };

  const handleRsvp = async (eventId: string, payload: { responseType?: 'going' | 'interested'; toggleReminder?: boolean }) => {
    try {
      await apiRequest(`/api/events/${eventId}/rsvp`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'RSVP update failed.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">Community Events</h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Schedule live talks, synth jams, workshops, and community meetups with instant RSVPs and reminders.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{showCreate ? 'Close Form' : 'Schedule Event'}</span>
          </button>
        </div>

        {showCreate && (
          <form onSubmit={handleCreateEvent} className="rounded-2xl p-5 liquid-glass space-y-4">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">Schedule a New Event</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="ev-comm" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Host Community
                </label>
                <select
                  id="ev-comm"
                  value={communityId}
                  onChange={(e) => setCommunityId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  {communities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ev-title" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Event Title
                </label>
                <input
                  id="ev-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Design Critique & Live Q&A"
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label htmlFor="ev-date" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Date &amp; Time
                </label>
                <input
                  id="ev-date"
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label htmlFor="ev-loc" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                  Location or Voice Channel
                </label>
                <input
                  id="ev-loc"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
            </div>
            <div>
              <label htmlFor="ev-desc" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Description
              </label>
              <textarea
                id="ev-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Share agenda, speakers, or preparation notes..."
                className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isOnline}
                  onChange={(e) => setIsOnline(e.target.checked)}
                  className="accent-[#FCCD31]"
                />
                <span>Online event hosted on Happer</span>
              </label>
              <button
                type="submit"
                className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
              >
                Publish Event
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {events.map((ev) => {
            const comm = communities.find((c) => c.id === ev.communityId);
            const isGoing = ev.goingIds.includes(currentUser.uid);
            const isInterested = ev.interestedIds.includes(currentUser.uid);
            const hasReminder = ev.reminderSetIds.includes(currentUser.uid);

            return (
              <article key={ev.id} className="rounded-2xl overflow-hidden liquid-glass flex flex-col justify-between">
                <div>
                  <div
                    className="h-3 w-full"
                    style={{ backgroundColor: ev.bannerColor || '#FCCD31' }}
                  />
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-semibold text-[#8F6300] dark:text-[#FCCD31] tabular-nums">
                        {new Date(ev.startsAt).toLocaleString([], {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="inline-flex items-center">
                        <span>{comm?.name || 'Community Event'}</span>
                        {comm?.isVerified && <VerifiedServerBadge />}
                      </span>
                    </div>
                    <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">{ev.title}</h2>
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      {ev.description || 'Join community members for this scheduled session.'}
                    </p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#8F6300] dark:text-[#FCCD31]" />
                      <span>
                        {ev.location} · {ev.isOnline ? 'Online' : 'In Person'} ·{' '}
                        <span className="tabular-nums">{ev.goingIds.length}</span> going ·{' '}
                        <span className="tabular-nums">{ev.interestedIds.length}</span> interested
                      </span>
                    </p>
                  </div>
                </div>

                <div className="px-5 pb-5 pt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRsvp(ev.id, { responseType: 'going' })}
                    className={`h-9 px-3.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                      isGoing
                        ? 'bg-[#FCCD31] text-[#141413]'
                        : 'border border-neutral-200 dark:border-white/15 text-neutral-800 dark:text-neutral-200 hover:border-[#FCCD31]'
                    }`}
                  >
                    {isGoing ? 'Going ✓' : 'Mark Going'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRsvp(ev.id, { responseType: 'interested' })}
                    className={`h-9 px-3.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                      isInterested
                        ? 'bg-[#FCCD31] text-[#141413]'
                        : 'border border-neutral-200 dark:border-white/15 text-neutral-800 dark:text-neutral-200 hover:border-[#FCCD31]'
                    }`}
                  >
                    {isInterested ? 'Interested ★' : 'Interested'}
                  </button>
                  <button
                    type="button"
                    aria-label="Toggle event reminder"
                    onClick={() => handleRsvp(ev.id, { toggleReminder: true })}
                    className={`h-9 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ml-auto ${
                      hasReminder
                        ? 'text-[#8F6300] dark:text-[#FCCD31] bg-[#FCCD31]/15'
                        : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    <span>{hasReminder ? 'Reminder On' : 'Remind Me'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. FORUM CHANNEL VIEW (Structured Discussion Posts & Replies)
 * ============================================================================ */

interface ForumChannelViewProps {
  channel: ChannelItem;
  community: CommunitySpace;
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  posts: ForumPostItem[];
  onOpenUserProfile: (uid: string) => void;
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const ForumChannelView: React.FC<ForumChannelViewProps> = ({
  channel,
  community,
  users,
  posts,
  onOpenUserProfile,
  onRefresh,
  onToast,
}) => {
  const channelPosts = useMemo(
    () => posts.filter((p) => p.channelId === channel.id),
    [posts, channel.id]
  );

  const [search, setSearch] = useState('');
  const [selectedPostId, setSelectedPostId] = useState<string | null>(channelPosts[0]?.id || null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newTags, setNewTags] = useState('Discussion, UI');
  const [replyText, setReplyText] = useState('');

  const filteredPosts = useMemo(() => {
    if (!search.trim()) return channelPosts;
    const q = search.toLowerCase();
    return channelPosts.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [channelPosts, search]);

  const activePost = channelPosts.find((p) => p.id === selectedPostId) || filteredPosts[0] || null;

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      const res = await apiRequest<{ post: ForumPostItem }>('/api/forums', {
        method: 'POST',
        body: JSON.stringify({
          communityId: community.id,
          channelId: channel.id,
          title: newTitle.trim(),
          description: newBody.trim(),
          tags: newTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      });
      setNewTitle('');
      setNewBody('');
      setShowNewForm(false);
      setSelectedPostId(res.post.id);
      onToast('Forum topic published!', 'success');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create post.', 'error');
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePost || !replyText.trim()) return;
    try {
      await apiRequest(`/api/forums/${activePost.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: replyText.trim() }),
      });
      setReplyText('');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to post reply.', 'error');
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="h-14 px-5 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between shrink-0 bg-white/70 dark:bg-neutral-900/70 backdrop-blur-md">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate">
            #{channel.name} · Forum Discussions
          </h2>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{channel.description}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewForm((v) => !v)}
          className="h-9 px-3.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Topic</span>
        </button>
      </header>

      {showNewForm && (
        <form
          onSubmit={handleCreatePost}
          className="p-4 border-b border-neutral-200/80 dark:border-white/10 bg-amber-50/40 dark:bg-neutral-900/90 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Topic title..."
              aria-label="Forum topic title"
              className="h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
            />
            <input
              type="text"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              placeholder="Tags (comma-separated, e.g. Design, RFC)"
              aria-label="Forum topic tags"
              className="h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
            />
          </div>
          <textarea
            rows={3}
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            placeholder="Write your detailed post..."
            aria-label="Forum post description"
            className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="h-9 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-medium text-neutral-600 dark:text-neutral-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 px-4 rounded-xl bg-[#FCCD31] text-[#141413] text-xs font-semibold cursor-pointer"
            >
              Publish Topic
            </button>
          </div>
        </form>
      )}

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Post List */}
        <div className="lg:col-span-5 border-r border-neutral-200/80 dark:border-white/10 overflow-y-auto p-4 space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter topics..."
              aria-label="Filter forum topics"
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
            />
          </div>

          {filteredPosts.length === 0 ? (
            <p className="text-xs text-neutral-500 dark:text-neutral-400 py-8 text-center">
              No forum posts yet. Click New Topic to start a structured thread.
            </p>
          ) : (
            filteredPosts.map((post) => {
              const author = users[post.authorId];
              const selected = activePost?.id === post.id;
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => setSelectedPostId(post.id)}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-amber-50/70 dark:bg-[#FCCD31]/15 border-[#FCCD31]/50'
                      : 'bg-white/75 dark:bg-neutral-900/60 border-neutral-200/70 dark:border-white/10 hover:border-neutral-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>
                      {author?.displayName || 'Member'}
                      {post.tags.length > 0 ? ` · ${post.tags.join(' · ')}` : ''}
                    </span>
                    {post.pinned && <Pin className="w-3 h-3 text-[#8F6300] dark:text-[#FCCD31]" />}
                  </div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 mt-1">{post.title}</h3>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1 line-clamp-2">{post.description}</p>
                  <p className="text-[11px] text-neutral-400 mt-2 tabular-nums">
                    {post.replies.length} replies · {new Date(post.createdAt).toLocaleDateString()}
                  </p>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Post Detail */}
        <div className="lg:col-span-7 flex flex-col overflow-hidden bg-white/40 dark:bg-neutral-950/40">
          {activePost ? (
            <>
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                <div className="space-y-2 pb-4 border-b border-neutral-200/70 dark:border-white/10">
                  <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-100">{activePost.title}</h2>
                  <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(activePost.authorId)}
                      className="font-semibold text-neutral-800 dark:text-neutral-200 hover:text-[#8F6300] dark:hover:text-[#FCCD31] cursor-pointer"
                    >
                      {users[activePost.authorId]?.displayName || 'Author'}
                    </button>
                    <span>·</span>
                    <span className="tabular-nums">{new Date(activePost.createdAt).toLocaleString()}</span>
                    {activePost.tags.length > 0 && <span>· {activePost.tags.join(', ')}</span>}
                  </div>
                  <p className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed whitespace-pre-wrap pt-2">
                    {activePost.description}
                  </p>
                </div>

                <div className="space-y-3">
                  <h3 className="text-xs font-bold text-neutral-500 dark:text-neutral-400 tabular-nums">
                    Replies ({activePost.replies.length})
                  </h3>
                  {activePost.replies.map((rep) => {
                    const repAuthor = users[rep.authorId];
                    return (
                      <div
                        key={rep.id}
                        className="p-3.5 rounded-xl bg-white/80 dark:bg-neutral-900/75 border border-neutral-200/70 dark:border-white/10 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <button
                            type="button"
                            onClick={() => onOpenUserProfile(rep.authorId)}
                            className="font-semibold text-neutral-900 dark:text-neutral-100 hover:text-[#8F6300] dark:hover:text-[#FCCD31] cursor-pointer"
                          >
                            {repAuthor?.displayName || 'Member'}
                          </button>
                          <span className="text-[11px] text-neutral-400 tabular-nums">
                            {new Date(rep.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                          {rep.content}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <form
                onSubmit={handleSendReply}
                className="p-3.5 border-t border-neutral-200/80 dark:border-white/10 flex gap-2 bg-white/80 dark:bg-neutral-900/80"
              >
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write a reply to this topic..."
                  aria-label="Reply to forum topic"
                  className="flex-1 h-10 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="submit"
                  className="h-10 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Reply</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-neutral-500">
              Select a topic on the left to read and reply.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 6. NOTIFICATIONS VIEW
 * ============================================================================ */

interface NotificationsViewProps {
  notifications: NotificationItem[];
  onNavigate: (
    nav: NavigationSection,
    opts?: { communityId?: string; channelId?: string; conversationId?: string }
  ) => void;
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  notifications,
  onNavigate,
  onRefresh,
  onToast,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const list = useMemo(
    () => (filter === 'unread' ? notifications.filter((n) => !n.read) : notifications),
    [notifications, filter]
  );

  const handleMarkAll = async () => {
    try {
      await apiRequest('/api/notifications/mark-read', {
        method: 'POST',
        body: JSON.stringify({ all: true }),
      });
      onToast('All notifications marked as read.', 'success');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to update notifications.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">Notifications</h1>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Mentions, replies, reactions, friend requests, event reminders, and system alerts.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFilter(filter === 'all' ? 'unread' : 'all')}
              className="h-9 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
            >
              {filter === 'all' ? 'Show Unread Only' : 'Show All'}
            </button>
            <button
              type="button"
              onClick={handleMarkAll}
              className="h-9 px-3.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer"
            >
              Mark All Read
            </button>
          </div>
        </div>

        <section className="rounded-2xl p-4 sm:p-5 liquid-glass space-y-2.5">
          {list.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Bell className="w-7 h-7 text-neutral-400 mx-auto" />
              <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">All caught up!</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">No notifications in this view.</p>
            </div>
          ) : (
            list.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={async () => {
                  if (!n.read) {
                    await apiRequest('/api/notifications/mark-read', {
                      method: 'POST',
                      body: JSON.stringify({ notificationId: n.id }),
                    }).catch(() => {});
                    onRefresh();
                  }
                  if (n.linkTarget) {
                    onNavigate(n.linkTarget.nav, n.linkTarget);
                  }
                }}
                className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer flex items-start justify-between gap-4 ${
                  n.read
                    ? 'bg-white/60 dark:bg-neutral-900/50 border-neutral-200/60 dark:border-white/10 opacity-80'
                    : 'bg-amber-50/70 dark:bg-[#FCCD31]/15 border-[#FCCD31]/40'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                    {!n.read && <span className="inline-block w-2 h-2 rounded-full bg-[#FCCD31] mr-2" />}
                    {n.title}
                  </p>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">{n.body}</p>
                </div>
                <span className="text-[11px] text-neutral-400 tabular-nums shrink-0">
                  {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </button>
            ))
          )}
        </section>
      </div>
    </div>
  );
};

/* ============================================================================
 * 7. SAVED MESSAGES VIEW (Personal Cloud Vault & Bookmarks)
 * ============================================================================ */

interface SavedMessagesViewProps {
  savedMessages: SavedMessageRecord[];
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const SavedMessagesView: React.FC<SavedMessagesViewProps> = ({
  savedMessages,
  onRefresh,
  onToast,
}) => {
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!search.trim()) return savedMessages;
    const q = search.toLowerCase();
    return savedMessages.filter(
      (s) => s.note.toLowerCase().includes(q) || s.sourceLabel.toLowerCase().includes(q)
    );
  }, [savedMessages, search]);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    try {
      await apiRequest('/api/saved-messages', {
        method: 'POST',
        body: JSON.stringify({ note: note.trim(), sourceLabel: 'Personal Note' }),
      });
      setNote('');
      onToast('Saved to your personal vault.', 'success');
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not save note.', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/saved-messages/${id}`, { method: 'DELETE' });
      onRefresh();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not delete item.', 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-neutral-100">Saved Messages</h1>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Bookmark important messages from any chat or jot down private notes, links, and snippets.
          </p>
        </div>

        <form onSubmit={handleSaveNote} className="rounded-2xl p-5 liquid-glass space-y-3">
          <label htmlFor="saved-note-input" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200">
            Quick Personal Note
          </label>
          <textarea
            id="saved-note-input"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Save a link, reminder, or code snippet..."
            className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className="h-9 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>Save Note</span>
            </button>
          </div>
        </form>

        <section className="rounded-2xl p-5 liquid-glass space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search saved messages and notes..."
              aria-label="Search saved messages"
              className="w-full h-10 pl-10 pr-4 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
            />
          </div>

          {filtered.length === 0 ? (
            <p className="text-xs text-neutral-500 dark:text-neutral-400 py-8 text-center">
              No saved items match your search.
            </p>
          ) : (
            <div className="space-y-3">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-xl bg-white/75 dark:bg-neutral-900/65 border border-neutral-200/70 dark:border-white/10 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-[11px] font-medium text-[#8F6300] dark:text-[#FCCD31] tabular-nums">
                      {item.sourceLabel} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                    <p className="text-sm text-neutral-800 dark:text-neutral-100 whitespace-pre-wrap leading-relaxed">
                      {item.note}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete saved note"
                    onClick={() => handleDelete(item.id)}
                    className="h-8 w-8 rounded-lg text-neutral-400 hover:text-rose-500 inline-flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

/* ============================================================================
 * 8. MODALS: CREATE COMMUNITY, NEW DM/GROUP CONVERSATION & USER INSPECTOR
 * ============================================================================ */

interface CreateCommunityModalProps {
  userTagEmojis?: UserTagEmojiItem[];
  onTagEmojisChange?: React.Dispatch<React.SetStateAction<UserTagEmojiItem[]>>;
  onClose: () => void;
  onCreated: (community: CommunitySpace) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const CreateCommunityModal: React.FC<CreateCommunityModalProps> = ({
  userTagEmojis = [],
  onTagEmojisChange,
  onClose,
  onCreated,
  onToast,
}) => {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<CommunitySpace['category']>('Technology');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [language, setLanguage] = useState('English');
  const [tagText, setTagText] = useState('');
  const [tagColor, setTagColor] = useState('#FCCD31');
  const [selectedTagEmoji, setSelectedTagEmoji] = useState<SelectedTagEmojiValue>({});
  const [welcomeMessage, setWelcomeMessage] = useState('Welcome! Introduce yourself in #general.');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ community: CommunitySpace; recoveryToken?: string }>('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim() || undefined,
          description: description.trim(),
          category,
          visibility,
          language,
          tagText: tagText.trim() || name.trim().slice(0, 5).toUpperCase(),
          tagColor,
          tagEmojiId: selectedTagEmoji.emojiId,
          tagEmojiUrl: selectedTagEmoji.emojiUrl,
          tagEmojiName: selectedTagEmoji.emojiName,
          tagEmojiAnimated: selectedTagEmoji.emojiAnimated,
          welcomeMessage,
        }),
      });
      if (res.recoveryToken) {
        setStoredRecoveryToken(res.recoveryToken);
      }
      void syncCommunityToFirestore(res.community).catch(() => {});
      onToast(`Created ${res.community.name}!`, 'success');
      onCreated(res.community);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to create community.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-comm-title"
    >
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between">
          <h2 id="create-comm-title" className="text-base font-bold text-neutral-900 dark:text-neutral-100">
            Create a Happer Community
          </h2>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="h-8 w-8 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="cc-name" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Community Name *
              </label>
              <input
                id="cc-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Open Source Builders"
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>
            <div>
              <label htmlFor="cc-slug" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Unique URL Slug
              </label>
              <input
                id="cc-slug"
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="open-builders"
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="cc-cat" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Category
              </label>
              <select
                id="cc-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as CommunitySpace['category'])}
                className="w-full h-10 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              >
                {DISCOVER_CATEGORIES.filter((c) => c !== 'All').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cc-vis" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Visibility
              </label>
              <select
                id="cc-vis"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
                className="w-full h-10 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              >
                <option value="public">Public (Discoverable)</option>
                <option value="private">Private (Invite Only)</option>
              </select>
            </div>
            <div>
              <label htmlFor="cc-lang" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Language
              </label>
              <input
                id="cc-lang"
                type="text"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="cc-tag" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Free Community Tag (Beside Names)
              </label>
              <input
                id="cc-tag"
                type="text"
                maxLength={12}
                value={tagText}
                onChange={(e) => setTagText(e.target.value)}
                placeholder="VIP"
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>
            <div>
              <label htmlFor="cc-color" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Tag &amp; Accent Color
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="cc-color"
                  type="color"
                  value={tagColor}
                  onChange={(e) => setTagColor(e.target.value)}
                  className="h-10 w-14 rounded-lg border border-neutral-200 dark:border-white/15 cursor-pointer bg-transparent"
                />
                <span className="text-xs font-mono text-neutral-500">{tagColor}</span>
              </div>
            </div>
          </div>

          <TagEmojiPickerEditor
            compact
            userTagEmojis={userTagEmojis}
            onTagEmojisChange={onTagEmojisChange}
            selectedEmojiId={selectedTagEmoji.emojiId}
            selectedEmojiUrl={selectedTagEmoji.emojiUrl}
            selectedEmojiName={selectedTagEmoji.emojiName}
            tagText={tagText.trim() || name.trim().slice(0, 5).toUpperCase() || 'VIP'}
            tagColor={tagColor}
            onSelect={(next) => setSelectedTagEmoji(next)}
            onToast={onToast}
          />

          <div>
            <label htmlFor="cc-desc" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
              Description
            </label>
            <textarea
              id="cc-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is your community about?"
              className="w-full p-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
            />
          </div>

          <div>
            <label htmlFor="cc-welcome" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
              Welcome Message
            </label>
            <input
              id="cc-welcome"
              type="text"
              value={welcomeMessage}
              onChange={(e) => setWelcomeMessage(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Community'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface NewConversationModalProps {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  onClose: () => void;
  onCreated: (conv: DirectConversation) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const NewConversationModal: React.FC<NewConversationModalProps> = ({
  currentUser,
  users,
  onClose,
  onCreated,
  onToast,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [search, setSearch] = useState('');

  const candidates = useMemo(() => {
    const q = search.toLowerCase();
    return Object.values(users).filter(
      (u) =>
        u.uid !== currentUser.uid &&
        (!q || u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
    );
  }, [users, currentUser.uid, search]);

  const toggleMember = (uid: string) => {
    setSelectedIds((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    try {
      const isGroup = selectedIds.length > 1 || Boolean(groupName.trim());
      const res = await apiRequest<{ conversation: DirectConversation }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({
          type: isGroup ? 'group' : 'dm',
          memberIds: selectedIds,
          name: groupName.trim() || undefined,
        }),
      });
      onCreated(res.conversation);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to start conversation.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-conv-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between">
          <h2 id="new-conv-title" className="text-base font-bold text-neutral-900 dark:text-neutral-100">
            New Direct or Group Chat
          </h2>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="h-8 w-8 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="p-6 space-y-4">
          {selectedIds.length > 1 && (
            <div>
              <label htmlFor="grp-name" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                Group Name
              </label>
              <input
                id="grp-name"
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Design Squad"
                className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>
          )}

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter people..."
            aria-label="Filter users for conversation"
            className="w-full h-10 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-sm text-neutral-900 dark:text-neutral-100"
          />

          <div className="max-h-56 overflow-y-auto divide-y divide-neutral-200/60 dark:divide-white/10 border border-neutral-200/70 dark:border-white/10 rounded-xl">
            {candidates.map((u) => {
              const checked = selectedIds.includes(u.uid);
              return (
                <label
                  key={u.uid}
                  className="p-2.5 flex items-center justify-between gap-2 hover:bg-neutral-50 dark:hover:bg-neutral-800/60 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar user={u} size="xs" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {u.displayName}
                      </p>
                      <p className="text-[11px] text-neutral-500 truncate">@{u.username}</p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleMember(u.uid)}
                    className="accent-[#FCCD31] w-4 h-4"
                  />
                </label>
              );
            })}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-600 dark:text-neutral-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedIds.length === 0}
              className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {selectedIds.length > 1 ? `Create Group (${selectedIds.length + 1})` : 'Open Chat'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface UserInspectorModalProps {
  user: UserProfileData;
  currentUser: UserProfileData;
  globalEmojis?: CustomEmojiItem[];
  community?: CommunitySpace;
  communityMember?: CommunityMemberRecord;
  communityRoles?: CommunityRole[];
  communityTags?: CommunityTagItem[];
  mutualFriendUsers?: UserProfileData[];
  mutualFriendsCount?: number;
  mutualServersCount?: number;
  onEditProfile?: () => void;
  onClose: () => void;
  onMessage: (uid: string) => void;
  onRefresh: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const UserInspectorModal: React.FC<UserInspectorModalProps> = ({
  user,
  currentUser,
  globalEmojis = [],
  community,
  communityMember,
  communityRoles = [],
  communityTags = [],
  mutualFriendUsers = [],
  mutualFriendsCount = 0,
  mutualServersCount = 0,
  onEditProfile,
  onClose,
  onMessage,
  onRefresh,
  onToast,
}) => {
  const [reportReason, setReportReason] = useState('');
  const [showReport, setShowReport] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [quickMessage, setQuickMessage] = useState('');
  const [sendingQuickMessage, setSendingQuickMessage] = useState(false);

  const isSelf = user.uid === currentUser.uid;

  const memberRoleBadges = useMemo(() => {
    if (!community || !communityMember) return [];
    return resolveAllMemberRoleIcons(communityMember, community.ownerId, communityRoles, community);
  }, [community, communityMember, communityRoles]);

  const activeServerRoles = useMemo(() => {
    if (!community || !communityMember) return [];
    return communityRoles
      .filter((r) => {
        if (communityMember.roleIds.includes(r.id)) return true;
        if (communityMember.uid === community.ownerId || communityMember.baseRole === 'owner') {
          return r.baseType === 'owner';
        }
        return r.baseType === communityMember.baseRole && r.isDefault && r.baseType !== 'member' && r.baseType !== 'guest';
      })
      .sort((a, b) => b.position - a.position);
  }, [community, communityMember, communityRoles]);

  const serverTag = useMemo(() => {
    if (!communityMember?.tagId) return undefined;
    return communityTags.find((t) => t.id === communityMember.tagId);
  }, [communityMember, communityTags]);

  const serverTagEmojiUrl =
    serverTag?.emojiUrl ||
    (serverTag && community && serverTag.label === community.tagText ? community.tagEmojiUrl : undefined);
  const serverTagEmojiName =
    serverTag?.emojiName ||
    (serverTag && community && serverTag.label === community.tagText ? community.tagEmojiName : undefined);

  const handleSendQuickMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = quickMessage.trim();
    if (!content || sendingQuickMessage) return;
    setSendingQuickMessage(true);
    try {
      const convRes = await apiRequest<{ conversation: DirectConversation }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ type: 'dm', memberIds: [user.uid] }),
      });
      await apiRequest('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'conversation',
          targetId: convRes.conversation.id,
          content,
          attachments: [],
        }),
      });
      setQuickMessage('');
      onToast(`Sent message to @${user.username}`, 'success');
      onClose();
      onMessage(user.uid);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Unable to send message.', 'error');
    } finally {
      setSendingQuickMessage(false);
    }
  };

  const rolesList =
    community && communityMember
      ? activeServerRoles.length > 0
        ? activeServerRoles.map((r) => ({
            id: r.id,
            name: r.name,
            color: r.color || '#FCCD31',
            icon: r.icon || 'shield',
            iconUrl: r.iconUrl,
            showIcon: r.showRoleIcon !== false && Boolean(r.iconUrl),
          }))
        : [
            {
              id: `base-${communityMember.baseRole}`,
              name: communityMember.baseRole.charAt(0).toUpperCase() + communityMember.baseRole.slice(1),
              color: '#FCCD31',
            },
          ]
      : undefined;

  const serverInfo =
    community && communityMember
      ? {
          name: community.name,
          iconUrl: community.iconUrl,
          isVerified: community.isVerified,
          joinedAt: communityMember.joinedAt,
          tagLabel: serverTag?.label,
          tagColor: serverTag?.color,
          tagEmojiUrl: serverTagEmojiUrl,
          tagEmojiName: serverTagEmojiName,
        }
      : undefined;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${user.displayName} profile card`}
      onClick={() => {
        if (showMoreMenu) setShowMoreMenu(false);
        else onClose();
      }}
    >
      <div
        className="w-full max-w-[360px] max-h-[92vh] overflow-y-auto no-scrollbar rounded-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        <ProfileCardDisplay
          user={user}
          globalEmojis={globalEmojis}
          roleBadges={memberRoleBadges}
          rolesList={rolesList}
          serverInfo={serverInfo}
          mutualFriendUsers={isSelf ? [] : mutualFriendUsers}
          mutualFriendsCount={isSelf ? 0 : mutualFriendsCount}
          mutualServersCount={isSelf ? 0 : mutualServersCount}
          viewerUid={currentUser.uid}
          showNoteField
          topLeftAction={
            <button
              type="button"
              aria-label="Close profile inspector"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white backdrop-blur-sm inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          }
          topRightActions={
            isSelf ? (
              onEditProfile ? (
                <button
                  type="button"
                  aria-label="Edit profile"
                  title="Edit profile"
                  onClick={onEditProfile}
                  className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white backdrop-blur-sm inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              ) : null
            ) : (
              <div className="relative flex items-center gap-2">
                <button
                  type="button"
                  aria-label={`Add ${user.displayName} as friend`}
                  title="Add Friend"
                  onClick={async () => {
                    try {
                      await apiRequest('/api/friends/request', {
                        method: 'POST',
                        body: JSON.stringify({ target: user.username }),
                      });
                      onToast(`Friend request sent to @${user.username}`, 'success');
                      onRefresh();
                    } catch (err: unknown) {
                      onToast(err instanceof Error ? err.message : 'Request failed.', 'error');
                    }
                  }}
                  className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white backdrop-blur-sm inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="More actions"
                  title="More actions"
                  onClick={() => setShowMoreMenu((v) => !v)}
                  className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white backdrop-blur-sm inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {showMoreMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 top-10 z-30 min-w-[176px] rounded-xl bg-neutral-900/95 border border-white/15 shadow-2xl p-1.5 backdrop-blur-md space-y-0.5"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        onClose();
                        onMessage(user.uid);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-neutral-100 hover:bg-white/10 cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[#FCCD31]" />
                      <span>Direct Message</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowReport((v) => !v);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#FCCD31] hover:bg-[#FCCD31]/15 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>Report User</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={async () => {
                        setShowMoreMenu(false);
                        try {
                          await apiRequest('/api/users/block', {
                            method: 'POST',
                            body: JSON.stringify({ targetUid: user.uid }),
                          });
                          onToast(`Blocked @${user.username}`, 'info');
                          onRefresh();
                          onClose();
                        } catch (err: unknown) {
                          onToast(err instanceof Error ? err.message : 'Block failed.', 'error');
                        }
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <ShieldBan className="w-3.5 h-3.5" />
                      <span>Block User</span>
                    </button>
                  </div>
                )}
              </div>
            )
          }
          footer={
            !isSelf ? (
              <div className="space-y-2">
                {showReport && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await apiRequest('/api/reports', {
                          method: 'POST',
                          body: JSON.stringify({
                            targetType: 'user',
                            targetId: user.uid,
                            reason: reportReason,
                          }),
                        });
                        setShowReport(false);
                        setReportReason('');
                        onToast('Safety report submitted to platform moderators.', 'success');
                      } catch (err: unknown) {
                        onToast(err instanceof Error ? err.message : 'Report failed.', 'error');
                      }
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      required
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      placeholder="Describe safety concern..."
                      aria-label="Safety report reason"
                      className="flex-1 h-8 px-2.5 rounded-lg border border-white/15 bg-black/40 text-xs text-white placeholder:text-neutral-400 outline-none focus:ring-1 focus:ring-[#FCCD31]"
                    />
                    <button
                      type="submit"
                      className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      Send
                    </button>
                  </form>
                )}

                <form onSubmit={handleSendQuickMessage} className="relative flex items-center">
                  <input
                    type="text"
                    value={quickMessage}
                    onChange={(e) => setQuickMessage(e.target.value)}
                    placeholder={`Message @${user.username}`}
                    aria-label={`Message @${user.username}`}
                    className="w-full h-10 pl-3.5 pr-10 rounded-lg bg-black/45 border border-white/10 text-[13px] text-white placeholder:text-neutral-400 outline-none focus:ring-1 focus:ring-[#FCCD31]/70"
                  />
                  <button
                    type="submit"
                    disabled={!quickMessage.trim() || sendingQuickMessage}
                    aria-label={`Send message to @${user.username}`}
                    className="absolute right-1.5 w-7 h-7 rounded-md inline-flex items-center justify-center text-neutral-300 hover:text-[#FCCD31] disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            ) : null
          }
        />
      </div>
    </div>
  );
};

