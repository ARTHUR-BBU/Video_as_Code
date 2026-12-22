/**
 * Video-as-Code Studio - M1.3 Scrub & Diff Real WebCodecs VideoDecoder Controller
 * PRD v2.1.2 §2.3 & §8.2 Use Case 4 (TC-SYNC-02)
 *
 * Uses browser-native WebCodecs VideoDecoder + EncodedVideoChunk + VideoFrame
 * backed by the daemon's MP4 GOP index (/api/media/webcodecs-index/:filename).
 * Draws exact decoded VideoFrame pixels onto:
 * - #vac-ref-diff-canvas (320x180 overview diff canvas)
 * - #vac-ref-roi-canvas  (520x140 1:1 native burned-timecode ROI at x=1360, y=30)
 */

export interface Mp4SampleEntry {
  decodeIndex: number;
  presentationIndex: number;
  ptsUs: number;
  durationUs: number;
  isKey: boolean;
  offset: number;
  size: number;
}

export interface Mp4VideoIndex {
  codec: string;
  descriptionBase64: string;
  codedWidth: number;
  codedHeight: number;
  timescale: number;
  fps: number;
  totalFrames: number;
  samples: Mp4SampleEntry[];
  ptsOrderToDecodeIndex: number[];
}

export interface ScrubDiffControllerOptions {
  fps?: number;
  totalFrames?: number;
  getVideo: () => HTMLVideoElement | null;
  getCanvas: () => HTMLCanvasElement | null;
  getRoiCanvas?: () => HTMLCanvasElement | null;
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

interface CachedAssetData {
  index: Mp4VideoIndex;
  description: Uint8Array;
  mp4Bytes: Uint8Array;
  blobUrl: string;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function createScrubDiffController(options: ScrubDiffControllerOptions): ScrubDiffController {
  let activeAssetId = 'asset_a_900f';
  let activeTotalFrames = options.totalFrames ?? 900;
  let activeFps = options.fps ?? 60;
  let activeMediaUrl = '';
  let seekSeq = 0;
  let decodeChain: Promise<void> = Promise.resolve();
  let disposed = false;

  const assetCache = new Map<string, CachedAssetData>();

  const drawVideoFrameToCanvases = (vf: VideoFrame, frame: number, seq: number): void => {
    const canvas = options.getCanvas();
    if (canvas) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(vf, 0, 0, canvas.width, canvas.height);
      }
      canvas.dataset.ptsMs = (vf.timestamp / 1000).toFixed(4);
      canvas.dataset.decoder = 'WebCodecs';
      canvas.dataset.assetId = activeAssetId;
      canvas.dataset.frame = String(frame);
      canvas.dataset.decodedReady = String(seq);
    }

    const roiCanvas = options.getRoiCanvas?.();
    if (roiCanvas) {
      const rCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
      if (rCtx) {
        rCtx.clearRect(0, 0, roiCanvas.width, roiCanvas.height);
        // 1:1 native burned-timecode ROI (crop 520x140 at x=1360, y=30)
        rCtx.drawImage(vf, 1360, 30, 520, 140, 0, 0, 520, 140);
      }
      roiCanvas.dataset.ptsMs = (vf.timestamp / 1000).toFixed(4);
      roiCanvas.dataset.frame = String(frame);
      roiCanvas.dataset.decodedReady = String(seq);
    }
  };

  const loadWebCodecsAsset = async (mediaUrl: string): Promise<CachedAssetData> => {
    const existing = assetCache.get(mediaUrl);
    if (existing) return existing;

    const indexUrl = mediaUrl.replace('/api/media/sync-assets/', '/api/media/webcodecs-index/');
    const [idxRes, mp4Res] = await Promise.all([fetch(indexUrl), fetch(mediaUrl)]);
    if (!idxRes.ok) throw new Error(`Failed to fetch WebCodecs index: ${indexUrl} (${idxRes.status})`);
    if (!mp4Res.ok) throw new Error(`Failed to fetch MP4 bytes: ${mediaUrl} (${mp4Res.status})`);

    const index = (await idxRes.json()) as Mp4VideoIndex;
    const mp4Bytes = new Uint8Array(await mp4Res.arrayBuffer());
    const description = base64ToUint8Array(index.descriptionBase64);
    const blobUrl = URL.createObjectURL(new Blob([mp4Bytes], { type: 'video/mp4' }));
    const cached: CachedAssetData = { index, description, mp4Bytes, blobUrl };
    assetCache.set(mediaUrl, cached);
    return cached;
  };

  const decodeFrameWithWebCodecs = async (
    cached: CachedAssetData,
    targetFrame: number,
    seq: number
  ): Promise<void> => {
    if (disposed || seq !== seekSeq) return;
    const { index, description, mp4Bytes } = cached;
    const targetDecodeIdx = index.ptsOrderToDecodeIndex[targetFrame];
    if (typeof targetDecodeIdx !== 'number') {
      throw new Error(`WEBCODECS_INDEX_MISS: frame ${targetFrame} out of range`);
    }
    const targetSample = index.samples[targetDecodeIdx];

    // Walk backwards to nearest preceding IDR keyframe
    let keyDecodeIdx = targetDecodeIdx;
    while (keyDecodeIdx > 0 && !index.samples[keyDecodeIdx].isKey) {
      keyDecodeIdx--;
    }

    // Include up to 4 lookahead samples for B-frame reorder flush
    const endDecodeIdx = Math.min(index.samples.length - 1, targetDecodeIdx + 4);

    let matchedFrame: VideoFrame | null = null;
    let decoderErr: Error | null = null;

    const decoder = new VideoDecoder({
      output: (vf: VideoFrame) => {
        if (vf.timestamp === targetSample.ptsUs && !matchedFrame) {
          matchedFrame = vf;
        } else {
          vf.close();
        }
      },
      error: (err: DOMException) => {
        decoderErr = err;
      }
    });

    try {
      decoder.configure({
        codec: index.codec,
        description,
        optimizeForLatency: true
      });

      for (let i = keyDecodeIdx; i <= endDecodeIdx; i++) {
        if (disposed || seq !== seekSeq) break;
        const s = index.samples[i];
        const chunkData = mp4Bytes.subarray(s.offset, s.offset + s.size);
        decoder.decode(
          new EncodedVideoChunk({
            type: s.isKey ? 'key' : 'delta',
            timestamp: s.ptsUs,
            duration: s.durationUs,
            data: chunkData
          })
        );
      }

      await decoder.flush();
      if (decoderErr) throw decoderErr;

      if (!disposed && seq === seekSeq && matchedFrame) {
        drawVideoFrameToCanvases(matchedFrame, targetFrame, seq);
      }
    } finally {
      if (matchedFrame) {
        (matchedFrame as VideoFrame).close();
      }
      if (decoder.state !== 'closed') {
        decoder.close();
      }
    }
  };

  return {
    async selectAsset(assetId: string, totalFrames: number, fps: number, mediaUrl: string): Promise<void> {
      activeAssetId = assetId;
      activeTotalFrames = Math.max(1, Math.floor(totalFrames));
      activeFps = Math.max(1, fps);
      activeMediaUrl = mediaUrl;
      options.setClockTotalFrames?.(activeTotalFrames);
      options.setClockFps?.(activeFps);

      if (!mediaUrl) return;

      // Load WebCodecs GOP index & bytes + feed <video> from in-memory Blob URL for stall-free TC-SYNC-03 playback
      const cached = await loadWebCodecsAsset(mediaUrl);
      const video = options.getVideo();
      if (video && video.src !== cached.blobUrl) {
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
            video.removeEventListener('canplaythrough', onReady);
            video.removeEventListener('error', onErr);
          };
          video.addEventListener('canplaythrough', onReady, { once: true });
          video.addEventListener('error', onErr, { once: true });
          video.crossOrigin = 'anonymous';
          video.src = cached.blobUrl;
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

      if (!activeMediaUrl) return;
      const cached = await loadWebCodecsAsset(activeMediaUrl);
      if (disposed || seq !== seekSeq) return;

      // Serialize WebCodecs decode calls so rapid mouse drags cleanly drop stale intermediate frames
      decodeChain = decodeChain
        .catch(() => {})
        .then(() => decodeFrameWithWebCodecs(cached, bounded, seq));
      await decodeChain;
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
      for (const entry of assetCache.values()) {
        URL.revokeObjectURL(entry.blobUrl);
      }
      assetCache.clear();
    }
  };
}
