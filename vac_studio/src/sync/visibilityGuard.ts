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
  getRoiCanvas?: () => HTMLCanvasElement | null;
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
  const { clock, getVideo, getCanvas, getRoiCanvas, seekRemotion, onPauseUi, onResumeUi } = options;
  const samples: TelemetrySampleRecord[] = [];
  let samplingSuspended = false;
  let frozenFrame = 0;
  let rvfcId: number | null = null;
  let integralErrorS = 0;
  let lastVideoMediaTime = -1;
  let firstResumeRvfcId: number | null = null;
  let pendingResumeStart = false;
  let isStarting = false;
  let disposed = false;

  const cancelFirstResumeFrame = () => {
    const video = getVideo();
    if (firstResumeRvfcId !== null && video && typeof (video as any).cancelVideoFrameCallback === 'function') {
      try {
        (video as any).cancelVideoFrameCallback(firstResumeRvfcId);
      } catch {}
    }
    firstResumeRvfcId = null;
  };

  const armFirstResumeFrame = (video: HTMLVideoElement) => {
    cancelFirstResumeFrame();
    if (typeof (video as any).requestVideoFrameCallback !== 'function') return;
    firstResumeRvfcId = (video as any).requestVideoFrameCallback(
      (_now: number, meta: { mediaTime: number; expectedDisplayTime: number }) => {
        firstResumeRvfcId = null;
        if (disposed || !pendingResumeStart || (typeof document !== 'undefined' && document.hidden)) {
          if (!disposed && !(typeof document !== 'undefined' && document.hidden)) {
            armFirstResumeFrame(video);
          }
          return;
        }
        pendingResumeStart = false;
        isStarting = false;
        lastVideoMediaTime = meta.mediaTime;
        // One-time initial resume anchor: align the Master Clock once to the first decoded
        // video presentation time (mediaTime) before steady-state playback begins. Once
        // steady-state playback is running (startRvfc), the Master Clock is never rewritten.
        clock.seekTimeS(meta.mediaTime);
        clock.playSync(false, meta.expectedDisplayTime);
        startRvfc();
      }
    );
  };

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
    const ptsMsStr = (mediaTimeS * 1000).toFixed(4);
    const frameStr = String(frame);
    const canvas = getCanvas();
    if (canvas) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx && video.readyState >= 2) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      canvas.dataset.ptsMs = ptsMsStr;
      canvas.dataset.frame = frameStr;
    }
    const roiCanvas = getRoiCanvas?.();
    if (roiCanvas) {
      const rCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
      if (rCtx && video.readyState >= 2) {
        rCtx.clearRect(0, 0, roiCanvas.width, roiCanvas.height);
        rCtx.drawImage(video, 1360, 30, 520, 140, 0, 0, 520, 140);
      }
      roiCanvas.dataset.ptsMs = ptsMsStr;
      roiCanvas.dataset.frame = frameStr;
    }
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

    const onVideoFrame = (_now: number, metadata: { mediaTime: number; presentationTime: number; expectedDisplayTime: number }) => {
      if (disposed || samplingSuspended || clock.getState() !== 'PLAYING' || (typeof document !== 'undefined' && document.hidden)) {
        rvfcId = null;
        return;
      }

      if (metadata.mediaTime === lastVideoMediaTime && lastVideoMediaTime >= 0) {
        rvfcId = (video as any).requestVideoFrameCallback(onVideoFrame);
        return;
      }
      lastVideoMediaTime = metadata.mediaTime;

      const fps = clock.getFps();
      // Steady-state playback: independent audio hardware output timestamp extrapolated to expectedDisplayTime (Master Clock is never rewritten during steady-state playback)
      const audioSample = clock.getAudioTimeAtDisplayMs(metadata.expectedDisplayTime);
      const tAudioS = audioSample.timeS;
      const tVideoS = metadata.mediaTime;
      const errorS = tVideoS - tAudioS;

      // Canonical TC-SYNC-01 PI-servo tracks independent AudioContext Master Clock
      // Hysteresis: engage above 5ms, hold gentle rate until within 2ms to avoid VSync knife-edge flips
      if (Math.abs(errorS) > 0.005) {
        integralErrorS = Math.max(-0.02, Math.min(0.02, integralErrorS + errorS * (1 / fps)));
        const targetRate = Math.max(0.97, Math.min(1.03, 1.0 - 3.5 * errorS - 0.5 * integralErrorS));
        if (Math.abs(targetRate - video.playbackRate) > 0.005) {
          video.playbackRate = targetRate;
        }
      } else if (Math.abs(errorS) < 0.002 && video.playbackRate !== 1.0) {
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
    const exactSeekTimeS = (targetFrame + 0.05) / fps;
    samplingSuspended = false;
    isStarting = true;
    frozenFrame = targetFrame;
    integralErrorS = 0;

    await clock.init();
    if (disposed || !isStarting) return;
    clock.seek(targetFrame);
    seekRemotion(targetFrame);

    const video = getVideo();
    if (video && video.src) {
      (video as any).preservesPitch = false;
      video.playbackRate = 1.0;
      if (Math.abs(video.currentTime - exactSeekTimeS) > 0.001) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(done, 1000);
          video.addEventListener('seeked', done, { once: true });
          video.currentTime = exactSeekTimeS;
        });
      }
      if (disposed || !isStarting) return;
      drawVideoFrameToCanvas(video, targetFrame, video.currentTime);
      // Commit React UI state (setIsPlaying(true)) and yield 2 rAFs BEFORE starting video playback
      // so React reconciliation/paint never stalls frames 1-6 and VSync phase settles cleanly.
      onResumeUi?.();
      for (let i = 0; i < 2; i++) {
        await Promise.race([
          new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
          new Promise<void>((resolve) => setTimeout(resolve, 50))
        ]);
      }
      if (disposed || !isStarting) return;
      await new Promise<void>((resolve) => {
        requestAnimationFrame((rafTs) => {
          const targetMs = Math.max(rafTs, performance.now()) + 8.0;
          const ch = new MessageChannel();
          ch.port1.onmessage = () => {
            if (performance.now() >= targetMs) {
              ch.port1.close();
              ch.port2.close();
              resolve();
            } else {
              ch.port2.postMessage(null);
            }
          };
          ch.port2.postMessage(null);
        });
      });
      if (disposed || !isStarting || (typeof document !== 'undefined' && document.hidden)) return;
      lastVideoMediaTime = -1;
      pendingResumeStart = true;
      if (firstResumeRvfcId === null) {
        armFirstResumeFrame(video);
      }
      const fallbackTimer = setTimeout(() => {
        if (!disposed && pendingResumeStart) {
          pendingResumeStart = false;
          isStarting = false;
          clock.seek(targetFrame);
          clock.playSync(false);
          startRvfc();
        }
      }, 150);
      try {
        await video.play();
      } catch {
        clearTimeout(fallbackTimer);
        if (!disposed && pendingResumeStart) {
          pendingResumeStart = false;
          isStarting = false;
          clock.seek(targetFrame);
          clock.playSync(false);
          startRvfc();
        }
      }
      return;
    }

    isStarting = false;
    onResumeUi?.();
    clock.playSync();
  };

  const pauseBothStreamsAt = (targetFrame: number) => {
    const fps = clock.getFps();
    const targetTimeS = targetFrame / fps;
    isStarting = false;
    frozenFrame = targetFrame;
    clock.pause();
    clock.seek(targetFrame);
    seekRemotion(targetFrame);

    const video = getVideo();
    if (video) {
      video.pause();
      if (video.src) {
        const exactSeekTimeS = (targetFrame + 0.05) / fps;
        drawVideoFrameToCanvas(video, targetFrame, targetTimeS);
        if (Math.abs(video.currentTime - exactSeekTimeS) > 0.0001) {
          video.addEventListener(
            'seeked',
            () => {
              drawVideoFrameToCanvas(video, targetFrame, targetTimeS);
            },
            { once: true }
          );
          video.currentTime = exactSeekTimeS;
        }
      }
    }
    pendingResumeStart = false;
    cancelFirstResumeFrame();
    stopRvfc();
    onPauseUi?.();
  };

  const handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      if (clock.getState() !== 'PLAYING') {
        return;
      }
      samplingSuspended = true;
      const currentFrame = clock.getCurrentFrame();
      pauseBothStreamsAt(currentFrame);
    } else if (samplingSuspended) {
      // Re-calibrate both streams to exact frozenFrame upon returning to foreground
      const fps = clock.getFps();
      clock.seek(frozenFrame);
      seekRemotion(frozenFrame);
      const video = getVideo();
      if (video && video.src) {
        video.currentTime = (frozenFrame + 0.05) / fps;
        armFirstResumeFrame(video);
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
      if (clock.getState() === 'PLAYING' || pendingResumeStart || isStarting) {
        pauseBothStreamsAt(clock.getCurrentFrame());
      } else {
        await alignAndStartBothStreams(clock.getCurrentFrame());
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
      pendingResumeStart = false;
      cancelFirstResumeFrame();
      stopRvfc();
      unsubClock();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    }
  };
}
