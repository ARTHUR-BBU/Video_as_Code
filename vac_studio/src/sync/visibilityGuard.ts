/**
 * Video-as-Code Studio - M1.3 Background Tab Throttling & Visibility Recovery Guard
 * PRD v2.1.2 §8.2 Use Case 5 (TC-SYNC-03)
 *
 * - Freezes WebAudioMasterClock and Remotion viewport immediately on document.hidden === true
 * - Suspends telemetry sampling pipeline while tab is hidden (zero bogus throttled samples)
 * - Re-calibrates clock baseline on return to visible and resumes cleanly within <= 2 frames
 */

import { WebAudioMasterClock } from '../audio/WebAudioMasterClock';

export interface TelemetrySampleRecord {
  frame: number;
  timeS: number;
  tsMs: number;
}

export interface VisibilityGuardOptions {
  clock: WebAudioMasterClock;
  seekRemotion: (frame: number) => void;
  onPauseUi?: () => void;
  onResumeUi?: () => void;
}

export interface VisibilityGuard {
  samples: TelemetrySampleRecord[];
  startPlaybackAtFrame: (frame: number) => Promise<void>;
  resumePlayback: () => Promise<void>;
  isSuspended: () => boolean;
  dispose: () => void;
}

export function createVisibilityGuard(options: VisibilityGuardOptions): VisibilityGuard {
  const { clock, seekRemotion, onPauseUi } = options;
  const samples: TelemetrySampleRecord[] = [];
  let samplingSuspended = false;
  let frozenFrame = 0;

  if (typeof window !== 'undefined') {
    (window as any).__VAC_TELEMETRY_SAMPLES__ = samples;
  }

  const unsubClock = clock.subscribe((frame, timeS) => {
    if (samplingSuspended || (typeof document !== 'undefined' && document.hidden)) {
      return;
    }
    samples.push({
      frame,
      timeS,
      tsMs: performance.now()
    });
  });

  const handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      samplingSuspended = true;
      frozenFrame = clock.getCurrentFrame();
      clock.pause();
      clock.seek(frozenFrame);
      seekRemotion(frozenFrame);
      onPauseUi?.();
    } else {
      // Re-calibrate clock baseline at frozenFrame upon returning to foreground
      clock.seek(frozenFrame);
      seekRemotion(frozenFrame);
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    samples,

    async startPlaybackAtFrame(frame: number): Promise<void> {
      samplingSuspended = false;
      frozenFrame = frame;
      onPauseUi?.();
      clock.seek(frame);
      seekRemotion(frame);
      await clock.play();
    },

    async resumePlayback(): Promise<void> {
      if (typeof document !== 'undefined' && document.hidden) return;
      onPauseUi?.();
      clock.seek(frozenFrame);
      seekRemotion(frozenFrame);
      samplingSuspended = false;
      await clock.play();
    },

    isSuspended(): boolean {
      return samplingSuspended;
    },

    dispose(): void {
      unsubClock();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    }
  };
}
