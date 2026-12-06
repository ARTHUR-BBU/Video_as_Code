/**
 * Video-as-Code Studio - M1.3 Scrub & Diff Zero-Error Frame Lock Controller
 * PRD v2.1.2 §8.2 Use Case 4 (TC-SYNC-02)
 *
 * Renders deterministic reference frames onto #vac-ref-diff-canvas with:
 * - Zero stale/residual pixel retention (full clear before draw)
 * - Deterministic per-(assetId, frame) visual bars so pixel SHA-256 uniquely identifies (assetId, frame)
 * - 16-bit optical binary barcode in the top-right strip (16 x 8x8px blocks, MSB-first)
 * - Authoritative PTS dataset attribute (dataset.ptsMs) and SMPTE timecode burn-in
 */

export interface ScrubDiffControllerOptions {
  fps?: number;
  totalFrames?: number;
  getCanvas: () => HTMLCanvasElement | null;
  seekClock: (frame: number) => void;
  seekRemotion: (frame: number) => void;
  setClockTotalFrames?: (totalFrames: number) => void;
}

export interface ScrubDiffController {
  selectAsset: (assetId: string, totalFrames: number, fps?: number) => void;
  scrubTo: (frame: number) => void;
  getActiveAsset: () => { assetId: string; totalFrames: number; fps: number };
}

function hashAssetId(assetId: string): number {
  let h = 2166136261;
  for (let i = 0; i < assetId.length; i++) {
    h ^= assetId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function formatSmpteTimecode(frame: number, fps: number): string {
  const ff = frame % fps;
  const totalSec = Math.floor(frame / fps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

export function createScrubDiffController(options: ScrubDiffControllerOptions): ScrubDiffController {
  let activeAssetId = 'asset_a_900f';
  let activeTotalFrames = options.totalFrames ?? 900;
  let activeFps = options.fps ?? 60;

  const renderReferenceFrame = (frame: number): void => {
    const canvas = options.getCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const seed = hashAssetId(activeAssetId);

    // 1. Full clear to guarantee zero residual pixels from previous frames
    ctx.clearRect(0, 0, w, h);

    // 2. Deterministic per-(assetId, frame) background & geometric pattern
    const bgR = 12 + ((seed + frame * 7) % 40);
    const bgG = 14 + (((seed >>> 5) + frame * 11) % 45);
    const bgB = 20 + (((seed >>> 11) + frame * 13) % 50);
    ctx.fillStyle = `rgb(${bgR}, ${bgG}, ${bgB})`;
    ctx.fillRect(0, 0, w, h);

    // Deterministic moving bars keyed to both asset seed and discrete frame
    for (let i = 0; i < 6; i++) {
      const barX = ((frame * (i + 3) * 11 + (seed % 97) * (i + 1)) % (w - 32));
      const barY = 24 + i * 24;
      const barW = 20 + ((frame + i * 19 + seed) % 60);
      const r = (50 + i * 35 + frame * 5 + (seed & 0xff)) % 256;
      const g = (80 + i * 29 + frame * 9 + ((seed >>> 8) & 0xff)) % 256;
      const b = (110 + i * 23 + frame * 13 + ((seed >>> 16) & 0xff)) % 256;
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(barX, barY, barW, 14);
    }

    // 3. Burned human-readable SMPTE timecode & asset label
    const tc = formatSmpteTimecode(frame, activeFps);
    ctx.fillStyle = '#09090b';
    ctx.fillRect(8, 8, 176, 28);
    ctx.fillStyle = '#e4e4e7';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`${tc} #${frame}`, 14, 27);

    // 4. Burn 16-bit optical binary barcode in top-right strip (16 blocks of 8x8px, MSB-first)
    const blockSize = 8;
    const startX = w - 16 * blockSize;
    for (let bit = 0; bit < 16; bit++) {
      const shift = 15 - bit;
      const isOne = ((frame >> shift) & 1) === 1;
      ctx.fillStyle = isOne ? '#ffffff' : '#000000';
      ctx.fillRect(startX + bit * blockSize, 0, blockSize, blockSize);
    }

    // 5. Record authoritative PTS timestamp on canvas element
    const ptsMs = (frame / activeFps) * 1000;
    canvas.dataset.ptsMs = ptsMs.toFixed(4);
    canvas.dataset.assetId = activeAssetId;
    canvas.dataset.frame = String(frame);
  };

  return {
    selectAsset(assetId: string, totalFrames: number, fps = 60): void {
      activeAssetId = assetId;
      activeTotalFrames = Math.max(1, Math.floor(totalFrames));
      activeFps = Math.max(1, Math.floor(fps));
      options.setClockTotalFrames?.(activeTotalFrames);
    },

    scrubTo(frame: number): void {
      const bounded = Math.max(0, Math.min(activeTotalFrames - 1, Math.round(frame)));
      options.seekClock(bounded);
      options.seekRemotion(bounded);
      renderReferenceFrame(bounded);
    },

    getActiveAsset() {
      return {
        assetId: activeAssetId,
        totalFrames: activeTotalFrames,
        fps: activeFps
      };
    }
  };
}
