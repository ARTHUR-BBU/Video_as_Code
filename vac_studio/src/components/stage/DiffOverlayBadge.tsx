import React, { useState, useCallback, useRef } from 'react';
import { computeFrameDiff } from '../../diff/diffEngine';

export interface DiffOverlayBadgeProps {
  activeEngine: string;
}

/**
 * On-demand Diff Engine Diagnostic Probe (PRD §2.4 TC-DIFF-01).
 * Runs a real displaced-block comparison (4px X-shift on a 120x68 probe buffer)
 * and renders the resulting `heatmapRgba` pixels into an inline preview canvas.
 * Never runs inside the 60fps playback rAF loop.
 */
export const DiffOverlayBadge: React.FC<DiffOverlayBadgeProps> = React.memo(({ activeEngine }) => {
  const [probeOpen, setProbeOpen] = useState(false);
  const [lastMeanDiff, setLastMeanDiff] = useState<number | null>(null);
  const [lastDisplacedPx, setLastDisplacedPx] = useState<number | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const runSpotDiffProbe = useCallback(() => {
    const next = !probeOpen;
    setProbeOpen(next);
    if (!next) return;

    const w = 120;
    const h = 68;
    const refBuf = new Uint8ClampedArray(w * h * 4);
    const codeBuf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        refBuf[o] = 16;
        refBuf[o + 1] = 18;
        refBuf[o + 2] = 24;
        refBuf[o + 3] = 255;
        codeBuf[o] = 16;
        codeBuf[o + 1] = 18;
        codeBuf[o + 2] = 24;
        codeBuf[o + 3] = 255;

        if (x >= 30 && x < 70 && y >= 18 && y < 50) {
          refBuf[o] = 230;
          refBuf[o + 1] = 236;
          refBuf[o + 2] = 244;
        }
        if (x >= 34 && x < 74 && y >= 18 && y < 50) {
          codeBuf[o] = 230;
          codeBuf[o + 1] = 236;
          codeBuf[o + 2] = 244;
        }
      }
    }

    const t0 = performance.now();
    const res = computeFrameDiff(refBuf, codeBuf, w, h);
    setLastLatencyMs(+(performance.now() - t0).toFixed(2));
    setLastMeanDiff(+res.meanDiff.toFixed(2));
    setLastDisplacedPx(res.displacedPixelCount);

    requestAnimationFrame(() => {
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, w, h);
        ctx.putImageData(new ImageData(new Uint8ClampedArray(res.heatmapRgba), w, h), 0, 0);
      }
    });
  }, [probeOpen]);

  return (
    <div className="relative flex items-center space-x-2">
      <button
        onClick={runSpotDiffProbe}
        title={`Run Diff Engine Diagnostic Probe (${activeEngine})`}
        className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
          probeOpen
            ? 'bg-rose-950/70 border-rose-500/60 text-rose-200'
            : 'bg-[#181b23] border-[#232733] text-slate-400 hover:text-white'
        }`}
      >
        {probeOpen
          ? `Diff Probe (D̄=${lastMeanDiff ?? 0}, ${lastDisplacedPx ?? 0}px, ${lastLatencyMs ?? 0}ms)`
          : 'Diff Probe'}
      </button>
      {probeOpen && (
        <canvas
          ref={canvasRef}
          width={120}
          height={68}
          className="h-5 w-9 rounded border border-rose-500/40 bg-black"
          title="Live Turbo Heatmap Output"
        />
      )}
    </div>
  );
});
