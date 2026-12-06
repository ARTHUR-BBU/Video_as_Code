/**
 * Video-as-Code Studio - M1.3 Background Tab Throttling & Visibility Recovery Guard
 * PRD v2.1.2 §8.2 Use Case 5 (TC-SYNC-03)
 *
 * - Controls BOTH WebAudioMasterClock and HTMLVideoElement (<video id="vac-ref-video">)
 * - Freezes both streams strictly at the active discrete frame on document.hidden === true
 * - Suspends telemetry sampling pipeline while tab is hidden (zero bogus throttled samples)
 * - Caps telemetry ring buffer at MAX_TELEMETRY_SAMPLES = 10000
 * - Re-calibrates both streams on return to visible and resumes cleanly via normal Play/Pause
 */

import { WebAudioMasterClock } from '../audio/WebAudioMasterClock';

export const MAX_TELEMETRY_SAMPLES = 10000;

export interface TelemetrySampleRecord {
  frame: number;
  timeS: number;
  videoMediaTimeS: number;
  tsMs: number;
}

export interface VisibilityGuardOptions {
  clock: WebAudioMasterClock;
  getVideo: () => HTMLVideoElement | null;
  getCanvas: () => HTMLCanvasElement | null;
  seekRemotion: (frame: number) => void;
  onPauseUi?: () => void;
  onResumeUi?: () => void;
}

export interface VisibilityGuard {
  samples: TelemetrySampleRecord[];
  playFrom: (frame?: number) => Promise<void>;
  pause: () => void;
  togglePlayback: () => Promise<void>;
  resumePlayback: () => Promise<void>;
  isSuspended: () => boolean;
  getFrozenFrame: () => number;
  dispose: () => void;
}

export function createVisibilityGuard(options: VisibilityGuardOptions): VisibilityGuard {
  const { clock, getVideo, getCanvas, seekRemotion, onPauseUi, onResumeUi } = options;
  const samples: TelemetrySampleRecord[] = [];
  let samplingSuspended = false;
  let frozenFrame = 0;
  let rvfcId: number | null = null;
  let integralErrorS = 0;
  let rvfcCountAfterResume = 0;
  let lastVideoMediaTime = -1;
  let disposed = false;

  if (typeof window !== 'undefined') {
    (window as any).__VAC_TELEMETRY_SAMPLES__ = samples;
  }

  const pushSample = (record: TelemetrySampleRecord) => {
    if (samples.length >= MAX_TELEMETRY_SAMPLES) {
      samples.shift();
    }
    samples.push(record);
  };

  const drawVideoFrameToCanvas = (video: HTMLVideoElement, frame: number, mediaTimeS: number) => {
    const canvas = getCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    if (video.readyState >= 2) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    canvas.dataset.ptsMs = (mediaTimeS * 1000).toFixed(4);
    canvas.dataset.frame = String(frame);
  };

  const stopRvfc = () => {
    const video = getVideo();
    if (rvfcId !== null && video && typeof (video as any).cancelVideoFrameCallback === 'function') {
      try {
        (video as any).cancelVideoFrameCallback(rvfcId);
      } catch {}
    }
    rvfcId = null;
  };

  const startRvfc = () => {
    stopRvfc();
    const video = getVideo();
    if (!video || typeof (video as any).requestVideoFrameCallback !== 'function') return;

    const onVideoFrame = (_now: number, metadata: { mediaTime: number; presentationTime: number }) => {
      if (disposed || samplingSuspended || clock.getState() !== 'PLAYING' || (typeof document !== 'undefined' && document.hidden)) {
        rvfcId = null;
        return;
      }

      if (metadata.mediaTime === lastVideoMediaTime && lastVideoMediaTime >= 0) {
        rvfcId = (video as any).requestVideoFrameCallback(onVideoFrame);
        return;
      }
      lastVideoMediaTime = metadata.mediaTime;

      rvfcCountAfterResume++;
      const tVideoS = video.currentTime;
      if (rvfcCountAfterResume <= 2) {
        clock.seekTimeS(tVideoS);
      }

      const fps = clock.getFps();
      const tAudioS = clock.getCurrentTime();
      const errorS = tVideoS - tAudioS;

      // Canonical TC-SYNC-01 PI-servo (Kp=6.0, Ki=0.8, rate=[0.95, 1.05], antiWindup=[-0.02, 0.02])
      if (Math.abs(errorS) > 0.0025) {
        integralErrorS = Math.max(-0.02, Math.min(0.02, integralErrorS + errorS * (1 / fps)));
        const targetRate = Math.max(0.95, Math.min(1.05, 1.0 - 6.0 * errorS - 0.8 * integralErrorS));
        if (Math.abs(targetRate - video.playbackRate) > 0.002) {
          video.playbackRate = targetRate;
        }
      } else if (video.playbackRate !== 1.0) {
        video.playbackRate = 1.0;
      }

      const vFrame = Math.round(tVideoS * fps);
      const canvas = getCanvas();
      if (canvas) {
        canvas.dataset.ptsMs = (tVideoS * 1000).toFixed(4);
        canvas.dataset.frame = String(vFrame);
      }
      pushSample({
        frame: vFrame,
        timeS: tAudioS,
        videoMediaTimeS: tVideoS,
        tsMs: performance.now()
      });

      rvfcId = (video as any).requestVideoFrameCallback(onVideoFrame);
    };

    rvfcId = (video as any).requestVideoFrameCallback(onVideoFrame);
  };

  const unsubClock = clock.subscribe((frame, timeS) => {
    if (samplingSuspended || (typeof document !== 'undefined' && document.hidden)) {
      return;
    }
    const video = getVideo();
    // If video rVFC isn't active (e.g., no video loaded), still record clock-only sample
    if (!video || !video.src) {
      pushSample({
        frame,
        timeS,
        videoMediaTimeS: timeS,
        tsMs: performance.now()
      });
    }
  });

  const alignAndStartBothStreams = async (targetFrame: number): Promise<void> => {
    const fps = clock.getFps();
    const targetTimeS = targetFrame / fps;
    samplingSuspended = false;
    frozenFrame = targetFrame;
    integralErrorS = 0;

    await clock.init();
    clock.seek(targetFrame);
    seekRemotion(targetFrame);

    const video = getVideo();
    if (video && video.src) {
      (video as any).preservesPitch = false;
      video.playbackRate = 1.0;
      if (Math.abs(video.currentTime - targetTimeS) > 0.001) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(done, 1000);
          video.addEventListener('seeked', done, { once: true });
          video.currentTime = targetTimeS;
        });
      }
      drawVideoFrameToCanvas(video, targetFrame, video.currentTime);
      rvfcCountAfterResume = 0;
      lastVideoMediaTime = -1;
      clock.seekTimeS(video.currentTime);
      clock.playSync(false);
      onResumeUi?.();
      startRvfc();
      try {
        await video.play();
      } catch {}
      return;
    }

    onResumeUi?.();
    clock.playSync();
  };

  const pauseBothStreamsAt = (targetFrame: number) => {
    const fps = clock.getFps();
    const targetTimeS = targetFrame / fps;
    frozenFrame = targetFrame;
    clock.pause();
    clock.seek(targetFrame);
    seekRemotion(targetFrame);

    const video = getVideo();
    if (video) {
      video.pause();
      if (video.src && Math.abs(video.currentTime - targetTimeS) > 0.0005) {
        video.addEventListener(
          'seeked',
          () => {
            drawVideoFrameToCanvas(video, targetFrame, video.currentTime);
          },
          { once: true }
        );
        video.currentTime = targetTimeS;
      } else if (video.src) {
        drawVideoFrameToCanvas(video, targetFrame, video.currentTime);
      }
    }
    stopRvfc();
    onPauseUi?.();
  };

  const handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      samplingSuspended = true;
      const currentFrame = clock.getCurrentFrame();
      pauseBothStreamsAt(currentFrame);
    } else {
      // Re-calibrate both streams to exact frozenFrame upon returning to foreground
      const fps = clock.getFps();
      clock.seek(frozenFrame);
      seekRemotion(frozenFrame);
      const video = getVideo();
      if (video && video.src) {
        video.currentTime = frozenFrame / fps;
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    samples,

    async playFrom(frame?: number): Promise<void> {
      const startFrame = typeof frame === 'number' ? frame : clock.getCurrentFrame();
      await alignAndStartBothStreams(startFrame);
    },

    pause(): void {
      pauseBothStreamsAt(clock.getCurrentFrame());
    },

    async togglePlayback(): Promise<void> {
      if (clock.getState() === 'PLAYING') {
        pauseBothStreamsAt(clock.getCurrentFrame());
      } else {
        const resumeFrame = samplingSuspended ? frozenFrame : clock.getCurrentFrame();
        await alignAndStartBothStreams(resumeFrame);
      }
    },

    async resumePlayback(): Promise<void> {
      if (typeof document !== 'undefined' && document.hidden) return;
      await alignAndStartBothStreams(frozenFrame);
    },

    isSuspended(): boolean {
      return samplingSuspended;
    },

    getFrozenFrame(): number {
      return frozenFrame;
    },

    dispose(): void {
      disposed = true;
      stopRvfc();
      unsubClock();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    }
  };
}
