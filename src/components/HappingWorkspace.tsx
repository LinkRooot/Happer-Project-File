import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  Hash,
  LayoutGrid,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  Send,
  Users,
  X,
} from 'lucide-react';
import { UserAvatar } from './BrandMark';
import { apiRequest } from '../lib/api';
import type {
  ChannelItem,
  ChatMessage,
  CommunitySpace,
  DirectConversation,
  UserProfileData,
} from '../types/mastodon';

export interface HappingTargetRef {
  targetType: 'conversation' | 'channel';
  targetId: string;
  communityId?: string;
}

interface HappingWorkspaceProps {
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  dms: DirectConversation[];
  communities: CommunitySpace[];
  channels: ChannelItem[];
  messages: ChatMessage[];
  typingByTarget: Record<string, string[]>;
  onSendWsEvent: (type: string, payload: Record<string, unknown>) => void;
  onMessageCreated: (msg: ChatMessage) => void;
  onOpenFullTarget: (target: HappingTargetRef) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
  initialTargets?: HappingTargetRef[];
}

const MAX_PANELS = 12;

export function HappingWorkspace({
  currentUser,
  users,
  dms,
  communities,
  channels,
  messages,
  typingByTarget,
  onSendWsEvent,
  onMessageCreated,
  onOpenFullTarget,
  onToast,
  initialTargets,
}: HappingWorkspaceProps) {
  const storageKey = `happer_happing_panels_${currentUser.uid}`;

  const [panels, setPanels] = useState<HappingTargetRef[]>(() => {
    if (initialTargets && initialTargets.length > 0) {
      return initialTargets.slice(0, MAX_PANELS);
    }
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.slice(0, MAX_PANELS);
      }
    } catch {
      // Ignore invalid saved state
    }
    const defaults: HappingTargetRef[] = [];
    for (const dm of dms.slice(0, 2)) {
      defaults.push({ targetType: 'conversation', targetId: dm.id });
    }
    if (defaults.length < 2) {
      for (const ch of channels.filter((c) => c.type === 'text').slice(0, 2 - defaults.length)) {
        defaults.push({ targetType: 'channel', targetId: ch.id, communityId: ch.communityId });
      }
    }
    return defaults;
  });

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [gridCols, setGridCols] = useState<'auto' | 2 | 3 | 4>('auto');
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const [mobileActiveIdx, setMobileActiveIdx] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingMap, setSendingMap] = useState<Record<string, boolean>>({});
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(panels));
    } catch {
      // Ignore quota errors
    }
  }, [panels, storageKey]);

  const describeTarget = (ref: HappingTargetRef) => {
    if (ref.targetType === 'conversation') {
      const dm = dms.find((d) => d.id === ref.targetId);
      if (!dm) return { title: 'Direct Message', subtitle: 'Unavailable', isGroup: false, avatarUser: undefined as UserProfileData | undefined };
      const otherIds = dm.memberIds.filter((id) => id !== currentUser.uid);
      const otherUsers = otherIds.map((id) => users[id]).filter(Boolean);
      const isGroup = dm.type === 'group' || otherIds.length > 1;
      return {
        title: dm.name || (otherUsers.length > 0 ? otherUsers.map((u) => u.displayName).join(', ') : 'Conversation'),
        subtitle: isGroup ? `${dm.memberIds.length} members` : otherUsers[0] ? `@${otherUsers[0].username}` : 'Direct message',
        isGroup,
        avatarUser: !isGroup ? otherUsers[0] : undefined,
      };
    }
    const ch = channels.find((c) => c.id === ref.targetId);
    const comm = communities.find((c) => c.id === (ref.communityId || ch?.communityId));
    return {
      title: ch ? `#${ch.name}` : '#channel',
      subtitle: comm ? comm.name : 'Community',
      isGroup: false,
      avatarUser: undefined as UserProfileData | undefined,
    };
  };

  const addPanel = (ref: HappingTargetRef) => {
    if (panels.some((p) => p.targetType === ref.targetType && p.targetId === ref.targetId)) {
      onToast('That conversation is already open in Happing.', 'info');
      setPickerOpen(false);
      return;
    }
    if (panels.length >= MAX_PANELS) {
      onToast(`Happing supports up to ${MAX_PANELS} simultaneous conversations.`, 'info');
      return;
    }
    setPanels((prev) => {
      const next = [...prev, ref];
      setMobileActiveIdx(next.length - 1);
      return next;
    });
    setPickerOpen(false);
    setPickerSearch('');
  };

  const removePanel = (idx: number) => {
    setPanels((prev) => prev.filter((_, i) => i !== idx));
    setExpandedIndex((cur) => (cur === idx ? null : cur !== null && cur > idx ? cur - 1 : cur));
    setMobileActiveIdx((cur) => Math.max(0, Math.min(cur, panels.length - 2)));
  };

  const movePanel = (from: number, to: number) => {
    if (to < 0 || to >= panels.length || from === to) return;
    setPanels((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
    setExpandedIndex(null);
  };

  const handleSend = async (ref: HappingTargetRef) => {
    const key = `${ref.targetType}:${ref.targetId}`;
    const text = (drafts[key] || '').trim();
    if (!text || sendingMap[key]) return;
    setSendingMap((p) => ({ ...p, [key]: true }));
    onSendWsEvent('typing:stop', { targetId: ref.targetId });
    try {
      const res = await apiRequest<{ message?: ChatMessage }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          targetType: ref.targetType,
          targetId: ref.targetId,
          communityId: ref.communityId,
          content: text,
          attachments: [],
        }),
      });
      if (res.message) {
        onMessageCreated(res.message);
      }
      setDrafts((p) => ({ ...p, [key]: '' }));
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to send message.', 'error');
    } finally {
      setSendingMap((p) => ({ ...p, [key]: false }));
    }
  };

  const availableTargets = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const list: Array<{ ref: HappingTargetRef; title: string; subtitle: string; kind: 'conversation' | 'channel' }> = [];
    for (const dm of dms) {
      const ref: HappingTargetRef = { targetType: 'conversation', targetId: dm.id };
      const info = describeTarget(ref);
      if (!q || info.title.toLowerCase().includes(q) || info.subtitle.toLowerCase().includes(q)) {
        list.push({ ref, title: info.title, subtitle: info.subtitle, kind: 'conversation' });
      }
    }
    for (const ch of channels.filter((c) => c.type === 'text')) {
      const ref: HappingTargetRef = { targetType: 'channel', targetId: ch.id, communityId: ch.communityId };
      const info = describeTarget(ref);
      if (!q || info.title.toLowerCase().includes(q) || info.subtitle.toLowerCase().includes(q)) {
        list.push({ ref, title: info.title, subtitle: info.subtitle, kind: 'channel' });
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dms, channels, communities, users, pickerSearch]);

  const effectiveGridClass =
    expandedIndex !== null
      ? 'md:grid-cols-1'
      : gridCols === 2
      ? 'md:grid-cols-2'
      : gridCols === 3
      ? 'md:grid-cols-2 xl:grid-cols-3'
      : gridCols === 4
      ? 'md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4'
      : panels.length <= 1
      ? 'md:grid-cols-1'
      : panels.length === 2
      ? 'md:grid-cols-2'
      : panels.length <= 4
      ? 'md:grid-cols-2'
      : panels.length <= 9
      ? 'md:grid-cols-2 xl:grid-cols-3'
      : 'md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4';

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 bg-[#FAFAFA] dark:bg-[#0D0D10]">
      {/* Happing Toolbar */}
      <header className="h-14 px-4 border-b border-black/[0.07] dark:border-white/[0.08] bg-white/85 dark:bg-[#131317]/85 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#FCCD31] text-[#141413] flex items-center justify-center shrink-0">
            <LayoutGrid className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] font-extrabold tracking-tight text-[#141413] dark:text-white leading-none">
              Happing
            </h1>
            <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
              Split Messaging · {panels.length}/{MAX_PANELS} open
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden lg:flex items-center rounded-xl border border-black/[0.08] dark:border-white/[0.1] p-0.5 bg-black/[0.02] dark:bg-white/[0.03]">
            {(['auto', 2, 3, 4] as const).map((cols) => (
              <button
                key={String(cols)}
                type="button"
                onClick={() => {
                  setExpandedIndex(null);
                  setGridCols(cols);
                }}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  gridCols === cols && expandedIndex === null
                    ? 'bg-[#FCCD31] text-[#141413]'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]'
                }`}
              >
                {cols === 'auto' ? 'Auto' : `${cols}×`}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            disabled={panels.length >= MAX_PANELS}
            className="h-9 px-3.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Add Chat</span>
          </button>
        </div>
      </header>

      {/* Mobile Tab Strip for Opened Panels */}
      {panels.length > 1 && (
        <div className="md:hidden flex items-center gap-1.5 px-3 py-2 border-b border-black/[0.06] dark:border-white/[0.08] overflow-x-auto bg-white dark:bg-[#131317] shrink-0">
          {panels.map((ref, idx) => {
            const info = describeTarget(ref);
            const active = mobileActiveIdx === idx;
            return (
              <button
                key={`${ref.targetType}:${ref.targetId}`}
                type="button"
                onClick={() => setMobileActiveIdx(idx)}
                className={`h-9 px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#FCCD31] text-[#141413]'
                    : 'bg-black/[0.05] dark:bg-white/[0.07] text-neutral-700 dark:text-neutral-300'
                }`}
              >
                <span className="truncate max-w-[120px]">{info.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Split Panels Grid */}
      {panels.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31] flex items-center justify-center">
            <Columns2 className="w-8 h-8" />
          </div>
          <div className="space-y-1 max-w-sm">
            <h2 className="text-lg font-bold text-[#141413] dark:text-white">Open multiple conversations</h2>
            <p className="text-sm text-neutral-500">
              Use Happing to chat in 2 to 12 direct messages, groups, or channels simultaneously with independent scrolling and composers.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>Add your first panel</span>
          </button>
        </div>
      ) : (
        <div className={`flex-1 min-h-0 p-2 sm:p-3 grid grid-cols-1 ${effectiveGridClass} gap-2.5 overflow-y-auto`}>
          {panels.map((ref, idx) => {
            if (expandedIndex !== null && expandedIndex !== idx) return null;
            const info = describeTarget(ref);
            const panelKey = `${ref.targetType}:${ref.targetId}`;
            const panelMessages = messages
              .filter((m) => m.targetId === ref.targetId)
              .slice(-80);
            const typingNames = typingByTarget[ref.targetId] || [];
            const draft = drafts[panelKey] || '';
            const hiddenOnMobile = mobileActiveIdx !== idx ? 'hidden md:flex' : 'flex';

            return (
              <HappingPanelCard
                key={panelKey}
                className={hiddenOnMobile}
                info={info}
                panelRef={ref}
                panelMessages={panelMessages}
                users={users}
                currentUser={currentUser}
                typingNames={typingNames}
                draft={draft}
                sending={Boolean(sendingMap[panelKey])}
                isExpanded={expandedIndex === idx}
                canMoveLeft={idx > 0}
                canMoveRight={idx < panels.length - 1}
                onDraftChange={(val) => {
                  setDrafts((p) => ({ ...p, [panelKey]: val }));
                  if (val.trim()) {
                    onSendWsEvent('typing:start', { targetId: ref.targetId });
                  } else {
                    onSendWsEvent('typing:stop', { targetId: ref.targetId });
                  }
                }}
                onSend={() => void handleSend(ref)}
                onToggleExpand={() => setExpandedIndex((cur) => (cur === idx ? null : idx))}
                onMoveLeft={() => movePanel(idx, idx - 1)}
                onMoveRight={() => movePanel(idx, idx + 1)}
                onOpenFull={() => onOpenFullTarget(ref)}
                onClose={() => removePanel(idx)}
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== idx) {
                    movePanel(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
              />
            );
          })}
        </div>
      )}

      {/* Add Conversation Picker Modal */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add conversation to Happing"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-black/[0.1] dark:border-white/[0.12] bg-white dark:bg-[#16161A] shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#141413] dark:text-white">Add conversation panel</h2>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08] flex items-center justify-center cursor-pointer"
                aria-label="Close picker"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-black/[0.06] dark:border-white/[0.08]">
              <input
                type="search"
                autoFocus
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder="Search DMs, groups, or channels..."
                className="w-full h-10 px-3 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-black/[0.02] dark:bg-white/[0.04] text-sm text-[#141413] dark:text-white"
              />
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {availableTargets.length === 0 ? (
                <p className="p-6 text-center text-xs text-neutral-500">
                  No matching conversations found.
                </p>
              ) : (
                availableTargets.map((item) => {
                  const alreadyOpen = panels.some(
                    (p) => p.targetType === item.ref.targetType && p.targetId === item.ref.targetId
                  );
                  return (
                    <button
                      key={`${item.ref.targetType}:${item.ref.targetId}`}
                      type="button"
                      disabled={alreadyOpen}
                      onClick={() => addPanel(item.ref)}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.06] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer disabled:opacity-45"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31] flex items-center justify-center shrink-0">
                          {item.kind === 'channel' ? <Hash className="w-4 h-4" /> : <Users className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate text-[#141413] dark:text-white">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-neutral-500 truncate">{item.subtitle}</div>
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-[#8F6300] dark:text-[#FCCD31] shrink-0">
                        {alreadyOpen ? 'Open' : 'Add'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface HappingPanelCardProps {
  className?: string;
  info: { title: string; subtitle: string; isGroup: boolean; avatarUser?: UserProfileData };
  panelRef: HappingTargetRef;
  panelMessages: ChatMessage[];
  users: Record<string, UserProfileData>;
  currentUser: UserProfileData;
  typingNames: string[];
  draft: string;
  sending: boolean;
  isExpanded: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onDraftChange: (val: string) => void;
  onSend: () => void;
  onToggleExpand: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onOpenFull: () => void;
  onClose: () => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
}

const HappingPanelCard: React.FC<HappingPanelCardProps> = ({
  className = 'flex',
  info,
  panelRef,
  panelMessages,
  users,
  currentUser,
  typingNames,
  draft,
  sending,
  isExpanded,
  canMoveLeft,
  canMoveRight,
  onDraftChange,
  onSend,
  onToggleExpand,
  onMoveLeft,
  onMoveRight,
  onOpenFull,
  onClose,
  onDragStart,
  onDragOver,
  onDrop,
}) => {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [panelMessages.length]);

  return (
    <section
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`${className} flex-col min-h-[340px] md:min-h-[320px] max-h-full rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#151519] shadow-sm overflow-hidden resize-y`}
    >
      {/* Panel Header */}
      <div className="h-11 px-3 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 bg-black/[0.015] dark:bg-white/[0.02] shrink-0 cursor-grab active:cursor-grabbing">
        <button
          type="button"
          onClick={onOpenFull}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
          title="Open in full view"
        >
          {info.avatarUser ? (
            <UserAvatar user={info.avatarUser} size="xs" />
          ) : (
            <div className="w-6 h-6 rounded-md bg-[#FCCD31]/20 text-[#8F6300] dark:text-[#FCCD31] flex items-center justify-center shrink-0">
              {panelRef.targetType === 'channel' ? <Hash className="w-3.5 h-3.5" /> : <Users className="w-3.5 h-3.5" />}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-xs font-bold truncate text-[#141413] dark:text-white leading-tight">
              {info.title}
            </div>
            <div className="text-[10px] text-neutral-500 truncate leading-tight">{info.subtitle}</div>
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          {canMoveLeft && (
            <button
              type="button"
              onClick={onMoveLeft}
              aria-label="Move panel left"
              className="hidden md:flex w-6 h-6 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] items-center justify-center text-neutral-500 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
          {canMoveRight && (
            <button
              type="button"
              onClick={onMoveRight}
              aria-label="Move panel right"
              className="hidden md:flex w-6 h-6 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] items-center justify-center text-neutral-500 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={isExpanded ? 'Restore split panel' : 'Expand panel'}
            className="hidden md:flex w-6 h-6 rounded-md hover:bg-black/[0.06] dark:hover:bg-white/[0.08] items-center justify-center text-neutral-500 cursor-pointer"
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="w-6 h-6 rounded-md hover:bg-red-500/15 hover:text-red-600 flex items-center justify-center text-neutral-500 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Independent Scrollable History */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2.5 smooth-scroll">
        {panelMessages.length === 0 ? (
          <p className="text-center text-xs text-neutral-400 py-8">No messages yet. Say hi!</p>
        ) : (
          panelMessages.map((msg) => {
            const author = users[msg.authorId];
            const isMine = msg.authorId === currentUser.uid;
            const authorName = msg.botName || author?.displayName || 'Member';
            return (
              <div key={msg.id} className={`flex flex-col gap-0.5 ${isMine ? 'items-end' : 'items-start'}`}>
                <span className="text-[10px] font-semibold text-neutral-500 px-1">
                  {isMine ? 'You' : authorName}
                </span>
                <div
                  className={`max-w-[88%] px-3 py-1.5 rounded-2xl text-[13px] leading-snug whitespace-pre-wrap break-words ${
                    isMine
                      ? 'bg-[#FCCD31] text-[#141413] font-medium'
                      : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#141413] dark:text-neutral-100'
                  }`}
                >
                  {msg.content || (msg.attachments?.length ? `[${msg.attachments.length} attachment]` : '')}
                </div>
              </div>
            );
          })
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Typing Indicator */}
      {typingNames.length > 0 && (
        <div className="px-3 py-1 flex items-center gap-1.5 text-[11px] text-neutral-500 shrink-0">
          <span className="inline-flex items-center gap-0.5">
            <span className="typing-dot bg-[#8F6300] dark:bg-[#FCCD31]" />
            <span className="typing-dot bg-[#8F6300] dark:bg-[#FCCD31]" />
            <span className="typing-dot bg-[#8F6300] dark:bg-[#FCCD31]" />
          </span>
          <span className="truncate">
            {typingNames[0]} {typingNames.length > 1 ? `+${typingNames.length - 1}` : ''} typing
          </span>
        </div>
      )}

      {/* Independent Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
        className="p-2 border-t border-black/[0.06] dark:border-white/[0.08] flex items-end gap-1.5 shrink-0"
      >
        <textarea
          rows={1}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
          placeholder={`Message ${info.title}`}
          className="flex-1 min-w-0 resize-none max-h-24 px-3 py-2 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-black/[0.02] dark:bg-white/[0.04] text-[13px] text-[#141413] dark:text-white focus:outline-none focus:border-[#FCCD31]"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label="Send message"
          className="w-9 h-9 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
};
