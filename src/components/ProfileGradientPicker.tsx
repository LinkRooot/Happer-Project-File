import React, { useEffect, useState } from 'react';
import { Check, Palette, Plus, RotateCcw, Sliders, Trash2 } from 'lucide-react';
import {
  buildSmoothCssGradient,
  clampStopPosition,
  GRADIENT_DIRECTIONS,
  getDefaultProfileGradientState,
  interpolateOklabHex,
  normalizeHexColor,
  PROFILE_GRADIENT_PRESETS,
  type GradientColorStop,
  type GradientDirection,
} from '../utils/profileGradients';

export interface ProfileGradientChangePayload {
  profileGradient: string;
  gradientPresetId: string | null;
  gradientDirection: GradientDirection;
  gradientIsCustom: boolean;
  gradientStops: GradientColorStop[];
}

interface ProfileGradientPickerProps {
  profileGradient: string;
  gradientPresetId?: string | null;
  gradientDirection: GradientDirection;
  gradientIsCustom: boolean;
  gradientStops: GradientColorStop[];
  saving?: boolean;
  onChange: (next: ProfileGradientChangePayload) => void;
  onSaveCustomGradient?: (next: ProfileGradientChangePayload) => void;
}

export const ProfileGradientPicker: React.FC<ProfileGradientPickerProps> = ({
  profileGradient,
  gradientPresetId,
  gradientDirection,
  gradientIsCustom,
  gradientStops,
  saving = false,
  onChange,
  onSaveCustomGradient,
}) => {
  const [activeTab, setActiveTab] = useState<'presets' | 'custom'>(
    gradientIsCustom ? 'custom' : 'presets'
  );
  const [hexDrafts, setHexDrafts] = useState<string[]>(() =>
    gradientStops.map((s) => s.color)
  );
  const [hexErrors, setHexErrors] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setHexDrafts(gradientStops.map((s) => s.color));
    setHexErrors({});
  }, [gradientStops]);

  useEffect(() => {
    if (gradientIsCustom) {
      setActiveTab('custom');
    }
  }, [gradientIsCustom]);

  const emitUpdate = (
    presetId: string | null,
    isCustom: boolean,
    direction: GradientDirection,
    stops: GradientColorStop[]
  ): ProfileGradientChangePayload => {
    const cleanStops = stops.map((s) => ({
      color: normalizeHexColor(s.color) || '#FCCD31',
      position: clampStopPosition(s.position),
    }));
    const css = buildSmoothCssGradient(direction, cleanStops);
    const payload: ProfileGradientChangePayload = {
      profileGradient: css,
      gradientPresetId: presetId,
      gradientDirection: direction,
      gradientIsCustom: isCustom,
      gradientStops: cleanStops,
    };
    onChange(payload);
    return payload;
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = PROFILE_GRADIENT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const nextStops = preset.stops.map((s) => ({ ...s }));
    emitUpdate(preset.id, false, gradientDirection || preset.defaultDirection, nextStops);
  };

  const handleDirectionChange = (nextDir: GradientDirection) => {
    emitUpdate(
      gradientIsCustom ? null : gradientPresetId || null,
      gradientIsCustom,
      nextDir,
      gradientStops
    );
  };

  const handleResetDefault = () => {
    const def = getDefaultProfileGradientState();
    setActiveTab('presets');
    emitUpdate(def.presetId, false, def.direction, def.stops);
  };

  const handleSwitchToCustom = () => {
    setActiveTab('custom');
    if (!gradientIsCustom) {
      emitUpdate(null, true, gradientDirection, gradientStops);
    }
  };

  const handleStopColorPicker = (index: number, rawColor: string) => {
    const norm = normalizeHexColor(rawColor);
    if (!norm) return;
    const nextStops = gradientStops.map((s, idx) =>
      idx === index ? { ...s, color: norm } : s
    );
    setHexDrafts((prev) => prev.map((v, idx) => (idx === index ? norm : v)));
    setHexErrors((prev) => ({ ...prev, [index]: false }));
    emitUpdate(null, true, gradientDirection, nextStops);
  };

  const handleStopHexInput = (index: number, rawVal: string) => {
    const formatted = rawVal.startsWith('#') ? rawVal.slice(0, 7) : `#${rawVal.slice(0, 6)}`;
    setHexDrafts((prev) => prev.map((v, idx) => (idx === index ? formatted.toUpperCase() : v)));

    if (/^#[0-9a-fA-F]{6}$/.test(formatted)) {
      const norm = formatted.toUpperCase();
      setHexErrors((prev) => ({ ...prev, [index]: false }));
      const nextStops = gradientStops.map((s, idx) =>
        idx === index ? { ...s, color: norm } : s
      );
      emitUpdate(null, true, gradientDirection, nextStops);
    } else {
      setHexErrors((prev) => ({ ...prev, [index]: true }));
    }
  };

  const handleStopHexBlur = (index: number) => {
    const draft = hexDrafts[index] || '';
    const norm = normalizeHexColor(draft);
    if (norm) {
      setHexDrafts((prev) => prev.map((v, idx) => (idx === index ? norm : v)));
      setHexErrors((prev) => ({ ...prev, [index]: false }));
      const nextStops = gradientStops.map((s, idx) =>
        idx === index ? { ...s, color: norm } : s
      );
      emitUpdate(null, true, gradientDirection, nextStops);
    } else {
      const fallback = gradientStops[index]?.color || '#FCCD31';
      setHexDrafts((prev) => prev.map((v, idx) => (idx === index ? fallback : v)));
      setHexErrors((prev) => ({ ...prev, [index]: false }));
    }
  };

  const handleStopPositionChange = (index: number, rawPos: number) => {
    const pos = clampStopPosition(rawPos);
    const nextStops = gradientStops.map((s, idx) =>
      idx === index ? { ...s, position: pos } : s
    );
    emitUpdate(null, true, gradientDirection, nextStops);
  };

  const handleAddStop = () => {
    if (gradientStops.length >= 6) return;
    const sorted = [...gradientStops].sort((a, b) => a.position - b.position);
    let bestIdx = 0;
    let maxGap = -1;
    for (let i = 0; i < sorted.length - 1; i++) {
      const gap = sorted[i + 1].position - sorted[i].position;
      if (gap > maxGap) {
        maxGap = gap;
        bestIdx = i;
      }
    }
    const left = sorted[bestIdx] || { color: '#FCCD31', position: 0 };
    const right = sorted[bestIdx + 1] || { color: '#FFE066', position: 100 };
    const midPos = clampStopPosition(Math.round((left.position + right.position) / 2));
    const midColor = interpolateOklabHex(left.color, right.color, 0.5);
    const nextStops = [
      ...sorted.slice(0, bestIdx + 1),
      { color: midColor, position: midPos },
      ...sorted.slice(bestIdx + 1),
    ];
    emitUpdate(null, true, gradientDirection, nextStops);
  };

  const handleRemoveStop = (index: number) => {
    if (gradientStops.length <= 2) return;
    const nextStops = gradientStops.filter((_, idx) => idx !== index);
    emitUpdate(null, true, gradientDirection, nextStops);
  };

  const handleSaveCustomClick = () => {
    const payload = emitUpdate(null, true, gradientDirection, gradientStops);
    onSaveCustomGradient?.(payload);
  };

  return (
    <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-white/10 bg-white/70 dark:bg-neutral-950/60 space-y-4">
      {/* Header & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="flex items-center gap-1.5">
            <Palette className="w-4 h-4 text-[#FCCD31]" />
            <h3 className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
              Profile Gradient Background
            </h3>
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
            Choose a curated multi-stop gradient or build your own custom colour blend.
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Gradient customization mode"
            className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/70 dark:border-white/10"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'presets'}
              onClick={() => setActiveTab('presets')}
              className={`h-8 px-2.5 sm:px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'presets'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Preset Styles
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'custom'}
              onClick={handleSwitchToCustom}
              className={`h-8 px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'custom'
                  ? 'bg-[#FCCD31] text-[#141413] shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Customize Gradient</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleResetDefault}
            aria-label="Reset profile gradient to default"
            className="h-9 px-2.5 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31]/50 text-xs font-medium text-neutral-600 dark:text-neutral-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
      </div>

      {/* Gradient Direction Control (Available for both Presets & Custom Gradients) */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
          Gradient Direction
        </span>
        <div
          role="group"
          aria-label="Gradient direction"
          className="grid grid-cols-2 sm:grid-cols-5 gap-1.5"
        >
          {GRADIENT_DIRECTIONS.map((dir) => {
            const selected = gradientDirection === dir.value;
            return (
              <button
                key={dir.value}
                type="button"
                aria-pressed={selected}
                onClick={() => handleDirectionChange(dir.value)}
                className={`h-9 px-2.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
                  selected
                    ? 'border-[#FCCD31] bg-[#FCCD31]/10 text-[#FCCD31] font-semibold'
                    : 'border-neutral-200/80 dark:border-white/10 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:border-[#FCCD31]/40'
                }`}
              >
                {dir.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode 1: Visual Preset Gallery */}
      {activeTab === 'presets' ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {PROFILE_GRADIENT_PRESETS.map((preset) => {
            const swatchCss = buildSmoothCssGradient(gradientDirection, preset.stops);
            const isSelected = !gradientIsCustom && gradientPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isSelected}
                aria-label={`Select ${preset.label} gradient`}
                onClick={() => handleSelectPreset(preset.id)}
                className={`group p-1.5 rounded-xl border text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'border-[#FCCD31] ring-1 ring-[#FCCD31] bg-[#FCCD31]/5'
                    : 'border-neutral-200/80 dark:border-white/10 bg-white dark:bg-neutral-900/70 hover:border-[#FCCD31]/45'
                }`}
              >
                <div
                  className="h-11 w-full rounded-lg relative overflow-hidden border border-black/5 dark:border-white/10"
                  style={{ background: swatchCss }}
                >
                  {isSelected && (
                    <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-black/55 text-white inline-flex items-center justify-center backdrop-blur-xs">
                      <Check className="w-3 h-3" />
                    </span>
                  )}
                </div>
                <span className="mt-1.5 px-0.5 block text-[11px] font-semibold text-neutral-800 dark:text-neutral-200 truncate">
                  {preset.label}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        /* Mode 2: Interactive Multi-Stop Custom Gradient Builder */
        <div className="space-y-3.5 pt-1">
          {/* Live Custom Gradient Strip + Stop Markers */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
              <span>Live Smooth Gradient Preview</span>
              <span className="tabular-nums">{gradientStops.length} / 6 colour stops</span>
            </div>
            <div
              data-testid="custom-gradient-live-bar"
              className="h-14 w-full rounded-xl relative overflow-hidden border border-neutral-200 dark:border-white/15 shadow-inner"
              style={{ background: profileGradient }}
            >
              {gradientStops.map((stop, idx) => (
                <div
                  key={`${idx}-${stop.position}`}
                  style={{ left: `clamp(8px, ${stop.position}%, calc(100% - 8px))` }}
                  className="absolute bottom-1.5 -translate-x-1/2 w-3.5 h-3.5 rounded-full border-2 border-white shadow-md pointer-events-none"
                  title={`Stop ${idx + 1}: ${stop.color} at ${stop.position}%`}
                >
                  <span
                    className="block w-full h-full rounded-full"
                    style={{ backgroundColor: stop.color }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Color Stops List */}
          <div className="space-y-2">
            {gradientStops.map((stop, idx) => {
              const hasHexErr = Boolean(hexErrors[idx]);
              return (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl border border-neutral-200/80 dark:border-white/10 bg-white dark:bg-neutral-900/80 flex flex-wrap sm:flex-nowrap items-center gap-2.5"
                >
                  <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 w-12 shrink-0 tabular-nums">
                    Stop {idx + 1}
                  </span>

                  {/* Native Color Picker */}
                  <input
                    type="color"
                    aria-label={`Stop ${idx + 1} colour picker`}
                    value={normalizeHexColor(stop.color) || '#FCCD31'}
                    onChange={(e) => handleStopColorPicker(idx, e.target.value)}
                    className="w-9 h-9 rounded-lg border border-neutral-200 dark:border-white/15 cursor-pointer shrink-0 p-0.5 bg-transparent"
                  />

                  {/* Validated HEX Input */}
                  <input
                    type="text"
                    aria-label={`Stop ${idx + 1} HEX colour`}
                    maxLength={7}
                    value={hexDrafts[idx] ?? stop.color}
                    onChange={(e) => handleStopHexInput(idx, e.target.value)}
                    onBlur={() => handleStopHexBlur(idx)}
                    placeholder="#FCCD31"
                    className={`w-24 h-9 px-2.5 rounded-lg border font-mono text-xs uppercase shrink-0 ${
                      hasHexErr
                        ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                        : 'border-neutral-200 dark:border-white/15 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100'
                    }`}
                  />

                  {/* Position Slider + Percentage Input */}
                  <div className="flex-1 min-w-[140px] flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={stop.position}
                      aria-label={`Stop ${idx + 1} position slider`}
                      onChange={(e) => handleStopPositionChange(idx, Number(e.target.value))}
                      className="flex-1 accent-[#FCCD31] cursor-pointer"
                    />
                    <div className="relative w-[72px] shrink-0">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={stop.position}
                        aria-label={`Stop ${idx + 1} position percent`}
                        onChange={(e) => handleStopPositionChange(idx, Number(e.target.value))}
                        className="w-full h-9 pl-2.5 pr-6 rounded-lg border border-neutral-200 dark:border-white/15 bg-neutral-50 dark:bg-neutral-950 text-xs font-mono tabular-nums text-right text-neutral-900 dark:text-neutral-100 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400 pointer-events-none">
                        %
                      </span>
                    </div>
                  </div>

                  {/* Remove Stop */}
                  <button
                    type="button"
                    disabled={gradientStops.length <= 2}
                    onClick={() => handleRemoveStop(idx)}
                    aria-label={`Remove colour stop ${idx + 1}`}
                    className="h-9 w-9 rounded-lg border border-neutral-200 dark:border-white/15 inline-flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-35 disabled:pointer-events-none shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Builder Actions: Add Stop, Reset, Save Custom Gradient */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={gradientStops.length >= 6}
                onClick={handleAddStop}
                className="h-9 px-3.5 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-[#FCCD31] text-xs font-semibold text-neutral-800 dark:text-neutral-200 inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[#FCCD31]" />
                <span>Add Colour Stop</span>
              </button>

              <button
                type="button"
                onClick={handleResetDefault}
                className="h-9 px-3 rounded-xl border border-neutral-200 dark:border-white/15 hover:border-neutral-300 text-xs font-medium text-neutral-600 dark:text-neutral-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to Default</span>
              </button>
            </div>

            {onSaveCustomGradient && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveCustomClick}
                className="h-9 px-4 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Custom Gradient'}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
