import React, { useRef, useState, useEffect, useCallback } from 'react';
import { computeFrameDiff } from '../../diff/diffEngine';

export interface SplitDiffRgbaBuffers {
  refRgba: Uint8ClampedArray;
  stageRgba: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface SplitDiffMetrics {
  meanDiff: number;
  maxDelta: number;
  displacedPixelCount: number;
  computeTimeMs: number;
  width: number;
  height: number;
}

export interface SplitDiffViewProps {
  /** Current timeline frame; triggers diff refresh when changed. */
  currentFrame?: number;
  /** CSS selector for the live reference canvas (defaults to '#vac-ref-diff-canvas'). */
  refCanvasSelector?: string;
  /** Optional React ref for the live reference canvas. */
  refCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  /** Optional CSS selector for the stage canvas to compare against. */
  stageCanvasSelector?: string;
  /** Optional React ref for the stage canvas. */
  stageCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  /** Optional explicit RGBA buffers (bypasses canvas readback; ideal for deterministic tests). */
  buffers?: SplitDiffRgbaBuffers | null;
  /** Initial split slider position in [0, 100] (default: 50). */
  initialSplitPercent?: number;
  /** Initial Turbo heatmap overlay state (default: true). */
  initialShowHeatmap?: boolean;
  /** Opacity of the Turbo heatmap overlay in [0, 1] (default: 0.85). */
  heatmapOpacity?: number;
  /** Callback invoked after each frame diff computation. */
  onMetricsUpdate?: (metrics: SplitDiffMetrics) => void;
  /** Optional close callback when rendered as a dismissible overlay. */
  onClose?: () => void;
  /** Optional extra CSS class on the overlay container. */
  className?: string;
}

function readCanvasRgba(
  canvas: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
  scratchCanvas: HTMLCanvasElement
): Uint8ClampedArray | null {
  if (canvas.width <= 0 || canvas.height <= 0) return null;

  try {
    if (canvas.width === targetWidth && canvas.height === targetHeight) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        return ctx.getImageData(0, 0, targetWidth, targetHeight).data;
      }
    }
    scratchCanvas.width = targetWidth;
    scratchCanvas.height = targetHeight;
    const sctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!sctx) return null;
    sctx.clearRect(0, 0, targetWidth, targetHeight);
    sctx.drawImage(canvas, 0, 0, targetWidth, targetHeight);
    return sctx.getImageData(0, 0, targetWidth, targetHeight).data;
  } catch {
    return null;
  }
}

/**
 * Split-Screen + Turbo Colormap Heatmap Diff Viewport Overlay (TC-DIFF-01 UI).
 * Uses `computeFrameDiff` from `src/diff/diffEngine.ts` to compare `#vac-ref-diff-canvas`
 * against the active stage canvas (or provided RGBA buffers).
 */
export const SplitDiffView: React.FC<SplitDiffViewProps> = ({
  currentFrame = 0,
  refCanvasSelector = '#vac-ref-diff-canvas',
  refCanvasRef,
  stageCanvasSelector,
  stageCanvasRef,
  buffers = null,
  initialSplitPercent = 50,
  initialShowHeatmap = true,
  heatmapOpacity = 0.85,
  onMetricsUpdate,
  onClose,
  className = ''
}) => {
  const [splitPercent, setSplitPercent] = useState<number>(
    Math.max(0, Math.min(100, initialSplitPercent))
  );
  const [showHeatmap, setShowHeatmap] = useState<boolean>(initialShowHeatmap);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [sourceStatus, setSourceStatus] = useState<'BUFFERS' | 'LIVE_CANVAS' | 'REF_ONLY' | 'AWAITING'>('AWAITING');
  const [metrics, setMetrics] = useState<SplitDiffMetrics>({
    meanDiff: 0,
    maxDelta: 0,
    displacedPixelCount: 0,
    computeTimeMs: 0,
    width: 320,
    height: 180
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const refDisplayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageDisplayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const paintRgbaToCanvas = useCallback(
    (canvas: HTMLCanvasElement | null, rgba: Uint8ClampedArray, width: number, height: number) => {
      if (!canvas) return;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    },
    []
  );

  const recomputeDiff = useCallback(() => {
    if (!scratchCanvasRef.current && typeof document !== 'undefined') {
      scratchCanvasRef.current = document.createElement('canvas');
    }
    const scratch = scratchCanvasRef.current;

    let refRgba: Uint8ClampedArray | null = null;
    let stageRgba: Uint8ClampedArray | null = null;
    let width = 320;
    let height = 180;

    if (buffers) {
      refRgba = buffers.refRgba;
      stageRgba = buffers.stageRgba;
      width = buffers.width;
      height = buffers.height;
      setSourceStatus('BUFFERS');
    } else if (typeof document !== 'undefined' && scratch) {
      const refCanvas =
        refCanvasRef?.current ??
        (document.querySelector(refCanvasSelector) as HTMLCanvasElement | null);

      let stageCanvas =
        stageCanvasRef?.current ??
        (stageCanvasSelector
          ? (document.querySelector(stageCanvasSelector) as HTMLCanvasElement | null)
          : null);

      if (!stageCanvas) {
        const candidates = document.querySelectorAll('[data-testid="vac-canvas-ready"] canvas');
        for (const el of Array.from(candidates)) {
          if (
            el instanceof HTMLCanvasElement &&
            el !== refDisplayCanvasRef.current &&
            el !== stageDisplayCanvasRef.current &&
            el !== heatmapCanvasRef.current &&
            el.id !== 'vac-ref-diff-canvas' &&
            el.id !== 'vac-ref-roi-canvas'
          ) {
            stageCanvas = el;
            break;
          }
        }
      }

      if (refCanvas && refCanvas.width > 0 && refCanvas.height > 0) {
        width = refCanvas.width;
        height = refCanvas.height;
        refRgba = readCanvasRgba(refCanvas, width, height, scratch);
      }

      if (stageCanvas && stageCanvas.width > 0 && stageCanvas.height > 0) {
        if (!refRgba) {
          width = stageCanvas.width;
          height = stageCanvas.height;
        }
        stageRgba = readCanvasRgba(stageCanvas, width, height, scratch);
      }

      if (refRgba && stageRgba) {
        setSourceStatus('LIVE_CANVAS');
      } else if (refRgba) {
        stageRgba = new Uint8ClampedArray(width * height * 4);
        setSourceStatus('REF_ONLY');
      } else {
        setSourceStatus('AWAITING');
        return;
      }
    } else {
      return;
    }

    if (!refRgba || !stageRgba) return;

    const t0 = performance.now();
    const diff = computeFrameDiff(refRgba, stageRgba, width, height);
    const computeTimeMs = +(performance.now() - t0).toFixed(2);

    paintRgbaToCanvas(refDisplayCanvasRef.current, refRgba, width, height);
    paintRgbaToCanvas(stageDisplayCanvasRef.current, stageRgba, width, height);
    paintRgbaToCanvas(heatmapCanvasRef.current, diff.heatmapRgba, width, height);

    const nextMetrics: SplitDiffMetrics = {
      meanDiff: +diff.meanDiff.toFixed(3),
      maxDelta: +diff.maxPixelDiff.toFixed(2),
      displacedPixelCount: diff.displacedPixelCount,
      computeTimeMs,
      width,
      height
    };
    setMetrics(nextMetrics);
    onMetricsUpdate?.(nextMetrics);
  }, [
    buffers,
    refCanvasRef,
    refCanvasSelector,
    stageCanvasRef,
    stageCanvasSelector,
    paintRgbaToCanvas,
    onMetricsUpdate
  ]);

  // Recompute whenever currentFrame or source buffers change
  useEffect(() => {
    recomputeDiff();
  }, [currentFrame, recomputeDiff]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.round(Math.max(0, Math.min(100, pct))));
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => updateSplitFromClientX(e.clientX);
    const onUp = () => setIsDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isDragging, updateSplitFromClientX]);

  return (
    <div
      ref={containerRef}
      data-testid="split-diff-view"
      data-split-percent={String(splitPercent)}
      data-heatmap-enabled={String(showHeatmap)}
      data-mean-diff={metrics.meanDiff.toFixed(3)}
      data-max-delta={metrics.maxDelta.toFixed(2)}
      data-compute-time-ms={metrics.computeTimeMs.toFixed(2)}
      data-source-status={sourceStatus}
      className={`relative w-full h-full bg-[#07090e] overflow-hidden select-none ${className}`}
    >
      {/* Right Layer: Active Stage Canvas */}
      <canvas
        ref={stageDisplayCanvasRef}
        data-testid="split-diff-stage-canvas"
        width={metrics.width}
        height={metrics.height}
        className="absolute inset-0 w-full h-full object-contain"
      />

      {/* Left Layer: Reference Canvas clipped to [0, splitPercent%] */}
      <div
        className="absolute inset-0 overflow-hidden pointer-events-none"
        style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
      >
        <canvas
          ref={refDisplayCanvasRef}
          data-testid="split-diff-ref-canvas"
          width={metrics.width}
          height={metrics.height}
          className="w-full h-full object-contain"
        />
      </div>

      {/* Turbo Colormap Heatmap Overlay */}
      <canvas
        ref={heatmapCanvasRef}
        data-testid="split-diff-heatmap-canvas"
        width={metrics.width}
        height={metrics.height}
        className="absolute inset-0 w-full h-full object-contain pointer-events-none transition-opacity duration-150"
        style={{ opacity: showHeatmap ? heatmapOpacity : 0 }}
      />

      {/* Interactive Split Divider Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-valuenow={splitPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        data-testid="split-diff-divider"
        onPointerDown={(e) => {
          e.preventDefault();
          setIsDragging(true);
          updateSplitFromClientX(e.clientX);
        }}
        className="absolute top-0 bottom-0 w-0.5 bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.8)] cursor-ew-resize z-20"
        style={{ left: `${splitPercent}%` }}
      >
        <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-10 rounded-full bg-[#12141a]/95 border border-sky-400 flex items-center justify-center text-[10px] font-mono text-sky-300 shadow-lg">
          ⇄
        </div>
      </div>

      {/* Left/Right Labels */}
      <div className="absolute bottom-3 left-3 px-2 py-0.5 rounded bg-black/75 border border-slate-700 text-[10px] font-mono text-slate-300 pointer-events-none z-20">
        REF ({splitPercent}%)
      </div>
      <div className="absolute bottom-3 right-3 px-2 py-0.5 rounded bg-black/75 border border-slate-700 text-[10px] font-mono text-slate-300 pointer-events-none z-20">
        STAGE ({100 - splitPercent}%)
      </div>

      {/* Top HUD Bar: Live Metrics Badge + Controls */}
      <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-30">
        {/* Live D_bar / maxDelta / computeTimeMs Badge */}
        <div
          data-testid="split-diff-metrics-badge"
          className="bg-[#12141a]/95 border border-[#232733] px-2.5 py-1 rounded text-[11px] font-mono flex items-center space-x-2.5 text-slate-300 shadow-lg"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              metrics.meanDiff <= 5 ? 'bg-emerald-400' : metrics.meanDiff <= 15 ? 'bg-amber-400' : 'bg-rose-500'
            }`}
          />
          <span>
            D̄=<strong className="text-white">{metrics.meanDiff.toFixed(2)}</strong>
          </span>
          <span className="text-slate-600">|</span>
          <span>
            maxΔ=<strong className="text-amber-300">{metrics.maxDelta.toFixed(2)}</strong>
          </span>
          <span className="text-slate-600">|</span>
          <span>
            <strong className="text-emerald-400">{metrics.computeTimeMs.toFixed(2)}ms</strong>
          </span>
          <span className="text-slate-600">|</span>
          <span className="text-slate-400">{metrics.displacedPixelCount}px</span>
        </div>

        {/* Interactive Split Slider + Turbo Heatmap Toggle */}
        <div className="bg-[#12141a]/95 border border-[#232733] px-2.5 py-1 rounded text-[11px] font-mono flex items-center space-x-2.5 text-slate-300 shadow-lg">
          <label className="flex items-center space-x-1.5">
            <span className="text-slate-400">Split</span>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPercent}
              data-testid="split-diff-slider"
              onChange={(e) => setSplitPercent(Number(e.target.value))}
              className="w-24 accent-sky-400 cursor-pointer"
            />
            <span className="w-8 text-right text-sky-300">{splitPercent}%</span>
          </label>

          <button
            type="button"
            data-testid="split-diff-heatmap-toggle"
            onClick={() => setShowHeatmap((prev) => !prev)}
            className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition-colors ${
              showHeatmap
                ? 'bg-rose-950/80 border-rose-500/70 text-rose-200'
                : 'bg-[#181b23] border-[#2d3344] text-slate-400 hover:text-white'
            }`}
          >
            Turbo Heatmap: {showHeatmap ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            data-testid="split-diff-refresh"
            onClick={recomputeDiff}
            className="px-2 py-0.5 rounded border border-[#2d3344] bg-[#181b23] text-[10px] text-slate-300 hover:text-white"
            title="Recompute Frame Diff"
          >
            Sync
          </button>

          {onClose && (
            <button
              type="button"
              data-testid="split-diff-close"
              onClick={onClose}
              className="px-1.5 py-0.5 rounded border border-[#2d3344] bg-[#181b23] text-[10px] text-slate-400 hover:text-white"
              title="Close Split Diff Overlay"
            >
              ✕
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
