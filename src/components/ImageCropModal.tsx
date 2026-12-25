import React, { useEffect, useRef, useState } from 'react';
import { Check, Move, RotateCcw, Sparkles, X, ZoomIn, ZoomOut } from 'lucide-react';
import { fileToDataUrl } from '../lib/api';
import { detectAnimatedImageBytes, inferMimeFromFileName } from '../utils/validation';

export interface CroppedMediaResult {
  dataUrl: string;
  fileName: string;
  mimeType: string;
  animated: boolean;
}

interface ImageCropModalProps {
  file: File;
  aspect: 'square' | 'banner';
  outputSize?: { width: number; height: number };
  title: string;
  onCancel: () => void;
  onConfirm: (result: CroppedMediaResult) => void;
}

export const ImageCropModal: React.FC<ImageCropModalProps> = ({
  file,
  aspect,
  outputSize,
  title,
  onCancel,
  onConfirm,
}) => {
  const inferredMime = inferMimeFromFileName(file.name, file.type);

  const targetWidth = outputSize?.width ?? (aspect === 'banner' ? 1200 : 512);
  const targetHeight = outputSize?.height ?? (aspect === 'banner' ? 400 : 512);

  const [sourceDataUrl, setSourceDataUrl] = useState<string>('');
  const [isAnimatedMedia, setIsAnimatedMedia] = useState<boolean>(inferredMime === 'image/gif');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [preserveGifFrames, setPreserveGifFrames] = useState<boolean>(true);
  const [dragging, setDragging] = useState<boolean>(false);
  const [processing, setProcessing] = useState<boolean>(false);

  const dragOriginRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fileToDataUrl(file, file.name), file.arrayBuffer()])
      .then(([url, rawBuf]) => {
        if (!active) return;
        const animatedDetected = detectAnimatedImageBytes(new Uint8Array(rawBuf), inferredMime);
        setIsAnimatedMedia(animatedDetected);
        setSourceDataUrl(url);
        const img = new Image();
        img.onload = () => {
          if (!active) return;
          imageRef.current = img;
          setNaturalSize({ w: img.naturalWidth || 512, h: img.naturalHeight || 512 });
        };
        img.src = url;
      })
      .catch(() => {
        if (active) onCancel();
      });
    return () => {
      active = false;
    };
  }, [file, inferredMime, onCancel]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isAnimatedMedia && preserveGifFrames) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.startX;
    const dy = e.clientY - dragOriginRef.current.startY;
    const maxShift = 260 * zoom;
    setOffset({
      x: Math.max(-maxShift, Math.min(maxShift, dragOriginRef.current.origX + dx)),
      y: Math.max(-maxShift, Math.min(maxShift, dragOriginRef.current.origY + dy)),
    });
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragOriginRef.current = null;
  };

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleApply = () => {
    if (!sourceDataUrl) return;
    setProcessing(true);

    // Animated GIF / APNG / WEBP preservation mode: pass original multi-frame bytes untouched
    if (isAnimatedMedia && preserveGifFrames) {
      const cleanBase = file.name.replace(/\.[^.]+$/, '') || 'animated';
      const ext =
        inferredMime === 'image/gif'
          ? 'gif'
          : inferredMime === 'image/webp'
          ? 'webp'
          : 'png';
      onConfirm({
        dataUrl: sourceDataUrl,
        fileName: `${cleanBase}.${ext}`,
        mimeType: inferredMime,
        animated: true,
      });
      return;
    }

    const img = imageRef.current;
    const vp = viewportRef.current;
    if (!img || !vp || naturalSize.w === 0 || naturalSize.h === 0) {
      onConfirm({
        dataUrl: sourceDataUrl,
        fileName: file.name,
        mimeType: inferredMime,
        animated: isAnimatedMedia,
      });
      return;
    }

    const vpRect = vp.getBoundingClientRect();
    const vpW = Math.max(1, vpRect.width);
    const vpH = Math.max(1, vpRect.height);

    // Compute cover scale inside viewport
    const coverScale = Math.max(vpW / naturalSize.w, vpH / naturalSize.h) * zoom;
    const drawnW = naturalSize.w * coverScale;
    const drawnH = naturalSize.h * coverScale;
    const drawX = (vpW - drawnW) / 2 + offset.x;
    const drawY = (vpH - drawnH) / 2 + offset.y;

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setProcessing(false);
      return;
    }

    const ratioX = targetWidth / vpW;
    const ratioY = targetHeight / vpH;
    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, drawX * ratioX, drawY * ratioY, drawnW * ratioX, drawnH * ratioY);

    let encodedDataUrl = '';
    let encodedMime = 'image/png';
    let encodedExt = 'png';
    try {
      const candidateWebp = canvas.toDataURL('image/webp', 0.92);
      if (candidateWebp && candidateWebp.startsWith('data:image/webp')) {
        encodedDataUrl = candidateWebp;
        encodedMime = 'image/webp';
        encodedExt = 'webp';
      }
    } catch {
      // Fallback to lossless PNG below
    }
    if (!encodedDataUrl) {
      encodedDataUrl = canvas.toDataURL('image/png');
      encodedMime = 'image/png';
      encodedExt = 'png';
    }

    const cleanBase = file.name.replace(/\.[^.]+$/, '') || 'cropped';
    onConfirm({
      dataUrl: encodedDataUrl,
      fileName: `${cleanBase}.${encodedExt}`,
      mimeType: encodedMime,
      animated: false,
    });
  };

  const vpWidthPx = aspect === 'banner' ? 420 : 260;
  const vpHeightPx = aspect === 'banner' ? 140 : 260;
  const baseScale =
    naturalSize.w > 0 && naturalSize.h > 0
      ? Math.max(vpWidthPx / naturalSize.w, vpHeightPx / naturalSize.h)
      : 1;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-modal-title"
    >
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200/80 dark:border-white/10 flex items-center justify-between">
          <div>
            <h2 id="crop-modal-title" className="text-base font-bold text-neutral-900 dark:text-neutral-100">
              {title}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Preview, zoom, and drag to reposition before uploading
            </p>
          </div>
          <button
            type="button"
            aria-label="Close crop dialog"
            onClick={onCancel}
            className="h-9 w-9 rounded-xl text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {isAnimatedMedia && (
            <div className="p-3 rounded-2xl bg-[#FCCD31]/12 dark:bg-[#FCCD31]/10 border border-[#FCCD31]/40 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200">
                <Sparkles className="w-4 h-4 text-[#FCCD31] shrink-0" />
                <span>Animated image detected — keep full multi-frame animation intact</span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8F6300] dark:text-[#FCCD31] cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={preserveGifFrames}
                  onChange={(e) => setPreserveGifFrames(e.target.checked)}
                  className="accent-[#FCCD31] w-4 h-4"
                />
                <span>Preserve Animation</span>
              </label>
            </div>
          )}

          {/* Crop Viewport */}
          <div className="flex flex-col items-center justify-center bg-neutral-100 dark:bg-neutral-950 rounded-2xl p-5 border border-neutral-200/80 dark:border-white/10">
            <div
              ref={viewportRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ width: `${vpWidthPx}px`, height: `${vpHeightPx}px`, maxWidth: '100%' }}
              className={`relative overflow-hidden select-none touch-none border-2 border-[#FCCD31] shadow-inner bg-neutral-900/20 ${
                aspect === 'square' ? 'rounded-2xl' : 'rounded-xl'
              } ${isAnimatedMedia && preserveGifFrames ? 'cursor-default' : dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            >
              {sourceDataUrl && (
                isAnimatedMedia && preserveGifFrames ? (
                  <img
                    src={sourceDataUrl}
                    alt="Animated media preview"
                    className="w-full h-full object-cover pointer-events-none"
                  />
                ) : (
                  <img
                    src={sourceDataUrl}
                    alt="Crop preview"
                    draggable={false}
                    style={{
                      width: naturalSize.w ? `${naturalSize.w * baseScale * zoom}px` : '100%',
                      height: naturalSize.h ? `${naturalSize.h * baseScale * zoom}px` : '100%',
                      maxWidth: 'none',
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                    }}
                    className="pointer-events-none select-none"
                  />
                )
              )}
            </div>
            {!(isAnimatedMedia && preserveGifFrames) && (
              <p className="mt-2.5 text-[11px] text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1.5">
                <Move className="w-3.5 h-3.5 text-[#FCCD31]" />
                <span>Drag image to reposition · Use slider to zoom</span>
              </p>
            )}
          </div>

          {/* Zoom Controls */}
          {!(isAnimatedMedia && preserveGifFrames) && (
            <div className="flex items-center gap-3">
              <ZoomOut className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="range"
                aria-label="Zoom level"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="flex-1 accent-[#FCCD31] cursor-pointer"
              />
              <ZoomIn className="w-4 h-4 text-neutral-400 shrink-0" />
              <span className="text-xs font-mono tabular-nums text-neutral-600 dark:text-neutral-300 w-11 text-right">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={handleReset}
                aria-label="Reset zoom and position"
                className="h-8 px-2.5 rounded-lg border border-neutral-200 dark:border-white/15 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:border-[#FCCD31] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              className="h-10 px-4 rounded-xl border border-neutral-200 dark:border-white/15 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!sourceDataUrl || processing}
              onClick={handleApply}
              className="h-10 px-5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{processing ? 'Preparing...' : 'Apply & Upload'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
