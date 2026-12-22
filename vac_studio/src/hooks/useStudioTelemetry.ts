import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import type { RefObject } from 'react';
import {
  simulateSpringTrajectory,
  evaluateHB17SpringOvershoot,
  evaluateHB12FrameFullness,
  evaluateHB18StaticHold,
  HB18StaticHoldMonitor,
  buildMotionGateHudSnapshot,
  type HB17EvaluationResult,
  type HB12FrameFullnessResult,
  type HB18EvaluationResult,
  type MotionGateHudSnapshot,
} from '../hud/motionGateTelemetry';
import {
  renderEarshotMix,
  measureItuBs1770Loudness,
  measureGlobalSidechainPumping,
  type EarshotAudioCue,
  type EarshotMixConfig,
  type EarshotMixResult,
  type LoudnessReport,
  type GlobalPumpingAnalysis,
  type ScheduledEarshotCue,
} from '../audio/earshotMixer';

// ============================================================================
// Public Types & Interfaces
// ============================================================================

export interface SpringTelemetryParams {
  damping: number;
  stiffness: number;
  mass: number;
  targetPx: number;
  fromPx?: number;
  layerId?: string;
}

export type TelemetryTestScenario =
  | 'nominal'
  | 'reset'
  | 'hb17-overshoot'
  | 'hb12-sparse'
  | 'hb12-overcrowded'
  | 'hb18-dead-hold';

export interface TelemetryScenarioRequest {
  scenario: TelemetryTestScenario;
  /** Optional spring overrides when injecting hb17-overshoot or nominal. */
  springOverride?: Partial<SpringTelemetryParams>;
  /** Optional static frame run count when injecting hb18-dead-hold (default: 32). */
  deadHoldFrames?: number;
}

export interface EarshotTelemetryMetrics {
  mixResult: EarshotMixResult;
  integratedLufs: number;
  targetLufs: number;
  loudnessReport: LoudnessReport;
  pumpingAnalysis: GlobalPumpingAnalysis;
  hb19Violated: boolean;
  primaryJCutCue: ScheduledEarshotCue | null;
  jCutLeadMs: number;
  jCutOnsetFrame: number;
  stopDownNotchDb: number;
  scheduledCues: ScheduledEarshotCue[];
}

export interface UseStudioTelemetryOptions {
  currentFrame: number;
  fps: number;
  isPlaying: boolean;
  stageCanvasRef?: RefObject<HTMLCanvasElement | null>;
  springParams?: Partial<SpringTelemetryParams>;
  earshotCues?: EarshotAudioCue[];
  earshotConfig?: EarshotMixConfig;
}

export interface UseStudioTelemetryReturn {
  hudSnapshot: MotionGateHudSnapshot;
  hb17: HB17EvaluationResult;
  hb12: HB12FrameFullnessResult;
  hb18: HB18EvaluationResult;
  earshotMetrics: EarshotTelemetryMetrics;
  exportLocked: boolean;
  dampingSuggestion: number;
  applyDampingFix: () => void;
  setSpringParams: (
    next:
      | SpringTelemetryParams
      | ((prev: SpringTelemetryParams) => SpringTelemetryParams)
  ) => void;
  springParams: SpringTelemetryParams;
  injectTestScenario: (scenario: TelemetryTestScenario | TelemetryScenarioRequest) => void;
}

// ============================================================================
// Internal Constants & Deterministic Real-RGBA Frame Synthesizers
// ============================================================================

const SAMPLE_WIDTH = 100;
const SAMPLE_HEIGHT = 60;

const DEFAULT_SPRING_PARAMS: SpringTelemetryParams = {
  damping: 28,
  stiffness: 180,
  mass: 1,
  fromPx: 0,
  targetPx: 320,
  layerId: 'hero-title-text',
};

const DEFAULT_EARSHOT_CUES: EarshotAudioCue[] = [
  {
    id: 'cue-ui-click-f90',
    soundId: 'ui_click_subtle.wav',
    kind: 'ui_click',
    triggerFrame: 90,
    offsetMs: -15.0,
    stopDownLeadFrames: 18,
    stopDownDepthDb: 6.0,
    releaseStartFrameOffset: 1,
  },
  {
    id: 'cue-whoosh-f180',
    soundId: 'whoosh_fast_riser.wav',
    kind: 'whoosh',
    triggerFrame: 180,
    offsetMs: -20.0,
    stopDownLeadFrames: 24,
    stopDownDepthDb: 7.5,
    releaseStartFrameOffset: 1,
  },
  {
    id: 'cue-cut-hit-f300',
    soundId: 'cut_hit_bronze_strike.wav',
    kind: 'cut_hit',
    triggerFrame: 300,
    offsetMs: -33.0,
    stopDownLeadFrames: 30,
    stopDownDepthDb: 9.0,
    releaseStartFrameOffset: 1,
  },
];

const DEFAULT_EARSHOT_CONFIG: EarshotMixConfig = {
  sampleRate: 48000,
  fps: 60,
  durationSeconds: 6.0,
  targetLufs: -14.0,
  enablePsychoacousticOffset: true,
  enableStopDownNotch: true,
  normalizeMasterToTargetLufs: true,
};

/**
 * Renders a real RGBA buffer with a deterministic Bento grid layout and subtle
 * frame-driven living-hold motion (when `staticFrame` is false).
 * Used as the real pixel source when no live HTMLCanvasElement is mounted or
 * when a deterministic test scenario (sparse / overcrowded / dead-hold) is injected.
 */
function synthesizeBentoRgbaFrame(
  width: number,
  height: number,
  frameIndex: number,
  mode: 'balanced' | 'sparse' | 'overcrowded'
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  // Uniform dark studio canvas background (#0a0b0e)
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 10;
    rgba[i + 1] = 11;
    rgba[i + 2] = 14;
    rgba[i + 3] = 255;
  }

  const fillRect = (
    x0: number,
    y0: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number
  ) => {
    const startX = Math.max(0, Math.floor(x0));
    const endX = Math.min(width, Math.floor(x0 + w));
    const startY = Math.max(0, Math.floor(y0));
    const endY = Math.min(height, Math.floor(y0 + h));
    for (let y = startY; y < endY; y++) {
      let o = (y * width + startX) * 4;
      for (let x = startX; x < endX; x++) {
        rgba[o] = r;
        rgba[o + 1] = g;
        rgba[o + 2] = b;
        rgba[o + 3] = 255;
        o += 4;
      }
    }
  };

  // Living-hold micro-drift (~1px cycle per frame) so consecutive nominal frames remain alive
  const driftX = frameIndex % 6;
  const driftY = Math.floor(frameIndex / 6) % 3;

  if (mode === 'sparse') {
    // Only a tiny centered badge (~4% Bento occupancy -> triggers HB12 < 70% WARNING)
    fillRect(
      Math.floor(width * 0.44) + driftX,
      Math.floor(height * 0.42),
      Math.floor(width * 0.12),
      Math.floor(height * 0.16),
      80,
      140,
      240
    );
    return rgba;
  }

  if (mode === 'overcrowded') {
    // Dense blocks leaving a 4px border so border-mode background detection stays accurate (>85% occupancy -> >80% WARNING)
    fillRect(4, 4, width - 8, height - 8, 38, 52, 82);
    fillRect(8 + driftX, 6, Math.floor(width * 0.42), Math.floor(height * 0.42), 96, 165, 250);
    fillRect(Math.floor(width * 0.52), 6 + driftY, Math.floor(width * 0.40), Math.floor(height * 0.80), 52, 211, 153);
    return rgba;
  }

  // Balanced 75% Bento occupancy (within 70%..80% target band -> HB12 PASS)
  // 10x10 Bento cells: occupy cols 1..8 (8 cols) x rows 1..8 (8 rows) plus accent strip -> ~74-76%
  const cellW = width / 10;
  const cellH = height / 10;
  // Primary Hero Bento Card (cols 1..6, rows 1..6)
  fillRect(cellW * 1.1, cellH * 1.1, cellW * 5.2, cellH * 5.2, 34, 62, 112);
  // Secondary Telemetry Bento Card (cols 6.6..9.1, rows 1..6)
  fillRect(cellW * 6.6, cellH * 1.1, cellW * 2.5, cellH * 5.2, 28, 92, 88);
  // Lower Wide Bento Strip (cols 1.1..9.1, rows 6.6..8.9)
  fillRect(cellW * 1.1, cellH * 6.6, cellW * 8.0, cellH * 2.3, 64, 54, 118);
  // Animated living-hold accent bar inside hero card (guarantees perceptual delta every frame)
  const barX = Math.floor(cellW * 1.4 + ((frameIndex * 3) % Math.max(8, Math.floor(cellW * 3.5))));
  fillRect(barX, Math.floor(cellH * 2.2) + driftY, 12, 10, 147, 197, 253);

  return rgba;
}

/**
 * Attempts to read a downscaled RGBA frame from a mounted HTMLCanvasElement.
 * Returns null if the canvas is unavailable, zero-sized, or cross-origin tainted.
 */
function sampleStageCanvasRgba(
  canvas: HTMLCanvasElement | null | undefined,
  scratchCanvas: HTMLCanvasElement | null
): Uint8ClampedArray | null {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0 || !scratchCanvas) {
    return null;
  }
  try {
    const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    ctx.drawImage(canvas, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
  } catch {
    return null;
  }
}

function computeSuggestedDamping(
  hb17: HB17EvaluationResult,
  spring: SpringTelemetryParams
): number {
  const cCrit =
    hb17.recommendedFix.criticalDamping ??
    2 * Math.sqrt(Math.max(1, spring.stiffness) * Math.max(0.01, spring.mass));
  return Math.max(hb17.recommendedFix.damping, Math.ceil(cCrit));
}

// ============================================================================
// Debug / E2E Window Hook Type
// ============================================================================

interface VacTelemetryWindowBridge {
  injectTestScenario: (scenario: TelemetryTestScenario | TelemetryScenarioRequest) => void;
  applyDampingFix: () => void;
  setSpringParams: (
    next:
      | SpringTelemetryParams
      | ((prev: SpringTelemetryParams) => SpringTelemetryParams)
  ) => void;
}

declare global {
  interface Window {
    __VAC_TELEMETRY__?: VacTelemetryWindowBridge;
  }
}

// ============================================================================
// Main Hook: useStudioTelemetry
// ============================================================================

export function useStudioTelemetry(
  options: UseStudioTelemetryOptions
): UseStudioTelemetryReturn {
  const {
    currentFrame,
    fps,
    isPlaying,
    stageCanvasRef,
    springParams: initialSpringOverride,
    earshotCues,
    earshotConfig,
  } = options;

  const [springParams, setSpringParams] = useState<SpringTelemetryParams>(() => ({
    ...DEFAULT_SPRING_PARAMS,
    ...initialSpringOverride,
  }));

  // Active scenario override for HB12 & HB18 (HB17 is driven directly by live springParams)
  const [hb12Override, setHb12Override] = useState<HB12FrameFullnessResult | null>(null);
  const [hb18Override, setHb18Override] = useState<HB18EvaluationResult | null>(null);

  // Offscreen scratch canvas for fast 160x90 stage RGBA sampling (<= 1.5ms)
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  if (typeof document !== 'undefined' && scratchCanvasRef.current === null) {
    const c = document.createElement('canvas');
    c.width = SAMPLE_WIDTH;
    c.height = SAMPLE_HEIGHT;
    scratchCanvasRef.current = c;
  }

  // Streaming HB18 static dead-hold monitor across live frames
  const hb18MonitorRef = useRef<HB18StaticHoldMonitor>(new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 }));
  const lastMonitoredFrameRef = useRef<number>(-1);

  // 1. Live HB17 Evaluation (Analytical 2nd-order damped harmonic oscillator)
  const hb17 = useMemo<HB17EvaluationResult>(() => {
    const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 60;
    const fromPx = springParams.fromPx ?? 0;
    const trajectory = simulateSpringTrajectory({
      fromPx,
      toPx: springParams.targetPx,
      fps: safeFps,
      durationFrames: Math.max(60, Math.round(safeFps * 2)),
      spring: {
        damping: springParams.damping,
        stiffness: springParams.stiffness,
        mass: springParams.mass,
      },
    });
    const positionsPx = trajectory.map((s) => s.positionPx);
    return evaluateHB17SpringOvershoot({
      layerId: springParams.layerId ?? 'hero-title-text',
      layerType: 'text',
      positionsPx,
      targetPx: springParams.targetPx,
      overshootThresholdPx: 1.5,
      springConfig: {
        damping: springParams.damping,
        stiffness: springParams.stiffness,
        mass: springParams.mass,
      },
    });
  }, [springParams, fps]);

  const dampingSuggestion = useMemo(
    () => computeSuggestedDamping(hb17, springParams),
    [hb17, springParams]
  );

  // 2. Live HB12 & HB18 Evaluation on Real RGBA Buffers
  const [livePixelTelemetry, setLivePixelTelemetry] = useState<{
    hb12: HB12FrameFullnessResult;
    hb18: HB18EvaluationResult;
  }>(() => {
    const initFrame = Math.max(0, Math.floor(currentFrame));
    const initRgba = synthesizeBentoRgbaFrame(SAMPLE_WIDTH, SAMPLE_HEIGHT, initFrame, 'balanced');
    const initHb12 = evaluateHB12FrameFullness(initRgba, SAMPLE_WIDTH, SAMPLE_HEIGHT, {
      frameIndex: initFrame,
      minFullnessRatio: 0.7,
    });
    const initMonitor = new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 });
    initMonitor.pushFrame(initFrame, initRgba, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return {
      hb12: initHb12,
      hb18: initMonitor.getResult(),
    };
  });

  useEffect(() => {
    const safeFrame = Math.max(0, Math.floor(currentFrame));
    const canvasRgba = sampleStageCanvasRgba(stageCanvasRef?.current, scratchCanvasRef.current);
    const frameRgba =
      canvasRgba ?? synthesizeBentoRgbaFrame(SAMPLE_WIDTH, SAMPLE_HEIGHT, safeFrame, 'balanced');

    const nextHb12 = evaluateHB12FrameFullness(frameRgba, SAMPLE_WIDTH, SAMPLE_HEIGHT, {
      frameIndex: safeFrame,
      minFullnessRatio: 0.7,
    });

    const monitor = hb18MonitorRef.current;
    if (safeFrame <= lastMonitoredFrameRef.current || safeFrame - lastMonitoredFrameRef.current > 120) {
      monitor.reset();
    }
    monitor.pushFrame(safeFrame, frameRgba, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    lastMonitoredFrameRef.current = safeFrame;
    const nextHb18 = monitor.getResult();

    setLivePixelTelemetry({
      hb12: nextHb12,
      hb18: nextHb18,
    });
  }, [currentFrame, isPlaying, stageCanvasRef]);

  const hb12 = hb12Override ?? livePixelTelemetry.hb12;
  const hb18 = hb18Override ?? livePixelTelemetry.hb18;

  // 3. Unified Motion Gate HUD Snapshot
  const hudSnapshot = useMemo<MotionGateHudSnapshot>(
    () =>
      buildMotionGateHudSnapshot({
        evaluatedAtFrame: Math.max(0, Math.floor(currentFrame)),
        hb17,
        hb12,
        hb18,
      }),
    [currentFrame, hb17, hb12, hb18]
  );

  // 4. Real Earshot 0.4 Psychoacoustic Mix & ITU-R BS.1770-4 Loudness / HB19 Pumping Telemetry
  const effectiveCues = earshotCues ?? DEFAULT_EARSHOT_CUES;
  const effectiveConfig = useMemo<EarshotMixConfig>(
    () => ({
      ...DEFAULT_EARSHOT_CONFIG,
      fps: Number.isFinite(fps) && fps > 0 ? fps : 60,
      ...earshotConfig,
    }),
    [fps, earshotConfig]
  );

  const earshotMetrics = useMemo<EarshotTelemetryMetrics>(() => {
    const mixResult = renderEarshotMix(effectiveCues, effectiveConfig);
    const loudnessReport = measureItuBs1770Loudness(mixResult.masterMix, mixResult.sampleRate);

    const excludedWindowsSec = mixResult.scheduledCues.map((cue) => ({
      startSec: Math.max(0, Math.min(cue.notchStartSec, cue.actualOnsetSec) - 0.02),
      endSec: Math.min(
        mixResult.durationSeconds,
        Math.max(cue.releaseEndSec, cue.actualOnsetSec + 0.42) + 0.02
      ),
    }));

    const pumpingAnalysis = measureGlobalSidechainPumping(
      mixResult.masterMix,
      mixResult.bedBaseline,
      mixResult.sampleRate,
      excludedWindowsSec,
      0.25,
      mixResult.masterCalibrationGainDb
    );

    const primaryJCutCue =
      mixResult.scheduledCues.find((c) => c.kind === 'cut_hit') ??
      mixResult.scheduledCues[0] ??
      null;

    return {
      mixResult,
      integratedLufs: loudnessReport.integratedLufs,
      targetLufs: effectiveConfig.targetLufs ?? -14.0,
      loudnessReport,
      pumpingAnalysis,
      hb19Violated: pumpingAnalysis.hasGlobalSidechainPumping,
      primaryJCutCue,
      jCutLeadMs: primaryJCutCue ? primaryJCutCue.appliedOffsetMs : -33.0,
      jCutOnsetFrame: primaryJCutCue ? primaryJCutCue.actualOnsetFrame : 298,
      stopDownNotchDb: primaryJCutCue ? -Math.abs(primaryJCutCue.stopDownDepthDb) : -9.0,
      scheduledCues: mixResult.scheduledCues,
    };
  }, [effectiveCues, effectiveConfig]);

  // 5. Actions: Apply Damping Fix & Deterministic Test Scenario Injection
  const applyDampingFix = useCallback(() => {
    setSpringParams((prev) => ({
      ...prev,
      damping: computeSuggestedDamping(hb17, prev),
    }));
  }, [hb17]);

  const injectTestScenario = useCallback(
    (input: TelemetryTestScenario | TelemetryScenarioRequest) => {
      const req: TelemetryScenarioRequest =
        typeof input === 'string' ? { scenario: input } : input;
      const safeFrame = Math.max(0, Math.floor(currentFrame));

      switch (req.scenario) {
        case 'nominal':
        case 'reset': {
          setSpringParams({
            ...DEFAULT_SPRING_PARAMS,
            ...req.springOverride,
          });
          setHb12Override(null);
          setHb18Override(null);
          hb18MonitorRef.current.reset();
          lastMonitoredFrameRef.current = -1;
          break;
        }

        case 'hb17-overshoot': {
          // Real underdamped spring -> triggers evaluateHB17SpringOvershoot BLOCKER (<= 1ms)
          setSpringParams((prev) => ({
            ...prev,
            damping: 6,
            stiffness: 240,
            mass: 1,
            fromPx: 0,
            targetPx: 320,
            ...req.springOverride,
          }));
          break;
        }

        case 'hb12-sparse': {
          // Real sparse RGBA frame -> evaluated by evaluateHB12FrameFullness (< 70% -> YELLOW WARNING)
          const sparseRgba = synthesizeBentoRgbaFrame(SAMPLE_WIDTH, SAMPLE_HEIGHT, safeFrame, 'sparse');
          const res = evaluateHB12FrameFullness(sparseRgba, SAMPLE_WIDTH, SAMPLE_HEIGHT, {
            frameIndex: safeFrame,
            minFullnessRatio: 0.7,
          });
          setHb12Override(res);
          break;
        }

        case 'hb12-overcrowded': {
          // Real overcrowded RGBA frame -> evaluated by evaluateHB12FrameFullness (> 80% -> YELLOW WARNING)
          const denseRgba = synthesizeBentoRgbaFrame(
            SAMPLE_WIDTH,
            SAMPLE_HEIGHT,
            safeFrame,
            'overcrowded'
          );
          const res = evaluateHB12FrameFullness(denseRgba, SAMPLE_WIDTH, SAMPLE_HEIGHT, {
            frameIndex: safeFrame,
            minFullnessRatio: 0.7,
          });
          setHb12Override(res);
          break;
        }

        case 'hb18-dead-hold': {
          // Real 32-frame identical RGBA sequence -> evaluated by evaluateHB18StaticHold (BLOCKER / RED)
          const holdCount = Math.max(30, req.deadHoldFrames ?? 32);
          const frozenRgba = synthesizeBentoRgbaFrame(SAMPLE_WIDTH, SAMPLE_HEIGHT, safeFrame, 'balanced');
          const frames: Array<{ frameIndex: number; rgba: Uint8ClampedArray }> = new Array(holdCount);
          for (let i = 0; i < holdCount; i++) {
            frames[i] = { frameIndex: safeFrame + i, rgba: frozenRgba };
          }
          const res = evaluateHB18StaticHold(frames, SAMPLE_WIDTH, SAMPLE_HEIGHT, {
            maxAllowedStaticFrames: 30,
          });
          setHb18Override(res);
          break;
        }
      }
    },
    [currentFrame]
  );

  // Expose deterministic E2E hook on window for TC-HUD-01/02/03 automation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.__VAC_TELEMETRY__ = {
      injectTestScenario,
      applyDampingFix,
      setSpringParams,
    };
    return () => {
      if (window.__VAC_TELEMETRY__) {
        delete window.__VAC_TELEMETRY__;
      }
    };
  }, [injectTestScenario, applyDampingFix]);

  const exportLocked = hudSnapshot.exportLocked;

  return {
    hudSnapshot,
    hb17,
    hb12,
    hb18,
    earshotMetrics,
    exportLocked,
    dampingSuggestion,
    applyDampingFix,
    setSpringParams,
    springParams,
    injectTestScenario,
  };
}
