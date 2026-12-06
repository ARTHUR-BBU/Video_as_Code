/**
 * Video-as-Code Studio - M1.3 Scrub & Diff Real MP4 Decode Controller
 * PRD v2.1.2 §8.2 Use Case 4 (TC-SYNC-02)
 *
 * Drives a real HTMLVideoElement (<video id="vac-ref-video">) backed by canonical MP4 assets
 * served over HTTP Range requests and draws actual decoded video frames onto #vac-ref-diff-canvas.
 * Zero synthetic bars or simulated pixel generation.
 */

export interface ScrubDiffControllerOptions {
  fps?: number;
  totalFrames?: number;
  getVideo: () => HTMLVideoElement | null;
  getCanvas: () => HTMLCanvasElement | null;
  seekClock: (frame: number) => void;
  seekRemotion: (frame: number) => void;
  setClockTotalFrames?: (totalFrames: number) => void;
  setClockFps?: (fps: number) => void;
}

export interface ScrubDiffController {
  selectAsset: (assetId: string, totalFrames: number, fps: number, mediaUrl: string) => Promise<void>;
  scrubTo: (frame: number) => Promise<void>;
  getActiveAsset: () => { assetId: string; totalFrames: number; fps: number; mediaUrl: string };
  dispose: () => void;
}

export function createScrubDiffController(options: ScrubDiffControllerOptions): ScrubDiffController {
  let activeAssetId = 'asset_a_900f';
  let activeTotalFrames = options.totalFrames ?? 900;
  let activeFps = options.fps ?? 60;
  let activeMediaUrl = '';
  let seekSeq = 0;
  let disposed = false;

  const drawVideoToCanvas = (video: HTMLVideoElement, frame: number, seq: number): void => {
    const canvas = options.getCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    canvas.dataset.ptsMs = (video.currentTime * 1000).toFixed(4);
    canvas.dataset.assetId = activeAssetId;
    canvas.dataset.frame = String(frame);
    canvas.dataset.decodedReady = String(seq);
  };

  return {
    async selectAsset(assetId: string, totalFrames: number, fps: number, mediaUrl: string): Promise<void> {
      activeAssetId = assetId;
      activeTotalFrames = Math.max(1, Math.floor(totalFrames));
      activeFps = Math.max(1, fps);
      activeMediaUrl = mediaUrl;
      options.setClockTotalFrames?.(activeTotalFrames);
      options.setClockFps?.(activeFps);

      const video = options.getVideo();
      if (!video || !mediaUrl) return;

      if (video.src !== mediaUrl) {
        await new Promise<void>((resolve, reject) => {
          const onReady = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error(`Failed to load MP4 asset: ${mediaUrl}`));
          };
          const cleanup = () => {
            video.removeEventListener('loadeddata', onReady);
            video.removeEventListener('canplay', onReady);
            video.removeEventListener('error', onErr);
          };
          video.addEventListener('loadeddata', onReady, { once: true });
          video.addEventListener('canplay', onReady, { once: true });
          video.addEventListener('error', onErr, { once: true });
          video.crossOrigin = 'anonymous';
          video.src = mediaUrl;
          video.load();
        });
      }
    },

    async scrubTo(frame: number): Promise<void> {
      if (disposed) return;
      const bounded = Math.max(0, Math.min(activeTotalFrames - 1, Math.round(frame)));
      const seq = ++seekSeq;

      // 1. Synchronously lock Master Clock and Remotion Player
      options.seekClock(bounded);
      options.seekRemotion(bounded);

      const video = options.getVideo();
      if (!video || !video.src) return;

      if (!video.paused) {
        video.pause();
      }

      const isExactMs = (bounded * 1000) % activeFps === 0;
      const targetTimeS =
        bounded > 0 && !isExactMs ? bounded / activeFps + 0.0002 : bounded / activeFps;

      // Wait for metadata if video is still loading
      if (video.readyState < 1) {
        await new Promise<void>((resolve) => {
          const onMeta = () => resolve();
          video.addEventListener('loadeddata', onMeta, { once: true });
          setTimeout(resolve, 2000);
        });
      }
      if (disposed || seq !== seekSeq) return;

      const deltaS = Math.abs(video.currentTime - targetTimeS);
      if (deltaS < 1e-6 && video.readyState >= 2) {
        drawVideoToCanvas(video, bounded, seq);
        return;
      }

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('seeked', onSeeked);
          clearTimeout(timer);
          requestAnimationFrame(() => {
            if (!disposed && seq === seekSeq) {
              drawVideoToCanvas(video, bounded, seq);
            }
            resolve();
          });
        };
        const onSeeked = () => finish();
        const timer = setTimeout(finish, 1500);
        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = targetTimeS;
      });
    },

    getActiveAsset() {
      return {
        assetId: activeAssetId,
        totalFrames: activeTotalFrames,
        fps: activeFps,
        mediaUrl: activeMediaUrl
      };
    },

    dispose(): void {
      disposed = true;
    }
  };
}
