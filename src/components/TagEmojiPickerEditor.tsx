import React, { useRef, useState } from 'react';
import {
  Check,
  Edit3,
  ImagePlus,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, setStoredRecoveryToken, setStoredToken, uploadMediaFile } from '../lib/api';
import {
  deleteTagEmojiFromFirestore,
  syncTagEmojiToFirestore,
  tryUploadToFirebaseStorage,
} from '../lib/firebase';
import {
  detectAnimatedImageBytes,
  inferMimeFromFileName,
  validateTagEmojiName,
  validateTagEmojiUpload,
} from '../utils/validation';
import { compressImageForUpload } from '../lib/imageOptimization';
import type { UserTagEmojiItem } from '../types/mastodon';

export interface SelectedTagEmojiValue {
  emojiId?: string;
  emojiUrl?: string;
  emojiName?: string;
  emojiAnimated?: boolean;
}

interface TagEmojiPickerEditorProps {
  userTagEmojis: UserTagEmojiItem[];
  onTagEmojisChange?: React.Dispatch<React.SetStateAction<UserTagEmojiItem[]>>;
  selectedEmojiId?: string;
  selectedEmojiUrl?: string;
  selectedEmojiName?: string;
  tagText?: string;
  tagColor?: string;
  onSelect: (next: SelectedTagEmojiValue) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
  compact?: boolean;
}

export const TagEmojiPickerEditor: React.FC<TagEmojiPickerEditorProps> = ({
  userTagEmojis,
  onTagEmojisChange,
  selectedEmojiId,
  selectedEmojiUrl,
  selectedEmojiName,
  tagText = '',
  tagColor = '#FCCD31',
  onSelect,
  onToast,
  compact = false,
}) => {
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string>('');
  const [emojiNameInput, setEmojiNameInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // Edit / Replace state for an existing personal emoji
  const [editingEmojiId, setEditingEmojiId] = useState<string | null>(null);
  const [editNameInput, setEditNameInput] = useState('');
  const [editFile, setEditFile] = useState<File | null>(null);
  const [editPreviewUrl, setEditPreviewUrl] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const cleanupObjectUrl = (url: string) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  };

  const handleChooseNewFile = (file: File) => {
    const mime = inferMimeFromFileName(file.name, file.type);
    const check = validateTagEmojiUpload(mime, file.size);
    if (!check.valid) {
      onToast(check.error || 'Unsupported emoji file.', 'error');
      return;
    }
    cleanupObjectUrl(pendingPreviewUrl);
    setPendingFile(file);
    setPendingPreviewUrl(URL.createObjectURL(file));
    if (!emojiNameInput.trim()) {
      const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 28);
      if (baseName) setEmojiNameInput(baseName);
    }
    setShowUploadPanel(true);
  };

  const handleChooseReplaceFile = (file: File) => {
    const mime = inferMimeFromFileName(file.name, file.type);
    const check = validateTagEmojiUpload(mime, file.size);
    if (!check.valid) {
      onToast(check.error || 'Unsupported replacement image.', 'error');
      return;
    }
    cleanupObjectUrl(editPreviewUrl);
    setEditFile(file);
    setEditPreviewUrl(URL.createObjectURL(file));
  };

  const uploadRawTagEmojiAsset = async (
    file: File
  ): Promise<{ url: string; storagePath?: string; mimeType: string; animated: boolean; sizeBytes: number }> => {
    // Fast client-side resize/compression for emoji resolution (256x256 max)
    const { file: optimizedFile } = await compressImageForUpload(file, {
      maxWidth: 256,
      maxHeight: 256,
      quality: 0.9,
    });
    setUploadProgress(35);

    const inferredMime = inferMimeFromFileName(optimizedFile.name, optimizedFile.type);
    const isAnim = detectAnimatedImageBytes(new Uint8Array(await optimizedFile.arrayBuffer()), inferredMime);
    setUploadProgress(50);

    const fbStorageUrl = await tryUploadToFirebaseStorage(optimizedFile, 'tag_emojis');
    if (fbStorageUrl) {
      setUploadProgress(85);
      return {
        url: fbStorageUrl,
        storagePath: `tag_emojis/${optimizedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96)}`,
        mimeType: inferredMime,
        animated: isAnim,
        sizeBytes: optimizedFile.size,
      };
    }

    setUploadProgress(65);
    const localUploaded = await uploadMediaFile(optimizedFile, 'tag_emoji', (pct) =>
      setUploadProgress(Math.max(65, Math.min(95, pct)))
    );
    setUploadProgress(90);
    return {
      url: localUploaded.url,
      mimeType: localUploaded.mimeType || inferredMime,
      animated: Boolean(localUploaded.animated),
      sizeBytes: localUploaded.sizeBytes || optimizedFile.size,
    };
  };

  const handleCreateCustomEmoji = async () => {
    if (!pendingFile) {
      onToast('Select an emoji image from your device first.', 'error');
      return;
    }
    const nameCheck = validateTagEmojiName(emojiNameInput);
    if (!nameCheck.valid) {
      onToast(nameCheck.error || 'Enter a valid custom emoji name.', 'error');
      return;
    }

    setUploading(true);
    setUploadProgress(20);
    try {
      const asset = await uploadRawTagEmojiAsset(pendingFile);
      setUploadProgress(92);
      const res = await apiRequest<{
        emoji: UserTagEmojiItem;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      }>('/api/tag-emojis', {
        method: 'POST',
        body: JSON.stringify({
          name: nameCheck.name,
          imageUrl: asset.url,
          storagePath: asset.storagePath,
          mimeType: asset.mimeType,
          animated: asset.animated,
          sizeBytes: asset.sizeBytes,
        }),
      });

      setUploadProgress(100);
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      void syncTagEmojiToFirestore(res.emoji).catch(() => {});

      onTagEmojisChange?.((prev) =>
        prev.some((e) => e.id === res.emoji.id)
          ? prev.map((e) => (e.id === res.emoji.id ? res.emoji : e))
          : [res.emoji, ...prev]
      );

      onSelect({
        emojiId: res.emoji.id,
        emojiUrl: res.emoji.imageUrl,
        emojiName: res.emoji.name,
        emojiAnimated: res.emoji.animated,
      });

      cleanupObjectUrl(pendingPreviewUrl);
      setPendingFile(null);
      setPendingPreviewUrl('');
      setEmojiNameInput('');
      setShowUploadPanel(false);
      onToast(`Uploaded custom tag emoji "${res.emoji.name}"!`, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to upload custom tag emoji.', 'error');
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const startEditingEmoji = (emoji: UserTagEmojiItem) => {
    cleanupObjectUrl(editPreviewUrl);
    setEditingEmojiId(emoji.id);
    setEditNameInput(emoji.name);
    setEditFile(null);
    setEditPreviewUrl('');
  };

  const handleSaveEmojiEdit = async (emoji: UserTagEmojiItem) => {
    const nameCheck = validateTagEmojiName(editNameInput);
    if (!nameCheck.valid) {
      onToast(nameCheck.error || 'Enter a valid emoji name.', 'error');
      return;
    }

    setSavingEdit(true);
    try {
      const patchBody: Record<string, unknown> = { name: nameCheck.name };
      if (editFile) {
        const asset = await uploadRawTagEmojiAsset(editFile);
        patchBody.imageUrl = asset.url;
        patchBody.storagePath = asset.storagePath || '';
        patchBody.mimeType = asset.mimeType;
        patchBody.animated = asset.animated;
        patchBody.sizeBytes = asset.sizeBytes;
      }

      const res = await apiRequest<{
        emoji: UserTagEmojiItem;
        sessionToken?: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      }>(
        `/api/tag-emojis/${emoji.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patchBody),
        }
      );

      if (res.sessionToken && res.sessionToken.startsWith('masto_st_v2.')) {
        setStoredToken(res.sessionToken, true, false, { caller: 'TagEmojiPickerEditor:PATCH' });
      }
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      void syncTagEmojiToFirestore(res.emoji).catch(() => {});

      onTagEmojisChange?.((prev) => prev.map((item) => (item.id === res.emoji.id ? res.emoji : item)));

      if (selectedEmojiId === res.emoji.id) {
        onSelect({
          emojiId: res.emoji.id,
          emojiUrl: res.emoji.imageUrl,
          emojiName: res.emoji.name,
          emojiAnimated: res.emoji.animated,
        });
      }

      cleanupObjectUrl(editPreviewUrl);
      setEditingEmojiId(null);
      setEditFile(null);
      setEditPreviewUrl('');
      onToast(`Updated "${res.emoji.name}".`, 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Could not update custom emoji.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteEmoji = async (emoji: UserTagEmojiItem) => {
    try {
      const res = await apiRequest<{
        deleted: boolean;
        id: string;
        sessionToken?: string;
        recoveryToken?: string;
        leanRecoveryToken?: string;
      }>(
        `/api/tag-emojis/${emoji.id}`,
        { method: 'DELETE' }
      );
      if (res.sessionToken && res.sessionToken.startsWith('masto_st_v2.')) {
        setStoredToken(res.sessionToken, true, false, { caller: 'TagEmojiPickerEditor:DELETE' });
      }
      if (res.recoveryToken || res.leanRecoveryToken) {
        setStoredRecoveryToken(res.recoveryToken, res.leanRecoveryToken);
      }
      void deleteTagEmojiFromFirestore(emoji.id).catch(() => {});

      onTagEmojisChange?.((prev) => prev.filter((item) => item.id !== emoji.id));
      if (selectedEmojiId === emoji.id || selectedEmojiUrl === emoji.imageUrl) {
        onSelect({ emojiId: '', emojiUrl: '', emojiName: '', emojiAnimated: false });
      }
      if (editingEmojiId === emoji.id) {
        setEditingEmojiId(null);
      }
      onToast(`Deleted custom emoji "${emoji.name}".`, 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Failed to delete custom emoji.', 'error');
    }
  };

  const filteredEmojis = userTagEmojis.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return item.name.toLowerCase().includes(q);
  });

  const activePreviewUrl = pendingPreviewUrl || selectedEmojiUrl || '';
  const activePreviewLabel = tagText.trim() || 'VIP';

  return (
    <div className="rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-white/70 dark:bg-neutral-950/50 p-3.5 space-y-3">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif,.avif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleChooseNewFile(f);
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif,.avif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleChooseReplaceFile(f);
        }}
      />

      {/* Header + Live Tag Preview + Upload CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[#FCCD31] shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
              Custom Server Tag Emoji
            </p>
            {!compact && (
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                PNG, JPG, WEBP, AVIF &amp; animated GIF preserved · up to 4 MB
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Live Tag Badge Preview */}
          <div className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
            <span>Preview:</span>
            <span
              className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-tight px-1.5 py-0.5 rounded border whitespace-nowrap"
              style={{
                color: tagColor,
                borderColor: `${tagColor}44`,
                backgroundColor: `${tagColor}12`,
              }}
            >
              {activePreviewUrl && (
                <img
                  src={activePreviewUrl}
                  alt={selectedEmojiName || 'Tag emoji preview'}
                  referrerPolicy="no-referrer"
                  className="w-3.5 h-3.5 object-contain shrink-0"
                />
              )}
              <span>{activePreviewLabel}</span>
            </span>
          </div>

          {selectedEmojiUrl && (
            <button
              type="button"
              onClick={() => onSelect({ emojiId: '', emojiUrl: '', emojiName: '', emojiAnimated: false })}
              className="h-8 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:border-rose-400 hover:text-rose-600 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              <span>Remove from Tag</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (showUploadPanel && !pendingFile) {
                setShowUploadPanel(false);
              } else {
                setShowUploadPanel(true);
                fileInputRef.current?.click();
              }
            }}
            className="h-8 px-3 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>Upload Custom Emoji</span>
          </button>
        </div>
      </div>

      {/* Upload & Name Panel */}
      {showUploadPanel && (
        <div className="p-3 rounded-xl border border-[#FCCD31]/30 bg-amber-50/50 dark:bg-[#FCCD31]/15 space-y-2.5">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-12 h-12 rounded-xl border border-dashed border-[#FCCD31]/60 bg-white dark:bg-neutral-900 flex items-center justify-center overflow-hidden shrink-0 cursor-pointer"
              title="Select emoji image file"
            >
              {pendingPreviewUrl ? (
                <img
                  src={pendingPreviewUrl}
                  alt="Selected custom emoji preview"
                  className="w-9 h-9 object-contain"
                />
              ) : (
                <ImagePlus className="w-5 h-5 text-[#FCCD31]" />
              )}
            </button>

            <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <div className="sm:col-span-7">
                <input
                  type="text"
                  maxLength={32}
                  value={emojiNameInput}
                  onChange={(e) => setEmojiNameInput(e.target.value)}
                  placeholder="Custom emoji name (e.g. Custom Crown)"
                  aria-label="Custom emoji name"
                  className="w-full h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div className="sm:col-span-5 flex items-center gap-1.5 justify-end">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer whitespace-nowrap"
                >
                  Choose File
                </button>
                <button
                  type="button"
                  disabled={uploading || !pendingFile}
                  onClick={() => void handleCreateCustomEmoji()}
                  className="h-9 px-3 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>{uploading ? `${uploadProgress}%` : 'Save Emoji'}</span>
                </button>
                <button
                  type="button"
                  aria-label="Close emoji upload panel"
                  onClick={() => {
                    cleanupObjectUrl(pendingPreviewUrl);
                    setPendingFile(null);
                    setPendingPreviewUrl('');
                    setShowUploadPanel(false);
                  }}
                  className="h-9 w-9 rounded-xl border border-neutral-200 dark:border-white/15 inline-flex items-center justify-center text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Personal Uploaded Emoji Library */}
      {userTagEmojis.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 tabular-nums">
              Your Uploaded Tag Emojis ({userTagEmojis.length})
            </span>
            {userTagEmojis.length > 3 && (
              <div className="relative w-44">
                <Search className="w-3 h-3 text-neutral-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search emojis..."
                  aria-label="Search uploaded tag emojis"
                  className="w-full h-7 pl-7 pr-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-[11px] text-neutral-900 dark:text-neutral-100"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-0.5">
            {filteredEmojis.map((emoji) => {
              const isSelected =
                (selectedEmojiId && selectedEmojiId === emoji.id) ||
                (!selectedEmojiId && selectedEmojiUrl === emoji.imageUrl);
              const isEditingThis = editingEmojiId === emoji.id;

              if (isEditingThis) {
                return (
                  <div
                    key={emoji.id}
                    className="col-span-1 sm:col-span-2 p-2.5 rounded-xl border border-[#FCCD31]/45 bg-white dark:bg-neutral-900 space-y-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <img
                        src={editPreviewUrl || emoji.imageUrl}
                        alt={emoji.name}
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-lg object-contain bg-neutral-100 dark:bg-neutral-950 p-1 shrink-0"
                      />
                      <input
                        type="text"
                        maxLength={32}
                        value={editNameInput}
                        onChange={(e) => setEditNameInput(e.target.value)}
                        aria-label="Rename custom emoji"
                        className="flex-1 min-w-[140px] h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 bg-white dark:bg-neutral-950 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                      <button
                        type="button"
                        onClick={() => replaceInputRef.current?.click()}
                        className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3 text-[#FCCD31]" />
                        <span>{editFile ? 'File Ready' : 'Replace Image'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleSaveEmojiEdit(emoji)}
                        className="h-8 px-2.5 rounded-lg bg-[#FCCD31] text-[#141413] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {savingEdit ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                        <span>Save</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          cleanupObjectUrl(editPreviewUrl);
                          setEditingEmojiId(null);
                          setEditFile(null);
                          setEditPreviewUrl('');
                        }}
                        className="h-8 px-2 rounded-lg border border-neutral-200 dark:border-white/15 text-[11px] text-neutral-500 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={emoji.id}
                  className={`flex items-center justify-between gap-2 p-2 rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-[#FCCD31] bg-[#FCCD31]/10'
                      : 'border-neutral-200/80 dark:border-white/10 bg-white/80 dark:bg-neutral-900/60 hover:border-[#FCCD31]/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelect({
                        emojiId: emoji.id,
                        emojiUrl: emoji.imageUrl,
                        emojiName: emoji.name,
                        emojiAnimated: emoji.animated,
                      })
                    }
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <img
                      src={emoji.imageUrl}
                      alt={emoji.name}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 object-contain shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {emoji.name}
                      </p>
                      <p className="text-[10px] text-neutral-500 truncate">
                        {emoji.animated ? 'Animated' : emoji.mimeType.replace('image/', '').toUpperCase()}
                        {isSelected ? ' · Active' : ''}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit or replace ${emoji.name}`}
                      onClick={() => startEditingEmoji(emoji)}
                      className="h-7 w-7 rounded-lg text-neutral-500 hover:text-[#8F6300] dark:hover:text-[#FCCD31] hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${emoji.name}`}
                      onClick={() => void handleDeleteEmoji(emoji)}
                      className="h-7 w-7 rounded-lg text-neutral-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
          No custom Server Tag emojis uploaded yet. Click <strong>Upload Custom Emoji</strong> to add PNG, WEBP, AVIF, or animated GIF icons to your tags.
        </p>
      )}
    </div>
  );
};
